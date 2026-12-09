// 1.29: pinned tasks and your notes (validated, kept by the clean-up, cleaned on restore, never in what the assistant
// reads), quiet hours for Windows notifications, an automation's run history, and Your week on Statistics.
// Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-week129-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getSettings } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { inQuietHours, QUIET_HOURS, NOTE_MAX } = await import('../server/util.js');
const { pruneOldData } = await import('../server/privacy.js');
const { weekReview } = await import('../server/review.js');
const { rateTask } = await import('../server/ratings.js');
const { READ_TOOLS } = await import('../server/assistant-tools.js');
const { listAutomations } = await import('../server/automations.js');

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
const addTask = (status, runner, daysAgo = 0, name = 'Run') => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, result, started_at, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, 'Done.', ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, status, runner, iso(daysAgo), iso(daysAgo), iso(daysAgo), iso(daysAgo)).lastInsertRowid);
const view = (id) => buildState().tasks.find((t) => t.id === id);

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});

test('quiet hours: over midnight, within a day, off and made-up values', () => {
  const at = (h) => new Date(2026, 0, 5, h, 30);
  assert.equal(inQuietHours('22-7', at(23)), true);
  assert.equal(inQuietHours('22-7', at(3)), true);
  assert.equal(inQuietHours('22-7', at(7)), false);
  assert.equal(inQuietHours('22-7', at(12)), false);
  assert.equal(inQuietHours('off', at(23)), false);
  assert.equal(inQuietHours('0-24', at(12)), false, 'only the listed choices');
  assert.equal(inQuietHours(undefined, at(23)), false);
});

test('quiet hours are saved only from the list', async () => {
  assert.equal((await call('PUT', '/api/settings', { desktop: { quiet: '22-7' } })).status, 200);
  assert.equal(getSettings().desktop.quiet, '22-7');
  assert.equal((await call('PUT', '/api/settings', { desktop: { quiet: '1-2' } })).status, 400);
  assert.equal((await call('PUT', '/api/settings', { desktop: { quiet: 5 } })).status, 400);
  assert.equal(getSettings().desktop.quiet, '22-7');
  assert.ok(QUIET_HOURS.includes('off'));
});

test('pin and unpin, validated', async () => {
  const id = addTask('completed', 'codex');
  assert.equal(view(id).pinned, false);
  assert.equal((await call('PUT', `/api/tasks/${id}/pin`, { pinned: true })).status, 200);
  assert.equal(view(id).pinned, true);
  assert.equal((await call('PUT', `/api/tasks/${id}/pin`, { pinned: 'yes' })).status, 400);
  assert.equal((await call('PUT', '/api/tasks/abc/pin', { pinned: true })).status, 400);
  assert.equal((await call('PUT', '/api/tasks/999999/pin', { pinned: true })).status, 404);
  assert.equal((await call('PUT', `/api/tasks/${id}/pin`, { pinned: false })).status, 200);
  assert.equal(view(id).pinned, false);
});

test('notes: saved, trimmed, removed when empty, capped, and only for you', async () => {
  const id = addTask('completed', 'codex');
  const r = await call('PUT', `/api/tasks/${id}/note`, { note: '  Check the totals\r\nagain  ' });
  assert.equal(r.status, 200);
  assert.equal(view(id).note, 'Check the totals\nagain');
  assert.equal((await call('PUT', `/api/tasks/${id}/note`, { note: 'x'.repeat(NOTE_MAX + 1) })).status, 400);
  assert.equal((await call('PUT', `/api/tasks/${id}/note`, { note: { text: 'x' } })).status, 400);
  assert.equal(view(id).note, 'Check the totals\nagain');
  // What the assistant reads about tasks never includes your note.
  const list = READ_TOOLS.find((t) => t.name === 'list_tasks').run({ status: 'all' });
  assert.equal(JSON.stringify(list).includes('Check the totals'), false);
  const one = READ_TOOLS.find((t) => t.name === 'get_task').run({ task_id: id });
  assert.equal(JSON.stringify(one).includes('Check the totals'), false);
  assert.equal((await call('PUT', `/api/tasks/${id}/note`, { note: '   ' })).status, 200);
  assert.equal(view(id).note, null);
  const saved = cookie;
  cookie = '';
  assert.equal((await call('PUT', `/api/tasks/${id}/note`, { note: 'x' })).status, 401);
  assert.equal((await call('PUT', `/api/tasks/${id}/pin`, { pinned: true })).status, 401);
  cookie = saved;
});

test('the retention clean-up keeps pinned tasks', () => {
  const old = addTask('completed', 'codex', 200);
  const pinned = addTask('completed', 'codex', 200);
  db.prepare('UPDATE tasks SET pinned = 1 WHERE id = ?').run(pinned);
  pruneOldData(90, now.getTime());
  assert.equal(db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(old), undefined);
  assert.ok(db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(pinned));
});

test('a restored backup can’t bring an odd pin or an oversized note', async () => {
  const id = addTask('completed', 'codex', 1, 'Backed up');
  db.prepare('UPDATE tasks SET pinned = 1, note = ? WHERE id = ?').run('Keep this', id);
  const b = (await fetch(`${base}/api/backup`, { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: JSON.stringify({ password: 'Correct-Horse-Battery-42' }) }).then((r) => r.json()));
  const t = b.tasks.find((x) => x.id === id);
  assert.equal(t.note, 'Keep this', 'backups include your notes');
  t.note = 'y'.repeat(NOTE_MAX * 3);
  t.pinned = 7;
  const r = await call('POST', '/api/restore', { password: 'Correct-Horse-Battery-42', backup: b });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const back = db.prepare('SELECT pinned, note FROM tasks WHERE id = ?').get(id);
  assert.equal(back.pinned, null);
  assert.equal(back.note.length, NOTE_MAX);
});

test('an automation lists its runs, newest first', () => {
  const a = Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES('Digest', 'Sum up', 'task', '{"every":"day","at":"09:00"}', 1, ?)`).run(iso(0)).lastInsertRowid);
  const r1 = addTask('completed', 'codex', 2);
  const r2 = addTask('failed', 'codex', 1);
  for (const t of [r1, r2]) db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(a, t);
  assert.deepEqual(listAutomations().find((x) => x.id === a).run_ids, [r2, r1]);
});

test('Your week counts this week next to the one before', () => {
  db.prepare('DELETE FROM tasks').run();
  const done = addTask('completed', 'claude-code', 1);
  addTask('completed', 'claude-code', 2);
  addTask('failed', 'codex', 3);
  addTask('completed', 'codex', 9); // the week before
  addTask('completed', null, 1); // not run by your AIs here: a tool's own task
  rateTask(done, { part: 'result', engine: 'claude-code', value: -1, reason: 'slow' });
  const w = weekReview(now);
  assert.equal(w.completed, 2);
  assert.equal(w.failed, 1);
  assert.equal(w.previous.completed, 1);
  assert.equal(w.poor, 1);
  assert.equal(w.top_reason.reason, 'slow');
  assert.deepEqual(w.by_ai.map((a) => [a.engine, a.completed, a.failed]), [['claude-code', 2, 0], ['codex', 0, 1]]);
  assert.equal(w.tokens, null, 'no tool reported tokens: not zero');
  assert.equal(w.cost_usd, null);
});
