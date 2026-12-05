// Cloud sync in 1.17: a change goes up a couple of minutes after you make it, failures that may pass are tried again
// soon and alert only after an hour, every computer uses one passphrase, a last copy goes up when the app quits, and
// usage stats (counts only) go to the runner's Overview page.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-cloud117-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getRaw, setRaw } = await import('../server/db.js');
const { encrypt } = await import('../server/crypto.js');
const { adapters } = await import('../server/adapters/index.js');
const cs = await import('../server/cloud-sync.js');
const st = await import('../server/cloud-stats.js');

const KEY = `mcr_${'c'.repeat(43)}`;
const PASS = 'the passphrase on every computer';
const OTHER_PASS = 'a different passphrase here';
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const MIN = 60_000;

// A stand-in runner with backup storage (as in cloud-sync.test.js) and the stats route, and switches for failures.
const store = [];
const statsPuts = [];
const statsDeletes = [];
let backupsMode = 'ok'; // 'busy': 429, 'down': 503, 'slow': answers after 400 ms
let statsMode = 'ok'; // 'old': a runner published before stats (404), 'refuse': 401
let uploads = 0;
const srv = http.createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: 'Invalid or revoked access key.' });
  if (req.url === '/api/meridian/feed') return send(200, { app: { name: 'Stand-in runner' }, tasks: [], usage: [] });
  if (req.url === '/api/meridian/stats' && req.method === 'PUT') {
    if (statsMode === 'old') return send(404, { error: 'API route not found.' });
    if (statsMode === 'refuse') return send(401, { error: 'Invalid or revoked access key.' });
    statsPuts.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
    return send(200, { ok: true, updated_at: iso() });
  }
  if (req.url.startsWith('/api/meridian/stats/') && req.method === 'DELETE') {
    if (statsMode === 'old') return send(404, { error: 'API route not found.' });
    statsDeletes.push(decodeURIComponent(req.url.split('/')[4]));
    return send(200, { ok: true, deleted: true });
  }
  if (!req.url.startsWith('/api/meridian/backups')) return send(404, { error: 'API route not found.' });
  if (backupsMode === 'busy') return send(429, { error: 'Too many requests.' });
  if (backupsMode === 'down') return send(503, { error: 'Unavailable.' });
  if (backupsMode === 'slow') await new Promise((r) => setTimeout(r, 400));
  const id = req.url.split('/')[4];
  if (req.method === 'PUT' && !id) {
    const b = JSON.parse(raw);
    const meta = { id: crypto.randomBytes(8).toString('hex'), device: b.device, app_version: b.app_version, created_at: b.created_at, uploaded_at: iso(Date.now() + ++uploads), size: Buffer.from(b.data, 'base64').length, sha256: b.sha256 };
    store.unshift({ ...meta, data: b.data });
    store.splice(12);
    return send(201, meta);
  }
  if (req.method === 'GET' && !id) return send(200, { backups: store.map(({ data, ...m }) => m) });
  if (req.method === 'GET') {
    const b = store.find((x) => x.id === id);
    return b ? send(200, b) : send(404, { error: 'Backup not found.' });
  }
  send(404, { error: 'API route not found.' });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => {
  srv.close();
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* Windows can hold a file in it a moment longer; it's in the temp folder either way */
  }
});

function addRunner() {
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('cloud-runner', 'Cloud Runner', 'ok', ?)").run(iso()).lastInsertRowid);
  db.prepare('UPDATE integrations SET secret_enc = ?, secret_hint = ? WHERE id = ?').run(encrypt(`${base}/api/meridian/feed ${KEY}`, id), 'mcr_ccc…cccc', id);
  return id;
}
let n = 0;
const change = () => db.prepare("INSERT INTO notifications(kind, severity, title, body, created_at) VALUES('update', 'info', ?, 'b', ?)").run(`Change ${++n}`, iso());
const alerts = () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Cloud sync couldn’t back up'").get().n;

