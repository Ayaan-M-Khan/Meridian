// Ratings since 1.18: Ask all's combined answer can be rated, every rating can be listed (all of them, or one AI's
// with how they lean Automatic) and taken back one at a time. Only the signed-in person can, and what they send is
// checked. Runs in its own process, on its own database.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings118-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { makeBackup, restoreBackup } = await import('../server/backup.js');
const { rateable } = await import('../server/ratings.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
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

const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (name, status, detail, category) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, kind, detail, category, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, ?, 'team', 'team', ?, ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, status, JSON.stringify(detail), category, now, now, now).lastInsertRowid);
const compareStages = (merge) => [
  { key: 'answer-codex', role: 'answerer', engine: 'codex', status: 'done' },
  { key: 'answer-claude-code', role: 'answerer', engine: 'claude-code', status: 'done' },
  { key: 'merge', role: 'merger', engine: 'claude-code', status: merge },
];
const ids = {
  done: addTask('Three names for a bakery', 'completed', { mode: 'compare', stages: compareStages('done') }, 'writing'),
  failed: addTask('A failed question', 'failed', { mode: 'compare', stages: compareStages('done') }, 'research'),
  noMerge: addTask('Still combining', 'running', { mode: 'compare', stages: compareStages('running') }, 'research'),
};
const task = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);

test('Ask all’s combined answer is rateable only once it’s finished, as the AI that combined them', () => {
  assert.deepEqual(rateable(task(ids.done)), [
    { part: 'answer', engine: 'codex' },
    { part: 'answer', engine: 'claude-code' },
    { part: 'combined', engine: 'claude-code' },
  ]);
  assert.ok(!rateable(task(ids.failed)).some((x) => x.part === 'combined'), 'not when the task failed');
  assert.ok(!rateable(task(ids.noMerge)).some((x) => x.part === 'combined'), 'not before it’s combined');
});

test('listing and removing ratings: only you, only what’s valid', async () => {
  const stranger = browser();
  assert.equal((await stranger('GET', '/api/ratings')).status, 401);
  assert.equal((await stranger('DELETE', '/api/ratings/1')).status, 401);

  const me = browser();
  assert.equal((await me('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);

  // Rate the combined answer and both answers.
  const combined = await me('POST', `/api/tasks/${ids.done}/rate`, { part: 'combined', engine: 'claude-code', value: 1 });
  assert.equal(combined.status, 200);
  assert.deepEqual(combined.body.ratings['combined:claude-code'], { value: 1, reason: null });
  assert.equal((await me('POST', `/api/tasks/${ids.done}/rate`, { part: 'combined', engine: 'codex', value: 1 })).status, 400, 'not the AI that combined them');
  assert.equal((await me('POST', `/api/tasks/${ids.failed}/rate`, { part: 'combined', engine: 'claude-code', value: 1 })).status, 400, 'not a failed task');
  assert.equal((await me('POST', `/api/tasks/${ids.done}/rate`, { part: 'answer', engine: 'codex', value: -1, reason: 'incomplete' })).status, 200);
  assert.equal((await me('POST', `/api/tasks/${ids.done}/rate`, { part: 'answer', engine: 'claude-code', value: 1 })).status, 200);

  // Everything, newest first, with what each one was.
  const all = await me('GET', '/api/ratings');
  assert.equal(all.status, 200);
  assert.equal(all.body.total, 3);
  assert.deepEqual([all.body.up, all.body.down], [2, 1]);
  assert.equal(all.body.engine, undefined, 'no AI asked for');
  const c = all.body.rows.find((r) => r.part === 'combined');
  assert.equal(c.part_label, 'combined answer');
  assert.equal(c.engine_label, 'Claude Code');
  assert.equal(c.task_id, ids.done);
  assert.equal(c.title, 'Three names for a bakery');
  assert.ok(Number.isInteger(c.id));

  // A page at a time, and bounds kept.
  const page = await me('GET', '/api/ratings?offset=1&limit=1');
  assert.deepEqual([page.body.rows.length, page.body.offset, page.body.limit, page.body.total], [1, 1, 1, 3]);
  const wild = await me('GET', '/api/ratings?offset=-5&limit=100000');
  assert.deepEqual([wild.body.offset, wild.body.limit], [0, 100]);
  assert.equal((await me('GET', '/api/ratings?offset=abc&limit=x')).status, 200, 'nonsense falls back to the defaults');

  // One AI's: how they lean, what was wrong.
  const cc = await me('GET', '/api/ratings?engine=claude-code');
  assert.equal(cc.status, 200);
  assert.equal(cc.body.engine.label, 'Claude Code');
  assert.equal(cc.body.total, 2);
  assert.deepEqual(cc.body.kinds.map((k) => [k.category ?? k.label, k.up, k.down]).map((x) => x.slice(1)), [[2, 0]]);
  assert.ok(cc.body.kinds[0].lean_pct > 0);
  assert.equal(cc.body.window_days, 90);
  assert.equal(cc.body.steer, true);
  const cx = await me('GET', '/api/ratings?engine=codex');
  assert.deepEqual(cx.body.reasons.map((r) => [r.reason, r.n]), [['incomplete', 1]]);
  assert.ok(cx.body.kinds[0].lean_pct < 0);
  for (const bad of ['Claude%20Code', '..%2F..', 'x'.repeat(41), '-codex', 'CODEX']) {
    assert.equal((await me('GET', `/api/ratings?engine=${bad}`)).status, 400, bad);
  }
  assert.equal((await me('GET', '/api/ratings?engine=no-such-ai')).body.total, 0, 'an AI with no ratings has none');

  // Removing one.
  assert.equal((await browser({ header: false })('DELETE', `/api/ratings/${c.id}`)).status, 403, 'another site can’t remove one');
  for (const bad of ['abc', '1.5', '-1', '1e3', '9'.repeat(13)]) assert.equal((await me('DELETE', `/api/ratings/${bad}`)).status, 400, bad);
  assert.equal((await me('DELETE', '/api/ratings/987654')).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n, 3, 'refused ones changed nothing');
  const gone = await me('DELETE', `/api/ratings/${c.id}`);
  assert.equal(gone.status, 200);
  assert.equal((await me('DELETE', `/api/ratings/${c.id}`)).status, 404, 'only once');
  assert.equal((await me('GET', `/api/tasks/${ids.done}`)).body.ratings['combined:claude-code'], undefined);
  assert.equal((await me('GET', '/api/ratings')).body.total, 2);
  // Rated again for the backup test.
  assert.equal((await me('POST', `/api/tasks/${ids.done}/rate`, { part: 'combined', engine: 'claude-code', value: -1, reason: 'long' })).status, 200);
});

test('backups keep the combined answer’s rating, and only from the AI that combined them', () => {
  const b = JSON.parse(JSON.stringify(makeBackup()));
  assert.ok(b.ratings.some((r) => r.part === 'combined' && r.engine === 'claude-code' && r.reason === 'long'));
  b.ratings.push(
    { task_id: ids.done, part: 'combined', engine: 'codex', value: 1, at: now },
    { task_id: ids.failed, part: 'combined', engine: 'claude-code', value: 1, at: now },
  );
  restoreBackup(b);
  const rows = db.prepare("SELECT task_id, engine, value, reason FROM ratings WHERE part = 'combined'").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ task_id: ids.done, engine: 'claude-code', value: -1, reason: 'long' }]);
});
