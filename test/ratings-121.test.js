// Ratings since 1.21: each task in Tasks says how you rated it, and whether finished work is still waiting for a
// rating (the To rate filter). Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings121-'));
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
const assistant = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const other = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('webhook', 'Nightly agent', 'tracked', ?)").run(now).lastInsertRowid);
const add = (integ, name, status, runner, detail = null) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, ?, ?, 'writing', ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, status, runner, runner === 'team' ? 'team' : null, detail && JSON.stringify(detail), now, now, now).lastInsertRowid);
const ids = {
  done: add(assistant, 'Done', 'completed', 'claude-code'),
  rated: add(assistant, 'Rated', 'completed', 'claude-code'),
  mixed: add(assistant, 'Ask all', 'completed', 'team', { mode: 'compare', stages: [
    { key: 'answer-codex', role: 'answerer', engine: 'codex', status: 'done' }, { key: 'answer-claude-code', role: 'answerer', engine: 'claude-code', status: 'done' }] }),
  failed: add(assistant, 'Failed', 'failed', 'claude-code'),
  running: add(assistant, 'Running', 'running', 'claude-code'),
  reported: add(other, 'Reported by another tool', 'completed', null),
};

test('each task says how you rated it, and To rate holds finished work you haven’t', () => {
  rateTask(ids.rated, { part: 'result', engine: 'claude-code', value: 1 });
  rateTask(ids.mixed, { part: 'answer', engine: 'codex', value: 1 });
  rateTask(ids.mixed, { part: 'answer', engine: 'claude-code', value: -1 });
  const byId = new Map(buildState().tasks.map((t) => [t.id, t]));
  const view = (id) => ({ rated: byId.get(id).rated, to_rate: byId.get(id).to_rate });
  assert.deepEqual(view(ids.done), { rated: null, to_rate: true });
  assert.deepEqual(view(ids.rated), { rated: { up: 1, down: 0 }, to_rate: false });
  assert.deepEqual(view(ids.mixed), { rated: { up: 1, down: 1 }, to_rate: false });
  assert.deepEqual(view(ids.failed), { rated: null, to_rate: false }, 'a failed task has nothing to rate');
  assert.deepEqual(view(ids.running), { rated: null, to_rate: false });
  assert.deepEqual(view(ids.reported), { rated: undefined, to_rate: undefined }, 'another tool’s task isn’t rated here');
  // Clearing the rating puts it back in To rate.
  rateTask(ids.rated, { part: 'result', engine: 'claude-code', value: 0 });
  assert.equal(buildState().tasks.find((t) => t.id === ids.rated).to_rate, true);
});
