// 1.31: tags on tasks, reminders, the Monday digest, the early ceiling alert, automation chains (no loops), and
// restoring tags from a backup. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-batch131-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getSettings, notify } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { evaluateAlerts } = await import('../server/alerts.js');
const { activityDays } = await import('../server/review.js');
const { searchEverything } = await import('../server/search.js');
const { listAutomations, runDueAutomations } = await import('../server/automations.js');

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

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});
const { sendDueReminders, weeklyDigest } = await import('../server/reminders.js');
const { notifyMine } = await import('../server/ingest.js');
const { cleanTags } = await import('../server/util.js');
const { READ_TOOLS } = await import('../server/assistant-tools.js');


test('tags: cleaned, limited, shown on the task, never in what the assistant reads', async () => {
  const id = addTask('completed', 'codex', 0, 'Tagged work');
  assert.deepEqual(cleanTags(['  Web  site ', 'web site', 'q4-launch', 'ünïcode_ok']), ['Web site', 'q4-launch', 'ünïcode_ok']);
  for (const bad of [['<script>'], [''], ['-starts-with-dash'], ['x'.repeat(25)], [42], 'web', ['a', 'b', 'c', 'd', 'e', 'f']]) {
    assert.equal((await call('PUT', `/api/tasks/${id}/tags`, { tags: bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('PUT', '/api/tasks/abc/tags', { tags: [] })).status, 400);
  assert.equal((await call('PUT', '/api/tasks/999999/tags', { tags: ['x'] })).status, 404);
  const r = await call('PUT', `/api/tasks/${id}/tags`, { tags: ['Client A', 'urgent'] });
  assert.deepEqual(r.json.tags, ['Client A', 'urgent']);
  assert.deepEqual(buildState().tasks.find((t) => t.id === id).tags, ['Client A', 'urgent']);
  const read = READ_TOOLS.find((t) => t.name === 'list_tasks') ?? READ_TOOLS[0];
  const out = JSON.stringify(await read.run({}, buildState()));
  assert.doesNotMatch(out, /Client A/);
  await call('PUT', `/api/tasks/${id}/tags`, { tags: [] });
  assert.deepEqual(buildState().tasks.find((t) => t.id === id).tags, []);
  // A broken value in the database reads as no tags.
  db.prepare('UPDATE tasks SET tags = ? WHERE id = ?').run('{not json', id);
  assert.deepEqual(buildState().tasks.find((t) => t.id === id).tags, []);
});

test('reminders: validated, sent once when due with a link to the task, then cleared', async () => {
  const id = addTask('running', 'codex', 0, 'Long build');
  for (const at of ['soon', iso(1), new Date(Date.now() + 400 * 86_400_000).toISOString(), 12345]) {
    assert.equal((await call('PUT', `/api/tasks/${id}/remind`, { at })).status, 400, String(at));
  }
  const at = new Date(Date.now() + 3600_000).toISOString();
  assert.equal((await call('PUT', `/api/tasks/${id}/remind`, { at })).json.remind_at, at);
  assert.equal(sendDueReminders(), 0);
  assert.equal(sendDueReminders(new Date(Date.now() + 2 * 3600_000)), 1);
  const n = buildState().notifications.find((x) => x.kind === 'reminder');
  assert.equal(n?.task_id, id);
  assert.match(n.title, /Long build/);
  assert.equal(db.prepare('SELECT remind_at FROM tasks WHERE id = ?').get(id).remind_at, null);
  assert.equal(sendDueReminders(new Date(Date.now() + 3 * 3600_000)), 0);
  await call('PUT', `/api/tasks/${id}/remind`, { at });
  assert.equal((await call('PUT', `/api/tasks/${id}/remind`, { at: null })).json.remind_at, null);
});

test('Monday digest: Mondays from 8 am, once, figures only, quiet weeks skipped, can be turned off', async () => {
  const monday = new Date(now);
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
  monday.setHours(9, 0, 0, 0);
  const early = new Date(monday);
  early.setHours(7);
  const tuesday = new Date(monday.getTime() + 86_400_000);
  // Work finished in the week before that Monday.
  const t = addTask('completed', 'codex', 0, 'Secret project name');
  db.prepare('UPDATE tasks SET finished_at = ? WHERE id = ?').run(new Date(monday.getTime() - 2 * 86_400_000).toISOString(), t);
  assert.equal(weeklyDigest(early), false);
  assert.equal(weeklyDigest(tuesday), false);
  assert.equal(weeklyDigest(monday), true);
  assert.equal(weeklyDigest(new Date(monday.getTime() + 3600_000)), false, 'once that day');
  const n = db.prepare("SELECT title, body FROM notifications WHERE kind = 'digest'").get();
  assert.match(n.body, /finished/);
  assert.doesNotMatch(n.body, /Secret project/);
  await call('PUT', '/api/settings', { notify: { digest: false } });
  assert.equal(weeklyDigest(new Date(monday.getTime() + 7 * 86_400_000)), false);
  await call('PUT', '/api/settings', { notify: { digest: true } });
});

test('early ceiling alert: from the 5th, only when the pace passes the ceiling this month, once', async () => {
  const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('openai', 'Pacey', 'tracked', ?)").run(iso(0)).lastInsertRowid);
  const at = (d) => new Date(Date.UTC(2031, 0, d, 12));
  db.prepare("INSERT INTO usage_daily(integration_id, day, model, source, cost_usd) VALUES(?, '2031-01-02', '', 'manual', 20)").run(tool);
  await call('PUT', '/api/settings', { monthly_ceiling_usd: 100, usage_warn_pct: 90 });
  evaluateAlerts(at(4));
  assert.ok(!db.prepare("SELECT 1 FROM notifications WHERE dedupe_key = 'ceiling-pace:2031-01'").get(), 'not before the 5th');
  evaluateAlerts(at(10)); // $20 in 10 days: $62 by the 31st, under the ceiling
  assert.ok(!db.prepare("SELECT 1 FROM notifications WHERE dedupe_key = 'ceiling-pace:2031-01'").get());
  db.prepare("UPDATE usage_daily SET cost_usd = 50 WHERE integration_id = ?").run(tool);
  evaluateAlerts(at(10)); // $5 a day: passes $100 on the 20th
  const n = db.prepare("SELECT title FROM notifications WHERE dedupe_key = 'ceiling-pace:2031-01'").get();
  assert.match(n?.title ?? '', /Jan 20/);
  await call('PUT', '/api/settings', { monthly_ceiling_usd: 0 });
});

test('chains: set, refused for itself, loops and long chains, cleared on delete, run when a run completes', async () => {
  const mk = (name) => Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES(?, 'Go', 'task', '{"every":"manual"}', 1, ?)`).run(name, iso(0)).lastInsertRowid);
  const [a, b, c] = [mk('A'), mk('B'), mk('C')];
  assert.equal((await call('PATCH', `/api/automations/${a}`, { then_id: a })).status, 400);
  assert.equal((await call('PATCH', `/api/automations/${a}`, { then_id: 'b' })).status, 400);
  assert.equal((await call('PATCH', `/api/automations/${a}`, { then_id: 987654 })).status, 404);
  assert.equal((await call('PATCH', `/api/automations/${a}`, { then_id: b })).status, 200);
  assert.equal((await call('PATCH', `/api/automations/${b}`, { then_id: c })).status, 200);
  const loop = await call('PATCH', `/api/automations/${c}`, { then_id: a });
  assert.equal(loop.status, 400);
  assert.match(loop.json.error, /loop/);
  // Five long is the most.
  const [d, e, f] = [mk('D'), mk('E'), mk('F')];
  await call('PATCH', `/api/automations/${c}`, { then_id: d });
  await call('PATCH', `/api/automations/${d}`, { then_id: e });
  assert.equal((await call('PATCH', `/api/automations/${e}`, { then_id: f })).status, 400);
  assert.deepEqual(listAutomations().find((x) => x.id === a).then, { id: b, name: 'B' });
  // A completed run of A starts B (here B can't start, no AI is set up, which is noted on B).
  const run = addTask('completed', 'codex', 0, 'A run');
  db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(a, run);
  notifyMine(run, { status: 'completed', name: 'A run', finished_at: iso(0), result: 'ok' }, 'Task');
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(db.prepare('SELECT last_run_at FROM automations WHERE id = ?').get(b).last_run_at, 'B was started');
  // A failed run starts nothing.
  const failed = addTask('failed', 'codex', 0, 'A run 2');
  db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(a, failed);
  db.prepare('UPDATE automations SET last_run_at = NULL WHERE id = ?').run(b);
  notifyMine(failed, { status: 'failed', name: 'A run 2', finished_at: iso(0), error: 'x' }, 'Task');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(db.prepare('SELECT last_run_at FROM automations WHERE id = ?').get(b).last_run_at, null);
  // Deleting B ends A's chain there.
  await call('DELETE', `/api/automations/${b}`);
  assert.equal(listAutomations().find((x) => x.id === a).then, null);
  await call('PATCH', `/api/automations/${a}`, { then_id: null });
});

test('restore keeps clean tags and drops reminders', async () => {
  const id = addTask('completed', 'codex', 0, 'Backed up');
  db.prepare('UPDATE tasks SET tags = ?, remind_at = ? WHERE id = ?').run(JSON.stringify(['keep me']), iso(-1), id);
  const backup = (await call('POST', '/api/backup', { password: 'Correct-Horse-Battery-42' })).json;
  assert.ok(backup, 'backup made');
  const t = backup.tasks.find((x) => x.id === id);
  t.tags = JSON.stringify(['ok', '<bad>']);
  const r = await call('POST', '/api/restore', { password: 'Correct-Horse-Battery-42', backup });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const back = db.prepare('SELECT tags, remind_at FROM tasks WHERE id = ?').get(id);
  assert.equal(back.tags, null, 'a list with anything bad in it is dropped whole');
  assert.equal(back.remind_at, null);
});

test('restore keeps "then run" links, pointed at the restored automations, and drops one that would loop', async () => {
  const backup = (await call('POST', '/api/backup', { password: 'Correct-Horse-Battery-42' })).json;
  const byName = (list, n) => list.find((x) => x.name === n);
  const [c, d, e] = ['C', 'D', 'E'].map((n) => byName(backup.automations, n));
  assert.equal(c.then_id, d.id, 'the backup has the link');
  // Shift every id so the restored ones can't match by luck, and add a link that would make a loop.
  for (const a of backup.automations) {
    a.id += 1000;
    if (a.then_id) a.then_id += 1000;
  }
  e.then_id = c.id;
  const r = await call('POST', '/api/restore', { password: 'Correct-Horse-Battery-42', backup });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const list = listAutomations();
  assert.equal(byName(list, 'C').then?.name, 'D');
  assert.equal(byName(list, 'D').then?.name, 'E');
  assert.equal(byName(list, 'E').then, null, 'the loop is left off');
});
