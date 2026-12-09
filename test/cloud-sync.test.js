// Cloud sync against a stand-in for the Cloud Runner's backup storage, which checks requests the way the real one does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-cloud-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getRaw } = await import('../server/db.js');
const { encrypt, decrypt } = await import('../server/crypto.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const cs = await import('../server/cloud-sync.js');

const KEY = `mcr_${'a'.repeat(43)}`;
const OTHER_KEY = `mcr_${'b'.repeat(43)}`;
const PASS = 'a passphrase for the tests';
const now = () => new Date().toISOString();

// The stand-in keeps copies like the runner: checked against their sha256, newest five, per access key's owner.
const store = [];
const keys = new Set([KEY, OTHER_KEY]);
const seen = [];
let mode = 'ok'; // 'old': a runner published before it stored backups, which answers with its web page
let uploads = 0;
const srv = http.createServer(async (req, res) => {
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  let raw = '';
  for await (const chunk of req) raw += chunk;
  seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw });
  const authed = keys.has(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
  if (req.url === '/api/meridian/feed') return authed ? send(200, { app: { name: 'Stand-in runner' }, tasks: [], usage: [] }) : send(401, { error: 'Invalid or revoked access key.' });
  if (!req.url.startsWith('/api/meridian/backups')) return send(404, { error: 'API route not found.' });
  if (mode === 'old') return req.method === 'GET' ? send(200, '<!doctype html><title>Runner</title>', 'text/html') : send(404, { error: 'API route not found.' });
  if (!authed) return send(401, { error: 'Invalid or revoked access key.' });
  const id = req.url.split('/')[4];
  if (req.method === 'PUT' && !id) {
    const b = JSON.parse(raw);
    const bytes = Buffer.from(b.data, 'base64');
    if (b.format !== 'meridian-backup' || b.version !== 1 || crypto.createHash('sha256').update(bytes).digest('hex') !== b.sha256) return send(400, { error: 'Bad backup.' });
    const meta = { id: crypto.randomBytes(8).toString('hex'), device: b.device, app_version: b.app_version, created_at: b.created_at, uploaded_at: new Date(Date.now() + ++uploads).toISOString(), size: bytes.length, sha256: b.sha256 };
    store.unshift({ ...meta, data: b.data });
    store.splice(5);
    return send(201, meta);
  }
  if (req.method === 'GET' && !id) return send(200, { backups: store.map(({ data, ...m }) => m) });
  if (req.method === 'GET') {
    const b = store.find((x) => x.id === id);
    return b ? send(200, b) : send(404, { error: 'Backup not found.' });
  }
  if (req.method === 'DELETE' && !id) {
    const n = store.length;
    store.length = 0;
    return send(200, { deleted: n });
  }
  send(404, { error: 'API route not found.' });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const connection = (key = KEY) => `${base}/api/meridian/feed ${key}`;
function addRunner(key = KEY) {
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('cloud-runner', 'Cloud Runner', 'ok', ?)").run(now()).lastInsertRowid);
  db.prepare('UPDATE integrations SET secret_enc = ?, secret_hint = ? WHERE id = ?').run(encrypt(connection(key), id), 'mcr_aaa…aaaa', id);
  return id;
}
const addTool = (name) => db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-code', ?, 'ok', ?)").run(name, now());
const lastPut = () => seen.findLast((r) => r.method === 'PUT');
async function openCopy(b64, passphrase = PASS) {
  const bytes = Buffer.from(b64, 'base64');
  const { salt, kdf } = cs.readHeader(bytes);
  return zlib.gunzipSync(cs.unseal(bytes, await cs.deriveKey(passphrase, salt, kdf))).toString('utf8');
}

test('a copy opens only with the key made from its passphrase, and any change is caught', async () => {
  const salt = crypto.randomBytes(16);
  const key = await cs.deriveKey('correct horse battery', salt);
  const copy = cs.seal(Buffer.from('hello'), key, salt);
  assert.equal(cs.unseal(copy, key).toString(), 'hello');
  const head = cs.readHeader(copy);
  assert.ok(head.salt.equals(salt));
  assert.deepEqual(head.kdf, cs.KDF);
  assert.throws(() => cs.unseal(copy, crypto.randomBytes(32)), 'a wrong key');
  const changed = Buffer.from(copy);
  changed[changed.length - 1] ^= 1;
  assert.throws(() => cs.unseal(changed, key), 'a changed byte');
  const settings = Buffer.from(copy);
  settings[4] = 16; // claims other scrypt settings: they're bound in, so it fails
  assert.throws(() => cs.unseal(settings, key));
  assert.throws(() => cs.readHeader(Buffer.from('nope')), /isn’t a Meridian cloud backup/);
  settings[4] = 30;
  assert.throws(() => cs.readHeader(settings), /can’t read that backup/, 'settings that would take too much memory are refused');
});

test('turning it on needs a Cloud Runner connection and a long enough passphrase', async () => {
  assert.equal(cs.cloudSyncView().connection, null);
  await assert.rejects(cs.enableCloudSync({ passphrase: PASS }), /Connect your Cloud Runner first/);
  addRunner();
  await assert.rejects(cs.enableCloudSync({ passphrase: 'too short' }), /at least 10 characters/);
  await assert.rejects(cs.enableCloudSync({ passphrase: PASS, device: 'x'.repeat(81) }), /80 characters/);
  assert.equal(cs.cloudSyncView().enabled, false);
  assert.equal(store.length, 0);
});

test('turning it on uploads a first copy the runner can’t read, which never holds keys or the passphrase', async () => {
  addTool('Design notes tool');
  const v = await cs.enableCloudSync({ passphrase: PASS, device: '  Work laptop ' });
  assert.equal(v.enabled, true);
  assert.equal(v.last_error, null);
  assert.ok(v.last_upload_at);
  assert.equal(v.device, 'Work laptop');
  assert.equal(store.length, 1);
  const put = lastPut();
  assert.equal(put.url, '/api/meridian/backups', 'next to the feed');
  assert.equal(put.auth, `Bearer ${KEY}`, 'with the connection’s access key');
  const body = JSON.parse(put.body);
  assert.deepEqual(Object.keys(body).sort(), ['app_version', 'created_at', 'data', 'device', 'format', 'sha256', 'version']);
  assert.ok(!Buffer.from(body.data, 'base64').includes('Design notes tool'), 'the runner only gets encrypted data');
  assert.ok(!put.body.includes('Design notes'));
  const json = await openCopy(body.data);
  assert.match(json, /Design notes tool/, 'with the passphrase, it’s the backup');
  assert.ok(!json.includes('mcr_'), 'access keys never go into a copy');
  const kept = JSON.stringify(getRaw('cloud_sync'));
  assert.ok(!kept.includes(PASS), 'the passphrase isn’t stored');
  assert.ok(!kept.includes(KEY));
});

test('once an hour, a new copy goes up only when something changed', async () => {
  const t0 = Date.now();
  assert.equal(cs.maybeCloudSync(t0), null, 'just uploaded, so not due');
  const r1 = await cs.maybeCloudSync(t0 + 61 * 60_000);
  assert.equal(r1.uploaded, false, 'nothing changed');
  assert.equal(store.length, 1);
  db.prepare("INSERT INTO notifications(kind, severity, title, body, created_at) VALUES('update', 'info', 'Something new', 'b', ?)").run(now());
  assert.equal(cs.maybeCloudSync(t0 + 90 * 60_000), null, 'already checked this hour');
  const r2 = await cs.maybeCloudSync(t0 + 122 * 60_000);
  assert.equal(r2.uploaded, true);
  assert.equal(store.length, 2);
  await cs.backUpNow({ force: true });
  assert.equal(store.length, 3, 'Back up now uploads even when nothing changed');
});

test('problems say what to do, are recorded on the card, and raise one alert a day', async () => {
  mode = 'old';
  await assert.rejects(cs.backUpNow({ force: true }), /doesn’t store backups yet/);
  await assert.rejects(cs.listCloudBackups(), /doesn’t store backups yet/, 'an older runner answers with its web page');
  assert.match(cs.cloudSyncView().last_error, /publish its newest version/);
  mode = 'ok';
  keys.delete(KEY);
  await assert.rejects(cs.backUpNow({ force: true }), (err) => /refused the access key/.test(err.message) && !err.message.includes('mcr_'));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Cloud sync couldn’t back up'").get().n, 1);
  keys.add(KEY);
  await cs.backUpNow({ force: true });
  assert.equal(cs.cloudSyncView().last_error, null, 'cleared once it works again');
  assert.ok(db.prepare("SELECT 1 FROM events WHERE message = 'Cloud sync is backing up again'").get());
});

test('another computer lists the copies and restores one with the passphrase, keeping its own runner connection', async () => {
  const list = await cs.listCloudBackups();
  assert.equal(list.length, 4);
  assert.ok(list[0].uploaded_at > list[1].uploaded_at, 'newest first');
  assert.equal(list[0].device, 'Work laptop');
  assert.ok(!('data' in list[0]));
  const newest = list[0];

  // "Another computer": its own data, its own connection to the same runner (another key), sync not on yet.
  cs.disableCloudSync();
  db.prepare('DELETE FROM integrations').run();
  addRunner(OTHER_KEY);
  addTool('Only on the new computer');

  await assert.rejects(cs.restoreFromCloud({ id: newest.id, passphrase: 'not the right passphrase' }), /doesn’t open this backup/);
  await assert.rejects(cs.restoreFromCloud({ id: '../../feed', passphrase: PASS }), /Choose a backup/);
  await assert.rejects(cs.restoreFromCloud({ id: 'gone0000', passphrase: PASS }), /no longer in the cloud/);
  assert.ok(db.prepare("SELECT 1 FROM integrations WHERE name = 'Only on the new computer'").get(), 'failed tries change nothing');

  const r = await cs.restoreFromCloud({ id: newest.id, passphrase: PASS });
  assert.equal(r.from, 'Work laptop');
  const names = db.prepare('SELECT name FROM integrations').all().map((x) => x.name);
  assert.ok(names.includes('Design notes tool'));
  assert.ok(!names.includes('Only on the new computer'));
  const runners = db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner'").all();
  assert.equal(runners.length, 1, 'one Cloud Runner connection');
  assert.equal(decrypt(runners[0].secret_enc, runners[0].id), connection(OTHER_KEY), 'with this computer’s key, encrypted for the row it’s in now');
  assert.equal(runners[0].status, 'pending');

  // Sync is on here now with the same passphrase, so this computer's copies open with it too.
  assert.equal(cs.cloudSyncView().enabled, true);
  await cs.backUpNow({ force: true });
  assert.equal(lastPut().auth, `Bearer ${OTHER_KEY}`);
  assert.match(await openCopy(store[0].data), /Design notes tool/);
});

test('restoring a backup file keeps the Cloud Runner connection while cloud sync is on', () => {
  const file = JSON.parse(JSON.stringify(makeBackup('test')));
  restoreBackup(file, { keep: cs.keepThroughRestore() });
  let row = db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner'").get();
  assert.equal(decrypt(row.secret_enc, row.id), connection(OTHER_KEY));
  cs.disableCloudSync();
  assert.deepEqual(cs.keepThroughRestore(), []);
  restoreBackup(file, { keep: cs.keepThroughRestore() });
  row = db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner'").get();
  assert.equal(row.secret_enc, null, 'with sync off, a file restore works as before: keys are added again');
});

test('a restore adds the connection back when the copy has none', async () => {
  db.prepare('DELETE FROM integrations').run();
  addTool('No runner here');
  const runnerless = makeBackup('test');
  addRunner(KEY);
  const counts = restoreBackup(runnerless, { keep: [{ adapter: 'cloud-runner', name: 'Cloud Runner', secret: connection(KEY), secret_hint: 'mcr_aaa…aaaa', enabled: 1 }] });
  assert.equal(counts.tools, 2);
  const row = db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner'").get();
  assert.equal(decrypt(row.secret_enc, row.id), connection(KEY));
});

test('deleting the copies in the cloud, and turning sync off', async () => {
  await cs.enableCloudSync({ passphrase: PASS });
  assert.ok(store.length > 0);
  const n = store.length;
  const r = await cs.deleteCloudBackups();
  assert.equal(r.deleted, n);
  assert.equal(store.length, 0);
  assert.equal(getRaw('cloud_sync').last_hash, null, 'with sync on, the next check uploads a new copy');
  assert.equal(cs.cloudSyncView().last_upload_at, null, 'and the card no longer says a copy is up there');
  const off = cs.disableCloudSync();
  assert.equal(off.enabled, false);
  assert.equal(getRaw('cloud_sync'), undefined, 'the key is forgotten');
  assert.equal(cs.maybeCloudSync(Date.now() + 10 * 3600_000), null);
  await assert.rejects(cs.backUpNow({ force: true }), /Cloud sync is off/);
});

test('over HTTP: signed in, and restoring asks for your password', async (t) => {
  const { startServer } = await import('../server/app.js');
  const app = await startServer({ port: 0 });
  t.after(() => app.close());
  const url = `http://127.0.0.1:${app.port}`;
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(url + p, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  assert.equal((await call('GET', '/api/cloud-sync')).status, 401);
  assert.equal((await call('POST', '/api/auth/setup', { username: 'tester', password: 'a long test password', setupCode: app.setupCode })).status, 200);
  const on = await call('POST', '/api/cloud-sync/enable', { passphrase: PASS, device: 'Desk PC' });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.enabled, true);
  assert.equal(on.body.last_error, null);
  const list = await call('GET', '/api/cloud-sync/backups');
  assert.equal(list.body.backups.length, 1);
  const id = list.body.backups[0].id;
  assert.equal((await call('POST', '/api/cloud-sync/restore', { id, passphrase: PASS, password: 'wrong password!' })).status, 403);
  const ok = await call('POST', '/api/cloud-sync/restore', { id, passphrase: PASS, password: 'a long test password' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.cloud_sync.enabled, true);
  assert.equal((await call('POST', '/api/cloud-sync/upload')).status, 200);
  // Deleting the cloud copies asks for the password too: a session alone deletes nothing.
  assert.equal((await call('POST', '/api/cloud-sync/delete')).status, 403);
  assert.equal((await call('POST', '/api/cloud-sync/delete', { password: 'wrong password!' })).status, 403);
  assert.equal((await call('GET', '/api/cloud-sync/backups')).body.backups.length, 2, 'nothing was deleted');
  const del = await call('POST', '/api/cloud-sync/delete', { password: 'a long test password' });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(del.body.deleted, 2);
  assert.equal((await call('POST', '/api/cloud-sync/disable')).body.enabled, false);
});
