// Ratings since 1.22: an automation's card asks how its last finished run was, as the part and AI to rate, with your
// rating so far. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings122-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { listAutomations } = await import('../server/automations.js');
const { rateTask } = await import('../server/ratings.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (status, runner, detail = null) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
  VALUES(?, ?, 'Run', ?, ?, ?, ?, 'writing', ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, status, runner, runner === 'team' ? 'team' : null, detail && JSON.stringify(detail), now, now, now).lastInsertRowid);
const addAuto = (name, lastTask) => Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at, last_task_id, last_run_at)
  VALUES(?, 'Do it.', 'task', '{"every":"manual"}', 1, ?, ?, ?)`).run(name, now, lastTask, lastTask ? now : null).lastInsertRowid);

const tasks = {
  done: addTask('completed', 'codex'),
  team: addTask('completed', 'team', { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' }] }),
  failed: addTask('failed', 'codex'),
  running: addTask('running', 'codex'),
};
const autos = { done: addAuto('A', tasks.done), team: addAuto('B', tasks.team), failed: addAuto('C', tasks.failed), running: addAuto('D', tasks.running), never: addAuto('E', null) };
const rateOf = (id) => listAutomations().find((a) => a.id === id).last_task?.rate;

test('an automation’s last finished run can be rated on its card', () => {
  assert.deepEqual(rateOf(autos.done), { part: 'result', engine: 'codex', engine_label: 'Codex', current: null });
  assert.deepEqual(rateOf(autos.team), { part: 'builder', engine: 'claude-code', engine_label: 'Claude Code', current: null }, 'an AI team’s work');
  assert.equal(rateOf(autos.failed), null, 'not a run that failed');
  assert.equal(rateOf(autos.running), null, 'not before it finishes');
  assert.equal(rateOf(autos.never), undefined, 'nothing when it never ran');
  rateTask(tasks.done, { part: 'result', engine: 'codex', value: -1, reason: 'slow' });
  assert.deepEqual(rateOf(autos.done).current, { value: -1, reason: 'slow' });
  rateTask(tasks.team, { part: 'planner', engine: 'codex', value: 1 });
  assert.equal(rateOf(autos.team).current, null, 'rating another part leaves the work unrated');
});
