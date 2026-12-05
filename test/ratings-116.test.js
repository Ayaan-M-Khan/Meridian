// Ratings since 1.16: 1.15's ratings carry over, backups bring every kind of rating back (each one checked), and the
// rating routes answer only the signed-in person and check what they're sent. Runs in its own process, on a database
// as 1.15 left it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings116-'));
const file = path.join(tmp, 'acc.db');
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = file;
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

// A database as 1.15 left it: every other table as now (made by this version in another process), and 1.15's ratings
// table, which kept one rating per task and AI.
const dbModule = pathToFileURL(fileURLToPath(new URL('../server/db.js', import.meta.url))).href;
const made = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(dbModule)})`], { env: process.env, encoding: 'utf8' });
assert.equal(made.status, 0, made.stderr);
const now = new Date().toISOString();
const ids = {};
{
  const old = new DatabaseSync(file);
  old.exec('DROP TABLE ratings');
  old.exec(`CREATE TABLE ratings (
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, engine TEXT NOT NULL, category TEXT, value INTEGER NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY (task_id, engine))`);
  const integ = Number(old.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
  const addTask = (name, runner, detail, category) => Number(old.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
    VALUES(?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, runner, runner === 'team' ? 'team' : null, detail && JSON.stringify(detail), category, now, now, now).lastInsertRowid);
  ids.single = addTask('A report', 'claude-code', null, 'writing');
  ids.team = addTask('A feature', 'team', { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' },
    { key: 'review', role: 'reviewer', engine: 'codex', status: 'done', verdict: 'approve' }] }, 'code');
  ids.compare = addTask('A question', 'team', { mode: 'compare', stages: [
    { key: 'answer-codex', role: 'answerer', engine: 'codex', status: 'done' }, { key: 'answer-claude-code', role: 'answerer', engine: 'claude-code', status: 'done' },
    { key: 'answer-gemini-cli', role: 'answerer', engine: 'gemini-cli', status: 'done' }] }, 'research');
  const rate = old.prepare('INSERT INTO ratings(task_id, engine, category, value, at) VALUES(?, ?, ?, ?, ?)');
  rate.run(ids.single, 'claude-code', 'writing', 1, now);
  rate.run(ids.team, 'claude-code', 'code', -1, now);
  rate.run(ids.compare, 'codex', 'research', 1, now);
  rate.run(ids.compare, 'claude-code', 'research', -1, now);
  old.close();
}

const { db } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  // The database is a file here; Windows can't delete it while it's open.
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${srv.port}`;

/** A browser: its own cookie jar. */
function browser({ header = true } = {}) {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(header ? { 'x-acc-request': '1' } : {}), 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0];
    let json = null;
    try {
      json = JSON.parse(await res.text());
    } catch {
      json = null;
    }
    return { status: res.status, body: json };
  };
}
const ratingRows = () => db.prepare('SELECT task_id, thread_id, turn, part, engine, category, value, reason FROM ratings ORDER BY task_id, part, engine').all().map((r) => ({ ...r }));
const row = (o) => ({ task_id: null, thread_id: null, turn: null, category: null, reason: null, ...o });

