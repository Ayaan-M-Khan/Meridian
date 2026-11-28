import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.ACC_DATA_DIR = path.join(os.tmpdir(), `acc-test-runner-${process.pid}`);
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');

const { db } = await import('../server/db.js');
const { encrypt } = await import('../server/crypto.js');
const { syncIntegration } = await import('../server/sync.js');
const { buildState } = await import('../server/state.js');
const runner = (await import('../server/adapters/cloud-runner.js')).default;
const { parseConnection, readFeed, usageRows } = await import('../server/adapters/cloud-runner.js');

const KEY = `mcr_${'k'.repeat(43)}`;
const today = new Date().toISOString().slice(0, 10);

// A stand-in for the runner: the feed answers only with the right key, like the real one.
const feed = {
  app: { name: 'Meridian Cloud Runner', version: 1 },
  tasks: [
    { id: 'job-1', name: 'Summarize the news', status: 'completed', progress: null, started_at: `${today}T08:00:00Z`, finished_at: `${today}T08:01:30Z`, error: null, result: 'Five things happened.', model: 'gemini-flash' },
    { id: 'job-2', name: 'Draft a plan', status: 'running', progress: null, started_at: `${today}T09:00:00Z`, finished_at: null, error: null, result: null, model: 'gemini-pro' },
    { id: '', name: 'No id, so skipped', status: 'completed' },
  ],
  usage: [
    { day: today, model: 'gemini-flash', input_tokens: 1200, output_tokens: 300, requests: 1 },
    { day: today, model: 'gemini-flash', input_tokens: 999999, output_tokens: 0, requests: 9 }, // a repeat: ignored
    { day: 'not-a-day', model: 'x', input_tokens: 5 },
  ],
};
let calls = 0;
const srv = http.createServer((req, res) => {
  calls++;
  if (req.url === '/redirect') {
    res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' });
    return res.end();
  }
  if (req.url !== '/api/meridian/feed') {
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end('{"error":"Not found"}');
  }
  if (req.headers.authorization !== `Bearer ${KEY}`) {
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end('{"error":"Access key missing or revoked"}');
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(feed));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => srv.close());

test('the connection: a feed URL and a key, checked before anything is sent', () => {
  assert.deepEqual(parseConnection(`https://runner.example.run.app/api/meridian/feed ${KEY}`), { url: 'https://runner.example.run.app/api/meridian/feed', key: KEY });
  assert.deepEqual(parseConnection(`  ${KEY}\nhttps://runner.example/api/meridian/feed?key=leak#x `), { url: 'https://runner.example/api/meridian/feed', key: KEY }, 'either order; nothing after ? or # is kept');
  assert.throws(() => parseConnection('https://runner.example/api/meridian/feed'), /access key/);
  assert.throws(() => parseConnection(`http://runner.example/api/meridian/feed ${KEY}`), /https/, 'plain http only for this computer');
  assert.doesNotThrow(() => parseConnection(`http://127.0.0.1:8080/api/meridian/feed ${KEY}`));
  assert.throws(() => parseConnection(`https://user:pw@runner.example/feed ${KEY}`), /user name or password/);
});

test('reading the feed: readable errors, never the key', async () => {
  const feedNow = await readFeed(`${base}/api/meridian/feed ${KEY}`);
  assert.equal(feedNow.tasks.length, 3);
  await assert.rejects(readFeed(`${base}/api/meridian/feed mcr_${'w'.repeat(43)}`), (err) => /refused the access key/.test(err.message) && !err.message.includes('mcr_'));
  await assert.rejects(readFeed(`${base}/nope ${KEY}`), /no feed at that address/);
  await assert.rejects(readFeed(`${base}/redirect ${KEY}`), /Couldn’t reach the runner/, 'redirects aren’t followed, so the key goes only where you said');
  await assert.rejects(readFeed(`http://127.0.0.1:1/api/meridian/feed ${KEY}`), /Couldn’t reach the runner/);
  const bad = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => '<html>sign in</html>' });
  await assert.rejects(readFeed(`${base}/api/meridian/feed ${KEY}`, { fetchImpl: bad }), /didn’t reply with the runner’s feed/);
});

test('usage rows: one per day and model, malformed rows left out', () => {
  const rows = usageRows(feed, new Date(Date.now() - 86_400_000));
  assert.deepEqual(rows, [{ day: today, model: 'gemini-flash', input_tokens: 1200, output_tokens: 300, requests: 1 }]);
  assert.deepEqual(usageRows(feed, new Date(Date.now() + 3 * 86_400_000)), [], 'days before the sync window are left to the stored rows');
});

test('syncing: jobs become tasks quietly the first time, then changes are announced', async () => {
  const id = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('cloud-runner', 'Cloud Runner', 'pending', ?)").run(new Date().toISOString()).lastInsertRowid);
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(`${base}/api/meridian/feed ${KEY}`, id), id);
  const test1 = await runner.test({ secret: `${base}/api/meridian/feed ${KEY}` });
  assert.match(test1.detail, /Connected to Meridian Cloud Runner: 3 jobs/);

  const r1 = await syncIntegration(id);
  assert.equal(r1.ok, true, r1.error);
  const tasks = db.prepare('SELECT external_id, name, status, result, description FROM tasks WHERE integration_id = ? ORDER BY external_id').all(id);
  assert.deepEqual(tasks.map((t) => `${t.external_id}:${t.status}`), ['job-1:completed', 'job-2:running'], 'the job without an id is skipped');
  assert.equal(tasks[0].result, 'Five things happened.');
  assert.equal(tasks[0].description, 'Gemini model: gemini-flash');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE integration_id = ? AND kind LIKE 'task_%'").get(id).n, 0, 'the first import is quiet');
  const tool = buildState().tools.find((t) => t.id === id);
  assert.equal(tool.tokens_today, 1500);
  assert.equal(tool.status, 'ok');

  // The running job fails: that's announced, with an alert.
  feed.tasks[1] = { ...feed.tasks[1], status: 'failed', finished_at: new Date().toISOString(), error: 'Gemini timed out.' };
  const r2 = await syncIntegration(id);
  assert.equal(r2.ok, true, r2.error);
  assert.equal(db.prepare("SELECT status FROM tasks WHERE integration_id = ? AND external_id = 'job-2'").get(id).status, 'failed');
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE title = 'Task failed: Draft a plan'").get(), 'a failed job raises an alert');

  // A revoked key: the tool shows the reason and its tasks stay.
  db.prepare('UPDATE integrations SET secret_enc = ? WHERE id = ?').run(encrypt(`${base}/api/meridian/feed mcr_${'z'.repeat(43)}`, id), id);
  const r3 = await syncIntegration(id);
  assert.equal(r3.ok, false);
  assert.match(db.prepare('SELECT last_error FROM integrations WHERE id = ?').get(id).last_error, /refused the access key/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE integration_id = ?').get(id).n, 2);
  assert.ok(calls >= 3);
});
