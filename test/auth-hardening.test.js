// Authentication audit fixes: scrypt cost and old hashes, model names from restored settings, the setup race and
// lockouts that don't reveal whether a username exists.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-authfix-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getSettings, setRaw } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { hashPassword, verifyPassword, needsRehash, resetThrottleForTests } = await import('../server/auth.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-acc-request': '1' }, body: JSON.stringify(body) });

test('passwords are hashed at scrypt N=2^17; older hashes still work and are marked for redoing', async () => {
  const h = await hashPassword('Correct-Horse-Battery-42');
  assert.match(h, /^scrypt\$131072\$[^$]+\$[^$]+$/);
  assert.equal(await verifyPassword('Correct-Horse-Battery-42', h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(needsRehash(h), false);

  // A hash from before: Node's default cost, no cost field.
  const salt = crypto.randomBytes(16);
  const old = `scrypt$${salt.toString('base64')}$${(await promisify(crypto.scrypt)('Old-Password-123', salt, 64)).toString('base64')}`;
  assert.equal(await verifyPassword('Old-Password-123', old), true);
  assert.equal(needsRehash(old), true);

  // A stored cost outside the allowed range is refused rather than run.
  assert.equal(await verifyPassword('x', `scrypt$${2 ** 24}$${salt.toString('base64')}$AAAA`), false);
  assert.equal(await verifyPassword('x', `scrypt$1000$${salt.toString('base64')}$AAAA`), false);
});

test('model names that aren’t plain names (from a restored backup) never reach an AI app', () => {
  setRaw('settings', { ...getSettings(), engine_models: { 'gemini-cli': '--yolo', codex: 'gpt-5-codex', 'claude-code': ['x'], cursor: '-m' } });
  assert.deepEqual(getSettings().engine_models, { codex: 'gpt-5-codex' });
  setRaw('settings', { ...getSettings(), engine_models: 'not an object' });
  assert.deepEqual(getSettings().engine_models, {});
});

test('two setup requests at once make one account', async () => {
  const body = { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode };
  const [a, b] = await Promise.all([post('/api/auth/setup', body), post('/api/auth/setup', { ...body, username: 'second' })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
});

test('a made-up username locks out like a real one, and a sign-in upgrades an old hash', async () => {
  resetThrottleForTests();
  // 21 wrong passwords. The per-address limit (10 per 15 minutes) would answer first, so it's cleared between bursts.
  const burst = async (username) => {
    let last;
    for (let round = 0; round < 3; round += 1) {
      for (let i = 0; i < 7; i += 1) last = (await post('/api/auth/login', { username, password: 'wrong-password-here' })).status;
      resetThrottleForTests({ keepFailures: true });
    }
    return last;
  };
  assert.equal(await burst('owner'), 429, 'the real account locks');
  assert.equal(await burst('nobody-here'), 429, 'so does a username that doesn’t exist');

  // An old-format hash is redone at the new cost after a correct sign-in.
  resetThrottleForTests();
  const salt = crypto.randomBytes(16);
  const old = `scrypt$${salt.toString('base64')}$${(await promisify(crypto.scrypt)('Correct-Horse-Battery-42', salt, 64)).toString('base64')}`;
  db.prepare("UPDATE users SET pass_hash = ? WHERE username = 'owner'").run(old);
  assert.equal((await post('/api/auth/login', { username: 'owner', password: 'Correct-Horse-Battery-42' })).status, 200);
  assert.match(db.prepare("SELECT pass_hash FROM users WHERE username = 'owner'").get().pass_hash, /^scrypt\$131072\$/);
});
