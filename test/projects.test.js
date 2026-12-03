// Projects and Resume, from session logs written the way each app writes them, in a temporary folder. Resume never
// opens a real window here: the console opener is replaced with one that records what it would run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-projects-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
process.env.GEMINI_CLI_HOME = path.join(tmp, 'gemini-home');
process.env.COPILOT_HOME = path.join(tmp, 'copilot');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { db } = await import('../server/db.js');
const { readClaudeCode, readCodex, readGemini, readCopilot, claudeProjectDir } = await import('../server/local/logs.js');
const { saveSessions } = await import('../server/sync.js');
const { listProjects, resumeInfo, resumeSession, setConsoleOpenerForTests } = await import('../server/projects.js');
const { adapters } = await import('../server/adapters/index.js');
const { pruneUpdateAlerts } = await import('../server/updates.js');
const { demoProjects, demoState } = await import('../server/demo.js');

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const write = (file, lines) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Array.isArray(lines) ? lines.map((l) => JSON.stringify(l)).join('\n') : JSON.stringify(lines));
};
const ids = { claude: crypto.randomUUID(), codex: crypto.randomUUID(), gemini: crypto.randomUUID(), copilot: crypto.randomUUID() };

// Two real project folders, and one that's been deleted since.
const shop = path.join(tmp, 'work', 'shop-app');
const notes = path.join(tmp, 'work', 'Notes');
const gone = path.join(tmp, 'work', 'old-prototype');
fs.mkdirSync(shop, { recursive: true });
fs.mkdirSync(notes, { recursive: true });

// Claude Code files each session under its folder's path with every non-letter, non-digit as "-".
write(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', claudeProjectDir(shop), `${ids.claude}.jsonl`), [
  { type: 'user', sessionId: ids.claude, cwd: shop, timestamp: ago(120), message: { role: 'user', content: 'Fix the checkout bug' } },
  { type: 'assistant', sessionId: ids.claude, cwd: shop, timestamp: ago(110), message: { id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 200 } } },
]);
const oldClaude = crypto.randomUUID();
write(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', claudeProjectDir(gone), `${oldClaude}.jsonl`), [
  { type: 'user', sessionId: oldClaude, cwd: gone, timestamp: ago(3000), message: { role: 'user', content: 'Sketch a prototype' } },
]);
write(path.join(process.env.CODEX_HOME, 'sessions', '2026', '11', '29', `rollout-x-${ids.codex}.jsonl`), [
  // Same folder written in another case: on Windows it's the same project.
  { timestamp: ago(60), type: 'session_meta', payload: { id: ids.codex, cwd: process.platform === 'win32' ? shop.toUpperCase() : shop } },
  { timestamp: ago(60), type: 'turn_context', payload: { model: 'gpt-5-codex' } },
  { timestamp: ago(59), type: 'event_msg', payload: { type: 'user_message', message: 'Add tests for checkout' } },
  { timestamp: ago(58), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 500, cached_input_tokens: 0, output_tokens: 100 } } } },
]);
const geminiProject = path.join(process.env.GEMINI_CLI_HOME, '.gemini', 'tmp', 'shop-app');
fs.mkdirSync(geminiProject, { recursive: true });
fs.writeFileSync(path.join(geminiProject, '.project_root'), `${shop}\n`);
write(path.join(geminiProject, 'chats', `session-2026-11-29-${ids.gemini.slice(0, 8)}.json`), {
  sessionId: ids.gemini, projectHash: 'abc', startTime: ago(30), lastUpdated: ago(25),
  messages: [
    { id: 'm1', type: 'user', content: 'Explain the payment flow', timestamp: ago(30) },
    { id: 'm2', type: 'gemini', model: 'gemini-3-pro', tokens: { input: 300, output: 60, cached: 0 }, timestamp: ago(29) },
  ],
});
const oldGemini = path.join(process.env.GEMINI_CLI_HOME, '.gemini', 'tmp', '0123abcd');
write(path.join(oldGemini, 'chats', 'session-old.json'), { sessionId: crypto.randomUUID(), projectHash: 'def', startTime: ago(20), lastUpdated: ago(20), messages: [{ id: 'u', type: 'user', content: 'Hello', timestamp: ago(20) }] });
write(path.join(process.env.COPILOT_HOME, 'session-state', ids.copilot, 'events.jsonl'), [
  { type: 'session.start', timestamp: ago(15), data: { cwd: notes } },
  { type: 'user.message', timestamp: ago(14), data: { content: 'Review my notes app' } },
]);

const since = new Date(Date.now() - 30 * 86_400_000);
const addTool = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)").run(adapter, name, ago(0)).lastInsertRowid);
const tool = { claude: addTool('claude-code', 'Claude Code'), codex: addTool('codex', 'Codex'), gemini: addTool('gemini-cli', 'Gemini CLI'), copilot: addTool('copilot-cli', 'GitHub Copilot CLI') };

