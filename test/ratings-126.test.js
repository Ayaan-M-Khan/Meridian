// Ratings since 1.26: Overview says when finished work from the last two weeks is waiting for your rating. It counts
// from the page's own data, so this checks that data: each task to rate says when it finished, and the page knows
// whether you've turned the asking off. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings126-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getRaw, setRaw } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { demoState } = await import('../server/demo.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const now = new Date();
const daysAgo = (n) => new Date(now.getTime() - n * 86_400_000).toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now.toISOString()).lastInsertRowid);
const addTask = (finished) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, category, finished_at, created_at, updated_at)
  VALUES(?, ?, 'Run', 'completed', 'codex', 'writing', ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, finished, finished, finished).lastInsertRowid);
const recent = addTask(daysAgo(2));
const old = addTask(daysAgo(30));

test('each task to rate says when it finished', () => {
  const byId = new Map(buildState().tasks.map((t) => [t.id, t]));
  assert.equal(byId.get(recent).to_rate, true);
  assert.ok(Date.parse(byId.get(recent).finished_at) > Date.now() - 14 * 86_400_000, 'recent: Overview counts it');
  assert.ok(Date.parse(byId.get(old).finished_at) < Date.now() - 14 * 86_400_000, 'older: Overview leaves it to Tasks');
});

test('the page knows whether to ask', () => {
  assert.equal(buildState().settings.ratings_ask, true);
  setRaw('settings', { ...(getRaw('settings') ?? {}), ratings_ask: false }); // as PUT /api/settings stores it
  assert.equal(buildState().settings.ratings_ask, false);
});

test('the demo has nothing waiting, so Overview stays quiet there', () => {
  assert.equal(demoState().tasks.filter((t) => t.to_rate).length, 0);
});