// The scheduler's clock in these tests: always moving forward, like the real one.
let clock = Date.now();
const at = (minutes) => (clock += minutes * MIN);

test('a change you make goes up a couple of minutes after you stop, never more often than every five minutes', async () => {
  addRunner();
  await cs.enableCloudSync({ passphrase: PASS, device: 'Desk PC' });
  assert.equal(store.length, 1);
  clock = Date.now() + MIN;
  assert.equal(cs.maybeCloudSync(clock), null, 'nothing new since the first copy');

  change();
  cs.noteChange(clock);
  assert.equal(cs.cloudSyncView().pending, true, 'the card says a change is waiting');
  assert.equal(cs.maybeCloudSync(at(1)), null, 'not until things have been quiet for two minutes');
  assert.equal(cs.maybeCloudSync(at(1)), null, 'and five minutes since the last check');
  const r = await cs.maybeCloudSync(at(4));
  assert.equal(r.uploaded, true);
  assert.equal(store.length, 2);
  assert.equal(cs.cloudSyncView().pending, false);

  // Changes every minute: it goes up ten minutes after the first one rather than waiting for a quiet moment.
  const first = at(1);
  for (let i = 0; i < 9; i++) {
    change();
    cs.noteChange(clock);
    assert.equal(cs.maybeCloudSync(at(1)), null, `still changing, minute ${i + 1}`);
  }
  const r2 = await cs.maybeCloudSync((clock = first + 10 * MIN + 1000));
  assert.equal(r2.uploaded, true);
  assert.equal(store.length, 3);

  // Without a change you made, it's the hourly check, as before.
  change();
  assert.equal(cs.maybeCloudSync(at(30)), null);
  assert.equal((await cs.maybeCloudSync(at(31))).uploaded, true);
});

test('a failure that may pass by itself is tried again after 5, 15 and 30 minutes, and alerts only after an hour', async () => {
  backupsMode = 'busy';
  change();
  cs.noteChange(clock);
  assert.equal(await cs.maybeCloudSync(at(10)), null, 'the run failed (it never rejects)');
  let v = cs.cloudSyncView();
  assert.equal(v.retrying, true);
  assert.match(v.last_error, /limiting requests/);
  assert.equal(alerts(), 0, 'no alert for a failure that may pass');
  assert.deepEqual(cs.cloudSyncBrief().error, { retrying: true, needs_you: false, signin: false, alerted: false });
  assert.ok(Date.parse(cs.cloudSyncBrief().next_at) > Date.now(), 'the status bar can say when it tries again');

  assert.equal(cs.maybeCloudSync(at(4)), null);
  await cs.maybeCloudSync(at(1)); // 5 minutes after the first failure
  assert.equal(getRaw('cloud_sync').fails, 2);
  assert.equal(cs.maybeCloudSync(at(14)), null);
  backupsMode = 'down';
  await cs.maybeCloudSync(at(1)); // 15 minutes after the second
  assert.equal(getRaw('cloud_sync').fails, 3);
  assert.match(cs.cloudSyncView().last_error, /returned an error \(503\)/);
  assert.equal(cs.maybeCloudSync(at(29)), null, 'then 30 minutes');
  assert.equal(alerts(), 0);

  // Once it has lasted an hour, it alerts (once a day).
  setRaw('cloud_sync', { ...getRaw('cloud_sync'), failing_since: iso(Date.now() - 61 * MIN) });
  await cs.maybeCloudSync(at(1));
  assert.equal(alerts(), 1);
  assert.ok(db.prepare("SELECT 1 FROM events WHERE message LIKE 'Cloud sync couldn’t back up:%'").get());

  backupsMode = 'ok';
  await cs.maybeCloudSync(at(60));
  v = cs.cloudSyncView();
  assert.equal(v.last_error, null, 'cleared once it works again');
  assert.equal(v.retrying, false);
  assert.ok(db.prepare("SELECT 1 FROM events WHERE message = 'Cloud sync is backing up again'").get());
});

