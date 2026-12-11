/**
 * Updates: checks the project's GitHub releases for a newer version of RunFex.
 *
 * Only the release list is read, and nothing about you or your data is sent. Public releases are read directly. When
 * the repository is private, GitHub only shows them to an account with access, so the check and the download go
 * through the GitHub CLI's own sign-in on this computer, if there is one (like the other apps here, no token is
 * handled by this app). The desktop app checks every few hours (Settings → Desktop app can turn that off) and can
 * download, verify and run the new installer for you. When run as a server, you get a link to the release instead.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { db, getRaw, setRaw, notify } from './db.js';
import { resolveCli, runCli } from './local/cli.js';
import { APP_VERSION } from './version.js';
import { HttpError, nowIso } from './util.js';

export const REPO = 'Ayaan-M-Khan/RunFex';
// Keep historical release aliases after the repository rename. Query the current repository by default.
const REPO_NAMES = [REPO, 'Ayaan-M-Khan/Meridian', 'Ayaan-M-Khan/ai-command-center'];
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;
/** Installers are only ever downloaded from this project's own releases. */
export const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
const fromThisProject = (url, kind = 'releases/download/') => REPO_NAMES.some((r) => String(url ?? '').toLowerCase().startsWith(`https://github.com/${r}/${kind}`.toLowerCase()));
const UPDATE_DIR = path.join(os.tmpdir(), 'runfex-updates');
const STAGING_PREFIX = 'runfex-setup-';
const ASSET_HOSTS = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
const CHECK_EVERY_MS = 6 * 3_600_000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const STALE_STAGE_MS = 24 * 3_600_000;

function isReleaseAssetUrl(url, { tag, name }) {
  return typeof url === 'string' && REPO_NAMES.some((repo) =>
    url.toLowerCase() === `https://github.com/${repo}/releases/download/${tag}/${name}`.toLowerCase());
}

function isInstallerAsset(asset) {
  return Boolean(asset && /^[\w.-]*setup[\w.-]*\.exe$/i.test(asset.name ?? '')
    && /^[\w-][\w.-]*$/.test(asset.tag ?? '') && ['web', 'gh'].includes(asset.via)
    && isReleaseAssetUrl(asset.url, asset));
}

function hasIntegrityMetadata(asset) {
  return Number.isSafeInteger(asset?.size) && asset.size > 0 && /^[a-f0-9]{64}$/.test(asset.sha256 ?? '');
}