test('1.15’s ratings carry over: an AI team’s was its builder’s, Ask all’s an answer’s, any other task’s its result', () => {
  assert.deepEqual(ratingRows(), [
    row({ task_id: ids.single, part: 'result', engine: 'claude-code', category: 'writing', value: 1 }),
    row({ task_id: ids.team, part: 'builder', engine: 'claude-code', category: 'code', value: -1 }),
    row({ task_id: ids.compare, part: 'answer', engine: 'claude-code', category: 'research', value: -1 }),
    row({ task_id: ids.compare, part: 'answer', engine: 'codex', category: 'research', value: 1 }),
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'ratings_115'").get().n, 0, 'the old table is gone');
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ratings'").all().map((r) => r.name);
  for (const name of ['idx_ratings_task_part', 'idx_ratings_reply', 'idx_ratings_at']) assert.ok(indexes.includes(name), name);
  assert.throws(() => db.prepare("INSERT INTO ratings(task_id, part, engine, value, at) VALUES(?, 'result', 'claude-code', 1, ?)").run(ids.single, now), /UNIQUE/,
    'one rating per part, kept by the database itself');
});

test('rating routes answer only the signed-in person, and check what they’re sent', async () => {
  const stranger = browser();
  const routes = [
    ['POST', `/api/tasks/${ids.single}/rate`, { part: 'result', engine: 'claude-code', value: 1 }],
    ['POST', '/api/assistant/threads/1/rate', { turn: 0, value: 1 }],
    ['DELETE', '/api/ratings'],
  ];
  for (const [m, u, b] of routes) assert.equal((await stranger(m, u, b)).status, 401, `${m} ${u} needs you signed in`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n, 4, 'and nothing changed');

  const me = browser();
  assert.equal((await me('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
  for (const [m, u, b] of routes) assert.equal((await browser({ header: false })(m, u, b)).status, 403, `another site can’t send ${m} ${u}`);

  // A task's parts: each AI that did one, and a reason only from the list, only with Not good.
  const view = await me('GET', `/api/tasks/${ids.team}`);
  assert.deepEqual(view.body.rateable, [{ part: 'planner', engine: 'codex' }, { part: 'builder', engine: 'claude-code' }, { part: 'reviewer', engine: 'codex' }]);
  assert.deepEqual(view.body.ratings, { 'builder:claude-code': { value: -1, reason: null } });
  const ok = await me('POST', `/api/tasks/${ids.team}/rate`, { part: 'reviewer', engine: 'codex', value: -1, reason: 'instructions' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.ratings['reviewer:codex'], { value: -1, reason: 'instructions' });
  const refused = [
    [{ part: 'reviewer', engine: 'claude-code', value: 1 }, 'not the AI that reviewed'],
    [{ part: 'check', engine: 'meridian', value: 1 }, 'not an AI'],
    [{ part: { toString: 'reviewer' }, engine: 'codex', value: 1 }, 'a part that isn’t text'],
    [{ part: 'reviewer', engine: ['codex'], value: 1 }, 'an AI that isn’t text'],
    [{ part: 'reviewer', engine: 'codex', value: 5 }, 'not Good or Not good'],
    [{ part: 'reviewer', engine: 'codex', value: -1, reason: 'rude' }, 'a reason not listed'],
    [{ part: 'reviewer', engine: 'codex', value: -1, reason: ['long'] }, 'a reason that isn’t text'],
    [{ part: 'reviewer', engine: 'codex', value: 1, reason: 'long' }, 'a reason with Good'],
  ];
  for (const [body, why] of refused) assert.equal((await me('POST', `/api/tasks/${ids.team}/rate`, body)).status, 400, why);
  assert.deepEqual((await me('GET', `/api/tasks/${ids.team}`)).body.ratings['reviewer:codex'], { value: -1, reason: 'instructions' }, 'refused ones changed nothing');
  assert.equal((await me('POST', '/api/tasks/987654/rate', { part: 'result', engine: 'codex', value: 1 })).status, 404);

  // A chat reply: which of your messages it answered. The reply itself can't run here without an AI, so the
  // conversation is written as the app keeps it.
  const th = await me('POST', '/api/assistant/threads');
  assert.equal(th.status, 201);
  db.prepare('UPDATE assistant_threads SET messages = ?, engine = ? WHERE id = ?').run(JSON.stringify([
    { role: 'user', content: 'What does HTTP 429 mean?', route: { engine: 'copilot-cli', category: 'quick' } },
    { role: 'assistant', content: [{ type: 'text', text: 'Too many requests.' }], engine: 'copilot-cli' },
  ]), 'copilot-cli', th.body.id);
  const chat = await me('POST', `/api/assistant/threads/${th.body.id}/rate`, { turn: 0, value: -1, reason: 'incomplete' });
  assert.equal(chat.status, 200);
  assert.deepEqual(chat.body, { ok: true, ratings: { 0: { value: -1, reason: 'incomplete' } } });
  assert.equal((await me('POST', `/api/assistant/threads/${th.body.id}/rate`, { turn: '0', value: 1 })).status, 200, 'a turn sent as text still counts');
  for (const turn of ['0x1', '', null, -1, 1, 2.5, [0], { n: 0 }]) {
    assert.equal((await me('POST', `/api/assistant/threads/${th.body.id}/rate`, { turn, value: 1 })).status, 400, JSON.stringify(turn));
  }
  assert.equal((await me('POST', `/api/assistant/threads/${th.body.id}/rate`, { turn: 0, value: -1, reason: 'rude' })).status, 400);
  assert.equal((await me('POST', '/api/assistant/threads/99999/rate', { turn: 0, value: 1 })).status, 404);
  const tv = await me('GET', `/api/assistant/threads/${th.body.id}`);
  assert.deepEqual(tv.body.ratings, { 0: { value: 1, reason: null } });
  assert.equal(tv.body.items.find((x) => x.role === 'assistant').turn, 0);
  assert.deepEqual(ratingRows().find((r) => r.thread_id === th.body.id), row({ thread_id: th.body.id, turn: 0, part: 'reply', engine: 'copilot-cli', category: 'quick', value: 1 }));

  // Steering on and off from Settings.
  assert.equal((await me('PUT', '/api/settings', { ratings_steer: false })).status, 200);
  assert.equal((await me('GET', '/api/stats')).body.ratings.steer, false);
  assert.equal((await me('PUT', '/api/settings', { ratings_steer: true })).status, 200);
  assert.equal((await me('GET', '/api/stats')).body.ratings.steer, true);
});

test('backups keep every kind of rating, and restoring checks each one', () => {
  const th = db.prepare('SELECT id FROM assistant_threads').get().id;
  const b = JSON.parse(JSON.stringify(makeBackup()));
  assert.deepEqual(b.ratings.map((r) => r.part).sort(), ['answer', 'answer', 'builder', 'reply', 'result', 'reviewer']);
  const future = new Date(Date.now() + 365 * 86_400_000).toISOString();
  b.ratings.push(
    // As 1.15 wrote them, without a part.
    { task_id: ids.team, engine: 'claude-code', category: 'code', value: 1, at: now },
    { task_id: ids.compare, engine: 'gemini-cli', category: 'research', value: -1, at: now },
    // What the app wouldn't take: each is left out.
    { task_id: ids.single, part: 'hacker', engine: 'claude-code', value: 1, at: now },
    { task_id: ids.single, part: 'planner', engine: 'claude-code', value: 1, at: now },
    { task_id: ids.team, part: 'debugger', engine: 'gemini-cli', value: 1, at: now },
    { task_id: ids.single, part: 'result', engine: 'Claude Code; DROP TABLE ratings', value: 1, at: now },
    { task_id: 4242, part: 'result', engine: 'codex', value: 1, at: now },
    { part: 'reply', thread_id: 4242, turn: 0, engine: 'codex', value: 1, at: now },
    { part: 'reply', thread_id: th, turn: -3, engine: 'codex', value: 1, at: now },
    { task_id: ids.team, part: 'planner', engine: 'codex', value: 5, at: now },
    'not a rating',
    null,
    // Taken, with what's wrong in it dropped: a reason with Good, a reason not listed, an odd kind of work, a date from the future.
    { task_id: ids.team, part: 'planner', engine: 'codex', category: 'planning', value: 1, reason: 'long', at: future },
    { part: 'reply', thread_id: th, turn: 3, engine: 'codex', category: 'x'.repeat(50), value: -1, reason: 'boring', at: 'yesterday' },
  );
  restoreBackup(b);
  const rows = ratingRows();
  assert.deepEqual(rows.filter((r) => r.task_id === ids.team), [
    row({ task_id: ids.team, part: 'builder', engine: 'claude-code', category: 'code', value: -1 }),
    row({ task_id: ids.team, part: 'planner', engine: 'codex', category: 'planning', value: 1 }),
    row({ task_id: ids.team, part: 'reviewer', engine: 'codex', category: 'review', value: -1, reason: 'instructions' }),
  ], 'the 1.15 copy of the builder’s rating gives way to the one already there');
  assert.deepEqual(rows.filter((r) => r.task_id === ids.compare).map((r) => [r.engine, r.value]), [['claude-code', -1], ['codex', 1], ['gemini-cli', -1]]);
  assert.deepEqual(rows.filter((r) => r.thread_id === th).sort((a, b) => a.turn - b.turn), [
    row({ thread_id: th, turn: 0, part: 'reply', engine: 'copilot-cli', category: 'quick', value: 1 }),
    row({ thread_id: th, turn: 3, part: 'reply', engine: 'codex', category: 'general', value: -1 }),
  ]);
  assert.equal(rows.length, 9, 'nothing else came in');
  const latest = db.prepare('SELECT MAX(at) AS at FROM ratings').get().at;
  assert.ok(Date.parse(latest) <= Date.now(), 'no rating dated in the future');
});

test('Clear all ratings empties them, over HTTP', async () => {
  const me = browser();
  // The restore kept the account; sign in again in this browser.
  assert.equal((await me('POST', '/api/auth/login', { username: 'owner', password: 'Correct-Horse-Battery-42' })).status, 200);
  const r = await me('DELETE', '/api/ratings');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, cleared: 9 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n, 0);
  assert.deepEqual((await me('DELETE', '/api/ratings')).body, { ok: true, cleared: 0 });
});
