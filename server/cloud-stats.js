/**
 * Usage stats on your Cloud Runner's page: a small summary of counts, sent with the Cloud Runner connection's access
 * key, so the runner's Overview shows how Meridian on this computer is doing when you sign in there.
 *
 * Only counts, and labels Meridian itself chose, are sent: tokens and requests per AI app (named by the app, never by
 * what you called a connection), runs and how they went, the kinds of things you asked for, each AI app's connection
 * status, and whether cloud sync is backing up. Never prompts, answers, task, project or folder names, files or keys.
 * The runner keeps the newest summary per computer, under the Google account the key belongs to.
 *
 * It's checked every 10 minutes and goes up when something changed, and every 20 minutes otherwise while the app
 * runs, so the runner can show when this computer last checked in. On by default once a Cloud Runner is connected;
 * turning it off in Settings → Cloud sync also asks the runner to remove this computer's stats.
 *
 *   PUT    …/api/meridian/stats  { format: 'meridian-stats', version: 1, device_id, device, app_version, created_at, stats }
 *   DELETE …/api/meridian/stats/:device_id
 */
import { db, getRaw, setRaw } from './db.js';
import { derivedId, sha256 } from './crypto.js';
import { adapters } from './adapters/index.js';
import { buildStats } from './stats.js';
import { defaultDevice, runnerEndpoint, runnerRow } from './cloud-sync.js';
import { APP_VERSION } from './version.js';
import { HttpError, nowIso } from './util.js';

const CONFIG = 'cloud_stats'; // its own settings row: restoring a backup from another computer never changes it
const CHECK_MS = 10 * 60_000;
const HEARTBEAT_MS = 15 * 60_000; // with checks every 10 minutes, a check-in at least every 20
const WAIT_MS = { unsupported: 6 * 3600_000, refused: 3600_000, limited: 30 * 60_000, error: CHECK_MS };
const TIMEOUT_MS = 20_000;

const config = () => getRaw(CONFIG) ?? {};
const isOn = (c = config()) => c.enabled !== false;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const label = (adapter) => adapters[adapter]?.name ?? 'AI app';

/** This computer's id on the runner: stable, and the same after a restore, but nothing anyone can trace back. */
export const deviceId = () => derivedId('device-id').slice(0, 32);

/** What a connection's state says about it, in the runner's words: ok, error, signin, missing, off or unknown. */
function toolStatus(i) {
  if (!i.enabled) return 'off';
  if (!adapters[i.adapter]?.sync || i.status === 'ok' || i.status === 'tracked') return 'ok';
  if (i.status !== 'error') return 'unknown';
  const e = String(i.last_error ?? '');
  if (/refused the access key|sign(ed)? ?(in|out)|log ?in|key was rejected|invalid (api )?key/i.test(e)) return 'signin';
  if (/not installed|isn’t installed|can’t find|cannot find/i.test(e)) return 'missing';
  return 'error';
}

/** Folders your AI apps or Meridian worked in, and AI app sessions, over the last 30 days: counts only. */
function projectCounts(since) {
  const rows = db.prepare("SELECT kind, detail FROM tasks WHERE updated_at >= ? AND (kind = 'session' OR detail LIKE '%\"folder\"%')").all(since);
  const folders = new Set();
  let sessions = 0;
  for (const r of rows) {
    if (r.kind === 'session') sessions++;
    try {
      const f = JSON.parse(r.detail ?? 'null')?.folder;
      if (typeof f === 'string' && f) folders.add(f.toLowerCase());
    } catch {
      /* a detail that isn't JSON has no folder */
    }
  }
  return { active_30d: folders.size, sessions_30d: sessions };
}

