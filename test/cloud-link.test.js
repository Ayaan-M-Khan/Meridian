// Connecting the Cloud Runner by signing in, end to end over HTTP, against a stand-in runner that does its half: the
// one-time code, the PKCE check and the access key.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-link-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { decrypt } = await import('../server/crypto.js');
const { startServer } = await import('../server/app.js');
const { runnerOrigin, startRunnerLink } = await import('../server/cloud-link.js');
const { cloudSyncView } = await import('../server/cloud-sync.js');

// The stand-in runner. allow() plays the part of the person clicking Allow on its /connect page.
const codes = new Map();
const keys = new Set();
let mode = 'ok';
const tokenCalls = [];
const runner = http.createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (req.url === '/api/meridian/feed') {
    return keys.has(String(req.headers.authorization ?? '').replace(/^Bearer /, '')) ? send(200, { app: { name: 'Stand-in runner' }, tasks: [], usage: [] }) : send(401, { error: 'Invalid or revoked access key.' });
  }
  if (req.method === 'POST' && req.url === '/api/meridian/connect/token') {
    if (mode === 'old') return send(404, { error: 'API route not found.' });
    const b = JSON.parse(raw);
    tokenCalls.push(b);
    const c = codes.get(b.code);
    codes.delete(b.code); // one use
    const verified = c && c.redirect_uri === b.redirect_uri && crypto.createHash('sha256').update(String(b.code_verifier)).digest('base64url') === c.challenge;
    if (!verified) return send(400, { error: 'This sign-in has expired or was already used. Start again from Meridian.' });
    const key = `mcr_${crypto.randomBytes(32).toString('base64url')}`;
    keys.add(key);
    return send(200, { key, label: c.device });
  }
  send(404, { error: 'API route not found.' });
});
await new Promise((r) => runner.listen(0, '127.0.0.1', r));
const RUNNER = `http://127.0.0.1:${runner.address().port}`;

function allow(connectUrl, { deny = false } = {}) {
  const u = new URL(connectUrl);
  const back = new URL(u.searchParams.get('redirect_uri'));
  back.searchParams.set('state', u.searchParams.get('state'));
  if (deny) {
    back.searchParams.set('error', 'access_denied');
    return back.toString();
  }
  const code = crypto.randomBytes(32).toString('base64url');
  codes.set(code, { challenge: u.searchParams.get('code_challenge'), redirect_uri: u.searchParams.get('redirect_uri'), device: u.searchParams.get('device') });
  back.searchParams.set('code', code);
  return back.toString();
}

