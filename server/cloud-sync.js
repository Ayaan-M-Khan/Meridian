/**
 * Cloud sync: an encrypted copy of Meridian's data, kept in your Cloud Runner (your own app in Google AI Studio, which
 * stores it in your own Google Cloud project), so another computer signed in to the same runner can restore it.
 *
 * - The copy holds what a backup file holds (backup.js): never your password, API keys or ingest tokens.
 * - It's compressed and encrypted on this computer with a key made from your passphrase (scrypt, then AES-256-GCM).
 *   The passphrase never leaves this computer and isn't stored; what's kept is the key made from it, encrypted like
 *   your API keys. The runner only ever holds data it can't read.
 * - It uses the Cloud Runner connection's access key, so there's nothing new to paste. Once an hour, if anything
 *   changed, a new copy goes up; the runner keeps the newest five.
 *
 * The runner's backup storage sits next to its feed and takes the same access key:
 *   PUT    …/api/meridian/backups      {format, version, device, app_version, created_at, sha256, data} → 201 details
 *   GET    …/api/meridian/backups      → { backups: [{ id, device, app_version, created_at, uploaded_at, size, sha256 }] }
 *   GET    …/api/meridian/backups/:id  → the details and data
 *   DELETE …/api/meridian/backups      → { deleted }
 *
 * A copy (data, base64) is: "MCS1", scrypt's log2(N), r and p, the salt's length, the salt, a 12-byte IV, the 16-byte
 * GCM tag, then the gzipped backup JSON encrypted. Everything before the IV is bound in as associated data.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { db, getRaw, setRaw, addEvent, notify } from './db.js';
import { encrypt, decrypt, sha256 } from './crypto.js';
import { parseConnection } from './adapters/cloud-runner.js';
import { makeBackup, restoreBackup } from './backup.js';
import { APP_VERSION } from './version.js';
import { AdapterError, HttpError, nowIso, utcDay } from './util.js';

const scrypt = promisify(crypto.scrypt);
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const CONFIG = 'cloud_sync'; // its own settings row, so restoring a backup never changes it
const KEY_AAD = 'cloud-sync';
const MAGIC = Buffer.from('MCS1');
export const EVERY_MINUTES = 60;
export const MIN_PASSPHRASE = 10;
const MAX_PASSPHRASE = 1024;
export const KDF = { logN: 15, r: 8, p: 1 }; // 32 MB of memory and a fraction of a second, per guess
const MAX_COPY = 16 * 1024 * 1024; // what the runner stores at most
const MAX_REPLY = 24 * 1024 * 1024; // a copy in base64, with its details
const MAX_UNPACKED = 256 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const ID = /^[A-Za-z0-9_-]{1,200}$/;

// ── Encryption ──

export function deriveKey(passphrase, salt, { logN, r, p } = KDF) {
  return scrypt(String(passphrase).normalize('NFKC'), salt, 32, { N: 2 ** logN, r, p, maxmem: 256 * 1024 * 1024 });
}

const headerOf = (salt, { logN, r, p }) => Buffer.concat([MAGIC, Buffer.from([logN, r, p, salt.length]), salt]);

export function seal(plain, key, salt, kdf = KDF) {
  const head = headerOf(salt, kdf);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(head);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([head, iv, c.getAuthTag(), body]);
}

/** The salt and scrypt settings a copy's key was made with. */
export function readHeader(copy) {
  if (!Buffer.isBuffer(copy) || copy.length < 8 || !copy.subarray(0, 4).equals(MAGIC)) throw new HttpError(400, 'That isn’t a Meridian cloud backup.');
  const [logN, r, p, saltLen] = copy.subarray(4, 8);
  const ok = logN >= 14 && logN <= 17 && r >= 1 && r <= 8 && p >= 1 && p <= 4 && saltLen >= 16 && saltLen <= 64;
  if (!ok || copy.length < 8 + saltLen + 28) throw new HttpError(400, 'This version of Meridian can’t read that backup. Update the app, then try again.');
  return { kdf: { logN, r, p }, salt: copy.subarray(8, 8 + saltLen), headLen: 8 + saltLen };
}

/** Decrypts a copy. Throws if the key is wrong or a single byte was changed. */
export function unseal(copy, key) {
  const { headLen } = readHeader(copy);
  const d = crypto.createDecipheriv('aes-256-gcm', key, copy.subarray(headLen, headLen + 12));
  d.setAAD(copy.subarray(0, headLen));
  d.setAuthTag(copy.subarray(headLen + 12, headLen + 28));
  return Buffer.concat([d.update(copy.subarray(headLen + 28)), d.final()]);
}

