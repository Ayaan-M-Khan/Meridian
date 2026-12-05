/**
 * Connecting the Cloud Runner by signing in with Google, instead of copying an access key.
 *
 * Meridian opens your runner's /connect page in your browser. You sign in there with Google and allow Meridian on
 * this computer; the runner sends the browser back to this app's own address with a one-time code. Meridian swaps the
 * code for an access key directly with the runner, proving with a secret only it holds (PKCE) that it started this
 * sign-in, checks the key against the feed, and saves the connection. The key never shows on screen or passes through
 * the browser, and the runner lists it under Connect Meridian, where you can revoke it. The runner only sends codes to
 * this computer's own address (127.0.0.1 or localhost), so a website can't collect one.
 *
 * The runner's side:
 *   GET  <runner>/connect?redirect_uri&state&code_challenge&code_challenge_method=S256&device   (its page)
 *   POST <runner>/api/meridian/connect/token {code, code_verifier, redirect_uri} → { key, label }
 */
import crypto from 'node:crypto';
import { db, tx, addEvent, setRaw } from './db.js';
import { encrypt, randomToken, secretHint, sha256 } from './crypto.js';
import { readFeed } from './adapters/cloud-runner.js';
import { adapters } from './adapters/index.js';
import { backUpNow, cloudSyncBrief, defaultDevice } from './cloud-sync.js';
import { retryStatsSoon, sendStats } from './cloud-stats.js';
import { syncIntegration } from './sync.js';
import { callbackPage } from './google-auth.js';
import { HttpError, nowIso } from './util.js';

const FLOW_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 20_000;
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CALLBACK_PATH = '/api/cloud-runner/link/callback';
const EXPIRED = 'This sign-in link has expired or was already used. Start again from Meridian.';

const flows = new Map(); // state → flow

function prune(now = Date.now()) {
  for (const [k, f] of flows) if (now - f.created > FLOW_TTL_MS) flows.delete(k);
}