const app = await startServer({ port: 0 });
after(() => {
  app.close();
  runner.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${app.port}`;
let cookie = '';
const call = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: res.status, body: await res.json().catch(() => null) };
};
// The browser that comes back from the runner isn't the app window: it has no session cookie.
const browser = async (url) => {
  const res = await fetch(url);
  return { status: res.status, html: await res.text() };
};
const poll = (flow) => call('POST', '/api/cloud-runner/link/poll', { flow });
const runnerRows = () => db.prepare("SELECT * FROM integrations WHERE adapter = 'cloud-runner'").all();

test('the runner’s address: typed the way a browser shows it, or its feed URL', () => {
  assert.equal(runnerOrigin('meridian-jobs-9057.ai.studio'), 'https://meridian-jobs-9057.ai.studio');
  assert.equal(runnerOrigin(' https://meridian-jobs-9057.ai.studio/api/meridian/feed?x=1 '), 'https://meridian-jobs-9057.ai.studio');
  assert.equal(runnerOrigin('http://127.0.0.1:5000/'), 'http://127.0.0.1:5000', 'plain http only for this computer');
  assert.throws(() => runnerOrigin('http://runner.example'), /must start with https/);
  assert.throws(() => runnerOrigin(''), /Enter your runner’s address/);
  assert.throws(() => runnerOrigin('https://user:pw@runner.example'), /user name or password/);
  assert.throws(() => startRunnerLink({ get: () => 'meridian.example.com' }, { runner: RUNNER }), /works when Meridian runs on this computer/, 'the runner only sends codes to this computer, so a server elsewhere can’t use it');
});

test('signing in: the browser goes to the runner, comes back with a code, and Meridian swaps it for a key', async () => {
  assert.equal((await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER })).status, 401, 'only from a signed-in window');
  assert.equal((await call('POST', '/api/auth/setup', { username: 'tester', password: 'a long test password', setupCode: app.setupCode })).status, 200);

  const start = await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER, device: '  Work laptop ' });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const url = new URL(start.body.url);
  assert.equal(url.origin + url.pathname, `${RUNNER}/connect`);
  assert.equal(url.searchParams.get('redirect_uri'), `${base}/api/cloud-runner/link/callback`, 'back to this app’s own address');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(url.searchParams.get('state'), /^[A-Za-z0-9_-]{16,128}$/);
  assert.equal(url.searchParams.get('device'), 'Work laptop');
  assert.ok(!start.body.url.includes(start.body.flow), 'the window’s flow key never goes to the browser');
  assert.equal((await poll(start.body.flow)).body.status, 'pending');

  const back = allow(start.body.url);
  const page = await browser(back);
  assert.equal(page.status, 200);
  assert.match(page.html, /connected to your Cloud Runner/);
  assert.doesNotMatch(page.html, /mcr_/, 'the key never shows in the browser');
  assert.doesNotMatch(page.html, /<script/i);
  const verifier = tokenCalls.at(-1).code_verifier;
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.ok(!back.includes(verifier), 'the PKCE secret never passes through the browser');

  const done = await poll(start.body.flow);
  assert.deepEqual({ status: done.body.status, added: done.body.added }, { status: 'done', added: true });
  assert.equal((await poll(start.body.flow)).body.status, 'expired', 'the result is collected once');
  const rows = runnerRows();
  assert.equal(rows.length, 1);
  const secret = decrypt(rows[0].secret_enc, rows[0].id);
  assert.match(secret, new RegExp(`^${RUNNER}/api/meridian/feed mcr_[A-Za-z0-9_-]{43}$`));
  assert.ok(keys.has(secret.split(' ')[1]), 'the key the runner issued');
  assert.ok(db.prepare("SELECT 1 FROM events WHERE message = 'Cloud Runner (AI Studio) was added by signing in'").get());
  assert.equal(cloudSyncView().runner_address, RUNNER, 'filled in next time');

  const again = await browser(back);
  assert.equal(again.status, 400, 'a code works once');
  assert.match(again.html, /expired or was already used/);
});

test('signing in again replaces the key on the same connection', async () => {
  const before = runnerRows();
  const start = await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER });
  assert.equal((await browser(allow(start.body.url))).status, 200);
  const done = await poll(start.body.flow);
  assert.equal(done.body.added, false);
  const rows = runnerRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, before[0].id);
  assert.notEqual(decrypt(rows[0].secret_enc, rows[0].id), decrypt(before[0].secret_enc, before[0].id), 'a new key');
});

test('cancelling, a forged or reused code, and an older runner leave the connection alone', async () => {
  const keep = decrypt(runnerRows()[0].secret_enc, runnerRows()[0].id);

  const s1 = await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER });
  const cancelled = await browser(allow(s1.body.url, { deny: true }));
  assert.equal(cancelled.status, 400);
  assert.match(cancelled.html, /cancelled/);
  assert.match((await poll(s1.body.flow)).body.error, /cancelled/);

  const s2 = await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER });
  const back = new URL(allow(s2.body.url));
  codes.get(back.searchParams.get('code')).challenge = crypto.createHash('sha256').update('someone else').digest('base64url');
  const forged = await browser(back.toString());
  assert.equal(forged.status, 400, 'a code made for another verifier is refused');
  assert.match((await poll(s2.body.flow)).body.error, /expired or was already used/);

  const s3 = await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER });
  mode = 'old';
  const old = await browser(allow(s3.body.url));
  mode = 'ok';
  assert.equal(old.status, 400);
  assert.match(old.html, /can’t connect by sign-in yet/);

  assert.equal((await browser(`${base}/api/cloud-runner/link/callback?state=made-up-state-value&code=${'x'.repeat(43)}`)).status, 400, 'an unknown state does nothing');
  const s4 = await call('POST', '/api/cloud-runner/link/start', { runner: RUNNER });
  assert.equal((await call('POST', '/api/cloud-runner/link/cancel', { flow: s4.body.flow })).status, 200);
  assert.equal((await browser(allow(s4.body.url))).status, 400, 'a cancelled sign-in can’t finish');

  assert.equal(runnerRows().length, 1);
  assert.equal(decrypt(runnerRows()[0].secret_enc, runnerRows()[0].id), keep, 'nothing changed');
});

test('a revoked key: the Cloud sync card offers signing in again', async () => {
  const row = runnerRows()[0];
  keys.delete(decrypt(row.secret_enc, row.id).split(' ')[1]);
  assert.equal((await call('POST', `/api/integrations/${row.id}/sync`)).body.ok, false);
  const v = (await call('GET', '/api/cloud-sync')).body;
  assert.match(v.connection.error, /refused the access key/);
  assert.equal(v.connection.status, 'error');
});
