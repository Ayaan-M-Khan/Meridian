// 1.32: an automation turned off after 3 failed runs in a row, its run record, renaming and removing tags,
// tags in search and on Statistics, and each tool's sync record. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-batch132-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getSettings, notify } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { tagStats } = await import('../server/review.js');
const { searchEverything } = await import('../server/search.js');
const { listAutomations, FAIL_LIMIT } = await import('../server/automations.js');
const { syncIntegration } = await import('../server/sync.js');
const { notifyMine } = await import('../server/ingest.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${srv.port}`;
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};

const now = new Date();
const iso = (daysAgo) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(iso(0)).lastInsertRowid);
const addTask = (status, name = 'Run', tags = null, mins = 5) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, result, tags, started_at, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, ?, 'codex', 'Done.', ?, ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, status, tags ? JSON.stringify(tags) : null,
  new Date(now.getTime() - mins * 60_000).toISOString(), iso(0), iso(0), iso(0)).lastInsertRowid);

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});

test('a repeating automation is turned off after 3 failed runs in a row, with an alert; a manual one is not', async () => {
  const mk = (name, every) => Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, next_run_at, created_at) VALUES(?, 'Go', 'task', ?, 1, ?, ?)`)
    .run(name, JSON.stringify(every === 'manual' ? { every } : { every, at: '09:00' }), every === 'manual' ? null : iso(-1), iso(0)).lastInsertRowid);
  const daily = mk('Daily', 'day');
  const manual = mk('Mine', 'manual');
  const run = (a, status) => {
    const id = addTask(status);
    db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(a, id);
    notifyMine(id, { status, name: 'Run', finished_at: iso(0), error: status === 'failed' ? 'x' : null, result: 'ok' }, 'Task');
    return id;
  };
  run(daily, 'failed');
  run(daily, 'completed'); // a success in between resets it
  for (let i = 0; i < FAIL_LIMIT - 1; i++) run(daily, 'failed');
  assert.equal(db.prepare('SELECT enabled FROM automations WHERE id = ?').get(daily).enabled, 1, 'only 2 in a row so far');
  run(daily, 'failed');
  const a = db.prepare('SELECT enabled, next_run_at, last_error FROM automations WHERE id = ?').get(daily);
  assert.equal(a.enabled, 0);
  assert.equal(a.next_run_at, null);
  assert.match(a.last_error, /3 failed runs in a row/);
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE title = 'Automation turned off: Daily'").get());
  for (let i = 0; i < FAIL_LIMIT; i++) run(manual, 'failed');
  assert.equal(db.prepare('SELECT enabled FROM automations WHERE id = ?').get(manual).enabled, 1, 'one you run yourself stays');
  // Turning it back on clears the note.
  assert.equal((await call('PATCH', `/api/automations/${daily}`, { enabled: true })).status, 200);
  assert.equal(db.prepare('SELECT last_error FROM automations WHERE id = ?').get(daily).last_error, null);
  // Its run record: 1 of the last 5 finished runs completed, in about 5 minutes.
  const rec = listAutomations().find((x) => x.id === daily).run_record;
  assert.deepEqual({ completed: rec.completed, of: rec.of }, { completed: 1, of: 5 });
  assert.ok(Math.abs(rec.typical_ms - 5 * 60_000) < 2000, String(rec.typical_ms));
  assert.equal(listAutomations().find((x) => x.name === 'Mine').run_record.completed, 0);
});

test('tags: renamed and removed on every task, merged without duplicates, refused when bad; in search and on Statistics', async () => {
  const a = addTask('completed', 'One', ['Client A', 'urgent']);
  const b = addTask('failed', 'Two', ['client a', 'Client B']);
  const c = addTask('completed', 'Three', ['Client B']);
  assert.equal((await call('POST', '/api/tags/rename', { from: 'client a', to: '<bad>' })).status, 400);
  assert.equal((await call('POST', '/api/tags/rename', { from: 'nobody has this', to: 'x' })).status, 404);
  assert.equal((await call('POST', '/api/tags/rename', { from: 42, to: 'x' })).status, 400);
  const r = await call('POST', '/api/tags/rename', { from: 'Client A', to: 'Client B' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.changed, 2);
  const tagsOf = (id) => buildState().tasks.find((t) => t.id === id).tags;
  assert.deepEqual(tagsOf(a), ['Client B', 'urgent']);
  assert.deepEqual(tagsOf(b), ['Client B'], 'merged, not doubled');
  const st = tagStats();
  assert.deepEqual(st[0], { tag: 'Client B', tasks: 3, completed: 2, failed: 1, last_at: st[0].last_at });
  const hit = searchEverything('urgent').results.find((x) => x.id === a);
  assert.equal(hit?.where, 'Tag');
  const rm = await call('POST', '/api/tags/rename', { from: 'client b', to: null });
  assert.equal(rm.json.changed, 3);
  assert.deepEqual(tagsOf(c), []);
  assert.equal(db.prepare('SELECT tags FROM tasks WHERE id = ?').get(c).tags, null);
  assert.deepEqual(tagsOf(a), ['urgent']);
});

test('each tool keeps its last 20 syncs, and its card shows how they went', async () => {
  // An API tool whose key can't be read: each sync fails before it goes online.
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, secret_enc, created_at) VALUES('openai', 'OpenAI API', 'ok', 'not-a-key', ?)").run(iso(0)).lastInsertRowid);
  for (let i = 0; i < 22; i++) {
    const r = await syncIntegration(id);
    assert.equal(r.ok, false);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sync_log WHERE integration_id = ?').get(id).n, 20);
  const rec = buildState().tools.find((t) => t.id === id).sync_record;
  assert.equal(rec.ok, 0);
  assert.equal(rec.of, 20);
  assert.ok(rec.last_fail_at);
  assert.equal(buildState().tools.find((t) => t.id === integ).sync_record, null, 'a tool with nothing to sync has no record');
  await call('DELETE', `/api/integrations/${id}`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sync_log WHERE integration_id = ?').get(id).n, 0, 'removed with the tool');
});
