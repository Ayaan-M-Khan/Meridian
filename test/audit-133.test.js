// Security audit fixes in 1.33: restored settings go through the Settings page's checks, restored automations come
// back off, the chat's folder check takes no parent folders, the backup download and the Google client need the
// password, wrong webhook tokens are limited, and recovery codes are salted.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-audit133-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getSettings, DEFAULT_SETTINGS } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { restoredSettings } = await import('../server/settings-rules.js');
const { mentionsFolder } = await import('../server/assistant-tools.js');
const { newRecoveryCodes, findRecovery } = await import('../server/totp.js');
const { sha256 } = await import('../server/crypto.js');
const { ingestFailures } = await import('../server/ingest.js');
const { resetThrottleForTests } = await import('../server/auth.js');

const srv = await startServer({ port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const PASSWORD = 'Correct-Horse-Battery-42';
let cookie = '';
const call = async (method, url, body, headers = {}) => {
  const res = await fetch(base + url, { method, headers: { 'x-acc-request': '1', 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, body: json, headers: res.headers };
};

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: PASSWORD, setupCode: srv.setupCode })).status, 200);
});

test('a restored backup’s settings go through the Settings page’s checks, one value at a time', () => {
  const current = getSettings();
  const s = restoredSettings(current, {
    sync_minutes: 60, // fine
    usage_warn_pct: 500, // out of range: keeps the current value
    assistant_engine: 'rm -rf /', // not a listed assistant
    engine_models: { codex: 'gpt-5-codex', 'gemini-cli': '--yolo', 'not-an-app': 'x' },
    route_prefs: { code: 'codex', made_up: 'codex', toString: 'codex' },
    team_roles: { builder: 'claude-code', boss: 'codex' },
    desktop: { shortcut: 'Ctrl+Alt+Del', notifications: false },
    privacy: { retention_days: 9999, read_sessions: false },
    automations_paused: true, // never taken from a backup: restored automations are all off anyway
    injected_key: 'anything',
  });
  assert.equal(s.sync_minutes, 60);
  assert.equal(s.usage_warn_pct, current.usage_warn_pct);
  assert.equal(s.assistant_engine, current.assistant_engine);
  assert.deepEqual(s.engine_models, { codex: 'gpt-5-codex' });
  assert.deepEqual(s.route_prefs, { code: 'codex' });
  assert.equal(s.team_roles.builder, 'claude-code');
  assert.equal('boss' in s.team_roles, false);
  assert.equal(s.desktop.shortcut, current.desktop.shortcut);
  assert.equal(s.desktop.notifications, false);
  assert.equal(s.privacy.retention_days, current.privacy.retention_days);
  assert.equal(s.privacy.read_sessions, false);
  assert.equal(s.automations_paused, current.automations_paused);
  assert.equal('injected_key' in s, false);
  assert.deepEqual(restoredSettings(current, 'not an object'), current);
  assert.equal(DEFAULT_SETTINGS.sync_minutes, 30, 'the defaults are never changed');
});

test('restoring through the API: settings checked, automations back switched off, folders checked', async () => {
  const work = path.join(tmp, 'work');
  fs.mkdirSync(work);
  const backup = (await call('POST', '/api/backup', { password: PASSWORD })).body;
  backup.settings = { ...backup.settings, sync_minutes: 3, engine_models: { codex: '--dangerously-bypass' } };
  backup.automations = [
    { id: 1, name: 'From someone else', prompt: 'Push everything', mode: 'task', folder: 'C:\\', schedule: { every: 'day', at: '09:00' }, enabled: 1 },
    { id: 2, name: 'Mine', prompt: 'Summarise', mode: 'task', folder: work, schedule: { every: 'manual' }, enabled: 1 },
  ];
  assert.equal((await call('POST', '/api/restore', { password: PASSWORD, backup })).status, 200);
  assert.equal(getSettings().sync_minutes, 30, 'an interval below 5 minutes isn’t taken');
  assert.deepEqual(getSettings().engine_models, {});
  const rows = db.prepare('SELECT name, enabled, next_run_at, folder FROM automations ORDER BY name').all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.enabled === 0 && r.next_run_at == null), 'every restored automation comes back off');
  assert.equal(rows.find((r) => r.name === 'From someone else').folder, null, 'a drive root isn’t kept');
  assert.equal(rows.find((r) => r.name === 'Mine').folder, work);
});

