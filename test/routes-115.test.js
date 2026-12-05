// Search, ratings and the AI team check over HTTP: only for the signed-in person, and every input checked.
// Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-routes115-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { saveCheck } = await import('../server/checks.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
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

test('search, ratings and the check’s question answer only the signed-in person, and check what they’re sent', async () => {
  const routes = [
    ['GET', '/api/search?q=hello'],
    ['GET', `/api/check?folder=${encodeURIComponent(tmp)}`],
    ['POST', '/api/tasks/1/rate', { engine: 'claude-code', value: 1 }],
    ['POST', '/api/tasks/1/check', { run: true }],
  ];
  const stranger = browser();
  for (const [m, u, b] of routes) assert.equal((await stranger(m, u, b)).status, 401, `${m} ${u} needs you signed in`);

  const me = browser();
  assert.equal((await me('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);

  // Search: nothing found yet; odd input is cut down or ignored, never an error.
  assert.deepEqual((await me('GET', '/api/search?q=%25')).body, { q: '%', results: [] });
  const twice = await me('GET', '/api/search?q=one&q=two');
  assert.equal(twice.status, 200);
  assert.deepEqual(twice.body.results, [], 'a repeated parameter isn’t searched for');
  assert.equal((await me('GET', `/api/search?q=${'x'.repeat(5000)}`)).body.q.length, 200);

  // Ratings: only real tasks, only Good or Not good.
  assert.equal((await me('POST', '/api/tasks/999/rate', { engine: 'claude-code', value: 1 })).status, 404);
  const now = new Date().toISOString();
  const integ = db.prepare("SELECT id FROM integrations WHERE adapter = 'claude-assistant'").get()?.id
    ?? Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant', 'tracked', ?)").run(now).lastInsertRowid);
  const task = Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, category, finished_at, created_at, updated_at)
    VALUES(?, 'r1', 'A report', 'completed', 'claude-code', 'writing', ?, ?, ?)`).run(integ, now, now, now).lastInsertRowid);
  assert.equal((await me('POST', `/api/tasks/${task}/rate`, { engine: 'claude-code', value: 5 })).status, 400);
  assert.equal((await me('POST', `/api/tasks/${task}/rate`, { engine: 'codex', value: 1 })).status, 400, 'only the AI that did the work');
  assert.equal((await me('POST', `/api/tasks/${task}/rate`, { engine: 'claude-code', value: '1' })).status, 200, 'a number sent as text still counts');
  const view = await me('GET', `/api/tasks/${task}`);
  assert.deepEqual(view.body.rateable, [{ part: 'result', engine: 'claude-code' }]);
  assert.deepEqual(view.body.ratings, { 'result:claude-code': { value: 1, reason: null } });
  assert.equal((await browser({ header: false })('POST', `/api/tasks/${task}/rate`, { engine: 'claude-code', value: -1 })).status, 403, 'another site can’t send it');

  // The check: the command remembered for a folder fills in the form; answering when nothing waits is refused.
  const folder = fs.mkdtempSync(path.join(tmp, 'project-'));
  assert.deepEqual((await me('GET', `/api/check?folder=${encodeURIComponent(folder)}`)).body, { command: null });
  saveCheck(fs.realpathSync.native(folder), 'npm test');
  assert.deepEqual((await me('GET', `/api/check?folder=${encodeURIComponent(folder)}`)).body, { command: 'npm test' });
  assert.deepEqual((await me('GET', '/api/check?folder=relative%2Fpath')).body, { command: null }, 'not a usable folder: nothing');
  assert.deepEqual((await me('GET', `/api/check?folder=${encodeURIComponent(os.homedir())}`)).body, { command: null });
  assert.equal((await me('POST', `/api/tasks/${task}/check`, { run: true })).status, 409);
  const noFolder = await me('POST', '/api/team-tasks', { goal: 'Write a poem', check: 'npm test' });
  assert.equal(noFolder.status, 400);
});