test('a revoked key needs you, so it alerts at once and isn’t retried every few minutes', async () => {
  const row = cs.runnerRow();
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(`${base}/api/meridian/feed mcr_${'z'.repeat(43)}`, row.id), row.id);
  change();
  await assert.rejects(cs.backUpNow(), /refused the access key/);
  assert.equal(cs.cloudSyncBrief().error.signin, true);
  assert.equal(cs.cloudSyncBrief().error.needs_you, true);
  assert.equal(alerts(), 1, 'one alert a day: the one from before already counts today');
  cs.noteChange(clock);
  assert.equal(cs.maybeCloudSync(at(10)), null, 'a change doesn’t make it try sooner');
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(`${base}/api/meridian/feed ${KEY}`, row.id), row.id);
  await cs.backUpNow();
  assert.equal(cs.cloudSyncView().last_error, null);
});

test('every computer uses one passphrase: a different one is refused, unless you choose to start over', async () => {
  cs.disableCloudSync();
  const before = store.length;
  await assert.rejects(cs.enableCloudSync({ passphrase: OTHER_PASS, device: 'Laptop' }), (err) => err.status === 409 && err.message.startsWith(cs.MISMATCH) && /newest is from Desk PC/.test(err.message));
  assert.equal(cs.cloudSyncView().enabled, false, 'nothing turned on');
  assert.equal(store.length, before, 'nothing uploaded');

  const v = await cs.enableCloudSync({ passphrase: PASS, device: 'Laptop' });
  assert.equal(v.enabled, true, 'the same passphrase opens them, so it goes ahead');
  assert.equal(store.length, before + 1);

  cs.disableCloudSync();
  const fresh = await cs.enableCloudSync({ passphrase: OTHER_PASS, device: 'Laptop', newPassphrase: true });
  assert.equal(fresh.enabled, true, 'starting over with a new passphrase is your choice');
  cs.disableCloudSync();
  await assert.rejects(cs.enableCloudSync({ passphrase: PASS }), new RegExp(cs.MISMATCH), 'the newest copy now uses the new one');
  await cs.enableCloudSync({ passphrase: OTHER_PASS });
});

test('a last copy goes up when the app quits, only if something changed, without holding it up for long', async () => {
  assert.equal(await cs.backUpBeforeExit(), 'unchanged');
  change();
  assert.equal(cs.hasChanges(), true);
  const count = store.length;
  assert.equal(await cs.backUpBeforeExit(), 'uploaded');
  assert.equal(store.length, count + 1);
  assert.equal(cs.hasChanges(), false);

  backupsMode = 'slow';
  change();
  assert.equal(await cs.backUpBeforeExit({ ms: 50 }), 'timeout', 'gives up waiting after the time it has');
  await cs.backUpNow(); // the upload it started finishes on its own
  backupsMode = 'ok';
  cs.disableCloudSync();
  assert.equal(await cs.backUpBeforeExit(), 'off');
});