test('the backup download needs the password; the old GET is gone', async () => {
  assert.notEqual((await call('GET', '/api/backup')).status, 200);
  assert.equal((await call('POST', '/api/backup', {})).status, 403);
  assert.equal((await call('POST', '/api/backup', { password: 'wrong one' })).status, 403);
  const ok = await call('POST', '/api/backup', { password: PASSWORD });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-disposition'), /meridian-backup-/);
  resetThrottleForTests();
});

test('the chat starts a task only in a folder the person wrote as a whole path', () => {
  const said = ['please fix the build in c:/users/alex/site and push'].join('\n');
  assert.equal(mentionsFolder(said, 'c:/users/alex/site'), true);
  assert.equal(mentionsFolder(said, 'c:/users/alex'), false, 'a parent of the folder they wrote');
  assert.equal(mentionsFolder(said, 'c:/users'), false);
  assert.equal(mentionsFolder(said, 'c:/users/alex/sit'), false, 'the start of a folder name');
  assert.equal(mentionsFolder(said, 'users/alex/site'), false, 'the middle of a path');
  assert.equal(mentionsFolder('work in "d:/repo".', 'd:/repo'), true);
  assert.equal(mentionsFolder('', 'd:/repo'), false);
});

test('wrong ingest tokens are limited per caller', async () => {
  ingestFailures.clear();
  let last;
  for (let i = 0; i < 21; i += 1) last = (await call('POST', '/api/ingest/1', { usage: [] }, { authorization: 'Bearer wrong-token' })).status;
  assert.equal(last, 429);
  ingestFailures.clear();
});

test('recovery codes: 60-bit, salted with scrypt, and old ones still work', () => {
  const { codes, hashes } = newRecoveryCodes(3);
  assert.match(codes[0], /^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  assert.ok(hashes.every((h) => h.startsWith('s1$')));
  assert.notEqual(hashes[0].split('$')[1], hashes[1].split('$')[1], 'each has its own salt');
  assert.equal(findRecovery(hashes, codes[1].toLowerCase()), 1);
  assert.equal(findRecovery(hashes, codes[1].replace(/-/g, ' ')), 1);
  assert.equal(findRecovery(hashes, 'AAAA-AAAA-AAAA'), -1);
  const legacy = [sha256('7KQ4M2XP')];
  assert.equal(findRecovery(legacy, '7kq4-m2xp'), 0);
  assert.equal(findRecovery(legacy, '7KQ4-M2XQ'), -1);
});

test('a recovery code still signs you in when the two-step secret can’t be decrypted', async () => {
  resetThrottleForTests();
  const { codes, hashes } = newRecoveryCodes(2);
  db.prepare("UPDATE users SET totp_secret_enc = 'not-decryptable', totp_last_step = NULL, recovery_hashes = ? WHERE username = 'owner'").run(JSON.stringify(hashes));
  const first = await call('POST', '/api/auth/login', { username: 'owner', password: PASSWORD });
  assert.equal(first.body.twoFactor, true);
  assert.equal((await call('POST', '/api/auth/login/verify', { challenge: first.body.challenge, code: '123456' })).status, 401, 'a 6-digit code can’t be checked, and is refused');
  assert.equal((await call('POST', '/api/auth/login/verify', { challenge: first.body.challenge, code: codes[0] })).status, 200);
  db.prepare("UPDATE users SET totp_secret_enc = NULL, recovery_hashes = NULL WHERE username = 'owner'").run();
});
