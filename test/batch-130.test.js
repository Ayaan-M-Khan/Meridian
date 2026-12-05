// 1.30: snoozed alerts, skipping an automation's next run, pausing automations at the spending ceiling, your notes
// in Ctrl+P search, and the 12-week activity grid on Statistics. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-batch130-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db, getSettings, notify } = await import('../server/db.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { evaluateAlerts } = await import('../server/alerts.js');
const { activityDays } = await import('../server/review.js');
const { searchEverything } = await import('../server/search.js');
const { listAutomations, runDueAutomations } = await import('../server/automations.js');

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

const now = new Date();
const iso = (daysAgo) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(iso(0)).lastInsertRowid);
const addTask = (status, runner, daysAgo = 0, name = 'Run') => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, result, started_at, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, 'Done.', ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, status, runner, iso(daysAgo), iso(daysAgo), iso(daysAgo), iso(daysAgo)).lastInsertRowid);

test('setup', async () => {
  assert.equal((await call('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
});

test('snooze: hidden for now, back unread later, left alone by Mark all read and Clear read', async () => {
  notify({ kind: 'security', severity: 'warn', title: 'Snooze me', body: 'x', dedupe: 'snz-1' });
  const id = db.prepare("SELECT id FROM notifications WHERE dedupe_key = 'snz-1'").get().id;
  assert.equal((await call('POST', `/api/notifications/${id}/snooze`, { until: 'next-year' })).status, 400);
  assert.equal((await call('POST', `/api/notifications/${id}/snooze`, { until: '2099-01-01T00:00:00Z' })).status, 400);
  assert.equal((await call('POST', '/api/notifications/1e3/snooze', { until: 'hour' })).status, 404);
  assert.equal((await call('POST', '/api/notifications/999999/snooze', { until: 'hour' })).status, 404);
  const r = await call('POST', `/api/notifications/${id}/snooze`, { until: 'hour' });
  assert.equal(r.status, 200);
  const late = Date.parse(r.json.snoozed_until) - Date.now();
  assert.ok(late > 3500_000 && late <= 3600_000);
  let st = buildState();
  assert.ok(!st.notifications.some((n) => n.id === id));
  assert.equal(st.snoozed, 1);
  await call('POST', '/api/notifications/read-all');
  await call('DELETE', '/api/notifications/read');
  const row = db.prepare('SELECT read, cleared FROM notifications WHERE id = ?').get(id);
  assert.equal(row.read, 0);
  assert.equal(row.cleared, null);
  // Tomorrow means 8 am tomorrow, this computer's time.
  const t = await call('POST', `/api/notifications/${id}/snooze`, { until: 'tomorrow' });
  const at = new Date(t.json.snoozed_until);
  assert.equal(at.getHours(), 8);
  assert.ok(at.getTime() > Date.now());
  // Its time comes: back, unread.
  db.prepare('UPDATE notifications SET snoozed_until = ? WHERE id = ?').run(iso(0.01), id);
  st = buildState();
  assert.equal(st.notifications.find((n) => n.id === id)?.read, 0);
  assert.equal(st.snoozed, 0);
  // Wake brings back every snoozed alert now.
  await call('POST', `/api/notifications/${id}/snooze`, { until: 'hour' });
  assert.equal((await call('POST', '/api/notifications/wake')).json.woken, 1);
  assert.ok(buildState().notifications.some((n) => n.id === id));
});

test('skip next run: moves to the time after, undo puts it back, refused where there is nothing to skip', async () => {
  const a = Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES('Daily', 'Sum up', 'task', '{"every":"day","at":"09:00"}', 1, ?)`).run(iso(0)).lastInsertRowid);
  // Give it its usual next time.
  await call('PATCH', `/api/automations/${a}`, { enabled: true });
  const before = listAutomations().find((x) => x.id === a);
  assert.equal(before.skipped, false);
  const r = await call('POST', `/api/automations/${a}/skip`);
  assert.equal(r.status, 200);
  assert.equal(Date.parse(r.json.next_run_at) - Date.parse(before.next_run_at), 86_400_000);
  assert.equal(r.json.skipped, true);
  const u = await call('POST', `/api/automations/${a}/skip`, { undo: true });
  assert.equal(u.json.next_run_at, before.next_run_at);
  assert.equal(u.json.skipped, false);
  const m = Number(db.prepare(`INSERT INTO automations(name, prompt, mode, schedule, enabled, created_at) VALUES('Mine', 'Go', 'task', '{"every":"manual"}', 1, ?)`).run(iso(0)).lastInsertRowid);
  assert.equal((await call('POST', `/api/automations/${m}/skip`)).status, 400);
  assert.equal((await call('POST', '/api/automations/424242/skip')).status, 404);
  await call('PATCH', `/api/automations/${a}`, { enabled: false });
  assert.equal((await call('POST', `/api/automations/${a}/skip`)).status, 400);
});

test('pause at the ceiling: off by default, once a month when on, and resuming sticks', async () => {
  assert.equal(getSettings().pause_at_ceiling, false);
  const tool = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('openai', 'Spendy', 'tracked', ?)").run(iso(0)).lastInsertRowid);
  db.prepare("INSERT INTO usage_daily(integration_id, day, model, source, cost_usd) VALUES(?, ?, '', 'manual', 50)").run(tool, now.toISOString().slice(0, 10));
  await call('PUT', '/api/settings', { monthly_ceiling_usd: 10 });
  evaluateAlerts();
  assert.equal(getSettings().automations_paused, false, 'not paused unless you asked');
  // The month it paused in can't be set from outside.
  await call('PUT', '/api/settings', { ceiling_paused_month: now.toISOString().slice(0, 7) });
  assert.equal(getSettings().ceiling_paused_month, null);
  assert.equal((await call('PUT', '/api/settings', { pause_at_ceiling: 'yes please' })).status, 200);
  assert.equal(getSettings().pause_at_ceiling, true);
  evaluateAlerts();
  assert.equal(getSettings().automations_paused, true);
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE dedupe_key LIKE 'ceiling-pause:%'").get());
  // Paused: nothing due runs.
  runDueAutomations();
  await call('PUT', '/api/settings', { automations_paused: false });
  evaluateAlerts();
  assert.equal(getSettings().automations_paused, false, 'turning them back on sticks for the month');
  await call('PUT', '/api/settings', { pause_at_ceiling: false, monthly_ceiling_usd: 0 });
});

test('Ctrl+P search finds your note and says so', async () => {
  const id = addTask('completed', 'claude-code', 0, 'Quarterly numbers');
  db.prepare('UPDATE tasks SET note = ? WHERE id = ?').run('Remember the wombat totals for Friday', id);
  const hit = searchEverything('wombat').results.find((r) => r.id === id);
  assert.equal(hit?.where, 'Your note');
  assert.match(hit.snippet, /wombat/);
  // Wildcards in the query are taken literally.
  assert.equal(searchEverything('%%').results.length, 0);
});

test('activity: 84 days, oldest first, completed and failed per day, sessions left out', async () => {
  addTask('completed', 'codex', 0);
  addTask('failed', 'codex', 0);
  addTask('completed', 'codex', 100);
  const sess = addTask('completed', 'claude-code', 0);
  db.prepare("UPDATE tasks SET kind = 'session' WHERE id = ?").run(sess);
  const days = activityDays(now);
  assert.equal(days.length, 84);
  assert.ok(days[0].day < days.at(-1).day);
  const today = days.at(-1);
  assert.equal(today.day, now.toISOString().slice(0, 10));
  const expect = db.prepare(`SELECT SUM(status = 'completed') AS c, SUM(status = 'failed') AS f FROM tasks WHERE runner IS NOT NULL AND (kind IS NULL OR kind != 'session')
    AND finished_at >= ?`).get(`${today.day}T00:00:00.000Z`);
  assert.equal(today.completed, expect.c);
  assert.equal(today.failed, expect.f);
  assert.ok(days.every((d) => Number.isInteger(d.completed) && Number.isInteger(d.failed)));
  const stats = await call('GET', '/api/stats');
  assert.equal(stats.json.activity?.length, 84);
});
