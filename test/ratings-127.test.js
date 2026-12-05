// Ratings since 1.27: each automation keeps a list of the runs it started, and its card says how you rated them.
// Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings127-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { listAutomations } = await import('../server/automations.js');
const { rateTask } = await import('../server/ratings.js');
const { demoState } = await import('../server/demo.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (status = 'completed') => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, category, finished_at, created_at, updated_at)
  VALUES(?, ?, 'Run', ?, 'codex', 'writing', ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, status, now, now, now).lastInsertRowid);
const auto = Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES('A', 'Do it.', 'task', '{"every":"manual"}', 1, ?)`).run(now).lastInsertRowid);
const other = Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES('B', 'Do it.', 'task', '{"every":"manual"}', 1, ?)`).run(now).lastInsertRowid);
const run = (a, id) => db.prepare('INSERT INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(a, id);
const counts = (a) => listAutomations().find((x) => x.id === a).run_ratings;

const runs = { good: addTask(), poor: addTask(), open: addTask(), failed: addTask('failed'), running: addTask('running') };
for (const id of Object.values(runs)) run(auto, id);
run(other, addTask());
rateTask(runs.good, { part: 'result', engine: 'codex', value: 1 });
rateTask(runs.poor, { part: 'result', engine: 'codex', value: -1, reason: 'slow' });

test('an automation counts how you rated its runs', () => {
  assert.deepEqual(counts(auto), { good: 1, poor: 1, to_rate: 1 }, 'a failed or running run has nothing to rate');
  assert.deepEqual(counts(other), { good: 0, poor: 0, to_rate: 1 }, 'only its own runs');
});

test('the counts follow your ratings, and deleted runs drop out', () => {
  rateTask(runs.open, { part: 'result', engine: 'codex', value: 1 });
  assert.deepEqual(counts(auto), { good: 2, poor: 1, to_rate: 0 });
  db.prepare('DELETE FROM tasks WHERE id = ?').run(runs.poor);
  assert.deepEqual(counts(auto), { good: 2, poor: 0, to_rate: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM automation_runs WHERE task_id = ?').get(runs.poor).n, 0, 'its row goes with it');
});

test('deleting an automation forgets its runs but keeps the tasks', () => {
  db.prepare('DELETE FROM automations WHERE id = ?').run(other);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM automation_runs WHERE automation_id = ?').get(other).n, 0);
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'completed'").get().n >= 3);
});

test('the demo’s automations have the same shape', () => {
  for (const a of demoState().automations) assert.deepEqual(Object.keys(a.run_ratings).sort(), ['good', 'poor', 'to_rate']);
});