test('each app’s sessions now carry their full folder, Gemini’s from its .project_root', () => {
  const c = readClaudeCode({ since }).sessions;
  assert.equal(c.find((s) => s.id === ids.claude).cwd, shop);
  assert.equal(readCodex({ since }).sessions[0].cwd.toLowerCase(), shop.toLowerCase());
  const g = readGemini({ since }).sessions;
  const withRoot = g.find((s) => s.id === ids.gemini);
  assert.equal(withRoot.cwd, shop);
  assert.equal(withRoot.where, 'shop-app');
  assert.equal(g.find((s) => s.id !== ids.gemini).cwd, null, 'no .project_root: the folder isn’t known, not guessed');
  assert.equal(readCopilot({ since }).sessions[0].cwd, notes);
});

test('projects: sessions grouped by folder, with their apps, tokens and newest first', () => {
  saveSessions(tool.claude, readClaudeCode({ since }).sessions);
  saveSessions(tool.codex, readCodex({ since }).sessions);
  saveSessions(tool.gemini, readGemini({ since }).sessions);
  saveSessions(tool.copilot, readCopilot({ since }).sessions);
  const { projects } = listProjects();
  const names = projects.map((p) => p.name);
  assert.deepEqual(names.slice(0, 2), ['Notes', 'shop-app'], 'the most recently active first');
  assert.equal(names.at(-1), 'Folder not recorded', 'sessions without a folder come last');
  const shopP = projects.find((p) => p.name === 'shop-app');
  if (process.platform === 'win32') assert.equal(shopP.sessions, 3, 'the same folder in another case is the same project');
  assert.deepEqual(shopP.apps.map((a) => a.id).sort(), (process.platform === 'win32' ? ['claude-code', 'codex', 'gemini-cli'] : ['claude-code', 'gemini-cli']).sort());
  assert.equal(shopP.tokens, (process.platform === 'win32' ? 1200 + 600 : 1200) + 360);
  assert.equal(shopP.exists, true);
  assert.equal(shopP.items[0].name, 'Explain the payment flow', 'newest session first');
  const notesP = projects.find((p) => p.name === 'Notes');
  assert.equal(notesP.tokens, null, 'Copilot didn’t record tokens: unknown, not zero');
  const goneP = projects.find((p) => p.name === 'old-prototype');
  assert.equal(goneP.exists, false);
  assert.equal(goneP.items[0].resume, null);
  assert.match(goneP.items[0].resume_why, /no longer exists/);
  assert.equal(goneP.open_task_id, null);

  // The demo's sample projects have the same shape, so the page draws them the same way.
  const demo = demoProjects();
  assert.equal(demo.demo, true);
  for (const key of Object.keys(shopP)) assert.ok(key in demo.projects[0], `demo project is missing ${key}`);
  for (const key of Object.keys(shopP.items[0])) assert.ok(key in demo.projects[0].items[0], `demo session is missing ${key}`);
  for (const key of Object.keys(shopP.apps[0])) assert.ok(key in demo.projects[0].apps[0], `demo app is missing ${key}`);
  const ids = new Set(demoState().tasks.map((t) => t.id));
  for (const p of demo.projects) for (const i of p.items) assert.ok(ids.has(i.task_id), `${i.name} opens a demo task`);
  assert.deepEqual(demo.projects.map((p) => p.name), ['billing-service', 'website', 'handbook'], 'the most recently active first');
});

test('resume: each app’s own command, run in the session’s folder', () => {
  const calls = [];
  setConsoleOpenerForTests((command, args, opts) => {
    calls.push({ command, args, cwd: opts.cwd });
    return true;
  });
  const stub = { command: 'app.exe', prefix: [], env: {} };
  const saved = Object.fromEntries(['claude-code', 'codex', 'gemini-cli', 'copilot-cli'].map((k) => [k, adapters[k].resolve]));
  for (const k of Object.keys(saved)) adapters[k].resolve = () => stub;
  try {
    const task = (ext) => db.prepare('SELECT id FROM tasks WHERE external_id = ?').get(`session:${ext}`).id;
    const r1 = resumeSession(task(ids.claude));
    assert.deepEqual(calls.at(-1), { command: 'app.exe', args: ['--resume', ids.claude], cwd: shop });
    assert.equal(r1.command, `claude --resume ${ids.claude}`);
    assert.equal(r1.opened, true);
    resumeSession(task(ids.codex));
    assert.deepEqual(calls.at(-1).args, ['resume', ids.codex]);
    resumeSession(task(ids.gemini));
    assert.deepEqual(calls.at(-1), { command: 'app.exe', args: ['--resume', ids.gemini], cwd: shop });
    resumeSession(task(ids.copilot));
    assert.deepEqual(calls.at(-1), { command: 'app.exe', args: [`--resume=${ids.copilot}`], cwd: notes });

    assert.throws(() => resumeSession(task(oldClaude)), /no longer exists/, 'a deleted folder');
    const noFolder = db.prepare("SELECT t.*, i.adapter FROM tasks t JOIN integrations i ON i.id = t.integration_id WHERE t.integration_id = ? AND t.detail LIKE '%\"folder\":null%'").get(tool.gemini);
    assert.match(resumeInfo(noFolder, 'gemini-cli').reason, /didn’t record which folder/);
    assert.throws(() => resumeSession(999999), /no longer listed/);
    adapters['codex'].resolve = () => null;
    assert.throws(() => resumeSession(task(ids.codex)), /isn’t installed/);
    const before = calls.length;
    db.prepare("UPDATE tasks SET detail = json_set(detail, '$.session_id', 'not-a-uuid') WHERE external_id = ?").run(`session:${ids.claude}`);
    assert.throws(() => resumeSession(task(ids.claude)), /didn’t record an ID/);
    assert.equal(calls.length, before, 'nothing is run when a check fails');
  } finally {
    for (const [k, fn] of Object.entries(saved)) adapters[k].resolve = fn;
    setConsoleOpenerForTests(null);
  }
});

