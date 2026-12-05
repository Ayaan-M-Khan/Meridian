// Ratings since 1.19: the full list filters by AI and by Good / Not good, a removed rating can be put back once (with
// Undo, for a while), and Statistics lists recent finished work you haven't rated. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings119-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { waitingForRating } = await import('../server/ratings.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${srv.port}`;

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

const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(ago(0)).lastInsertRowid);
const addTask = (name, { runner = 'claude-code', status = 'completed', detail = null, category = 'writing', finished = ago(1) } = {}) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, status, runner, runner === 'team' ? 'team' : null, detail && JSON.stringify(detail), category, finished, finished, finished).lastInsertRowid);
const ids = {
  report: addTask('A report'),
  feature: addTask('A feature', { runner: 'team', category: 'code', finished: ago(2), detail: { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' }] } }),
  question: addTask('A question', { runner: 'team', category: 'research', finished: ago(3), detail: { mode: 'compare', stages: [
    { key: 'answer-codex', role: 'answerer', engine: 'codex', status: 'done' }, { key: 'merge', role: 'merger', engine: 'claude-code', status: 'done' }] } }),
  old: addTask('Last month’s', { finished: ago(20) }),
  failed: addTask('Didn’t finish', { status: 'failed' }),
  other: addTask('Another report', { runner: 'codex', finished: ago(4) }),
};

const me = browser();

test('recent finished work you haven’t rated, asking about its main part', async () => {
  assert.equal((await me('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
  assert.deepEqual(waitingForRating(10).map((w) => [w.task_id, w.part, w.engine]), [
    [ids.report, 'result', 'claude-code'],
    [ids.feature, 'builder', 'claude-code'],
    [ids.question, 'combined', 'claude-code'],
    [ids.other, 'result', 'codex'],
  ], 'not older than two weeks, not failed');
  assert.equal(waitingForRating().length, 3, 'three at most by default');
  const st = (await me('GET', '/api/stats')).body.ratings;
  assert.equal(st.ask, true);
  assert.deepEqual(st.waiting[0], { task_id: ids.report, title: 'A report', finished_at: st.waiting[0].finished_at, part: 'result', engine: 'claude-code', engine_label: 'Claude Code', part_label: 'result' });

  // Any rating of a task takes it off the list.
  assert.equal((await me('POST', `/api/tasks/${ids.question}/rate`, { part: 'answer', engine: 'codex', value: 1 })).status, 200);
  assert.ok(!waitingForRating(10).some((w) => w.task_id === ids.question));

  // Don't ask me.
  assert.equal((await me('PUT', '/api/settings', { ratings_ask: false })).status, 200);
  assert.deepEqual((await me('GET', '/api/stats')).body.ratings.waiting, []);
  assert.equal((await me('GET', '/api/stats')).body.ratings.ask, false);
  assert.equal((await me('PUT', '/api/settings', { ratings_ask: true })).status, 200);
  assert.equal((await me('GET', '/api/stats')).body.ratings.waiting.length, 3);
});

test('the full list filters by AI and by Good or Not good, and checks what it’s asked', async () => {
  assert.equal((await me('POST', `/api/tasks/${ids.report}/rate`, { part: 'result', engine: 'claude-code', value: -1, reason: 'long' })).status, 200);
  assert.equal((await me('POST', `/api/tasks/${ids.feature}/rate`, { part: 'builder', engine: 'claude-code', value: 1 })).status, 200);
  assert.equal((await me('POST', `/api/tasks/${ids.other}/rate`, { part: 'result', engine: 'codex', value: -1 })).status, 200);
  const all = (await me('GET', '/api/ratings')).body;
  assert.equal(all.total, 4);
  assert.deepEqual(all.engines, [{ id: 'claude-code', label: 'Claude Code', n: 2 }, { id: 'codex', label: 'Codex', n: 2 }]);
  const poor = (await me('GET', '/api/ratings?value=poor')).body;
  assert.deepEqual([poor.total, poor.value, poor.rows.every((r) => r.value === -1)], [2, 'poor', true]);
  const good = (await me('GET', '/api/ratings?value=good')).body;
  assert.deepEqual(good.rows.map((r) => r.engine).sort(), ['claude-code', 'codex']);
  const both = (await me('GET', '/api/ratings?value=poor&engine=codex')).body;
  assert.deepEqual(both.rows.map((r) => [r.engine, r.value, r.task_id]), [['codex', -1, ids.other]]);
  assert.equal(both.engines.length, 2, 'the filter still lists every AI you rated');
  for (const bad of ['meh', 'GOOD', '1', '']) assert.equal((await me('GET', `/api/ratings?value=${bad}`)).status, 400, bad);
  assert.equal((await browser()('GET', '/api/ratings?value=good')).status, 401);
});

test('Undo puts a removed rating back as it was, once, and only while it can', async () => {
  const one = (await me('GET', '/api/ratings?value=poor&engine=claude-code')).body.rows[0];
  const del = await me('DELETE', `/api/ratings/${one.id}`);
  assert.equal(del.status, 200);
  assert.match(del.body.undo, /^[0-9a-f]{32}$/);
  assert.equal((await browser({ header: false })('POST', '/api/ratings/undo', { token: del.body.undo })).status, 403, 'another site can’t');
  assert.equal((await browser()('POST', '/api/ratings/undo', { token: del.body.undo })).status, 401, 'nor someone signed out');
  for (const token of [undefined, null, 'x', 'A'.repeat(32), ['a'], { t: 1 }, 'f'.repeat(33)]) {
    assert.equal((await me('POST', '/api/ratings/undo', { token })).status, 400, JSON.stringify(token));
  }
  assert.equal((await me('POST', '/api/ratings/undo', { token: 'f'.repeat(32) })).status, 404, 'a token it never gave');
  const back = await me('POST', '/api/ratings/undo', { token: del.body.undo });
  assert.equal(back.status, 200);
  const { id, ...was } = one;
  const { id: newId, ...now } = back.body.rating;
  assert.deepEqual(now, was, 'with its reason, kind of work and date');
  assert.ok(Number.isInteger(newId));
  assert.equal((await me('POST', '/api/ratings/undo', { token: del.body.undo })).status, 404, 'only once');

  // Rated again since: the new rating stays.
  const del2 = await me('DELETE', `/api/ratings/${newId}`);
  assert.equal((await me('POST', `/api/tasks/${ids.report}/rate`, { part: 'result', engine: 'claude-code', value: 1 })).status, 200);
  assert.equal((await me('POST', '/api/ratings/undo', { token: del2.body.undo })).status, 409);
  assert.deepEqual((await me('GET', `/api/tasks/${ids.report}`)).body.ratings['result:claude-code'], { value: 1, reason: null });

  // What it rated was deleted since.
  const fb = (await me('GET', '/api/ratings?engine=codex&value=poor')).body.rows[0];
  const del3 = await me('DELETE', `/api/ratings/${fb.id}`);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(ids.other);
  assert.equal((await me('POST', '/api/ratings/undo', { token: del3.body.undo })).status, 404);

  // Clear all: nothing comes back one at a time.
  const g = (await me('GET', '/api/ratings?value=good')).body.rows[0];
  const del4 = await me('DELETE', `/api/ratings/${g.id}`);
  assert.equal((await me('DELETE', '/api/ratings')).status, 200);
  assert.equal((await me('POST', '/api/ratings/undo', { token: del4.body.undo })).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n, 0);
});
