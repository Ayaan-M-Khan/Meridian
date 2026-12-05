// Ratings since 1.23: a "finished" alert for one of your tasks carries the task and the part to rate, so Alerts can ask
// how it was. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings123-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, notify } = await import('../server/db.js');
const { notifyMine } = await import('../server/ingest.js');
const { buildState } = await import('../server/state.js');
const { rateTask } = await import('../server/ratings.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (status, runner, detail = null) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, result, error, finished_at, created_at, updated_at)
  VALUES(?, ?, 'Run', ?, ?, ?, ?, 'writing', 'Done.', ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, status, runner, runner === 'team' ? 'team' : null, detail && JSON.stringify(detail),
  status === 'failed' ? 'Broke.' : null, now, now, now).lastInsertRowid);
const alert = (id) => {
  const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  notifyMine(id, t, t.runner === 'team' ? 'AI team' : 'Task');
};
const alertsFor = (id) => buildState().notifications.filter((n) => n.task_id === id);

const tasks = {
  done: addTask('completed', 'codex'),
  team: addTask('completed', 'team', { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' }] }),
  failed: addTask('failed', 'codex'),
};
for (const id of Object.values(tasks)) alert(id);

test('a finished alert asks how the work was', () => {
  const [n] = alertsFor(tasks.done);
  assert.equal(n.kind, 'my_task_done');
  assert.deepEqual(n.rate, { part: 'result', engine: 'codex', engine_label: 'Codex', current: null });
  assert.deepEqual(alertsFor(tasks.team)[0].rate, { part: 'builder', engine: 'claude-code', engine_label: 'Claude Code', current: null }, 'an AI team’s work');
  assert.equal(alertsFor(tasks.failed)[0].rate, null, 'not work that failed');
  rateTask(tasks.done, { part: 'result', engine: 'codex', value: -1, reason: 'wrong' });
  assert.deepEqual(alertsFor(tasks.done)[0].rate.current, { value: -1, reason: 'wrong' });
});

test('the key that ties an alert to its task is not sent on', () => {
  for (const n of buildState().notifications) assert.equal('dedupe_key' in n, false);
});

test('other alerts, and ones whose task is gone, carry nothing to rate', () => {
  notify({ kind: 'budget', severity: 'warn', title: 'Budget', body: 'Close to it.', dedupe: `mine:${tasks.done}:fake` });
  const budget = buildState().notifications.find((n) => n.kind === 'budget');
  assert.equal(budget.task_id, undefined, 'only finished alerts are tied to a task');
  assert.equal(budget.rate, undefined);
  notify({ kind: 'my_task_done', severity: 'ok', title: 'Gone', body: 'x', dedupe: 'mine:999999:x' });
  const gone = buildState().notifications.find((n) => n.title === 'Gone');
  assert.equal(gone.rate, undefined);
  notify({ kind: 'my_task_done', severity: 'ok', title: 'Odd', body: 'x', dedupe: 'mine:abc:x' });
  assert.equal(buildState().notifications.find((n) => n.title === 'Odd').task_id, undefined);
});