/** Your runner's address as you typed it ("your-runner.ai.studio", its https URL or its feed URL), as an origin. */
export function runnerOrigin(input) {
  let s = String(input ?? '').trim();
  if (!s) throw new HttpError(400, 'Enter your runner’s address, as it shows in your browser on the runner’s page.');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let url;
  try {
    url = new URL(s);
  } catch {
    throw new HttpError(400, 'That isn’t a web address. Copy it from your browser’s address bar on the runner’s page.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) throw new HttpError(400, 'Your runner’s address must start with https://.');
  if (url.username || url.password) throw new HttpError(400, 'The address can’t contain a user name or password.');
  return url.origin;
}

function cleanDevice(v) {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return (s || defaultDevice()).slice(0, 80);
}

/** Starts signing in to the runner. Returns the runner's page to open in the browser, and a key only this window holds. */
export function startRunnerLink(req, { runner, device } = {}) {
  const base = runnerOrigin(runner);
  const host = String(req.get('host') ?? '');
  if (!LOOPBACK.test(host)) throw new HttpError(400, 'Signing in to your runner works when Meridian runs on this computer. Use an access key instead: Connect a tool, then Cloud Runner (AI Studio).');
  prune();
  if (flows.size >= 10) throw new HttpError(429, 'Too many sign-ins in progress. Wait a few minutes, then try again.');
  const state = randomToken(24);
  const verifier = randomToken(48);
  const key = randomToken(32);
  const redirect = `http://${host}${CALLBACK_PATH}`;
  const name = cleanDevice(device);
  flows.set(state, { state, verifier, keyHash: sha256(key), base, redirect, device: name, created: Date.now(), status: 'pending' });
  setRaw('cloud_runner_address', new URL(base).protocol === 'https:' ? new URL(base).host : base); // not secret; filled in next time
  const q = new URLSearchParams({
    redirect_uri: redirect,
    state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    device: name,
  });
  return { url: `${base}/connect?${q}`, flow: key };
}

/** Saves the connection: the Cloud Runner connection you have gets the new key, or a new one is added. */
function saveConnection(secret) {
  const row = db.prepare("SELECT id, name FROM integrations WHERE adapter = 'cloud-runner' ORDER BY (secret_enc IS NOT NULL) DESC, enabled DESC, id LIMIT 1").get();
  const id = tx(() => {
    const target = row?.id ?? Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('cloud-runner', ?, 'pending', ?)").run(adapters['cloud-runner'].name, nowIso()).lastInsertRowid);
    db.prepare("UPDATE integrations SET secret_enc = ?, secret_hint = ?, status = 'pending', last_error = NULL, enabled = 1 WHERE id = ?").run(encrypt(secret, target), secretHint(secret), target);
    return target;
  });
  const name = row?.name ?? adapters['cloud-runner'].name;
  addEvent(id, 'connection', row ? `${name} was connected again by signing in` : `${name} was added by signing in`);
  syncIntegration(id).catch(() => {}); // its jobs come in now rather than at the next sync
  return { id, added: !row };
}

/** The runner sends the browser here. Swaps the code for a key and saves the connection; the waiting window picks up the result. */
export async function finishRunnerLink({ state, code, error }) {
  prune();
  const f = flows.get(String(state ?? ''));
  if (!f || f.status !== 'pending') return { ok: false, message: EXPIRED };
  f.status = 'working'; // a second visit to the same link does nothing
  const fail = (message) => {
    Object.assign(f, { status: 'error', error: message });
    return { ok: false, message };
  };
  if (error) return fail(error === 'access_denied' ? 'You cancelled connecting Meridian. Nothing was changed.' : `The runner reported a problem: ${String(error).slice(0, 80)}.`);
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{20,200}$/.test(code)) return fail('The runner sent back an unreadable code. Start again from Meridian.');
  const host = new URL(f.base).host;
  let res;
  try {
    res = await fetch(`${f.base}/api/meridian/connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code, code_verifier: f.verifier, redirect_uri: f.redirect }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return fail(`Couldn’t reach the runner at ${host}. Check that it’s published, then try again.`);
  }
  const body = await res.json().catch(() => null);
  if (res.status === 404 || (res.ok && !body)) return fail('Your runner can’t connect by sign-in yet. Publish its newest version in Google AI Studio, or use an access key.');
  if (!res.ok || typeof body?.key !== 'string' || !/^mcr_[A-Za-z0-9_-]{20,200}$/.test(body.key)) {
    return fail(typeof body?.error === 'string' && body.error.trim() ? body.error.trim().slice(0, 200) : `The runner didn’t hand over a key (${res.status}). Start again from Meridian.`);
  }
  const secret = `${f.base}/api/meridian/feed ${body.key}`;
  try {
    await readFeed(secret); // the key works before it's saved
  } catch (err) {
    return fail(err.message);
  }
  const saved = saveConnection(secret);
  Object.assign(f, { status: 'done', integrationId: saved.id, added: saved.added });
  // With the new key, cloud sync picks up where it stopped (a revoked key, say), and the runner's page shows this
  // computer's stats straight away. Both record their own problems.
  if (cloudSyncBrief().enabled) backUpNow().catch(() => {});
  retryStatsSoon();
  sendStats({ force: true }).catch(() => {});
  return { ok: true, message: 'Meridian is connected to your Cloud Runner. You can close this tab and return to Meridian.' };
}

const findFlow = (key) => {
  const hash = Buffer.from(sha256(String(key ?? '')));
  return [...flows.values()].find((f) => crypto.timingSafeEqual(Buffer.from(f.keyHash), hash));
};

/** The window that started the sign-in asks whether it finished. Only the holder of the flow key gets the result. */
export function pollRunnerLink(key) {
  prune();
  const f = findFlow(key);
  if (!f) return { status: 'expired' };
  if (f.status === 'pending' || f.status === 'working') return { status: 'pending' };
  flows.delete(f.state);
  return f.status === 'done' ? { status: 'done', added: f.added, integration_id: f.integrationId } : { status: 'error', error: f.error };
}

export function cancelRunnerLink(key) {
  const f = findFlow(key);
  if (f) flows.delete(f.state);
}

/** GET handler for the callback. It needs no session: the browser that arrives here isn't the app window. */
export async function runnerLinkCallback(req, res) {
  const out = await finishRunnerLink({ state: req.query.state, code: req.query.code, error: req.query.error });
  res.status(out.ok ? 200 : 400).type('html').send(callbackPage(out));
}