// ── Settings and the runner connection ──

const config = () => getRaw(CONFIG) ?? null;
const isOn = (c = config()) => Boolean(c?.key_enc);

const DEVICE_NAMES = { win32: 'Windows PC', darwin: 'Mac', linux: 'Linux computer' };
export const defaultDevice = () => DEVICE_NAMES[process.platform] ?? 'Computer';

function cleanDevice(v) {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (s.length > 80) throw new HttpError(400, 'Name this computer in 80 characters or fewer.');
  return s || defaultDevice();
}

function checkPassphrase(p, { creating = false } = {}) {
  if (typeof p !== 'string' || !p.length) throw new HttpError(400, 'Enter your passphrase.');
  if (p.length > MAX_PASSPHRASE) throw new HttpError(400, `A passphrase can be up to ${MAX_PASSPHRASE} characters.`);
  if (creating && p.normalize('NFKC').length < MIN_PASSPHRASE) throw new HttpError(400, `Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
}

/** The Cloud Runner connection sync uses: the first one with a key, switched-on ones first. */
function runnerRow() {
  return db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner' AND secret_enc IS NOT NULL ORDER BY enabled DESC, id LIMIT 1").get() ?? null;
}

/** Where the runner keeps backups (next to its feed) and the access key, read from the Cloud Runner connection. */
function connection() {
  const row = runnerRow();
  if (!row) throw new HttpError(409, 'Connect your Cloud Runner first: Connect a tool, then Cloud Runner (AI Studio).');
  let conn;
  try {
    conn = parseConnection(decrypt(row.secret_enc, row.id));
  } catch (err) {
    throw new HttpError(409, err instanceof AdapterError ? err.message : 'The Cloud Runner connection’s key can’t be read. Add it again on the Cloud Runner tool’s page.');
  }
  const url = new URL(conn.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/feed')) throw new HttpError(409, 'The Cloud Runner connection’s feed URL should end in /feed. Copy it again from the runner’s Connect Meridian panel.');
  url.pathname = `${path.slice(0, -'/feed'.length)}/backups`;
  return { row, base: url.toString(), key: conn.key, host: url.host };
}

const REPUBLISH = 'Your runner doesn’t store backups yet. Open it in Google AI Studio and publish its newest version.';

/** One request to the runner's backup storage. Errors say what to do; the key never appears in them. */
async function call(conn, method, path = '', body) {
  let res;
  try {
    res = await fetch(conn.base + path, {
      method,
      headers: { Authorization: `Bearer ${conn.key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', // the key only ever goes to the address you gave
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(424, `Couldn’t reach the runner at ${conn.host}. Check that it’s published, then try again.`);
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(424, 'The runner refused the access key. Sign in to it again with Google here, or add a new key on the Cloud Runner tool’s page.');
  if (res.status === 404) throw path ? new HttpError(404, 'That backup is no longer in the cloud.') : new HttpError(424, REPUBLISH);
  if (res.status === 413) throw new HttpError(424, 'Your data is too large for the runner to keep (over 16 MB once compressed).');
  if (res.status === 429) throw new HttpError(424, 'The runner is limiting requests right now. Try again in an hour.');
  if (!res.ok) throw new HttpError(424, `The runner returned an error (${res.status}). Try again later.`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_REPLY) throw new HttpError(424, 'The runner’s reply is too large to read.');
  const text = await res.text();
  if (text.length > MAX_REPLY) throw new HttpError(424, 'The runner’s reply is too large to read.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(424, REPUBLISH); // an older runner answers unknown addresses with its web page
  }
}

const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** A backup's details as the runner reported them; one without a usable id is left out. */
function cleanDetails(b) {
  if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !ID.test(b.id)) return null;
  return {
    id: b.id,
    device: str(b.device, 80),
    app_version: str(b.app_version, 20),
    created_at: iso(b.created_at),
    uploaded_at: iso(b.uploaded_at),
    size: Number.isSafeInteger(b.size) && b.size >= 0 ? b.size : null,
  };
}

// ── Backing up ──

let inFlight = null;
let lastCheck = 0; // when the hourly check last ran, including ones that found nothing new

/** Saves what a run found, unless sync was turned off or set up again while it ran. */
function record(started, patch) {
  const now = config();
  if (!isOn(now) || now.enabled_at !== started.enabled_at) return;
  setRaw(CONFIG, { ...now, ...patch });
}

async function upload(cfg, { force }) {
  const conn = connection();
  const backup = makeBackup(APP_VERSION);
  // What changed, not when it was made: an unchanged app isn't uploaded again.
  const hash = sha256(JSON.stringify({ ...backup, exported_at: null }));
  if (!force && hash === cfg.last_hash) return { uploaded: false };
  const key = Buffer.from(decrypt(cfg.key_enc, KEY_AAD), 'base64');
  const copy = seal(await gzip(Buffer.from(JSON.stringify(backup))), key, Buffer.from(cfg.salt, 'base64'), cfg.kdf);
  if (copy.length > MAX_COPY) throw new HttpError(413, 'Your data is too large for the runner to keep (over 16 MB once compressed).');
  const out = await call(conn, 'PUT', '', {
    format: 'meridian-backup',
    version: 1,
    device: cfg.device,
    app_version: String(APP_VERSION ?? 'unknown').slice(0, 20),
    created_at: backup.exported_at,
    sha256: sha256(copy),
    data: copy.toString('base64'),
  });
  return { uploaded: true, hash, id: cleanDetails(out)?.id ?? null };
}

async function run({ force }) {
  const started = config();
  if (!isOn(started)) throw new HttpError(409, 'Cloud sync is off.');
  const at = nowIso();
  try {
    const out = await upload(started, { force });
    record(started, { last_attempt_at: at, last_error: null, ...(out.uploaded ? { last_upload_at: nowIso(), last_hash: out.hash, last_backup_id: out.id } : {}) });
    if (started.last_error) addEvent(null, 'connection', 'Cloud sync is backing up again');
    return out;
  } catch (err) {
    const message = err instanceof HttpError ? err.message : `Cloud sync failed: ${err.message}`;
    if (!(err instanceof HttpError)) console.error('[acc] cloud sync:', err);
    record(started, { last_attempt_at: at, last_error: message });
    if (!started.last_error) addEvent(null, 'connection', `Cloud sync couldn’t back up: ${message}`);
    notify({ kind: 'connection', severity: 'err', title: 'Cloud sync couldn’t back up', body: message, dedupe: `cloud-sync:${utcDay()}` });
    throw err;
  }
}

/** Backs up now. force uploads even if nothing changed since the last copy. */
export function backUpNow({ force = false } = {}) {
  if (!inFlight) inFlight = run({ force }).finally(() => (inFlight = null));
  return inFlight;
}

/**
 * Called every minute by the scheduler: at most once an hour, uploads a new copy if anything changed. Returns the run
 * when one starts (it never rejects: a failure is recorded and alerted), or null.
 */
export function maybeCloudSync(now = Date.now()) {
  const cfg = config();
  if (inFlight || !isOn(cfg)) return null;
  const last = Math.max(lastCheck, Date.parse(cfg.last_attempt_at ?? '') || 0);
  if (now - last < EVERY_MINUTES * 60_000 - 5_000) return null;
  lastCheck = now;
  return backUpNow().catch(() => null);
}

/**
 * The runner's address, to fill in when you sign in to it: from the Cloud Runner connection, or the last address you
 * signed in to. Not secret: it's the web address of your runner's page.
 */
function runnerAddress(row) {
  if (row) {
    try {
      const url = new URL(parseConnection(decrypt(row.secret_enc, row.id)).url);
      return url.protocol === 'https:' ? url.host : url.origin;
    } catch {
      /* fall back to the last address used */
    }
  }
  const saved = getRaw('cloud_runner_address');
  return typeof saved === 'string' ? saved : null;
}

/** Cloud sync as the Settings page shows it. */
export function cloudSyncView() {
  const cfg = config();
  const row = runnerRow();
  const on = isOn(cfg);
  const last = Math.max(lastCheck, Date.parse(cfg?.last_attempt_at ?? '') || 0);
  return {
    connection: row ? { id: row.id, name: row.name, enabled: Boolean(row.enabled), status: row.status, error: row.status === 'error' ? row.last_error : null } : null,
    runner_address: runnerAddress(row),
    enabled: on,
    device: on ? cfg.device : defaultDevice(),
    last_upload_at: on ? cfg.last_upload_at ?? null : null,
    last_error: on ? cfg.last_error ?? null : null,
    next_at: on ? new Date(Math.max(Date.now(), last + EVERY_MINUTES * 60_000)).toISOString() : null,
    busy: Boolean(inFlight),
    every_minutes: EVERY_MINUTES,
    min_passphrase: MIN_PASSPHRASE,
  };
}

function keyConfig(device, salt, kdf, key) {
  return { device, salt: salt.toString('base64'), kdf, key_enc: encrypt(key.toString('base64'), KEY_AAD), enabled_at: nowIso(), last_upload_at: null, last_hash: null, last_attempt_at: null, last_error: null };
}

/** Turns cloud sync on with a new passphrase and uploads the first copy. */
export async function enableCloudSync({ passphrase, device } = {}) {
  checkPassphrase(passphrase, { creating: true });
  const name = cleanDevice(device);
  connection(); // there's a Cloud Runner connection to use
  const salt = crypto.randomBytes(16);
  setRaw(CONFIG, keyConfig(name, salt, KDF, await deriveKey(passphrase, salt, KDF)));
  addEvent(null, 'connection', 'Cloud sync turned on');
  try {
    await backUpNow({ force: true });
  } catch {
    /* the view shows why */
  }
  return cloudSyncView();
}

/** Turns cloud sync off and forgets the key. Copies already in the cloud stay until you delete them. */
export function disableCloudSync() {
  if (config()) {
    setRaw(CONFIG, undefined);
    addEvent(null, 'connection', 'Cloud sync turned off');
  }
  return cloudSyncView();
}

/** The copies in the cloud, newest first. */
export async function listCloudBackups() {
  const r = await call(connection(), 'GET');
  if (!Array.isArray(r?.backups)) throw new HttpError(424, REPUBLISH);
  return r.backups.slice(0, 50).map(cleanDetails).filter(Boolean).sort((a, b) => (b.uploaded_at ?? '').localeCompare(a.uploaded_at ?? ''));
}

/** Deletes every copy in the cloud. With sync still on, the next hourly check uploads a new one. */
export async function deleteCloudBackups() {
  const r = await call(connection(), 'DELETE');
  const n = Number.isSafeInteger(r?.deleted) ? r.deleted : null;
  const cfg = config();
  if (isOn(cfg)) record(cfg, { last_hash: null, last_backup_id: null, last_upload_at: null });
  addEvent(null, 'connection', n == null ? 'Deleted the cloud backups' : `Deleted ${n} cloud backup${n === 1 ? '' : 's'}`);
  return { deleted: n };
}

/** A connection kept through a restore, with its key (restoreBackup puts it back). */
function kept(row) {
  try {
    return { adapter: row.adapter, name: row.name, secret: decrypt(row.secret_enc, row.id), secret_hint: row.secret_hint, enabled: row.enabled, budget_usd: row.budget_usd };
  } catch {
    return null;
  }
}

/** Restoring a backup file keeps the Cloud Runner connection while cloud sync is on, so sync keeps working. */
export function keepThroughRestore() {
  const row = isOn() ? runnerRow() : null;
  return row ? [kept(row)].filter(Boolean) : [];
}

/**
 * Replaces everything here with a copy from the cloud, like restoring a backup file, keeping the Cloud Runner
 * connection. keepSyncing turns sync on (or keeps it on) with the copy's passphrase.
 */
export async function restoreFromCloud({ id, passphrase, keepSyncing = true } = {}) {
  if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(400, 'Choose a backup to restore.');
  checkPassphrase(passphrase);
  const conn = connection();
  const r = await call(conn, 'GET', `/${encodeURIComponent(id)}`);
  if (typeof r?.data !== 'string') throw new HttpError(424, REPUBLISH);
  const copy = Buffer.from(r.data, 'base64');
  if (typeof r.sha256 === 'string' && sha256(copy) !== r.sha256.toLowerCase()) throw new HttpError(424, 'That backup arrived damaged. Try again.');
  const { salt, kdf } = readHeader(copy);
  const key = await deriveKey(passphrase, salt, kdf);
  let packed;
  try {
    packed = unseal(copy, key);
  } catch {
    throw new HttpError(400, 'That passphrase doesn’t open this backup. Use the passphrase set on the computer that made it.');
  }
  let backup;
  try {
    backup = JSON.parse((await gunzip(packed, { maxOutputLength: MAX_UNPACKED })).toString('utf8'));
  } catch {
    throw new HttpError(400, 'That backup can’t be read.');
  }
  const counts = restoreBackup(backup, { keep: [kept(conn.row)].filter(Boolean) });
  if (keepSyncing) {
    const prev = config();
    setRaw(CONFIG, keyConfig(isOn(prev) ? prev.device : defaultDevice(), salt, kdf, key));
  }
  return { ...counts, from: str(r.device, 80) };
}