/** Compares two versions like 0.7.0 and v0.10.1, number by number. Returns -1, 0 or 1. */
export function compareVersions(a, b) {
  const parts = (v) => String(v ?? '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

const IS_WIN = process.platform === 'win32';
/** Runs the GitHub CLI if it's installed. Returns null when it isn't. `gh` prints no token for these commands. */
async function runGh(args, timeoutMs = 20_000) {
  const gh = resolveCli('gh', [IS_WIN ? '%ProgramFiles%\\GitHub CLI\\gh.exe' : '/opt/homebrew/bin/gh']);
  if (!gh) return null;
  return runCli(gh, args, { timeoutMs }).catch(() => null);
}

/** The latest release, read directly when it's public or through the GitHub CLI's sign-in when it isn't. */
async function latestRelease(fetchImpl, gh) {
  const res = await fetchImpl(RELEASES_API, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'RunFex-updater' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return { release: await res.json(), via: 'web' };
  if (res.status === 404) {
    const r = await gh(['api', `repos/${REPO}/releases/latest`]);
    if (r?.code === 0) {
      try {
        return { release: JSON.parse(r.stdout), via: 'gh' };
      } catch {
        /* fall through to the message below */
      }
    }
    throw new Error(r
      ? 'The releases are private and your GitHub CLI sign-in can’t see them. Run “gh auth login” with an account that has access.'
      : 'The releases are private. Install the GitHub CLI and sign in (“gh auth login”) with an account that has access, so the app can check for updates.');
  }
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. Try again later.');
  throw new Error(`GitHub answered with an error (${res.status}).`);
}

let checking = null;
let installing = false;

/**
 * Only the newest "new version" alert is kept: one for a version you already have, or older than the newest
 * release, is removed. So installing an update clears its alert, and several releases leave one alert, not many.
 */
export function pruneUpdateAlerts(current = APP_VERSION, latest = getRaw('update_check')?.latest ?? null) {
  const rows = db.prepare("SELECT id, dedupe_key FROM notifications WHERE kind = 'update'").all();
  const del = db.prepare('DELETE FROM notifications WHERE id = ?');
  let removed = 0;
  for (const r of rows) {
    const v = /^update:(.+)$/.exec(r.dedupe_key ?? '')?.[1] ?? null;
    const stale = !v || (current && compareVersions(v, current) <= 0) || (latest && compareVersions(v, latest) < 0);
    if (stale) removed += del.run(r.id).changes;
  }
  return removed;
}

/** Reads the latest release and remembers it. Raises an alert once per new version. */
export function checkForUpdate({ force = false, fetchImpl = fetch, gh = runGh, current = APP_VERSION } = {}) {
  const last = getRaw('update_check');
  if (!force && last?.checked_at && Date.now() - Date.parse(last.checked_at) < CHECK_EVERY_MS) return Promise.resolve(last);
  checking ??= (async () => {
    let out;
    try {
      const { release: r, via } = await latestRelease(fetchImpl, gh);
      const tag = String(r.tag_name ?? '');
      const asset = (r.assets ?? []).map((a) => ({
        name: a.name, url: a.browser_download_url, tag, via, size: a.size ?? null,
        sha256: typeof a.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(a.digest) ? a.digest.slice(7).toLowerCase() : null,
      })).find((a) => isInstallerAsset(a) && hasIntegrityMetadata(a));
      out = {
        checked_at: nowIso(),
        latest: tag.replace(/^v/i, '') || null,
        name: r.name ?? null,
        url: typeof r.html_url === 'string' && fromThisProject(r.html_url, '') ? r.html_url : `https://github.com/${REPO}/releases`,
        notes: typeof r.body === 'string' ? r.body.slice(0, 6000) : null,
        published_at: r.published_at ?? null,
        via,
        asset: asset ?? null,
        error: null,
      };
    } catch (err) {
      out = { ...(last ?? {}), checked_at: nowIso(), error: err.name === 'TimeoutError' ? 'GitHub didn’t answer in time.' : err.message };
    }
    setRaw('update_check', out);
    if (!out.error) pruneUpdateAlerts(current, out.latest);
    if (!out.error && out.latest && current && compareVersions(out.latest, current) > 0) {
      notify({ kind: 'update', severity: 'info', title: `RunFex ${out.latest} is available`, body: `You have ${current}. Open Settings to see what’s new and install it.`, dedupe: `update:${out.latest}` });
    }
    return out;
  })().finally(() => {
    checking = null;
  });
  return checking;
}

let prunedFor = null;

/** Runs the automatic check in the desktop app, unless it's switched off. Never throws. */
export function maybeCheckForUpdate(settings) {
  // Once per start: alerts for the version now installed (or older) go, even with the check switched off.
  if (prunedFor !== APP_VERSION) {
    prunedFor = APP_VERSION;
    try {
      pruneUpdateAlerts();
    } catch (err) {
      console.error('[acc] update alerts:', err.message);
    }
  }
  if (!globalThis.accDesktop || settings?.desktop?.check_updates === false) return;
  checkForUpdate().catch((err) => console.error('[acc] update check:', err.message));
}

/** What the UI shows about updates. */
export function updateView(current = APP_VERSION) {
  const c = getRaw('update_check');
  const available = Boolean(c?.latest && current && compareVersions(c.latest, current) > 0);
  return {
    current,
    latest: c?.latest ?? null,
    available,
    url: c?.url ?? `https://github.com/${REPO}/releases`,
    notes: available ? c.notes ?? null : null,
    published_at: c?.published_at ?? null,
    checked_at: c?.checked_at ?? null,
    error: c?.error ?? null,
    can_install: available && isInstallerAsset(c?.asset) && hasIntegrityMetadata(c.asset) && typeof globalThis.accInstallUpdate === 'function',
    installing,
  };
}

async function fetchReleaseAsset(asset, fetchImpl) {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  let url = new URL(asset.url);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetchImpl(url.href, { redirect: 'manual', signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location || hop === 5) throw new Error('GitHub did not return a usable installer download.');
    url = new URL(location, url);
    const isAssetHost = url.protocol === 'https:' && !url.port && !url.username && !url.password && ASSET_HOSTS.has(url.hostname);
    if (!isReleaseAssetUrl(url.href, asset) && !isAssetHost) throw new Error('GitHub redirected the installer download to an unexpected address.');
  }
}

/** Check the staged file again after any delay before launching the installer. */
export async function verifyInstaller(file, asset) {
  if (!hasIntegrityMetadata(asset)) throw new Error('This release lists no checksum or size for its installer. Use the release page.');
  const info = await fs.promises.lstat(file).catch(() => null);
  if (!info?.isFile() || info.size !== asset.size) throw new Error('The download was missing or incomplete. Try again.');
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== asset.sha256) throw new Error('The download didn’t match the release, so it wasn’t installed. Try again.');
}

async function pruneStaging(root) {
  const entries = await fs.promises.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^runfex-setup-[a-z0-9]{6}$/i.test(entry.name)) continue;
    const stage = path.join(root, entry.name);
    const info = await fs.promises.lstat(stage).catch(() => null);
    if (info?.isDirectory() && Date.now() - info.mtimeMs > STALE_STAGE_MS) {
      await fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/** Downloads to a directory owned by this attempt and verifies the published size and SHA-256. */
export async function downloadInstaller(asset, { fetchImpl = fetch, gh = runGh, dir = UPDATE_DIR } = {}) {
  if (!isInstallerAsset(asset)) throw new Error('That download isn’t from RunFex’s releases.');
  if (!hasIntegrityMetadata(asset)) throw new Error('This release lists no checksum or size for its installer. Use the release page.');
  await fs.promises.mkdir(dir, { recursive: true });
  if (!(await fs.promises.lstat(dir)).isDirectory()) throw new Error('The RunFex update folder is unavailable.');
  await pruneStaging(dir);
  const stage = await fs.promises.mkdtemp(path.join(dir, STAGING_PREFIX));
  const file = path.join(stage, asset.name);
  try {
    if (asset.via === 'gh') {
      const result = await gh(['release', 'download', asset.tag, '--repo', REPO, '--pattern', asset.name, '--dir', stage], DOWNLOAD_TIMEOUT_MS);
      if (result?.code !== 0) throw new Error('The GitHub CLI couldn’t download the update. Check that it’s still signed in (“gh auth status”) and try again.');
    } else {
      const response = await fetchReleaseAsset(asset, fetchImpl);
      if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}). Try again.`);
      await pipeline(response.body, async function* (source) {
        let written = 0;
        for await (const chunk of source) {
          written += chunk.length;
          if (written > asset.size) throw new Error('The download exceeds the published size. Try again.');
          yield chunk;
        }
      }, fs.createWriteStream(file, { flags: 'wx' }));
    }
    await verifyInstaller(file, asset);
    return file;
  } catch (err) {
    await fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/** Downloads, checks and runs the new installer (desktop app only). The app closes, updates and opens again. */
export async function installUpdate({ busy = 0, download = downloadInstaller } = {}) {
  const c = getRaw('update_check');
  if (typeof globalThis.accInstallUpdate !== 'function') throw new HttpError(501, 'Updates install from the desktop app. Download the new version from the release page.');
  if (!c?.latest || compareVersions(c.latest, APP_VERSION) <= 0) throw new HttpError(400, 'You already have the newest version.');
  if (!isInstallerAsset(c.asset) || !hasIntegrityMetadata(c.asset)) throw new HttpError(400, 'This release has no verifiable Windows installer. Use the release page.');
  if (busy > 0) throw new HttpError(409, `${busy} task${busy === 1 ? ' is' : 's are'} still running. Install the update when ${busy === 1 ? 'it finishes' : 'they finish'}, or cancel ${busy === 1 ? 'it' : 'them'} first.`);
  if (installing) throw new HttpError(409, 'The update is already downloading.');
  installing = true;
  let file;
  try {
    file = await download(c.asset);
    await globalThis.accInstallUpdate(file, c.asset);
    return { ok: true, version: c.latest };
  } catch (err) {
    if (file) {
      await fs.promises.unlink(file).catch(() => {});
      await fs.promises.rmdir(path.dirname(file)).catch(() => {});
    }
    installing = false;
    throw err instanceof HttpError ? err : new HttpError(502, err.message);
  }
}