test('update alerts: only the newest version’s, and none for a version you have', () => {
  const add = (v) => db.prepare("INSERT INTO notifications(kind, severity, title, body, dedupe_key, created_at) VALUES('update', 'info', ?, 'b', ?, ?)").run(`Meridian ${v} is available`, `update:${v}`, ago(0));
  for (const v of ['1.10.0', '1.11.0', '1.12.0', '1.13.0', '1.14.0']) add(v);
  db.prepare("INSERT INTO notifications(kind, severity, title, body, created_at) VALUES('connection', 'err', 'Kept', 'b', ?)").run(ago(0));
  assert.equal(pruneUpdateAlerts('1.12.0', '1.14.0'), 4);
  assert.deepEqual(db.prepare("SELECT dedupe_key FROM notifications WHERE kind = 'update'").all().map((r) => r.dedupe_key), ['update:1.14.0']);
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE title = 'Kept'").get(), 'other alerts are left alone');
  assert.equal(pruneUpdateAlerts('1.14.0', '1.14.0'), 1, 'installing it clears its alert');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'update'").get().n, 0);
});

test('a Claude Code session moved to another folder resumes from the folder Claude filed it under', () => {
  // As the Claude desktop app does: a session starts in a scratch folder, moves to a project, then works in a subfolder.
  const savedHome = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude-moved');
  const calls = [];
  const savedResolve = adapters['claude-code'].resolve;
  try {
    const scratch = path.join(tmp, 'work', 'scratch-2026-11-17');
    const app = path.join(tmp, 'work', 'meridian app');
    const sub = path.join(app, 'server');
    fs.mkdirSync(sub, { recursive: true });
    const moved = crypto.randomUUID();
    write(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', claudeProjectDir(app), `${moved}.jsonl`), [
      { type: 'user', sessionId: moved, cwd: scratch, timestamp: ago(50), message: { role: 'user', content: 'Started in a scratch folder' } },
      { type: 'user', sessionId: moved, cwd: app, timestamp: ago(40), message: { role: 'user', content: 'Moved to the app' } },
      { type: 'user', sessionId: moved, cwd: sub, timestamp: ago(30), message: { role: 'user', content: 'Then into a subfolder' } },
    ]);
    // Filed under a folder none of its own folders encodes to (moved by hand, say): it can't be found again from here.
    const lost = crypto.randomUUID();
    write(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'C--Somewhere-Else', `${lost}.jsonl`), [
      { type: 'user', sessionId: lost, cwd: app, timestamp: ago(20), message: { role: 'user', content: 'Filed somewhere else' } },
    ]);
    const sessions = readClaudeCode({ since }).sessions;
    const m = sessions.find((s) => s.id === moved);
    assert.equal(m.cwd, app, 'its project is the folder Claude filed it under, not the scratch folder it started in');
    assert.equal(m.where, 'meridian app');
    assert.equal(m.resume_cwd, app);
    const l = sessions.find((s) => s.id === lost);
    assert.equal(l.cwd, app, 'still grouped with the folder it ran in');
    assert.equal(l.resume_cwd, null);

    saveSessions(addTool('claude-code', 'Claude Code (desktop)'), sessions);
    const row = (id) => db.prepare('SELECT t.*, i.adapter FROM tasks t JOIN integrations i ON i.id = t.integration_id WHERE t.external_id = ?').get(`session:${id}`);
    assert.equal(resumeInfo(row(moved), 'claude-code').folder, app);
    assert.match(resumeInfo(row(lost), 'claude-code').reason, /different folder/);
    const p = listProjects().projects.find((x) => x.folder === app);
    assert.equal(p.items.find((i) => i.name === 'Filed somewhere else').resume, null, 'no Resume button for it');

    adapters['claude-code'].resolve = () => ({ command: 'claude.exe', prefix: [], env: {} });
    setConsoleOpenerForTests((command, args, opts) => calls.push({ args, cwd: opts.cwd }));
    const r = resumeSession(row(moved).id);
    assert.deepEqual(calls.at(-1), { args: ['--resume', moved], cwd: app }, 'runs where Claude Code will find it, a folder with a space in its name too');
    assert.equal(r.command, `claude --resume ${moved}`);
    assert.throws(() => resumeSession(row(lost).id), /different folder/);
  } finally {
    process.env.CLAUDE_CONFIG_DIR = savedHome;
    adapters['claude-code'].resolve = savedResolve;
    setConsoleOpenerForTests(null);
  }
});