/** The summary the runner gets. Every field is a count, a date, or a label from Meridian's own lists. */
export function buildCloudStats(now = new Date()) {
  const s = buildStats(now);
  const sync = getRaw('cloud_sync');
  const syncOn = Boolean(sync?.key_enc);
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const tools = db.prepare('SELECT adapter, enabled, status, last_error, last_sync_at FROM integrations ORDER BY id').all()
    .filter((i) => adapters[i.adapter] && adapters[i.adapter].kind !== 'builtin');
  const count = (sql, ...a) => db.prepare(sql).get(...a)?.n ?? 0;
  const next = db.prepare('SELECT MIN(next_run_at) AS at FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL').get()?.at ?? null;
  return {
    sync: { enabled: syncOn, last_upload_at: syncOn ? sync.last_upload_at ?? null : null, last_error: syncOn && sync.last_error ? String(sync.last_error).slice(0, 200) : null },
    tools: tools.slice(0, 40).map((i) => ({ name: label(i.adapter), kind: adapters[i.adapter].kind, vendor: adapters[i.adapter].vendor ?? null, status: toolStatus(i), last_sync_at: i.last_sync_at ?? null })),
    totals: {
      tokens_mtd: num(s.totals.tokens_mtd),
      requests_mtd: num(s.totals.requests_mtd),
      runs_mtd: num(s.totals.runs_mtd),
      success_pct: num(s.totals.success_pct),
      team_runs: num(s.totals.team_runs),
      team_median_ms: num(s.totals.team_median_ms),
      asks_30d: num(s.asks?.total),
    },
    share: s.share.slice(0, 40).map((t) => ({ name: label(t.adapter), vendor: t.vendor ?? null, tokens: num(t.tokens), requests: num(t.requests), share: num(t.share) })),
    daily: s.daily.map((d) => ({ day: d.day, tokens: num(d.tokens), requests: num(d.requests) })),
    performance: s.performance.slice(0, 30).map((p) => ({
      label: String(p.label).slice(0, 60), vendor: p.vendor ?? null, runs: num(p.runs), ok: num(p.ok), failed: num(p.failed),
      success_pct: num(p.success_pct), median_ms: num(p.median_ms), rated_good: num(p.rated_good) ?? 0, rated_poor: num(p.rated_poor) ?? 0,
    })),
    asks: (s.asks?.by_category ?? []).slice(0, 20).map((c) => ({ label: c.label, count: num(c.count) })),
    engines: (s.asks?.by_engine ?? []).slice(0, 20).map((e) => ({ label: String(e.label).slice(0, 60), count: num(e.count) })),
    projects: projectCounts(since),
    work: {
      running: count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'running' AND (kind IS NULL OR kind != 'session')"),
      queued: count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'queued'"),
    },
    automations: { enabled: count('SELECT COUNT(*) AS n FROM automations WHERE enabled = 1'), next_at: next },
    notifications: { unread: count('SELECT COUNT(*) AS n FROM notifications WHERE read = 0') },
  };
}

/** The computer's name as the runner shows it: the one cloud sync uses, or the default. */
function deviceName() {
  const sync = getRaw('cloud_sync');
  return (sync?.key_enc && typeof sync.device === 'string' && sync.device) || defaultDevice();
}

/** Saves what a send found, unless stats were turned off while it ran. */
function record(patch) {
  const now = config();
  if (!isOn(now)) return;
  setRaw(CONFIG, { ...now, ...patch });
}

let inFlight = null;
let lastCheck = 0;

