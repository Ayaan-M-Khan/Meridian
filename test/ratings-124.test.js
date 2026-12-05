// Ratings since 1.24: Projects shows how you rated each project's Meridian tasks, and asks about finished ones you
// haven't rated. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings124-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { listProjects, projectRatings } = await import('../server/projects.js');
const { demoProjects } = await import('../server/demo.js');
const { rateTask } = await import('../server/ratings.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const folder = path.join(tmp, 'proj');
fs.mkdirSync(folder);
const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (status, runner, extra = {}) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
  VALUES(?, ?, 'Run', ?, ?, ?, ?, 'writing', ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, status, runner, runner === 'team' ? 'team' : null, JSON.stringify({ folder, ...extra }), now, now, now).lastInsertRowid);

const tasks = {
  good: addTask('completed', 'codex'),
  poor: addTask('completed', 'codex'),
  mixed: addTask('completed', 'team', { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' }] }),
  open: addTask('completed', 'claude-code'),
  failed: addTask('failed', 'codex'),
  running: addTask('running', 'codex'),
};
rateTask(tasks.good, { part: 'result', engine: 'codex', value: 1 });
rateTask(tasks.poor, { part: 'result', engine: 'codex', value: -1, reason: 'slow' });
rateTask(tasks.mixed, { part: 'planner', engine: 'codex', value: 1 });
rateTask(tasks.mixed, { part: 'builder', engine: 'claude-code', value: -1 });

const project = () => listProjects().projects.find((p) => p.folder === folder);
const item = (id) => project().items.find((i) => i.task_id === id);

test('a project counts how you rated its tasks', () => {
  assert.deepEqual(project().ratings, { good: 1, poor: 2, to_rate: 1 }, 'a task with any Not good counts as Not good');
});

test('each task carries your rating and what to ask about', () => {
  assert.deepEqual(item(tasks.good).rated, { up: 1, down: 0 });
  assert.deepEqual(item(tasks.mixed).rated, { up: 1, down: 1 });
  assert.equal(item(tasks.open).rated, null);
  assert.deepEqual(item(tasks.open).rate, { part: 'result', engine: 'claude-code', engine_label: 'Claude Code', current: null });
  assert.deepEqual(item(tasks.poor).rate.current, { value: -1, reason: 'slow' }, 'what you rated keeps its rating');
  assert.equal(item(tasks.failed).rate, null, 'not work that failed');
  assert.equal(item(tasks.running).rate, null, 'not before it finishes');
});

test('rating the last one leaves nothing to rate', () => {
  rateTask(tasks.open, { part: 'result', engine: 'claude-code', value: 1 });
  assert.deepEqual(project().ratings, { good: 2, poor: 2, to_rate: 0 });
});

test('the demo’s projects have the same shape', () => {
  const demo = demoProjects().projects;
  for (const p of demo) {
    assert.deepEqual(Object.keys(p.ratings).sort(), ['good', 'poor', 'to_rate']);
    assert.deepEqual(p.ratings, projectRatings(p.items));
    for (const i of p.items) assert.ok('rated' in i && 'rate' in i);
  }
  assert.equal(demo.find((p) => p.name === 'website').ratings.good, 1);
});
