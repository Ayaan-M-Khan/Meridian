// Ratings since 1.25: each task's rating in Tasks carries the reasons you gave for a Not good, for the Rated Not good
// filter. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings125-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { rateTask, isRateReason } = await import('../server/ratings.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (runner, detail = null) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
  VALUES(?, ?, 'Run', 'completed', ?, ?, ?, 'writing', ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, runner, runner === 'team' ? 'team' : null, detail && JSON.stringify(detail), now, now, now).lastInsertRowid);
const team = { mode: 'team', stages: [
  { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' },
  { key: 'review', role: 'reviewer', engine: 'codex', status: 'done' }] };

const ids = { good: addTask('codex'), slow: addTask('codex'), bare: addTask('codex'), team: addTask('team', team) };
rateTask(ids.good, { part: 'result', engine: 'codex', value: 1 });
rateTask(ids.slow, { part: 'result', engine: 'codex', value: -1, reason: 'slow' });
rateTask(ids.bare, { part: 'result', engine: 'codex', value: -1 });
rateTask(ids.team, { part: 'planner', engine: 'codex', value: -1, reason: 'incomplete' });
rateTask(ids.team, { part: 'builder', engine: 'claude-code', value: -1, reason: 'wrong' });
rateTask(ids.team, { part: 'reviewer', engine: 'codex', value: 1 });
const rated = (id) => buildState().tasks.find((t) => t.id === id).rated;

test('a Not good carries what was wrong', () => {
  assert.deepEqual(rated(ids.good), { up: 1, down: 0 }, 'nothing extra on a Good');
  assert.deepEqual(rated(ids.slow), { up: 0, down: 1, why: ['slow'] });
  assert.deepEqual(rated(ids.bare), { up: 0, down: 1 }, 'no reason given, none sent');
  const t = rated(ids.team);
  assert.equal(t.up, 1);
  assert.equal(t.down, 2);
  assert.deepEqual([...t.why].sort(), ['incomplete', 'wrong'], 'each part’s reason, once');
});

test('only the listed reasons are sent', () => {
  // Written straight into the database, past the checked route: still never shown.
  db.prepare('UPDATE ratings SET reason = ? WHERE task_id = ?').run('<img src=x onerror=alert(1)>', ids.slow);
  assert.deepEqual(rated(ids.slow), { up: 0, down: 1 });
  assert.equal(isRateReason('slow'), true);
  assert.equal(isRateReason('toString'), false, 'not a property every object has');
  assert.equal(isRateReason(null), false);
});

test('a reason on a Good is not counted as what was wrong', () => {
  db.prepare("UPDATE ratings SET reason = 'long' WHERE task_id = ? AND value > 0").run(ids.good);
  assert.deepEqual(rated(ids.good), { up: 1, down: 0 });
});