test('the stats summary holds counts and Meridian’s own labels, never names you chose or what you asked', () => {
  const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, status, last_sync_at, created_at) VALUES('claude-code', 'My PRIVATE tool name', 'ok', ?, ?)").run(iso(), iso()).lastInsertRowid);
  const day = iso().slice(0, 10);
  db.prepare("INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, output_tokens, requests) VALUES(?, ?, 'secret-model-x', 'local', 1000, 500, 3)").run(tool, day);
  const t = iso(Date.now() - 5 * MIN);
  db.prepare("INSERT INTO tasks(integration_id, external_id, name, description, status, runner, started_at, finished_at, created_at, updated_at, detail) VALUES(?, 'a1', 'TOP SECRET TASK', 'secret description', 'completed', 'claude-code', ?, ?, ?, ?, ?)")
    .run(tool, t, iso(), t, iso(), JSON.stringify({ folder: 'C:\\Clients\\PrivateClientX' }));
  db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, kind, created_at, updated_at, detail) VALUES(?, 's1', 'private session title', 'completed', 'session', ?, ?, ?)")
    .run(tool, t, iso(), JSON.stringify({ folder: 'C:\\Clients\\PrivateClientX', tokens: 99 }));
  db.prepare("INSERT INTO routing_log(at, kind, category, engine, why, preview) VALUES(?, 'chat', 'code', 'claude-code', 'SECRET WHY', 'PRIVATE PROMPT PREVIEW')").run(iso());
  db.prepare("INSERT INTO automations(name, prompt, mode, schedule, enabled, next_run_at, created_at) VALUES('Private automation name', 'PRIVATE AUTOMATION PROMPT', 'task', '{\"every\":\"day\",\"at\":\"09:00\"}', 1, ?, ?)").run(iso(Date.now() + 3600_000), iso());

  const s = st.buildCloudStats();
  const text = JSON.stringify(s);
  for (const secret of ['PRIVATE tool', 'TOP SECRET', 'secret description', 'PrivateClientX', 'Clients', 'private session', 'SECRET WHY', 'PRIVATE PROMPT', 'Private automation', 'AUTOMATION PROMPT', 'secret-model', 'mcr_', 'Desk PC']) {
    assert.ok(!text.includes(secret), `the summary doesn’t hold “${secret}”`);
  }
  assert.deepEqual(Object.keys(s).sort(), ['asks', 'automations', 'daily', 'engines', 'notifications', 'performance', 'projects', 'share', 'sync', 'tools', 'totals', 'work']);
  const cc = s.tools.find((x) => x.name === adapters['claude-code'].name);
  assert.ok(cc, 'a connection is named by its app');
  assert.equal(cc.status, 'ok');
  assert.ok(!s.tools.some((x) => x.kind === 'builtin'));
  assert.equal(s.totals.tokens_mtd, 1500);
  assert.equal(s.share[0].name, 'Claude Code');
  assert.equal(s.daily.length, 30);
  assert.deepEqual(s.asks, [{ label: 'Coding', count: 1 }]);
  assert.deepEqual(s.projects, { active_30d: 1, sessions_30d: 1 });
  assert.equal(s.automations.enabled, 1);
  assert.ok(s.automations.next_at);
  assert.ok(s.performance.some((p) => p.runs === 1 && p.ok === 1 && p.success_pct === 100));
  assert.equal(s.sync.enabled, false);
});

