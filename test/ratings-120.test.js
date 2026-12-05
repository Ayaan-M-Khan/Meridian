// Ratings since 1.20: the full list filters by kind of work, downloads as CSV that a spreadsheet can't run as formulas,
// and an AI's ratings come by month for its page. Runs in its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-ratings120-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = path.join(tmp, 'acc.db');
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');

const { db } = await import('../server/db.js');
const { startServer } = await import('../server/app.js');
const { ratingsCsv } = await import('../server/stats.js');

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
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, body: json, text, headers: res.headers };
  };
}

const now = new Date().toISOString();
const integ = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-assistant', 'Assistant (built in)', 'tracked', ?)").run(now).lastInsertRowid);
const addTask = (name, runner, category) => Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, status, runner, category, finished_at, created_at, updated_at)
  VALUES(?, ?, ?, 'completed', ?, ?, ?, ?, ?)`).run(integ, `t-${crypto.randomUUID()}`, name, runner, category, now, now, now).lastInsertRowid);
// Titles as an AI might have written them, including ones a spreadsheet would run.
const ids = {
  formula: addTask('=HYPERLINK("http://example.invalid","click")', 'claude-code', 'writing'),
  plus: addTask('+1 for "quotes", and commas', 'claude-code', 'debug'),
  at: addTask('@SUM(A1)', 'codex', 'debug'),
  minus: addTask('-2+3', 'codex', 'research'),
  plain: addTask('A plain report', 'claude-code', 'research'),
};
const me = browser();
const monthAgo = (n) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 10)).toISOString();
};

test('filters by kind of work, and lists the kinds you rated', async () => {
  assert.equal((await me('POST', '/api/auth/setup', { username: 'owner', password: 'Correct-Horse-Battery-42', setupCode: srv.setupCode })).status, 200);
  for (const [id, engine, value] of [[ids.formula, 'claude-code', 1], [ids.plus, 'claude-code', -1], [ids.at, 'codex', 1], [ids.minus, 'codex', -1], [ids.plain, 'claude-code', 1]]) {
    assert.equal((await me('POST', `/api/tasks/${id}/rate`, { part: 'result', engine, value })).status, 200);
  }
  const all = (await me('GET', '/api/ratings')).body;
  assert.deepEqual(all.kinds_rated, [{ kind: 'debug', label: 'Debugging', n: 2 }, { kind: 'research', label: 'Research', n: 2 }, { kind: 'writing', label: 'Writing', n: 1 }]);
  assert.equal(all.kind, null);
  const debug = (await me('GET', '/api/ratings?kind=debug')).body;
  assert.deepEqual([debug.total, debug.kind, debug.rows.every((r) => r.kind === 'Debugging')], [2, 'debug', true]);
  const three = (await me('GET', '/api/ratings?kind=research&engine=codex&value=poor')).body;
  assert.deepEqual(three.rows.map((r) => r.task_id), [ids.minus]);
  for (const bad of ['nonsense', '__proto__', 'constructor', 'Debug', 'toString']) assert.equal((await me('GET', `/api/ratings?kind=${bad}`)).status, 400, bad);
  // Ratings kept from before kinds of work: counted as General.
  db.prepare('UPDATE ratings SET category = NULL WHERE task_id = ?').run(ids.plain);
  assert.deepEqual((await me('GET', '/api/ratings?kind=general')).body.rows.map((r) => r.task_id), [ids.plain]);
});

test('Download CSV: what the list shows, safe to open in a spreadsheet, only for you', async () => {
  const r = await me('GET', '/api/ratings/export');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/csv; charset=utf-8/);
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="meridian-ratings-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.ok(r.text.startsWith('﻿'), 'marked as UTF-8 for spreadsheets');
  const lines = r.text.slice(1).split('\r\n').filter(Boolean);
  assert.equal(lines[0], 'rated_at_utc,ai,part,kind_of_work,rating,reason,rated_in,title');
  assert.equal(lines.length, 6);
  // Nothing a spreadsheet would run: every cell starting =, +, - or @ is prefixed.
  const csv = ratingsCsv();
  assert.ok(csv.includes(`"'=HYPERLINK(""http://example.invalid"",""click"")"`), csv);
  assert.ok(csv.includes(`"'+1 for ""quotes"", and commas"`));
  assert.ok(csv.includes(`,'@SUM(A1)\r\n`));
  assert.ok(csv.includes(`,'-2+3\r\n`));
  for (const line of lines.slice(1)) for (const cell of line.split(',')) assert.ok(!/^"?[=+@-]/.test(cell), `${cell} in ${line}`);
  // Filtered like the list.
  const poor = (await me('GET', '/api/ratings/export?value=poor&kind=debug')).text.slice(1).split('\r\n').filter(Boolean);
  assert.equal(poor.length, 2);
  assert.ok(poor[1].includes('Not good') && poor[1].includes('Debugging'));
  for (const q of ['kind=x', 'value=meh', 'engine=Bad%20Id']) assert.equal((await me('GET', `/api/ratings/export?${q}`)).status, 400, q);
  assert.equal((await browser()('GET', '/api/ratings/export')).status, 401, 'signed out');
});

test('an AI’s ratings by month: the last six, oldest first, empty months included', async () => {
  const one = db.prepare("SELECT id FROM ratings WHERE engine = 'claude-code' ORDER BY id LIMIT 1").get().id;
  db.prepare('UPDATE ratings SET at = ? WHERE id = ?').run(monthAgo(2), one);
  db.prepare("INSERT INTO ratings(task_id, part, engine, category, value, at) VALUES(?, 'answer', 'claude-code', 'writing', -1, ?)").run(ids.formula, monthAgo(7));
  const cc = (await me('GET', '/api/ratings?engine=claude-code')).body;
  assert.equal(cc.months.length, 6);
  assert.deepEqual(cc.months.map((m) => m.month), [5, 4, 3, 2, 1, 0].map((n) => monthAgo(n).slice(0, 7)));
  assert.deepEqual(cc.months.map((m) => [m.up, m.down]), [[0, 0], [0, 0], [0, 0], [1, 0], [0, 0], [1, 1]], 'older than six months is left out');
  assert.equal((await me('GET', '/api/ratings')).body.months, undefined, 'only for one AI');
});