async function send({ force }) {
  const cfg = config();
  if (!isOn(cfg)) return { sent: false }; // turned off: nothing goes, whoever asks
  const at = nowIso();
  const stats = buildCloudStats(new Date(at));
  const hash = sha256(JSON.stringify(stats));
  const fresh = Date.parse(at) - (Date.parse(cfg.last_sent_at ?? '') || 0) < HEARTBEAT_MS;
  if (!force && cfg.state === 'ok' && hash === cfg.last_hash && fresh) {
    record({ last_attempt_at: at });
    return { sent: false };
  }
  const conn = runnerEndpoint('stats');
  const fail = (state, message) => {
    record({ last_attempt_at: at, state, last_error: message });
    throw new HttpError(424, message);
  };
  let res;
  try {
    res = await fetch(conn.base, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${conn.key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'meridian-stats', version: 1, device_id: deviceId(), device: deviceName(), app_version: String(APP_VERSION ?? 'unknown').slice(0, 20), created_at: at, stats }),
      redirect: 'error', // the key only ever goes to the address you gave
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return fail('error', `Couldn’t reach the runner at ${conn.host}. Meridian tries again in 10 minutes.`);
  }
  const body = await res.json().catch(() => null);
  if (res.status === 404 || (res.ok && !body)) return fail('unsupported', 'Your runner doesn’t show usage stats yet. Open it in Google AI Studio and publish its newest version.');
  if (res.status === 401 || res.status === 403) return fail('refused', 'The runner refused the access key. Sign in to it again with Google here.');
  if (res.status === 429) return fail('limited', 'The runner is limiting requests right now. Meridian tries again in 30 minutes.');
  if (!res.ok) {
    const said = typeof body?.error === 'string' && body.error.trim() ? `: ${body.error.trim().slice(0, 160)}` : '';
    return fail('error', `The runner didn’t take the stats (${res.status})${said}`);
  }
  record({ last_attempt_at: at, last_sent_at: at, last_hash: hash, state: 'ok', last_error: null });
  return { sent: true };
}

/** Sends the summary now; force sends it even if nothing changed. */
export function sendStats({ force = false } = {}) {
  if (!inFlight) inFlight = send({ force }).finally(() => (inFlight = null));
  return inFlight;
}

/** Called every minute by the scheduler. Returns the send when one starts (it never rejects), or null. */
export function maybeSendStats(now = Date.now()) {
  const cfg = config();
  if (inFlight || !isOn(cfg) || !runnerRow()) return null;
  const last = Math.max(lastCheck, Date.parse(cfg.last_attempt_at ?? '') || 0);
  const wait = cfg.state && cfg.state !== 'ok' ? WAIT_MS[cfg.state] ?? CHECK_MS : CHECK_MS;
  if (now - last < wait - 5_000) return null;
  lastCheck = now;
  return sendStats().catch(() => null);
}

/** Usage stats as the Cloud sync card shows them. */
export function cloudStatsView() {
  const cfg = config();
  return {
    enabled: isOn(cfg),
    connected: Boolean(runnerRow()),
    state: isOn(cfg) ? cfg.state ?? null : null,
    last_sent_at: isOn(cfg) ? cfg.last_sent_at ?? null : null,
    last_error: isOn(cfg) ? cfg.last_error ?? null : null,
    busy: Boolean(inFlight),
  };
}

/**
 * Takes this computer's stats off the runner's Overview page. True when they're gone (or were never there), false
 * when the runner couldn't be asked or is too old to understand, null with no runner connected.
 */
async function removeFromRunner() {
  if (!runnerRow()) return null;
  try {
    const conn = runnerEndpoint('stats');
    const res = await fetch(`${conn.base}/${encodeURIComponent(deviceId())}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${conn.key}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Turns usage stats on (sending them at once) or off (asking the runner to remove what it shows). Returns whether the
 * runner removed them: true, false (remove them on its Overview page), or null when nothing was asked.
 */
export async function setCloudStats(enabled) {
  if (enabled) {
    setRaw(CONFIG, { enabled: true });
    lastCheck = 0;
    if (runnerRow()) await sendStats({ force: true }).catch(() => {});
    return { removed: null };
  }
  setRaw(CONFIG, { enabled: false });
  if (inFlight) await inFlight.catch(() => {}); // a send already under way lands first, so the removal is the last word
  return { removed: await removeFromRunner() };
}

/** After signing in to the runner again: send soon, whatever went wrong before. */
export function retryStatsSoon() {
  const cfg = config();
  if (!isOn(cfg)) return;
  lastCheck = 0;
  if (cfg.state && cfg.state !== 'ok') setRaw(CONFIG, { ...cfg, state: null, last_attempt_at: null });
}
