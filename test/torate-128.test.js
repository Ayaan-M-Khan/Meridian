// Tasks → To rate since 1.28: each finished task waiting for a rating carries the part to rate and who did it, so the
// list can ask right there. Rated, failed and unrateable tasks carry nothing. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-torate128-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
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
const view = (id) => buildState().tasks.find((t) => t.id === id);

const tasks = {
  done: addTask('completed', 'codex'),
  team: addTask('completed', 'team', { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' }] }),
  failed: addTask('failed', 'codex'),
  running: addTask('running', 'codex'),
};

test('finished work waiting for a rating says what to rate', () => {
  const d = view(tasks.done);
  assert.equal(d.to_rate, true);
  assert.deepEqual(d.rate, { part: 'result', engine: 'codex', engine_label: 'Codex', current: null });
  assert.deepEqual(view(tasks.team).rate, { part: 'builder', engine: 'claude-code', engine_label: 'Claude Code', current: null }, 'an AI team’s work');
});

test('failed, running and rated work carries nothing to rate', () => {
  assert.equal(view(tasks.failed).rate, undefined);
  assert.equal(view(tasks.running).rate, undefined);
  rateTask(tasks.done, { part: 'result', engine: 'codex', value: 1 });
  const d = view(tasks.done);
  assert.equal(d.to_rate, false);
  assert.equal(d.rate, undefined);
});
