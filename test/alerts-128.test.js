// Alerts since 1.28: Clear read hides the alerts you've read (unread ones stay), and a hidden alert isn't raised
// again as new. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-alerts128-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, notify } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');

const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const base = `http://127.0.0.1:${srv.port}`;
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-acc-request': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});

test('Clear read hides read alerts and keeps unread ones', async () => {
  notify({ kind: 'budget', severity: 'warn', title: 'Budget', body: 'Close.', dedupe: 'budget:1:2026-12' });
  notify({ kind: 'sync_error', severity: 'err', title: 'Sync', body: 'Failed.', dedupe: 'sync:1:x' });
  const budget = db.prepare("SELECT id FROM notifications WHERE title = 'Budget'").get().id;
  assert.equal((await call('POST', `/api/notifications/${budget}/read`)).status, 200);
  const r = await call('DELETE', '/api/notifications/read');
  assert.equal(r.status, 200);
  assert.equal(r.json.removed, db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE cleared = 1').get().n);
  assert.ok(r.json.removed >= 1);
  const titles = buildState().notifications.map((n) => n.title).filter((t) => ['Budget', 'Sync'].includes(t));
  assert.deepEqual(titles, ['Sync'], 'only the unread one is left');
  assert.equal((await call('DELETE', '/api/notifications/read')).json.removed, 0, 'nothing more to clear');
});

test('a cleared alert isn’t raised again as new', () => {
  assert.equal(notify({ kind: 'budget', severity: 'warn', title: 'Budget', body: 'Close.', dedupe: 'budget:1:2026-12' }), false);
  assert.equal(buildState().notifications.some((n) => n.title === 'Budget'), false);
  assert.equal(buildState().notifications.find((n) => n.title === 'Sync').read, 0);
});

test('clearing needs you signed in', async () => {
  const saved = cookie;
  cookie = '';
  assert.equal((await call('DELETE', '/api/notifications/read')).status, 401);
  cookie = saved;
});