test('stats go to the runner with the access key: when they change, every 20 minutes otherwise, and on as you connect', async () => {
  assert.equal(st.cloudStatsView().enabled, true, 'on by default once a runner is connected');
  const r = await st.sendStats({ force: true });
  assert.equal(r.sent, true);
  const put = statsPuts.at(-1);
  assert.equal(put.auth, `Bearer ${KEY}`);
  assert.equal(put.body.format, 'meridian-stats');
  assert.equal(put.body.version, 1);
  assert.match(put.body.device_id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(put.body.device_id, st.deviceId(), 'the same id every time');
  assert.ok(!put.body.device_id.includes(process.env.ACC_MASTER_KEY.slice(0, 8)));
  assert.equal(put.body.device, cs.defaultDevice(), 'named like the computer, with cloud sync off');
  assert.deepEqual(Object.keys(put.body).sort(), ['app_version', 'created_at', 'device', 'device_id', 'format', 'stats', 'version']);

  const sent = statsPuts.length;
  clock = Date.now() + MIN;
  assert.equal(st.maybeSendStats(at(5)), null, 'not due yet');
  assert.deepEqual(await st.maybeSendStats(at(5)), { sent: false }, 'the check found nothing new');
  assert.equal(statsPuts.length, sent);
  change(); // an unread alert more
  await st.maybeSendStats(at(10));
  assert.equal(statsPuts.length, sent + 1, 'a change goes up at the next check');
  assert.equal(statsPuts.at(-1).body.stats.notifications.unread, db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE read = 0').get().n);

  setRaw('cloud_stats', { ...getRaw('cloud_stats'), last_sent_at: iso(Date.now() - 16 * MIN) });
  await st.maybeSendStats(at(10));
  assert.equal(statsPuts.length, sent + 2, 'nothing changed, but this computer checks in');
  assert.equal(st.cloudStatsView().state, 'ok');
});

test('an older runner or a refused key is noted quietly on the card and tried again later', async () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM notifications').get().n;
  statsMode = 'old';
  await assert.rejects(st.sendStats({ force: true }), /doesn’t show usage stats yet/);
  assert.equal(st.cloudStatsView().state, 'unsupported');
  assert.equal(st.maybeSendStats(at(60)), null, 'an older runner is asked again in six hours, not every ten minutes');
  statsMode = 'refuse';
  await st.maybeSendStats(at(6 * 60));
  assert.equal(st.cloudStatsView().state, 'refused');
  assert.match(st.cloudStatsView().last_error, /Sign in to it again/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notifications').get().n, before, 'stats never raise alerts');
  statsMode = 'ok';
  st.retryStatsSoon(); // what signing in to the runner again does
  await st.maybeSendStats(at(1));
  assert.equal(st.cloudStatsView().state, 'ok');
});

test('with usage stats off, nothing is sent, whoever asks, and the runner is asked to remove what it shows', async () => {
  const off = await st.setCloudStats(false);
  assert.equal(off.removed, true);
  assert.equal(st.cloudStatsView().enabled, false);
  assert.equal(statsDeletes.at(-1), st.deviceId(), 'this computer’s stats, by its id');
  const sent = statsPuts.length;
  assert.equal(st.maybeSendStats(at(24 * 60)), null);
  assert.deepEqual(await st.sendStats({ force: true }), { sent: false });
  assert.equal(statsPuts.length, sent);
  const on = await st.setCloudStats(true);
  assert.equal(on.removed, null);
  assert.equal(st.cloudStatsView().enabled, true);
  assert.equal(statsPuts.length, sent + 1, 'turning it on sends them at once');
  statsMode = 'old';
  assert.equal((await st.setCloudStats(false)).removed, false, 'an older runner can’t remove them, so the card says where to');
  statsMode = 'ok';
  await st.setCloudStats(true);
});

test('over HTTP: the status bar’s line, the stats switch, and a change you make waiting to go up', async (t) => {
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
  assert.equal((await call('POST', '/api/auth/setup', { username: 'tester', password: 'a long test password', setupCode: app.setupCode })).status, 200);
  assert.deepEqual((await call('GET', '/api/state')).body.cloud_sync, { enabled: false });

  const mismatch = await call('POST', '/api/cloud-sync/enable', { passphrase: PASS });
  assert.equal(mismatch.status, 409, 'the newest copy uses the other passphrase');
  assert.ok(mismatch.body.error.startsWith(cs.MISMATCH));
  const on = await call('POST', '/api/cloud-sync/enable', { passphrase: PASS, device: 'Desk PC', new_passphrase: true });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.enabled, true);
  assert.equal(on.body.stats.enabled, true, 'the card gets usage stats with cloud sync');

  assert.equal((await call('PUT', '/api/settings', { assistant_web_search: false })).status, 200);
  const brief = (await call('GET', '/api/state')).body.cloud_sync;
  assert.equal(brief.enabled, true);
  assert.equal(brief.pending, true, 'a setting you changed waits to go up');
  assert.equal((await call('POST', '/api/cloud-sync/upload')).status, 200);
  assert.equal((await call('GET', '/api/state')).body.cloud_sync.pending, false);

  assert.equal((await call('POST', '/api/cloud-stats', { enabled: 'yes' })).status, 400);
  const off = await call('POST', '/api/cloud-stats', { enabled: false });
  assert.equal(off.body.stats.enabled, false);
  assert.equal(off.body.removed, true, 'the runner took this computer’s stats off its page');
  assert.equal(off.body.enabled, true, 'cloud sync stays on');
  assert.equal((await call('POST', '/api/cloud-stats', { enabled: true })).body.stats.state, 'ok');
  assert.equal(statsPuts.at(-1).body.device, 'Desk PC', 'with cloud sync on, named as you named it there');
});
