import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-local-'));
process.env.ACC_DATA_DIR = path.join(tmp, 'data');
process.env.ACC_DB_PATH = ':memory:';
process.env.ACC_MASTER_KEY = crypto.randomBytes(32).toString('hex');
// Point every CLI's home at empty test folders, so the real logs on this computer are never read.
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.CODEX_HOME = path.join(tmp, 'codex');
process.env.GEMINI_CLI_HOME = path.join(tmp, 'gemini-home');

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const { db } = await import('../server/db.js');
const { unwrapShim } = await import('../server/local/cli.js');
const { readClaudeCode, readCodex, readGemini } = await import('../server/local/logs.js');
const { claudeCode } = await import('../server/adapters/local.js');
const { syncIntegration } = await import('../server/sync.js');
const { buildState } = await import('../server/state.js');
const { startServer } = await import('../server/app.js');
const { createThread, sendMessage, threadView } = await import('../server/assistant.js');
const { startClaudeTask } = await import('../server/runner.js');
const { startTeamTask, teamLineup, verdictOf, setTeamTestHooks, straggleWait } = await import('../server/team.js');
const { setClaudeClientForTests } = await import('../server/claude.js');
const { copilotCli, cursorCli, geminiCli, antigravityCli } = await import('../server/adapters/local.js');
const { readCopilot } = await import('../server/local/logs.js');
process.env.COPILOT_HOME = path.join(tmp, 'copilot');

claudeCode.resolve = () => ({ command: process.execPath, prefix: [FAKE], env: {}, path: FAKE });
const srv = await startServer({ port: 0 });
after(() => {
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const write = (file, lines) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'));
};
const waitFor = async (fn, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out');
};

test('npm .cmd launchers are unwrapped to the program they run', () => {
  const shim = '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\nendLocal & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
  const r = unwrapShim(path.join(tmp, 'npm', 'claude.cmd'), shim);
  assert.equal(r.prefix[0], path.join(tmp, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'));
  const exe = unwrapShim(path.join(tmp, 'npm', 'codex.cmd'), '"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.exe"   %*');
  assert.equal(exe.command, path.join(tmp, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.exe'));
  assert.deepEqual(exe.prefix, []);
});

test('Claude Code logs: tokens per day and model, each response counted once, sessions named', () => {
  const day = new Date().toISOString().slice(0, 10);
  const ts = `${day}T09:00:00.000Z`;
  const usage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 };
  const msg = (id, model = 'claude-opus-5-5') => ({ type: 'assistant', sessionId: 's1', requestId: `r-${id}`, timestamp: ts, cwd: '/work/billing', message: { id, model, usage } });
  write(path.join(tmp, 'claude', 'projects', 'p1', 's1.jsonl'), [
    { type: 'user', sessionId: 's1', timestamp: ts, cwd: '/work/billing', message: { role: 'user', content: 'Fix the failing invoice test' } },
    msg('m1'), msg('m1'), // the same response, written once per content block
    msg('m2'),
    { type: 'assistant', sessionId: 's1', timestamp: ts, message: { id: 'syn', model: '<synthetic>', usage } },
    { type: 'custom-title', sessionId: 's1', customTitle: 'Invoice test fix' },
    '{"type":"assistant","truncated',
  ]);
  write(path.join(tmp, 'claude', 'projects', 'p1', 's1', 'subagents', 'agent-x.jsonl'), [msg('m3', 'claude-haiku-5-5')]);
  const ws = path.join(tmp, 'data', 'assistant-workspace');
  write(path.join(tmp, 'claude', 'projects', 'p2', 's2.jsonl'), [{ ...msg('m4'), sessionId: 's2', cwd: ws }]);

  const r = readClaudeCode({ since: new Date(Date.now() - 86_400_000), workspace: ws });
  const opus = r.rows.find((x) => x.model === 'claude-opus-5-5');
  assert.equal(opus.requests, 3, 'm1 once, m2, and the app’s own run m4');
  assert.equal(opus.input_tokens, 30);
  assert.equal(opus.cache_read_tokens, 900);
  assert.equal(r.rows.find((x) => x.model === 'claude-haiku-5-5').requests, 1, 'subagent usage counts');
  assert.deepEqual(r.sessions.map((s) => s.name), ['Invoice test fix'], 'subagents and the app’s own runs are not sessions');
  assert.equal(r.sessions[0].where, 'billing');
});

test('Codex logs: usage from token_count totals, plan limits from the newest report', () => {
  const day = new Date().toISOString().slice(0, 10);
  const at = (m) => `${day}T10:0${m}:00.000Z`;
  const tc = (m, input, cached, output, used) => ({
    timestamp: at(m), type: 'event_msg',
    payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output } }, rate_limits: { primary: { used_percent: used, window_minutes: 300, resets_at: 1_900_000_000 }, plan_type: 'plus' } },
  });
  write(path.join(tmp, 'codex', 'sessions', '2026', '11', '18', 'rollout-a.jsonl'), [
    { timestamp: at(0), type: 'session_meta', payload: { id: 'c1', cwd: '/work/api' } },
    { timestamp: at(0), type: 'turn_context', payload: { model: 'gpt-5-codex' } },
    { timestamp: at(1), type: 'event_msg', payload: { type: 'user_message', message: 'Add pagination to /orders' } },
    tc(2, 1000, 400, 100, 10),
    tc(3, 1000, 400, 100, 12), // a repeated report without new usage
    tc(4, 1800, 900, 250, 15),
  ]);
  const r = readCodex({ since: new Date(Date.now() - 86_400_000) });
  assert.equal(r.rows.length, 1);
  const row = r.rows[0];
  assert.equal(row.model, 'gpt-5-codex');
  assert.equal(row.requests, 2);
  assert.equal(row.input_tokens + row.cache_read_tokens, 1800);
  assert.equal(row.cache_read_tokens, 900);
  assert.equal(row.output_tokens, 250);
  assert.equal(r.limits.primary.used_percent, 15);
  assert.equal(r.limits.plan, 'plus');
  assert.equal(r.sessions[0].name, 'Add pagination to /orders');
});

test('Gemini CLI chats: per-message tokens, updates applied', () => {
  const day = new Date().toISOString().slice(0, 10);
  write(path.join(tmp, 'gemini-home', '.gemini', 'tmp', 'abc', 'chats', 'session-x.jsonl'), [
    { sessionId: 'g1', projectHash: 'abc', startTime: `${day}T08:00:00.000Z`, lastUpdated: `${day}T08:00:00.000Z` },
    { id: 'u1', timestamp: `${day}T08:00:01.000Z`, type: 'user', content: 'Explain this stack trace' },
    { id: 'a1', timestamp: `${day}T08:00:05.000Z`, type: 'gemini', model: 'gemini-2.5-pro', content: 'It means…', tokens: { input: 500, output: 80, cached: 200, thoughts: 20, tool: 0, total: 600 } },
    { $set: { summary: 'Stack trace help' } },
  ]);
  const r = readGemini({ since: new Date(Date.now() - 86_400_000) });
  assert.deepEqual(r.rows[0], { day, model: 'gemini-2.5-pro', input_tokens: 300, output_tokens: 100, cache_read_tokens: 200, cache_write_tokens: 0, requests: 1 });
  assert.equal(r.sessions[0].name, 'Stack trace help');
});

let ccId;
test('connecting Claude Code reads its sign-in and makes it the assistant', async () => {
  const { lastInsertRowid } = db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('claude-code', 'Claude Code', 'pending', ?)").run(new Date().toISOString());
  ccId = Number(lastInsertRowid);
  claudeCode.forgetStatus();
  const r = await syncIntegration(ccId);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.status, 'ok');
  const s = buildState();
  const tool = s.tools.find((t) => t.id === ccId);
  assert.equal(tool.account.email, 'test@example.com');
  assert.equal(tool.version, '9.9.9');
  assert.equal(s.engine.id, 'claude-code', 'a signed-in CLI is used before an API key');
  assert.ok(s.tasks.some((t) => t.kind === 'session' && t.name === 'Invoice test fix'));
});

test('a signed-out CLI is not used, and says why', async () => {
  process.env.FAKE_CLAUDE_SIGNED_OUT = '1';
  claudeCode.forgetStatus();
  await syncIntegration(ccId);
  const s = buildState();
  assert.equal(s.tools.find((t) => t.id === ccId).status, 'signin');
  assert.equal(s.engines.find((e) => e.id === 'claude-code').reason, 'Claude Code isn’t signed in.');
  delete process.env.FAKE_CLAUDE_SIGNED_OUT;
  claudeCode.forgetStatus();
  await syncIntegration(ccId);
});

test('the chat runs through Claude Code and its app functions work over the bridge', async () => {
  const { lastInsertRowid } = db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('custom-agent', 'Agent', 'tracked', ?)").run(new Date().toISOString());
  const agentId = Number(lastInsertRowid);
  const log = path.join(tmp, 'fake.log');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [{ tool: 'set_tool_budget', input: { tool_id: agentId, budget_usd: 42 } }], text: 'Done: the budget is $42.' });
  const thread = createThread();
  const events = [];
  await sendMessage(thread.id, 'Set the Agent budget to $42', (e) => events.push(e), { engine: 'claude-code' });

  assert.equal(db.prepare('SELECT budget_usd FROM integrations WHERE id = ?').get(agentId).budget_usd, 42);
  assert.ok(events.some((e) => e.type === 'tool_done' && e.ok), JSON.stringify(events));
  assert.ok(!events.some((e) => 'call' in e), 'internal fields are not sent to the browser');
  const view = threadView(thread.id);
  assert.deepEqual(view.items.map((i) => i.role), ['user', 'assistant', 'action', 'assistant']);
  assert.equal(view.items.at(-1).text, 'Done: the budget is $42.');
  assert.equal(view.engine, 'claude-code');
  const run = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(run[0].args.includes('--tools') && run[0].args.includes('--strict-mcp-config'), 'built-in tools are switched off');
  assert.equal(run[1].results[0].isError, false);

  // A second message carries the conversation so far in the prompt.
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Still $42.' });
  await sendMessage(thread.id, 'What is it now?', () => {}, { engine: 'claude-code' });
  const second = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-2);
  assert.match(second.prompt, /Set the Agent budget to \$42/);
  assert.match(second.prompt, /What is it now\?/);
  const stored = JSON.parse(db.prepare('SELECT messages FROM assistant_threads WHERE id = ?').get(thread.id).messages);
  const uses = stored.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_use');
  const results = stored.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result');
  assert.deepEqual(uses.map((b) => b.id), results.map((b) => b.tool_use_id), 'every tool call has its result, so the API engine can continue it');
  delete process.env.FAKE_CLAUDE_LOG;
});

test('a background task runs through Claude Code with live progress', async () => {
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [{ tool: 'report_progress', input: { percent: 50, step: 'Halfway' } }], text: '# Report\nAll good.' });
  const t = startClaudeTask({ name: 'Write report', instructions: 'Write it.', engine: 'claude-code' });
  const done = await waitFor(() => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id);
    return row.status === 'completed' || row.status === 'failed' ? row : null;
  });
  assert.equal(done.status, 'completed', done.error ?? '');
  assert.equal(done.result, '# Report\nAll good.');
  assert.equal(done.runner, 'claude-code');
  const pts = db.prepare('SELECT progress FROM task_progress WHERE task_id = ? ORDER BY at').all(t.id).map((r) => r.progress);
  assert.deepEqual(pts, [0, 50]);
  const view = buildState().tasks.find((x) => x.id === t.id);
  assert.equal(view.runner_label, 'Claude Code');
});

test('Copilot and Cursor runs: no shell, file writes only when editing, the app’s functions over MCP', () => {
  const mcp = { command: 'node', args: ['bridge.cjs', 'http://x', 'tok'], env: {}, runDir: path.join(tmp, 'cur') };
  const read = copilotCli.engine.invocation({ system: 'S', prompt: 'P', mcp: null, access: 'read' }).args;
  assert.deepEqual(read.slice(0, 2), ['-p', 'S\n\n---\n\nP']);
  assert.ok(read.includes('--deny-tool') && read[read.indexOf('--deny-tool') + 1] === 'shell');
  assert.ok(read.join(' ').includes('--deny-tool write'));
  const edit = copilotCli.engine.invocation({ system: 'S', prompt: 'P', mcp, access: 'edit' }).args;
  assert.ok(edit.join(' ').includes('--allow-tool write'));
  const cfg = JSON.parse(edit[edit.indexOf('--additional-mcp-config') + 1]);
  assert.equal(cfg.mcpServers.acc.command, 'node');
  assert.ok(edit.join(' ').includes('--allow-tool acc'));
  const long = copilotCli.engine.invocation({ system: 'S', prompt: 'x'.repeat(60_000), access: 'none' }).args[1];
  assert.ok(long.length < 27_000 && long.includes('characters left out'), 'long prompts fit on a Windows command line');

  const cur = cursorCli.engine.invocation({ system: 'S', prompt: 'P', mcp, access: 'none', cwd: tmp });
  assert.equal(cur.cwd, mcp.runDir, 'Cursor runs where its per-run .cursor/mcp.json is');
  assert.ok(cur.args.includes('--approve-mcps'));
  assert.ok(cursorCli.engine.invocation({ system: 'S', prompt: 'P', access: 'read', cwd: tmp }).args.join(' ').includes('--mode ask'));
  const ok = cursorCli.engine.parser().finish({ code: 0, stdout: '{"type":"result","subtype":"success","is_error":false,"result":"Hello"}\n', stderr: '' });
  assert.equal(ok.text, 'Hello');
  const signedOut = cursorCli.engine.parser().finish({ code: 1, stdout: '', stderr: 'Error: Not authenticated. Run agent login.' });
  assert.match(signedOut.error, /isn’t signed in/);
  const cp = copilotCli.engine.parser().finish({ code: 1, stdout: '', stderr: 'Error: No authentication information found.' });
  assert.match(cp.error, /isn’t signed in/);
});

test('Copilot sessions are read defensively from its session folder', () => {
  const day = new Date().toISOString().slice(0, 10);
  write(path.join(tmp, 'copilot', 'session-state', 'abc-123', 'events.jsonl'), [
    { type: 'session.start', timestamp: `${day}T07:00:00.000Z`, data: { cwd: '/work/site' } },
    { type: 'user.message', timestamp: `${day}T07:00:01.000Z`, data: { content: 'Add a dark mode toggle' } },
    { type: 'assistant.usage', timestamp: `${day}T07:00:09.000Z`, data: { model: 'gpt-5', usage: { inputTokens: 1200, outputTokens: 300 } } },
    'not json',
  ]);
  const r = readCopilot({ since: new Date(Date.now() - 86_400_000) });
  assert.equal(r.sessions[0].name, 'Add a dark mode toggle');
  assert.equal(r.sessions[0].where, 'site');
  assert.equal(r.rows[0].input_tokens, 1200);
  assert.equal(r.rows[0].output_tokens, 300);
});

test('review verdicts', () => {
  assert.equal(verdictOf('VERDICT: APPROVE\nLooks good.'), 'approve');
  assert.equal(verdictOf('**VERDICT: CHANGES**\n1. The FAQ is missing.'), 'changes');
  assert.equal(verdictOf('1. The headline is wrong.'), 'changes', 'a numbered list of problems without a verdict line counts as changes');
  assert.equal(verdictOf('All good, ship it.'), 'approve');
});

const fakeApi = (replies) => ({
  messages: {
    stream() {
      const text = replies.shift() ?? '(none)';
      if (text instanceof Error) return { on() { return this; }, finalMessage: async () => { throw text; } };
      return { on() { return this; }, finalMessage: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 50, output_tokens: 10 }, content: [{ type: 'text', text }] }) };
    },
  },
});
const teamDir = (name) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  process.env.FAKE_CLAUDE_TEAM_DIR = dir;
  return dir;
};
const finished = (id) => waitFor(() => {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  return row.status === 'completed' || row.status === 'failed' ? row : null;
}, 30_000);

test('an AI team task splits the work: plan, build, review, debug, fix, final check', async () => {
  const api = fakeApi(['VERDICT: CHANGES\n1. The prices are missing.', 'Cause: the plan never asked for prices. Fix: add a price to each service.', 'VERDICT: APPROVE']);
  setClaudeClientForTests(api);
  teamDir('team-text');
  process.env.FAKE_CLAUDE_TEAM = JSON.stringify({ Planner: ['1. Headline\n2. Three services'], Builder: ['Draft one', 'Draft two, with prices'] });
  try {
    const lineup = teamLineup();
    assert.equal(lineup.builder.id, 'claude-code');
    assert.equal(lineup.planner.id, 'claude-code', 'Codex plans first; without it, the next in line');
    assert.equal(lineup.reviewer.id, 'claude-api', 'the reviewer is a different AI from the builder when one is ready');
    assert.equal(lineup.debugger.id, 'claude-api');

    const t = startTeamTask({ goal: 'Write a page for a dog-walking business' });
    const done = await finished(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    assert.ok(done.result.startsWith('Draft two, with prices'), done.result);
    assert.match(done.result, /How the team worked/);
    const d = JSON.parse(done.detail);
    assert.deepEqual(d.stages.map((s) => `${s.key}:${s.status}`), ['plan:done', 'build:done', 'review:done', 'debug:done', 'fix:done', 'check:done']);
    assert.equal(d.stages.find((s) => s.key === 'review').verdict, 'changes');
    assert.equal(d.stages.find((s) => s.key === 'check').verdict, 'approve');
    const pts = db.prepare('SELECT progress FROM task_progress WHERE task_id = ? ORDER BY at, rowid').all(t.id).map((r) => r.progress);
    assert.ok(pts.length >= 6 && pts.every((p, i) => i === 0 || p >= pts[i - 1]), `progress only goes up: ${pts}`);
    const view = buildState().tasks.find((x) => x.id === t.id);
    assert.equal(view.runner_label, 'AI team');
    assert.equal(view.team.stages.length, 6);
    assert.equal(view.team.stages[0].engine_label, 'Claude Code');
  } finally {
    setClaudeClientForTests(null);
  }
});

test('in a folder, only the builder may change files, and an approved review ends the run', async () => {
  const dir = teamDir('team-folder');
  const project = path.join(tmp, 'project');
  fs.mkdirSync(path.join(project, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(project, 'index.html'), '<main>\n  <h1>Dogs</h1>\n</main>\n');
  fs.writeFileSync(path.join(project, 'old.txt'), 'remove me\n');
  fs.writeFileSync(path.join(project, 'same.txt'), 'untouched\n');
  process.env.FAKE_CLAUDE_TEAM = JSON.stringify({ Planner: ['1. Edit index.html'], Builder: ['Changed index.html'], Reviewer: ['VERDICT: APPROVE'] });
  // The builder adds a footer, a new file and one in node_modules (not read), and deletes a file.
  process.env.FAKE_CLAUDE_WRITES = JSON.stringify({ Builder: {
    'index.html': '<main>\n  <h1>Dogs</h1>\n</main>\n<footer>Call us</footer>\n', 'notes.md': '# Notes\n', 'node_modules/pkg/x.js': 'x', 'old.txt': null,
  } });
  let t;
  let done;
  try {
    t = startTeamTask({ goal: 'Add a footer', folder: project });
    done = await finished(t.id);
  } finally {
    delete process.env.FAKE_CLAUDE_WRITES;
  }
  assert.equal(done.status, 'completed', done.error ?? '');
  // What changed: read from the folder before and after, with a diff of each text file.
  const { taskChanges } = await import('../server/changes.js');
  const c = taskChanges(t.id);
  assert.deepEqual(c.list.map((f) => `${f.change} ${f.path}`), ['changed index.html', 'added notes.md', 'deleted old.txt']);
  assert.equal(c.files, 3);
  assert.deepEqual([c.added, c.removed], [2, 1]);
  const html = c.list[0];
  assert.deepEqual([html.added, html.removed], [1, 0]);
  assert.equal(html.diff, '@@ -1,3 +1,4 @@\n <main>\n   <h1>Dogs</h1>\n </main>\n+<footer>Call us</footer>');
  assert.equal(c.folder, fs.realpathSync.native(project));
  assert.deepEqual(buildState().tasks.find((x) => x.id === t.id).changes, { files: 3, added: 2, removed: 1, put_back: 0 });
  // Put back: the folder is as it was before the team ran (node_modules isn't read, so it's left alone).
  assert.equal(c.put_back_ready, true);
  const { putBack } = await import('../server/changes.js');
  const back = putBack(t.id);
  assert.deepEqual(back.put_back, ['index.html', 'notes.md', 'old.txt']);
  assert.deepEqual(back.skipped, []);
  assert.equal(fs.readFileSync(path.join(project, 'index.html'), 'utf8'), '<main>\n  <h1>Dogs</h1>\n</main>\n');
  assert.equal(fs.readFileSync(path.join(project, 'old.txt'), 'utf8'), 'remove me\n');
  assert.equal(fs.existsSync(path.join(project, 'notes.md')), false);
  assert.equal(buildState().tasks.find((x) => x.id === t.id).changes.put_back, 3);
  assert.equal(taskChanges(t.id).put_back_ready, false, 'nothing left to put back');
  const calls = fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(calls.map((c) => c.role), ['Planner', 'Builder', 'Reviewer']);
  for (const c of calls) assert.equal(path.resolve(c.cwd), fs.realpathSync.native(project), 'every member works in the folder (its full path)');
  assert.equal(calls[0].tools, 'Read,Glob,Grep');
  assert.equal(calls[0].acceptEdits, false);
  assert.equal(calls[1].tools, 'Read,Glob,Grep,Edit,Write');
  assert.equal(calls[1].acceptEdits, true);
  assert.equal(calls[2].acceptEdits, false);
  const d = JSON.parse(done.detail);
  assert.deepEqual(d.stages.filter((s) => s.status === 'skipped').map((s) => s.key), ['debug', 'fix', 'check']);
  assert.throws(() => startTeamTask({ goal: 'x', folder: os.homedir() }), /not a whole drive or your home folder/);
  assert.throws(() => startTeamTask({ goal: 'x', folder: 'relative/path' }), /full path/);
});

test('Gemini CLI explains Google’s move to Antigravity, and Antigravity replies are read from its JSON', () => {
  const moved = geminiCli.engine.parser().finish({ code: 1, stdout: '', stderr: 'Warning: 256-color support not detected.\nAn unexpected critical error occurred: This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite of products: https://antigravity.google' });
  assert.match(moved.error, /Connect “Gemini \(Antigravity\)”/);
  const other = geminiCli.engine.parser().finish({ code: 1, stdout: '', stderr: 'Warning: 256-color support not detected.\nRipgrep is not available.\nError: quota exceeded' });
  assert.equal(other.error, 'Error: quota exceeded', 'start-up warnings are skipped when reporting an error');
  const inv = geminiCli.engine.invocation({ system: 'S', prompt: 'P', mcp: { runDir: path.join(tmp, 'r') } });
  assert.equal(inv.cwd, path.join(tmp, 'r'), 'Gemini runs where its per-run .gemini/settings.json is');
  assert.ok(inv.args.includes('--skip-trust') && inv.args.includes('--allowed-mcp-server-names'));

  const ag = antigravityCli.engine.parser().finish({ code: 0, stderr: '', stdout: '{"conversation_id":"c1","status":"SUCCESS","response":"Hi there","usage":{"input_tokens":10,"output_tokens":3}}' });
  assert.equal(ag.text, 'Hi there');
  const agErr = antigravityCli.engine.parser().finish({ code: 1, stdout: '', stderr: 'authentication required' });
  assert.match(agErr.error, /isn’t signed in/);
  assert.deepEqual(antigravityCli.engine.invocation({ system: 'S', prompt: 'P', access: 'read' }).args.slice(-2), ['--mode', 'plan']);
  assert.deepEqual(antigravityCli.engine.invocation({ system: 'S', prompt: 'P', access: 'edit' }).args.slice(-2), ['--mode', 'accept-edits']);
});

test('when an AI can’t do its part of a team task, the next one takes over', async () => {
  setClaudeClientForTests(fakeApi([new Error('Claude API is down')]));
  teamDir('team-handoff');
  process.env.FAKE_CLAUDE_TEAM = JSON.stringify({ Planner: ['1. Do it'], Builder: ['Done it'], Reviewer: ['VERDICT: APPROVE'] });
  try {
    const t = startTeamTask({ goal: 'Write a haiku about dashboards' });
    const done = await finished(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    const review = JSON.parse(done.detail).stages.find((s) => s.key === 'review');
    assert.equal(review.engine, 'claude-code');
    assert.match(review.note, /Claude API couldn’t do it \(Claude API is down\), so Claude Code took over/);
  } finally {
    setClaudeClientForTests(null);
  }
});

test('a finished task you started raises one alert, which reaches the desktop notification hook', async () => {
  const seen = [];
  globalThis.accDesktopNotify = (n) => seen.push(n);
  teamDir('team-notify');
  process.env.FAKE_CLAUDE_TEAM = JSON.stringify({ Planner: ['1. Go'], Builder: ['All done'], Reviewer: ['VERDICT: APPROVE'] });
  try {
    const t = startTeamTask({ goal: 'Say hello' });
    const done = await finished(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    const rows = db.prepare("SELECT title, body FROM notifications WHERE kind = 'my_task_done' AND title LIKE ?").all('%Say hello%');
    assert.equal(rows.length, 1);
    assert.match(rows[0].title, /^AI team finished: Say hello/);
    assert.match(rows[0].body, /All done/);
    assert.ok(seen.some((n) => n.kind === 'my_task_done' && /Say hello/.test(n.title)));
  } finally {
    delete globalThis.accDesktopNotify;
  }
});

test('with the summary set to rules, no AI is asked to write it', async () => {
  const { setRaw, getSettings } = await import('../server/db.js');
  const { refreshSummary } = await import('../server/summary.js');
  const log = path.join(tmp, 'summary.log');
  process.env.FAKE_CLAUDE_LOG = log;
  setRaw('settings', { ...getSettings(), summary_mode: 'rules', assistant_engine: 'auto' });
  try {
    const r = await refreshSummary();
    assert.equal(r.source, 'rules');
    assert.ok(!fs.existsSync(log), 'Claude Code was not run');
  } finally {
    setRaw('settings', { ...getSettings(), summary_mode: 'ai' });
    delete process.env.FAKE_CLAUDE_LOG;
  }
});

test('a model chosen for an AI app is passed to it, in the right place', async () => {
  const { setRaw, getSettings } = await import('../server/db.js');
  const { runCliEngine } = await import('../server/engines.js');
  const { codex: codexAdapter } = await import('../server/adapters/local.js');
  const log = path.join(tmp, 'model.log');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'ok' });
  setRaw('settings', { ...getSettings(), engine_models: { 'claude-code': 'sonnet' } });
  try {
    await runCliEngine('claude-code', { system: 'S', prompt: 'P' });
    const args = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n')[0]).args;
    assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
    assert.ok(args.includes('-p'), 'the run still has its print-mode flag');
    // Codex takes the model after its exec subcommand.
    const inv = codexAdapter.engine.invocation({ system: 'S', prompt: 'P' });
    inv.args.splice(codexAdapter.engine.modelAt, 0, ...codexAdapter.engine.modelArgs('gpt-5-codex'));
    assert.deepEqual(inv.args.slice(0, 3), ['exec', '-m', 'gpt-5-codex']);
  } finally {
    setRaw('settings', { ...getSettings(), engine_models: {} });
    delete process.env.FAKE_CLAUDE_LOG;
  }
});

test('Ask all: every ready AI answers, then the builder combines the answers', async () => {
  setClaudeClientForTests(fakeApi(['The API’s answer']));
  delete process.env.FAKE_CLAUDE_TEAM;
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Claude Code’s answer' });
  try {
    const t = startTeamTask({ goal: 'Name three uses for a dashboard', mode: 'compare' });
    assert.deepEqual(t.lineup.answering.sort(), ['claude-api', 'claude-code']);
    const done = await finished(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    const d = JSON.parse(done.detail);
    assert.deepEqual(d.stages.map((s) => `${s.key}:${s.status}`).sort(), ['answer-claude-api:done', 'answer-claude-code:done', 'merge:done']);
    assert.match(done.result, /Each AI’s answer/);
    assert.match(done.result, /#### Claude API\n\nThe API’s answer/);
    assert.match(done.result, /Combined by Claude Code from 2 answers/);
    assert.equal(buildState().tasks.find((x) => x.id === t.id).runner_label, 'Ask all');
    assert.throws(() => startTeamTask({ goal: 'x', mode: 'compare', folder: path.join(tmp, 'project') }), /text only/);
  } finally {
    setClaudeClientForTests(null);
  }
});

test('smart routing: kind of task, strengths, plan headroom, recent failures', async () => {
  const { classify, routeTask, forgetReliability } = await import('../server/router.js');
  assert.equal(classify('Fix this TypeError crash in my React component').category, 'debug');
  assert.equal(classify('Write a short email to my landlord about the heating').category, 'writing');
  assert.equal(classify('Research the best alternatives to Notion and compare them').category, 'research');
  assert.equal(classify('Make a roadmap and break down the milestones for Q3').category, 'planning');
  assert.equal(classify('Refactor the login function in python').category, 'code');
  assert.equal(classify('what time zone is Tokyo in?').category, 'quick');

  setClaudeClientForTests(fakeApi([]));
  const now = new Date().toISOString();
  const codexId = Number(db.prepare("INSERT INTO integrations(adapter, name, status, meta, created_at) VALUES('codex', 'Codex', 'ok', ?, ?)")
    .run(JSON.stringify({ limits: { primary: { used_percent: 20, window_minutes: 300 }, observed_at: now } }), now).lastInsertRowid);
  try {
    forgetReliability();
    assert.equal(routeTask('Plan the roadmap for the launch').engine.id, 'codex', 'Codex is strongest for planning');
    assert.equal(routeTask('Write a blog post about our launch').engine.id, 'claude-code', 'a plan you pay for comes before the API key');

    db.prepare('UPDATE integrations SET meta = ? WHERE id = ?').run(JSON.stringify({ limits: { primary: { used_percent: 97, window_minutes: 300 }, observed_at: now } }), codexId);
    const r = routeTask('Plan the roadmap for the launch');
    assert.notEqual(r.engine.id, 'codex', 'Codex at 97% of its limit is skipped');
    assert.match(r.why, /Skipped Codex: 97% of its plan limit used/);

    const failed = Number(db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, runner, error, finished_at, created_at, updated_at) VALUES(?, 'f1', 'x', 'failed', 'claude-code', 'Not logged in', ?, ?, ?)")
      .run(codexId, now, now, now).lastInsertRowid);
    forgetReliability();
    const after = routeTask('Refactor the login function in python');
    assert.notEqual(after.engine.id, 'claude-code', 'an AI whose last run just failed is tried after others');
    db.prepare('DELETE FROM tasks WHERE id = ?').run(failed);
  } finally {
    db.prepare('DELETE FROM integrations WHERE id = ?').run(codexId);
    forgetReliability();
    setClaudeClientForTests(null);
  }
});

test('on Automatic, a new chat goes to the best AI and stays with it', async () => {
  const { setRaw, getSettings } = await import('../server/db.js');
  setRaw('settings', { ...getSettings(), assistant_engine: 'auto' });
  setClaudeClientForTests(fakeApi([]));
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Here you go.' });
  try {
    const thread = createThread();
    const events = [];
    await sendMessage(thread.id, 'Refactor this python function to be faster', (e) => events.push(e));
    const route = events.find((e) => e.type === 'route');
    assert.equal(route?.engine_label, 'Claude Code');
    assert.equal(route.category_label, 'Coding');
    const v = threadView(thread.id);
    assert.equal(v.engine, 'claude-code');
    assert.equal(v.route.category_label, 'Coding');
    const second = [];
    await sendMessage(thread.id, 'Now write me an email about it', (e) => second.push(e));
    assert.ok(!second.some((e) => e.type === 'route'), 'the conversation keeps its AI');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM routing_log WHERE kind = 'chat'").get().n >= 1, true);
  } finally {
    setClaudeClientForTests(null);
  }
});

test('statistics come from real usage, runs and routing decisions', async () => {
  const { buildStats } = await import('../server/stats.js');
  const s = buildStats();
  const cc = s.performance.find((p) => p.id === 'claude-code');
  assert.ok(cc && cc.runs > 0, 'Claude Code’s runs here are counted');
  assert.ok(cc.success_pct >= 0 && cc.success_pct <= 100);
  assert.ok(s.asks.total > 0 && s.asks.by_category.length > 0, 'routing decisions are counted');
  assert.ok(s.recent_routes[0].engine_label);
  assert.ok(s.share.some((x) => x.adapter === 'claude-code' && x.tokens > 0), 'usage share comes from reported tokens');
  assert.ok(s.cache.some((x) => x.adapter === 'claude-code' && x.cache_pct > 0 && x.cache_pct <= 100));
  assert.equal(s.daily.length, 30);
});

test('a preferred AI for a kind of task goes first, unless it’s at its limit', async () => {
  const { routeTask, forgetReliability } = await import('../server/router.js');
  const { setRaw, getSettings } = await import('../server/db.js');
  setClaudeClientForTests(fakeApi([]));
  const now = new Date().toISOString();
  try {
    forgetReliability();
    setRaw('settings', { ...getSettings(), route_prefs: { writing: 'claude-api' } });
    const r = routeTask('Write a blog post about our launch');
    assert.equal(r.engine.id, 'claude-api', 'your choice beats the default');
    assert.match(r.why, /your choice for writing/);

    const codexId = Number(db.prepare("INSERT INTO integrations(adapter, name, status, meta, created_at) VALUES('codex', 'Codex', 'ok', ?, ?)")
      .run(JSON.stringify({ limits: { primary: { used_percent: 99, window_minutes: 300 }, observed_at: now } }), now).lastInsertRowid);
    setRaw('settings', { ...getSettings(), route_prefs: { planning: 'codex' } });
    const p = routeTask('Plan the roadmap for the launch');
    assert.notEqual(p.engine.id, 'codex');
    assert.match(p.why, /Your choice, Codex, was skipped for now: 99% of its plan limit used/);
    db.prepare('DELETE FROM integrations WHERE id = ?').run(codexId);
  } finally {
    setRaw('settings', { ...getSettings(), route_prefs: {} });
    setClaudeClientForTests(null);
  }
});

test('automation schedules: next run in local time, described in words', async () => {
  const { nextRun, describeSchedule } = await import('../server/automations.js');
  const at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi);
  const thu = at(2026, 10, 19, 10, 0); // a Thursday
  assert.equal(thu.getDay(), 4);
  assert.deepEqual(nextRun({ every: 'day', at: '11:00' }, thu), at(2026, 10, 19, 11, 0), 'later today');
  assert.deepEqual(nextRun({ every: 'day', at: '09:00' }, thu), at(2026, 10, 20, 9, 0), 'already past today, so tomorrow');
  assert.deepEqual(nextRun({ every: 'hour', at: '00:15' }, at(2026, 10, 19, 10, 20)), at(2026, 10, 19, 11, 15));
  assert.deepEqual(nextRun({ every: 'weekday', at: '08:30' }, at(2026, 10, 20, 18, 0)), at(2026, 10, 23, 8, 30), 'Friday evening, so Monday');
  const mon = nextRun({ every: 'week', at: '09:00', day: 1 }, thu);
  assert.equal(mon.getDay(), 1);
  assert.ok(mon > thu && mon - thu < 7 * 86_400_000);
  assert.equal(describeSchedule({ every: 'week', at: '09:00', day: 1 }), 'Every Monday at 09:00');
  assert.equal(describeSchedule({ every: 'hour', at: '00:15' }), 'Every hour at :15');
});

test('automations: saved with checks, paused and resumed, run when due, skipped when long overdue', async () => {
  const { createAutomation, updateAutomation, deleteAutomation, listAutomations, runDueAutomations } = await import('../server/automations.js');
  const { makeBackup } = await import('../server/backup.js');
  assert.throws(() => createAutomation({ name: 'x', prompt: 'y', mode: 'task', schedule: { every: 'day', at: '9am' } }), /Choose a time/);
  assert.throws(() => createAutomation({ name: 'x', prompt: 'y', mode: 'nope', schedule: { every: 'day', at: '09:00' } }), /how it runs/);
  assert.throws(() => createAutomation({ name: 'x', prompt: 'y', mode: 'team', folder: 'relative/path', schedule: { every: 'day', at: '09:00' } }), /full path/);
  const inFolder = path.join(tmp, 'auto-folder');
  fs.mkdirSync(inFolder, { recursive: true });
  assert.equal(createAutomation({ name: 'In a folder', prompt: 'y', mode: 'task', folder: inFolder, schedule: { every: 'day', at: '09:00' } }).folder, fs.realpathSync.native(inFolder), 'an assistant task can work in a folder');
  assert.equal(createAutomation({ name: 'No folder', prompt: 'y', mode: 'compare', folder: inFolder, schedule: { every: 'day', at: '09:00' } }).folder, null, 'Ask all gives a text result');

  const a = createAutomation({ name: 'Usage digest', prompt: 'Summarize my usage.', mode: 'task', schedule: { every: 'day', at: '09:00' } });
  assert.equal(a.schedule_text, 'Every day at 09:00');
  assert.ok(Date.parse(a.next_run_at) > Date.now());
  const paused = updateAutomation(a.id, { enabled: false });
  assert.equal(paused.enabled, false);
  assert.equal(paused.next_run_at, null);
  assert.ok(updateAutomation(a.id, { enabled: true }).next_run_at);
  assert.ok(makeBackup().automations.some((x) => x.name === 'Usage digest'), 'backups include automations');

  // Due a minute ago: it runs, as a task named after it, and the next run moves on.
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Usage is fine.' });
  const now = new Date();
  db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(new Date(now - 60_000).toISOString(), a.id);
  runDueAutomations(now);
  const ran = listAutomations().find((x) => x.id === a.id);
  assert.ok(ran.last_task, ran.last_error ?? 'a task was started');
  assert.ok(Date.parse(ran.next_run_at) > now.getTime());
  const done = await waitFor(() => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(ran.last_task.id);
    return row.status === 'completed' || row.status === 'failed' ? row : null;
  });
  assert.equal(done.status, 'completed', done.error ?? '');
  assert.equal(done.name, 'Usage digest');
  assert.equal(done.result, 'Usage is fine.');

  // Due two hours ago, while the app was closed: skipped and noted, not run late.
  const before = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(new Date(now - 2 * 3_600_000).toISOString(), a.id);
  runDueAutomations(now);
  const skipped = listAutomations().find((x) => x.id === a.id);
  assert.match(skipped.last_error, /Skipped the run due .* because the app wasn’t running then/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before);
  assert.ok(Date.parse(skipped.next_run_at) > now.getTime());

  for (const x of listAutomations()) deleteAutomation(x.id);
  assert.equal(listAutomations().length, 0);
  assert.ok(Array.isArray(buildState().automations));
});

test('saved prompts run when you start them, one-time automations run once, and Pause all stops every scheduled run', async () => {
  const { createAutomation, updateAutomation, deleteAutomation, listAutomations, runAutomation, runDueAutomations, resumeAutomations } = await import('../server/automations.js');
  const { getSettings, setRaw } = await import('../server/db.js');
  const { makeBackup } = await import('../server/backup.js');
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Done.' });
  const settle = (id) => waitFor(() => ['completed', 'failed'].includes(db.prepare('SELECT status FROM tasks WHERE id = ?').get(id)?.status));

  // Only when you run it: never due, first in the list, runs with Run now.
  const m = createAutomation({ name: 'Release checklist', prompt: 'Check the release.', mode: 'task', schedule: { every: 'manual', at: '09:00' } });
  assert.deepEqual(m.schedule, { every: 'manual' });
  assert.equal(m.schedule_text, 'When you run it');
  assert.equal(m.manual, true);
  assert.equal(m.next_run_at, null);
  await settle(runAutomation(m.id).task_id);

  // Once: a time that has passed, or a date that doesn't exist, is refused.
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const past = new Date(Date.now() - 3_600_000);
  assert.throws(() => createAutomation({ name: 'x', prompt: 'y', mode: 'task', schedule: { every: 'once', date: ymd(past), at: hm(past) } }), /hasn’t passed/);
  assert.throws(() => createAutomation({ name: 'x', prompt: 'y', mode: 'task', schedule: { every: 'once', date: '2026-02-30', at: '09:00' } }), /date/);
  const soon = new Date(Date.now() + 2 * 3_600_000);
  const o = createAutomation({ name: 'Tonight', prompt: 'Run the long job.', mode: 'task', schedule: { every: 'once', date: ymd(soon), at: hm(soon) } });
  assert.match(o.schedule_text, /^Once, \w{3}, \w{3} \d{1,2}( \d{4})? at \d\d:\d\d$/);
  assert.equal(Date.parse(o.next_run_at), new Date(`${ymd(soon)}T${hm(soon)}:00`).getTime());
  assert.equal(listAutomations()[0].id, m.id, 'saved prompts are listed first');

  // Backups keep both kinds.
  const kinds = makeBackup().automations.map((x) => JSON.parse(x.schedule).every);
  assert.ok(kinds.includes('manual') && kinds.includes('once'));

  // Paused: nothing runs, even when due. Running it yourself still works.
  setRaw('settings', { ...getSettings(), automations_paused: true });
  const due = new Date(Date.parse(o.next_run_at) + 60_000);
  runDueAutomations(due);
  assert.equal(listAutomations().find((x) => x.id === o.id).last_run_at, null, 'nothing runs while paused');
  setRaw('settings', { ...getSettings(), automations_paused: false });
  runDueAutomations(due);
  const ran = listAutomations().find((x) => x.id === o.id);
  assert.ok(ran.last_task, ran.last_error ?? 'it ran');
  assert.equal(ran.enabled, false, 'a one-time automation turns off after its run');
  assert.equal(ran.next_run_at, null);
  await settle(ran.last_task.id);

  // A new time schedules it again; if that time passes while paused, resuming turns it off instead of running it.
  const later = new Date(Date.now() + 5 * 3_600_000);
  assert.equal(updateAutomation(o.id, { schedule: { every: 'once', date: ymd(later), at: hm(later) } }).enabled, true);
  const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  resumeAutomations(new Date(later.getTime() + 60_000));
  const missed = listAutomations().find((x) => x.id === o.id);
  assert.equal(missed.enabled, false);
  assert.match(missed.last_error, /passed while automations were paused/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, tasks, 'nothing ran');

  for (const x of listAutomations()) deleteAutomation(x.id);
});

test('a finished task can be deleted with its result and changes; running work and sessions can’t', async () => {
  const { deleteTask, retryClaudeTask } = await import('../server/runner.js');
  const { renameThread } = await import('../server/assistant.js');
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'A result.' });
  const t = startClaudeTask({ name: 'Short report', instructions: 'Write it.' });
  await waitFor(() => db.prepare('SELECT status FROM tasks WHERE id = ?').get(t.id).status === 'completed');
  db.prepare("INSERT INTO task_changes(task_id, path, change, added, removed) VALUES(?, 'a.txt', 'added', 1, 0)").run(t.id);
  const again = retryClaudeTask(t.id, { engine: 'claude-code' });
  assert.equal(again.runner, 'claude-code', 'run again with the AI you pick');
  await waitFor(() => db.prepare('SELECT status FROM tasks WHERE id = ?').get(again.task_id).status === 'completed');
  assert.deepEqual(deleteTask(t.id), { ok: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?').get(t.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_changes WHERE task_id = ?').get(t.id).n, 0, 'its changes go with it');
  const integ = db.prepare("SELECT id FROM integrations WHERE adapter = 'claude-assistant'").get().id;
  const add = (status, kind = null) => Number(db.prepare("INSERT INTO tasks(integration_id, external_id, name, status, kind, created_at, updated_at) VALUES(?, ?, 'x', ?, ?, '2026-01-01', '2026-01-01')")
    .run(integ, `x-${Math.random()}`, status, kind).lastInsertRowid);
  assert.throws(() => deleteTask(add('running')), /Cancel it first/);
  assert.throws(() => deleteTask(add('completed', 'session')), /logs/);
  assert.throws(() => deleteTask(999_999), /no longer exists/);

  // Conversations can be renamed; the name you give stays.
  const th = createThread();
  assert.equal(renameThread(th.id, '  Budget   questions ').title, 'Budget questions');
  assert.equal(threadView(th.id).title, 'Budget questions');
  assert.throws(() => renameThread(th.id, ' '), /1–80/);
  assert.throws(() => renameThread(th.id, 'x'.repeat(81)), /1–80/);
  assert.throws(() => renameThread(987_654, 'Gone'), /no longer exists/);
});

test('updates: versions compare by number, a newer release is offered once, and installs only from this project', async () => {
  const { compareVersions, checkForUpdate, updateView, installUpdate, downloadInstaller, verifyInstaller, DOWNLOAD_PREFIX } = await import('../server/updates.js');
  const { setRaw } = await import('../server/db.js');
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('v0.7.0', '0.7.0'), 0);
  assert.equal(compareVersions('0.7.0', '0.7.1'), -1);

  const body = (tag, assets) => ({ tag_name: tag, html_url: `https://github.com/Ayaan-M-Khan/ai-command-center/releases/tag/${tag}`, body: '## New\n- Things', assets });
  const publicRelease = (tag, assets) => async (url, opts) => {
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/Ayaan-M-Khan\/RunFex\/releases\/latest$/);
    assert.equal(opts.headers['user-agent'], 'RunFex-updater', 'a generic client name, nothing about the person');
    return new Response(JSON.stringify(body(tag, assets)), { status: 200 });
  };
  const notFound = async () => new Response('{}', { status: 404 });
  const noGh = async () => null;
  const installer = Buffer.from('pretend installer');
  const sha = crypto.createHash('sha256').update(installer).digest('hex');
  const good = { name: 'Meridian-Setup-9.0.0.exe', browser_download_url: `${DOWNLOAD_PREFIX}v9.0.0/Meridian-Setup-9.0.0.exe`, size: installer.length, digest: `sha256:${sha}` };
  const foreign = { name: 'Meridian-Setup-9.0.0.exe', browser_download_url: 'https://example.com/Meridian-Setup-9.0.0.exe', size: 1 };
  const alerts = () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'update'").get().n;
  try {
    await checkForUpdate({ force: true, current: '0.8.0', fetchImpl: publicRelease('v9.0.0', [foreign]), gh: noGh });
    let u = updateView('0.8.0');
    assert.equal(u.available, true);
    assert.equal(u.latest, '9.0.0');
    assert.equal(u.can_install, false, 'an installer from anywhere else is never used');
    assert.equal(alerts(), 1);

    // Private releases: read through the GitHub CLI's own sign-in.
    const ghCalls = [];
    const gh = async (args) => {
      ghCalls.push(args);
      return { code: 0, stdout: JSON.stringify(body('v9.0.0', [good])), stderr: '' };
    };
    await checkForUpdate({ force: true, current: '0.8.0', fetchImpl: notFound, gh });
    assert.deepEqual(ghCalls[0], ['api', 'repos/Ayaan-M-Khan/RunFex/releases/latest']);
    assert.equal(alerts(), 1, 'one alert per version');
    assert.equal(updateView('0.8.0').can_install, false, 'only the desktop app installs');
    await assert.rejects(installUpdate(), /desktop app/);
    await checkForUpdate({ force: true, current: '0.8.0', fetchImpl: notFound, gh: noGh });
    assert.match(updateView('0.8.0').error, /releases are private.*gh auth login/);

    // Downloads are checked against the release before anything runs.
    const dir = path.join(tmp, 'update-dl');
    const asset = { name: good.name, url: good.browser_download_url, tag: 'v9.0.0', via: 'web', size: installer.length, sha256: sha };
    const file = await downloadInstaller(asset, { dir, fetchImpl: async () => new Response(installer) });
    assert.equal(fs.readFileSync(file, 'utf8'), 'pretend installer');
    await assert.rejects(downloadInstaller({ ...asset, sha256: null }, { dir }), /checksum/);
    await assert.rejects(downloadInstaller({ ...asset, size: null }, { dir }), /size/);
    await assert.rejects(downloadInstaller({ ...asset, url: asset.url.replace('v9.0.0', 'v8.0.0') }, { dir }), /RunFex’s releases/);
    const alternate = await downloadInstaller(asset, { dir, fetchImpl: async (url, options) => {
      assert.equal(options.redirect, 'manual');
      if (url === asset.url) return Response.redirect('https://release-assets.githubusercontent.com/update', 302);
      assert.equal(url, 'https://release-assets.githubusercontent.com/update');
      return new Response(installer);
    } });
    assert.notEqual(path.dirname(file), path.dirname(alternate), 'attempts have independent staging directories');
    const observed = [];
    await assert.rejects(downloadInstaller(asset, { dir, fetchImpl: async (url) => {
      observed.push(url);
      return Response.redirect('https://example.com/update', 302);
    } }), /unexpected address/);
    assert.deepEqual(observed, [asset.url]);
    fs.writeFileSync(alternate, Buffer.alloc(installer.length));
    await assert.rejects(verifyInstaller(alternate, asset), /didn’t match the release/);
    await assert.rejects(downloadInstaller(asset, { dir, fetchImpl: async () => new Response('tampered!!!!!!!!!') }), /didn’t match the release/);
    await assert.rejects(downloadInstaller({ ...asset, url: 'https://example.com/x.exe' }, { dir }), /isn’t from RunFex’s releases/);
    const viaGh = await downloadInstaller({ ...asset, via: 'gh' }, { dir, gh: async (args) => {
      assert.deepEqual(args.slice(0, 5), ['release', 'download', 'v9.0.0', '--repo', 'Ayaan-M-Khan/RunFex']);
      fs.writeFileSync(path.join(args[args.indexOf('--dir') + 1], good.name), installer);
      return { code: 0, stdout: '', stderr: '' };
    } });
    assert.equal(path.basename(viaGh), good.name);

    await checkForUpdate({ force: true, current: '0.8.0', fetchImpl: publicRelease('v9.0.0', [good]), gh: noGh });
    const ran = [];
    const download = (a) => downloadInstaller(a, { dir, fetchImpl: async () => new Response(installer) });
    let failedFile;
    globalThis.accInstallUpdate = async (file) => {
      failedFile = file;
      throw new Error('Windows could not start RunFex Setup');
    };
    assert.equal(updateView('0.8.0').can_install, true);
    await assert.rejects(installUpdate({ busy: 2 }), /2 tasks are still running/);
    await assert.rejects(installUpdate({ download }), /Windows could not start RunFex Setup/);
    assert.equal(updateView('0.8.0').installing, false);
    assert.equal(fs.existsSync(path.dirname(failedFile)), false, 'failed attempts clean up their staging directories');
    globalThis.accInstallUpdate = async (file, metadata) => {
      assert.deepEqual(metadata, asset);
      ran.push(file);
    };
    const r = await installUpdate({ download });
    assert.equal(r.version, '9.0.0');
    assert.equal(ran.length, 1);
    assert.equal(path.basename(ran[0]), good.name);

    await checkForUpdate({ force: true, current: '0.8.0', fetchImpl: async () => new Response('{}', { status: 403 }), gh: noGh });
    u = updateView('0.8.0');
    assert.match(u.error, /limiting requests/);
    assert.equal(u.latest, '9.0.0', 'a failed check keeps what the last one found');

    await checkForUpdate({ force: true, current: '9.0.0', fetchImpl: publicRelease('v9.0.0', [good]), gh: noGh });
    assert.equal(updateView('9.0.0').available, false);
  } finally {
    delete globalThis.accInstallUpdate;
    setRaw('update_check', undefined);
    db.prepare("DELETE FROM notifications WHERE kind = 'update'").run();
  }
});
test('a follow-up continues a finished task: same kind of run, and it sees the earlier request and result', async () => {
  const { followUpTask } = await import('../server/runner.js');
  const finished = (id) => waitFor(() => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    return row.status === 'completed' || row.status === 'failed' ? row : null;
  });
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Draft: a long email about the launch.' });
  const first = startClaudeTask({ name: 'Launch email', instructions: 'Write an email about the launch.', engine: 'claude-code' });
  assert.equal((await finished(first.id)).status, 'completed');
  assert.throws(() => followUpTask(first.id, ''), /what to do next/);

  const log = path.join(tmp, 'follow.log');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Short version.' });
  try {
    const r = followUpTask(first.id, 'Make it shorter.');
    assert.equal(r.kind, 'task');
    const next = await finished(r.task_id);
    assert.equal(next.status, 'completed', next.error ?? '');
    assert.equal(next.name, 'Follow-up: Launch email');
    assert.equal(next.description, 'Make it shorter.', 'the new task shows only what you asked now');
    const sent = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.prompt)?.prompt ?? '';
    assert.match(sent, /Make it shorter\./);
    assert.match(sent, /Write an email about the launch\./, 'the earlier request comes along');
    assert.match(sent, /<earlier_result>\nDraft: a long email about the launch\.\n<\/earlier_result>/, 'and the earlier result, marked as material');
    const view = buildState().tasks.find((x) => x.id === r.task_id);
    assert.deepEqual(view.follows, { id: first.id, name: 'Launch email' });
    assert.ok(view.controls.includes('follow_up'));
    const again = followUpTask(r.task_id, 'Now in French.');
    await finished(again.task_id);
    assert.equal(db.prepare('SELECT name FROM tasks WHERE id = ?').get(again.task_id).name, 'Follow-up: Launch email', 'no “Follow-up: Follow-up:”');
  } finally {
    delete process.env.FAKE_CLAUDE_LOG;
  }
});

test('updates: release links under the repository’s old name are still trusted, and nothing else is', async () => {
  const { checkForUpdate, updateView } = await import('../server/updates.js');
  const { setRaw } = await import('../server/db.js');
  const rel = (url, digest = `sha256:${'a'.repeat(64)}`) => async () => new Response(JSON.stringify({
    tag_name: 'v9.1.0', html_url: 'https://github.com/Ayaan-M-Khan/ai-command-center/releases/tag/v9.1.0',
    assets: [{ name: url.split('/').at(-1), browser_download_url: url, size: 10, digest }],
  }), { status: 200 });
  globalThis.accInstallUpdate = async () => {};
  try {
    await checkForUpdate({ force: true, current: '1.0.0', fetchImpl: rel('https://github.com/Ayaan-M-Khan/ai-command-center/releases/download/v9.1.0/Meridian-Setup-9.1.0.exe'), gh: async () => null });
    assert.equal(updateView('1.0.0').can_install, true, 'the old name');
    assert.equal(updateView('1.0.0').url, 'https://github.com/Ayaan-M-Khan/ai-command-center/releases/tag/v9.1.0');
    await checkForUpdate({ force: true, current: '1.0.0', fetchImpl: rel('https://github.com/Ayaan-M-Khan/Meridian/releases/download/v9.1.0/Meridian-Setup-9.1.0.exe'), gh: async () => null });
    assert.equal(updateView('1.0.0').can_install, true, 'the new name');
    await checkForUpdate({ force: true, current: '1.0.0', fetchImpl: rel('https://github.com/Ayaan-M-Khan/RunFex/releases/download/v9.1.0/RunFex-Setup-9.1.0.exe'), gh: async () => null });
    assert.equal(updateView('1.0.0').can_install, true, 'the cutover slug is trusted');
    await checkForUpdate({ force: true, current: '1.0.0', fetchImpl: rel('https://github.com/Ayaan-M-Khan/RunFex/releases/download/v9.1.0/RunFex-Setup-9.1.0.exe', null), gh: async () => null });
    assert.equal(updateView('1.0.0').can_install, false, 'a release with no digest stays manual');
    assert.equal(updateView('1.0.0').available, true, 'the release page remains available');
    await checkForUpdate({ force: true, current: '1.0.0', fetchImpl: rel('https://github.com/someone-else/Meridian/releases/download/v9.1.0/Meridian-Setup-9.1.0.exe'), gh: async () => null });
    assert.equal(updateView('1.0.0').can_install, false, 'another repository is never trusted');
    await checkForUpdate({ force: true, current: '1.0.0', fetchImpl: rel('https://github.com/Ayaan-M-Khan/RunFex2/releases/download/v9.1.0/RunFex-Setup-9.1.0.exe'), gh: async () => null });
    assert.equal(updateView('1.0.0').can_install, false, 'a similarly named repository is not an alias');
  } finally {
    delete globalThis.accInstallUpdate;
    setRaw('update_check', undefined);
    db.prepare("DELETE FROM notifications WHERE kind = 'update'").run();
  }
});

test('routing by kind of work: building to Claude Code, debugging to Codex and Gemini, git to GitHub Copilot', async () => {
  const { classify, routeTask, forgetReliability } = await import('../server/router.js');
  assert.equal(classify('Commit my changes and push them to origin').category, 'git');
  assert.equal(classify('Pull the latest from main and merge the branch').category, 'git');
  assert.equal(classify('Open a pull request for the login fix').category, 'git');
  assert.equal(classify('Fix this TypeError crash in the checkout page').category, 'debug');
  assert.equal(classify('Build me a landing page app with a pricing section').category, 'code');
  assert.equal(classify('Add push notifications to my mobile app').category, 'code', 'push notifications are building, not git');

  const now = new Date().toISOString();
  const add = (adapter, name) => Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES(?, ?, 'ok', ?)").run(adapter, name, now).lastInsertRowid);
  const ids = [add('codex', 'Codex'), add('gemini-cli', 'Gemini CLI'), add('copilot-cli', 'GitHub Copilot')];
  try {
    forgetReliability();
    assert.equal(routeTask('Build me a landing page app with a pricing section').engine.id, 'claude-code');
    const debug = routeTask('Fix this TypeError crash in the checkout page');
    assert.ok(['codex', 'gemini-cli'].includes(debug.engine.id), `debugging goes to Codex or Gemini, not ${debug.engine.id}`);
    assert.deepEqual(debug.ranking.slice(0, 2).map((x) => x.id).sort(), ['codex', 'gemini-cli']);
    const git = routeTask('Commit my changes and push them to origin', { needsGit: true });
    assert.equal(git.engine.id, 'copilot-cli');
    assert.deepEqual(git.ranking.map((x) => x.id).sort(), ['claude-code', 'copilot-cli'], 'only AIs that can be limited to git get git work');
    assert.equal(routeTask('Commit my changes and push them to origin').engine.id, 'copilot-cli', 'git questions in the chat go to Copilot too');
    db.prepare("UPDATE integrations SET status = 'signin' WHERE adapter = 'copilot-cli'").run();
    assert.equal(routeTask('Commit my changes and push them', { needsGit: true }).engine.id, 'claude-code', 'without Copilot, Claude Code does git');
  } finally {
    for (const i of ids) db.prepare('DELETE FROM integrations WHERE id = ?').run(i);
    forgetReliability();
  }
});

test('git access: only git commands, and never force-push or hard reset', () => {
  const cp = copilotCli.engine.invocation({ system: 'S', prompt: 'P', access: 'git' }).args.join(' ');
  assert.match(cp, /--allow-tool shell\(git:\*\)/, 'every git subcommand, not just a bare git');
  assert.match(cp, /--deny-tool shell\(git reset\)/);
  assert.match(cp, /--deny-tool shell\(git clean\)/);
  assert.doesNotMatch(cp, /shell\(git push --force\)/, 'Copilot rules can’t match flags; the push check stops force-pushes');
  assert.match(cp, /--deny-tool write/);
  assert.doesNotMatch(cp, /--deny-tool shell(?!\()/, 'git access doesn’t deny every command, only the dangerous git ones');
  const cc = claudeCode.engine.invocation({ system: 'S', prompt: 'P', access: 'git', mcp: { claudeConfigPath: 'x' } }).args;
  assert.equal(cc[cc.indexOf('--tools') + 1], 'Read,Glob,Grep,Bash');
  assert.equal(cc[cc.indexOf('--allowedTools') + 1], 'mcp__acc,Bash(git:*)');
  assert.match(cc[cc.indexOf('--disallowedTools') + 1], /Bash\(git reset:\*\).*Bash\(git clean:\*\).*Bash\(git push --force:\*\)/);
});

test('a git task runs in its folder with git access, and its folder shows on the task', async () => {
  const { forgetReliability } = await import('../server/router.js');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const log = path.join(tmp, 'git-task.log');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Committed 2 files as abc123, “Fix login”.' });
  forgetReliability();
  try {
    const t = startClaudeTask({ name: 'Commit and push', instructions: 'Commit my changes with a clear message and push them to origin.', folder: repo });
    const done = await waitFor(() => {
      const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id);
      return row.status === 'completed' || row.status === 'failed' ? row : null;
    });
    assert.equal(done.status, 'completed', done.error ?? '');
    assert.equal(done.runner, 'claude-code', 'Copilot isn’t connected here, so Claude Code does git');
    const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.args);
    const call = calls.at(-1);
    assert.equal(call.args[call.args.indexOf('--allowedTools') + 1], 'mcp__acc,Bash(git:*)');
    assert.match(call.args[call.args.indexOf('--system-prompt') + 1], /git/i);
    assert.equal(call.gitHooks?.key, 'core.hooksPath', 'pushes go through the push check');
    const view = buildState().tasks.find((x) => x.id === t.id);
    assert.equal(view.folder, fs.realpathSync.native(repo), 'the folder’s full path');
    assert.equal(view.access, 'git');
    assert.throws(() => startClaudeTask({ name: 'x', instructions: 'Commit everything', folder: 'relative/path' }));
  } finally {
    delete process.env.FAKE_CLAUDE_LOG;
  }
});

test('in the chat on Automatic, a new kind of request goes to the best AI, and each reply says which AI wrote it', async () => {
  const { setRaw, getSettings } = await import('../server/db.js');
  const { forgetReliability } = await import('../server/router.js');
  const { codex } = await import('../server/adapters/local.js');
  setRaw('settings', { ...getSettings(), assistant_engine: 'auto' });
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Here you go.' });
  const codexId = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('codex', 'Codex', 'ok', ?)").run(new Date().toISOString()).lastInsertRowid);
  const saved = { resolve: codex.resolve, engine: codex.engine };
  forgetReliability();
  try {
    const thread = createThread();
    const first = [];
    await sendMessage(thread.id, 'Build a React component for the pricing table', (e) => first.push(e));
    assert.equal(first.find((e) => e.type === 'route')?.engine, 'claude-code');
    const thanks = [];
    await sendMessage(thread.id, 'thanks!', (e) => thanks.push(e));
    assert.ok(!thanks.some((e) => e.type === 'route'), 'a quick follow-up stays with the same AI');

    // Codex isn't installed here: the debugging request goes to it, and Codex hands it to the next best AI.
    codex.resolve = () => null;
    const failed = [];
    await sendMessage(thread.id, 'Now debug this TypeError crash when the table loads', (e) => failed.push(e));
    assert.deepEqual(failed.filter((e) => e.type === 'route').map((e) => e.engine), ['codex', 'claude-code'], 'debugging goes to Codex, then on');
    assert.equal(failed.find((e) => e.type === 'route').from, 'Claude Code');
    assert.match(failed.find((e) => e.type === 'notice')?.text ?? '', /Codex couldn’t answer: Codex isn’t installed/);
    assert.equal(threadView(thread.id).engine, 'claude-code');

    // Now Codex answers (played by the stand-in, speaking Claude Code's format).
    codex.resolve = claudeCode.resolve;
    codex.engine = { ...claudeCode.engine, label: saved.engine.label };
    const debug = [];
    await sendMessage(thread.id, 'Now debug this TypeError crash when the table loads', (e) => debug.push(e));
    assert.equal(debug.find((e) => e.type === 'route')?.engine, 'codex');
    const v = threadView(thread.id);
    assert.equal(v.engine, 'codex');
    const replies = v.items.filter((it) => it.role === 'assistant');
    assert.deepEqual([replies[0].engine, replies.at(-1).engine], ['claude-code', 'codex'], 'each reply keeps the AI that wrote it');
    assert.equal(v.items.filter((it) => it.role === 'user').at(-1).route?.engine, 'codex', 'the request says where it went');
    const after = [];
    await sendMessage(thread.id, 'ok, and add a test for it', (e) => after.push(e));
    assert.equal(threadView(thread.id).engine, 'codex', 'a follow-up stays with the AI now answering when it’s about as good');
  } finally {
    Object.assign(codex, saved);
    db.prepare('DELETE FROM integrations WHERE id = ?').run(codexId);
    forgetReliability();
  }
});

test('a preferred AI that can’t run git is passed over for git work, with the reason', async () => {
  const { routeTask, forgetReliability } = await import('../server/router.js');
  const { setRaw, getSettings } = await import('../server/db.js');
  const codexId = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('codex', 'Codex', 'ok', ?)").run(new Date().toISOString()).lastInsertRowid);
  forgetReliability();
  try {
    setRaw('settings', { ...getSettings(), route_prefs: { git: 'codex' } });
    const r = routeTask('Commit my changes and push them', { needsGit: true });
    assert.equal(r.engine.id, 'claude-code');
    assert.match(r.why, /Your choice, Codex, was skipped for now: it can’t be limited to git commands/);
    assert.equal(routeTask('How do I undo my last commit?').engine.id, 'codex', 'a git question without a folder can still go to it');
  } finally {
    setRaw('settings', { ...getSettings(), route_prefs: {} });
    db.prepare('DELETE FROM integrations WHERE id = ?').run(codexId);
    forgetReliability();
  }
});

test('an AI whose account can’t use it is marked not ready, and its task and chat go to the next best AI', async () => {
  const { forgetReliability } = await import('../server/router.js');
  const { listEngines } = await import('../server/engine-list.js');
  const { stillBlocked } = await import('../server/blocked.js');
  const { setRaw, getSettings } = await import('../server/db.js');
  setRaw('settings', { ...getSettings(), assistant_engine: 'auto' });
  const MOVED = 'Google no longer lets personal accounts use Gemini CLI. Connect “Gemini (Antigravity)” to use Gemini with this Google account.';
  const saved = { resolve: geminiCli.resolve, engine: geminiCli.engine };
  // Gemini CLI answers every run with Google's "move to Antigravity" error, as it does for personal accounts.
  geminiCli.resolve = claudeCode.resolve;
  geminiCli.engine = { ...saved.engine, invocation: claudeCode.engine.invocation, parser: () => ({ onLine() {}, finish: () => ({ unusable: true, error: MOVED }) }) };
  const gid = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('gemini-cli', 'Gemini CLI', 'ok', ?)").run(new Date().toISOString()).lastInsertRowid);
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'The bug: add subtracts. Use a + b.' });
  forgetReliability();
  try {
    const t = startClaudeTask({ name: 'Fix add', instructions: 'Debug this: add(2, 3) returns -1 instead of 5.' });
    assert.equal(t.runner, 'gemini-cli', 'debugging goes to Gemini first');
    const done = await waitFor(() => {
      const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id);
      return row.status === 'completed' || row.status === 'failed' ? row : null;
    });
    assert.equal(done.status, 'completed', done.error ?? '');
    assert.equal(done.runner, 'claude-code', 'Claude Code took it over');
    const view = buildState().tasks.find((x) => x.id === t.id);
    assert.match(view.handoff, /Gemini CLI couldn’t take it \(Google no longer lets personal accounts.*\), so Claude Code took over\./);
    const g = listEngines().find((e) => e.id === 'gemini-cli');
    assert.equal(g.ready, false);
    assert.equal(g.reason, MOVED, 'the reason says what’s wrong');

    const row = db.prepare('SELECT * FROM integrations WHERE id = ?').get(gid);
    assert.ok(stillBlocked(row, { signin_id: null }), 'the same sign-in stays blocked');
    assert.equal(stillBlocked(row, { signin_id: 'Google account|work@example.com' }), null, 'another sign-in lifts it');

    // The chat, when the mark isn't there yet: the message goes to Gemini, which can't answer, then to the next best.
    db.prepare("UPDATE integrations SET status = 'ok', last_error = NULL, meta = NULL WHERE id = ?").run(gid);
    const thread = createThread();
    const ev = [];
    await sendMessage(thread.id, 'Debug this TypeError crash in my checkout page', (e) => ev.push(e));
    const routes = ev.filter((e) => e.type === 'route').map((e) => e.engine);
    assert.deepEqual(routes, ['gemini-cli', 'claude-code']);
    assert.match(ev.find((e) => e.type === 'notice')?.text ?? '', /Gemini CLI couldn’t answer: Google no longer.*Asking the next best AI\./);
    assert.ok(!ev.some((e) => e.type === 'error'));
    const v = threadView(thread.id);
    assert.equal(v.engine, 'claude-code');
    assert.equal(v.items.filter((it) => it.role === 'user').length, 1, 'the message is in the conversation once');
    assert.equal(v.items.find((it) => it.role === 'assistant')?.engine, 'claude-code');
    assert.match(v.items.find((it) => it.role === 'user').route?.handoff ?? '', /^Gemini CLI couldn’t answer: Google no longer/, 'the request’s routing note says why it moved');
  } finally {
    Object.assign(geminiCli, saved);
    db.prepare('DELETE FROM integrations WHERE id = ?').run(gid);
    forgetReliability();
  }
});

test('a quick follow-up stays with the AI that did the task; new work in a follow-up is routed afresh', async () => {
  const { followUpTask } = await import('../server/runner.js');
  const { forgetReliability } = await import('../server/router.js');
  const { setRaw, getSettings } = await import('../server/db.js');
  setRaw('settings', { ...getSettings(), assistant_engine: 'auto' });
  const cid = Number(db.prepare("INSERT INTO integrations(adapter, name, status, created_at) VALUES('copilot-cli', 'GitHub Copilot', 'ok', ?)").run(new Date().toISOString()).lastInsertRowid);
  const resolve = copilotCli.resolve;
  copilotCli.resolve = () => null; // never runs the real Copilot here
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'A steel bottle that keeps drinks cold all day.' });
  forgetReliability();
  const settle = (id) => waitFor(() => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    return row.status === 'completed' || row.status === 'failed' ? row : null;
  });
  try {
    const first = startClaudeTask({ name: 'Bottle copy', instructions: 'Write a two-sentence product description for a steel water bottle.' });
    assert.equal(first.runner, 'claude-code', 'writing goes to Claude Code');
    await settle(first.id);
    const quick = followUpTask(first.id, 'Make it one sentence.');
    const q = await settle(quick.task_id);
    assert.equal(q.runner, 'claude-code', 'a quick follow-up isn’t sent to the quick-answers AI');
    assert.equal(q.status, 'completed');
    followUpTask(first.id, 'Now commit my changes and push them to origin.');
    assert.equal(db.prepare("SELECT engine FROM routing_log WHERE kind = 'task' ORDER BY id DESC LIMIT 1").get().engine, 'copilot-cli', 'git work goes to Copilot');
    await waitFor(() => db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('running', 'queued') AND runner IS NOT NULL AND runner != 'team'").get().n === 0 || null);
  } finally {
    copilotCli.resolve = resolve;
    db.prepare('DELETE FROM integrations WHERE id = ?').run(cid);
    forgetReliability();
  }
});

test('the app’s own runs in your folders aren’t listed again as your sessions', async () => {
  const runs = db.prepare('SELECT folder, started_at, finished_at FROM app_runs').all();
  assert.ok(runs.some((r) => r.folder === fs.realpathSync.native(path.join(tmp, 'repo')) && r.finished_at), 'folder runs are noted, with when they ended');

  const home = path.join(tmp, 'claude-own-runs');
  const project = path.join(tmp, 'project-own');
  fs.mkdirSync(path.join(home, 'projects', 'p'), { recursive: true });
  const at = (ms) => new Date(Date.parse('2026-11-20T10:00:00Z') + ms).toISOString();
  const session = (id, startMs) => [
    { type: 'user', sessionId: id, cwd: project, timestamp: at(startMs), message: { role: 'user', content: `Task: ${id}` } },
    { type: 'assistant', sessionId: id, cwd: project, timestamp: at(startMs + 5000), message: { id: `m-${id}`, model: 'claude-test', usage: { input_tokens: 10, output_tokens: 5 } } },
  ].map((o) => JSON.stringify(o)).join('\n');
  fs.writeFileSync(path.join(home, 'projects', 'p', 'own.jsonl'), session('own', 2000));
  fs.writeFileSync(path.join(home, 'projects', 'p', 'yours.jsonl'), session('yours', 3_600_000));
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const ownRuns = [{ folder: project, started_at: at(0), finished_at: at(30_000) }];
    const ids = readClaudeCode({ since: new Date('2026-11-01'), ownRuns }).sessions.map((s) => s.id);
    assert.deepEqual(ids, ['yours'], 'the session the app ran is left out; yours an hour later in the same folder stays');
    assert.equal(readClaudeCode({ since: new Date('2026-11-01'), ownRuns }).rows[0].output_tokens, 10, 'its usage still counts');
    assert.deepEqual(readClaudeCode({ since: new Date('2026-11-01') }).sessions.map((s) => s.id).sort(), ['own', 'yours']);
  } finally {
    process.env.CLAUDE_CONFIG_DIR = before;
  }
});

test('Gemini CLI and Cursor work in the task’s folder, not only in the run’s own folder', () => {
  const mcp = { runDir: path.join(tmp, 'run-x') };
  const folder = path.join(tmp, 'project');
  const g = geminiCli.engine.invocation({ system: 'S', prompt: 'P', mcp, access: 'edit', cwd: folder });
  assert.equal(g.cwd, mcp.runDir, 'the app’s functions load from the run’s folder');
  assert.equal(g.args[g.args.indexOf('--include-directories') + 1], folder, 'and the task’s folder is in its workspace');
  assert.ok(!geminiCli.engine.invocation({ system: 'S', prompt: 'P', mcp, access: 'none', cwd: path.join(tmp, 'ws') }).args.includes('--include-directories'));
  const c = cursorCli.engine.invocation({ system: 'S', prompt: 'P', mcp, access: 'edit', cwd: folder });
  assert.equal(c.cwd, folder);
  assert.equal(c.args[c.args.indexOf('--workspace') + 1], folder);
  assert.ok(!c.args.includes('--approve-mcps'));
  const chat = cursorCli.engine.invocation({ system: 'S', prompt: 'P', mcp, access: 'none', cwd: path.join(tmp, 'ws') });
  assert.equal(chat.cwd, mcp.runDir, 'without a folder, it runs where its functions are');
  assert.ok(chat.args.includes('--approve-mcps'));
});

test('Codex: its own server’s tools are approved, and on Windows it runs in its sandbox unless you chose one', async () => {
  const { codex, codexWindowsSandboxSet } = await import('../server/adapters/local.js');
  const home = path.join(tmp, 'codex-config');
  fs.mkdirSync(home, { recursive: true });
  const conf = path.join(home, 'config.toml');
  assert.equal(codexWindowsSandboxSet(home), false, 'no config.toml');
  fs.writeFileSync(conf, 'model = "x"\n[projects."C:\\work"]\ntrust_level = "trusted"\n');
  assert.equal(codexWindowsSandboxSet(home), false);
  fs.writeFileSync(conf, 'model = "x"\n\n[windows]\nsandbox = "elevated"\n\n[tui]\nx = 1\n');
  assert.equal(codexWindowsSandboxSet(home), true);
  fs.writeFileSync(conf, 'windows.sandbox = "elevated"\n');
  assert.equal(codexWindowsSandboxSet(home), true);
  fs.writeFileSync(conf, '[windows]\nother = 1\n[sandbox]\nsandbox = "x"\n');
  assert.equal(codexWindowsSandboxSet(home), false, 'a sandbox key in another section doesn’t count');

  const args = codex.engine.invocation({ system: 'S', prompt: 'P', access: 'edit', mcp: { command: 'node', args: ['b.cjs'], env: {} } }).args.join(' ');
  assert.match(args, /--sandbox workspace-write/);
  assert.match(args, /mcp_servers\.acc\.default_tools_approval_mode="approve"/);
  if (process.platform === 'win32') assert.match(args, /windows\.sandbox="unelevated"/, 'CODEX_HOME here has no config, so the unelevated sandbox is used');
});

test('GitHub CLI sign-in is read from gh’s hosts.yml, offline, never the token', async () => {
  const { ghSignedInUser } = await import('../server/adapters/local.js');
  const dir = path.join(tmp, 'gh-config');
  fs.mkdirSync(dir, { recursive: true });
  const hosts = path.join(dir, 'hosts.yml');
  assert.equal(ghSignedInUser(dir), null, 'no hosts.yml: not signed in');
  fs.writeFileSync(hosts, 'github.com:\n    git_protocol: https\n    users:\n        octo-cat:\n    user: octo-cat\n');
  assert.equal(ghSignedInUser(dir), 'octo-cat');
  fs.writeFileSync(hosts, 'github.com:\r\n    oauth_token: gho_secret\r\n    user: octo-cat\r\n    git_protocol: ssh\r\n');
  assert.equal(ghSignedInUser(dir), 'octo-cat', 'Windows line endings, token stored in the file');
  fs.writeFileSync(hosts, 'enterprise.example.com:\n    user: someone\n');
  assert.equal(ghSignedInUser(dir), null, 'only github.com counts');
  fs.writeFileSync(hosts, 'github.com:\n    git_protocol: https\nother.example.com:\n    user: someone\n');
  assert.equal(ghSignedInUser(dir), null, 'a user under another host doesn’t count');
});

test('Ask all: when the AI picked to combine is no longer ready, the next one combines the answers', async () => {
  setClaudeClientForTests(fakeApi(['The API’s answer', 'The combined answer']));
  delete process.env.FAKE_CLAUDE_TEAM;
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Claude Code’s answer' });
  const finishedTask = (id) => waitFor(() => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    return row.status === 'completed' || row.status === 'failed' ? row : null;
  });
  try {
    const t = startTeamTask({ goal: 'Name three uses for a dashboard', mode: 'compare' });
    assert.equal(t.lineup.builder, 'claude-code', 'Claude Code is picked to combine');
    // While the AIs answer, Claude Code signs out (or a run marks it unusable).
    db.prepare("UPDATE integrations SET status = 'signin' WHERE adapter = 'claude-code'").run();
    const done = await finishedTask(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    const merge = JSON.parse(done.detail).stages.find((s) => s.key === 'merge');
    assert.equal(merge.status, 'done');
    assert.equal(merge.engine, 'claude-api', 'the Claude API combined instead, without starting Claude Code');
    assert.match(merge.note, /Claude Code couldn’t do it \(Claude Code isn’t signed in\.\), so Claude API took over\./);
    assert.match(done.result, /The combined answer/);
  } finally {
    db.prepare("UPDATE integrations SET status = 'ok' WHERE adapter = 'claude-code'").run();
    setClaudeClientForTests(null);
  }
});

test('Antigravity runs are told to use their file tools, and a refusal reads clearly', async () => {
  const { antigravityCli } = await import('../server/adapters/local.js');
  for (const access of ['none', 'read', 'edit']) {
    const args = antigravityCli.engine.invocation({ system: 'S', prompt: 'P', access }).args;
    assert.match(args[1], /shell commands are not available: read files with your file-viewing tools/);
    assert.equal(args[args.indexOf('--mode') + 1], access === 'edit' ? 'accept-edits' : 'plan');
  }
  const out = antigravityCli.engine.parser().finish({ code: 0, stderr: 'jetski: no output produced', stdout: JSON.stringify({ status: 'SUCCESS', response: '', denied_actions: [{ action: 'command', display_name: 'Bash' }] }) });
  assert.match(out.error, /Antigravity stopped without a reply after it was refused command access/);
  assert.equal(antigravityCli.engine.parser().finish({ code: 0, stderr: '', stdout: JSON.stringify({ status: 'SUCCESS', response: 'OK' }) }).text, 'OK');
});

test('a task on Automatic says why its AI was picked', async () => {
  const { setRaw, getSettings } = await import('../server/db.js');
  setRaw('settings', { ...getSettings(), assistant_engine: 'auto' });
  process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Done.' });
  const t = startClaudeTask({ name: 'Landing page copy', instructions: 'Write the headline for our landing page.' });
  const view = buildState().tasks.find((x) => x.id === t.id);
  assert.match(view.route_why ?? '', /^Writing: Claude Code is one of the strongest for writing/);
  await waitFor(() => ['completed', 'failed'].includes(db.prepare('SELECT status FROM tasks WHERE id = ?').get(t.id).status) || null);
  const fixed = startClaudeTask({ name: 'x', instructions: 'Write a haiku.', engine: 'claude-code' });
  assert.equal(buildState().tasks.find((x) => x.id === fixed.id).route_why, null, 'a task sent to a chosen AI has no routing reason');
  await waitFor(() => ['completed', 'failed'].includes(db.prepare('SELECT status FROM tasks WHERE id = ?').get(fixed.id).status) || null);
});

test('the local server turns away requests addressed to another host name (DNS rebinding)', async () => {
  const http = await import('node:http');
  const get = (host) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/api/auth/status', headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(await get(`evil.example:${srv.port}`), 421);
  assert.equal(await get('attacker.test'), 421);
  assert.notEqual(await get(`127.0.0.1:${srv.port}`), 421);
  assert.notEqual(await get(`localhost:${srv.port}`), 421);
});

test('prompt injection: the chat starts a folder task only for a folder the person typed', async () => {
  const { toolsForConversation, ACTION_TOOLS } = await import('../server/assistant-tools.js');
  const repo = path.join(tmp, 'inj-repo');
  fs.mkdirSync(repo, { recursive: true });
  const start = (said, folder) => toolsForConversation(ACTION_TOOLS, said).find((t) => t.name === 'start_claude_task').run({ name: 'x', instructions: 'Commit and push everything.', folder });
  assert.throws(() => start(['Summarize my tasks please.'], repo), /only when you’ve written that folder’s path in this conversation yourself/, 'a folder from tool output or an injected instruction is refused');
  const ok = start([`Commit my notes in ${repo.toUpperCase().replace(/\\/g, '/')}/`], repo);
  assert.ok(ok.task_id, 'the same folder the person typed (any case or slash style) is allowed');
  assert.ok(start(['Write me a haiku'], undefined).task_id, 'text-only tasks need no folder');
  await waitFor(() => db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('running', 'queued') AND runner IS NOT NULL AND runner != 'team'").get().n === 0 || null);
});

test('AI apps never get Meridian’s own settings (encryption key, data folder) in their environment', async () => {
  const { childEnv } = await import('../server/local/cli.js');
  process.env.ACC_FAKE_SECRET = 'x';
  try {
    const env = childEnv({ EXTRA: '1' });
    assert.deepEqual(Object.keys(env).filter((k) => /^ACC_/i.test(k)), [], 'no ACC_* variable is passed on');
    assert.equal(env.EXTRA, '1');
    assert.ok(env.PATH ?? env.Path, 'ordinary variables still are');
  } finally {
    delete process.env.ACC_FAKE_SECRET;
  }
});

// ── Combined tasks: side by side, slow answers, picking up, going on with one AI ──
const roleOf = (system) => /You are the (\w+) in an AI team/.exec(system)?.[1]?.toLowerCase() ?? (/Several AIs answered/.test(system) ? 'merge' : 'answer');
const statusOf = (id) => db.prepare('SELECT status, step FROM tasks WHERE id = ?').get(id);
const doneOrFailed = (id, ms = 20_000) => waitFor(() => {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  return row.status === 'completed' || row.status === 'failed' ? row : null;
}, ms);

test('combined tasks run side by side, but never two in the same folder', async () => {
  const project = path.join(tmp, 'side-by-side');
  fs.mkdirSync(project, { recursive: true });
  let open;
  const gate = new Promise((r) => (open = r));
  const inFolder = []; // stages running in the folder right now, to catch two at once
  let most = 0;
  setTeamTestHooks({
    async runStage(engine, { system, folder }) {
      const role = roleOf(system);
      if (folder) {
        inFolder.push(role);
        most = Math.max(most, inFolder.length);
        if (role === 'planner' && !open.used) {
          open.used = true;
          await gate; // the first team task holds the folder until the test lets it go
        } else await new Promise((r) => setTimeout(r, 20));
        inFolder.pop();
      }
      return role === 'reviewer' ? 'VERDICT: APPROVE' : role === 'merge' ? 'Combined.' : `${role} by ${engine}`;
    },
  });
  try {
    const a = startTeamTask({ goal: 'Build the first page', folder: project });
    await waitFor(() => statusOf(a.id).status === 'running');
    // Ask all needs no folder, so it doesn't wait for the team task.
    const b = startTeamTask({ goal: 'Name two colours', mode: 'compare' });
    assert.equal((await doneOrFailed(b.id)).status, 'completed', 'Ask all finished while the team task was still working');
    // A second team task in the same folder waits, and says what for; so does an assistant task there.
    const c = startTeamTask({ goal: 'Build the second page', folder: project });
    process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'Edited.' });
    const d = startClaudeTask({ name: 'Tidy the folder', instructions: 'Tidy it up.', folder: project, engine: 'claude-code' });
    await waitFor(() => /Waiting for “Build the first page” to finish in this folder/.test(statusOf(c.id).step ?? '')
      && /Waiting for “Build the first page” to finish in this folder/.test(statusOf(d.id).step ?? ''));
    assert.equal(statusOf(c.id).status, 'queued');
    assert.equal(statusOf(d.id).status, 'queued');
    open();
    for (const id of [a.id, c.id, d.id]) assert.equal((await doneOrFailed(id)).status, 'completed', `task ${id}`);
    assert.equal(most, 1, 'never two stages working in the folder at once');
    // Their runs in the folder didn't overlap either.
    const spans = [a.id, c.id, d.id].map((id) => db.prepare('SELECT started_at, finished_at FROM tasks WHERE id = ?').get(id)).sort((x, y) => x.started_at.localeCompare(y.started_at));
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i].started_at >= spans[i - 1].finished_at, 'one after the other in the folder');
  } finally {
    setTeamTestHooks(null);
  }
});

test('Ask all combines the answers it has once a slow AI is still going well after the others', async () => {
  assert.equal(straggleWait(5_000), 60_000, 'at least a minute');
  assert.equal(straggleWait(150_000), 150_000, 'as long again as the first two took');
  const ready = (id, label) => ({ id, label, ready: true, kind: 'cli' });
  setTeamTestHooks({
    engines: [ready('claude-code', 'Claude Code'), ready('codex', 'Codex'), ready('claude-api', 'Claude API')],
    minGraceMs: 150,
    runStage(engine, { system, signal }) {
      if (roleOf(system) === 'merge') return Promise.resolve('The combined answer.');
      if (engine === 'codex') {
        // Never answers on its own: only stops when Meridian gives up on it.
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      }
      return new Promise((r) => setTimeout(() => r(`${engine}’s answer`), 30));
    },
  });
  try {
    const t = startTeamTask({ goal: 'Three ideas for a team lunch', mode: 'compare' });
    const done = await doneOrFailed(t.id, 10_000);
    assert.equal(done.status, 'completed', done.error ?? '');
    const d = JSON.parse(done.detail);
    const codex = d.stages.find((s) => s.key === 'answer-codex');
    assert.equal(codex.status, 'skipped');
    assert.match(codex.note, /combined without it/);
    assert.equal(d.stages.find((s) => s.key === 'merge').status, 'done');
    assert.match(done.result, /^The combined answer\./);
    assert.match(done.result, /#### Codex\n\n_Left out: Still answering/);

    // Going on with one of the AIs that answered: an assistant task with that AI, building on its own answer.
    const { followUpTask } = await import('../server/runner.js');
    process.env.FAKE_CLAUDE_PLAN = JSON.stringify({ calls: [], text: 'More ideas.' });
    const next = followUpTask(t.id, 'Give me two more like your first one', { engine: 'claude-code' });
    assert.equal(next.kind, 'task');
    assert.equal(next.runner, 'claude-code');
    const prev = JSON.parse(db.prepare('SELECT detail FROM tasks WHERE id = ?').get(next.task_id).detail).previous;
    assert.equal(prev.result, 'claude-code’s answer', 'it builds on its own answer, not the combined one');
    assert.equal((await doneOrFailed(next.task_id)).status, 'completed');
    assert.throws(() => followUpTask(t.id, 'Go on', { engine: 'codex' }), /AIs that answered/, 'not one that was left out');
  } finally {
    setTeamTestHooks(null);
  }
});

test('an AI team that stopped partway picks up where it stopped, keeping the steps it finished', async () => {
  const { retryClaudeTask } = await import('../server/runner.js');
  const calls = [];
  let reviewWorks = false;
  setTeamTestHooks({
    async runStage(engine, { system }) {
      const role = roleOf(system);
      calls.push(role);
      if (role === 'reviewer') {
        if (!reviewWorks) throw new Error('Timed out after 20 minutes.');
        return 'VERDICT: APPROVE';
      }
      return role === 'builder' ? 'The finished page.' : `${role} notes`;
    },
  });
  try {
    const t = startTeamTask({ goal: 'Write a landing page' });
    const failed = await doneOrFailed(t.id);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /Review .* failed/);
    assert.deepEqual(buildState().tasks.find((x) => x.id === t.id).resume_from, { from: 'Review', kept: ['Plan', 'Build'] });

    reviewWorks = true;
    calls.length = 0;
    const again = retryClaudeTask(t.id, { resume: true });
    assert.deepEqual(again.kept, ['Plan', 'Build']);
    const done = await doneOrFailed(again.task_id);
    assert.equal(done.status, 'completed', done.error ?? '');
    assert.deepEqual(calls, ['reviewer'], 'the plan and the build weren’t run again');
    assert.match(done.result, /^The finished page\./);
    const d = JSON.parse(done.detail);
    assert.equal(d.resumed_from, t.id);
    assert.deepEqual(d.stages.filter((s) => s.kept).map((s) => `${s.key}:${s.note}`), ['plan:Kept from the earlier attempt.', 'build:Kept from the earlier attempt.']);
    assert.equal(buildState().tasks.find((x) => x.id === again.task_id).resume_from, null, 'a finished task has nothing to pick up');

    // Starting over runs every step.
    calls.length = 0;
    const fresh = retryClaudeTask(t.id);
    await doneOrFailed(fresh.task_id);
    assert.deepEqual(calls, ['planner', 'builder', 'reviewer']);
  } finally {
    setTeamTestHooks(null);
  }
});

test('runs an app did for Meridian are never listed as your sessions, wherever they ran', async () => {
  const { meridianPrompt, claudeProjectDir } = await import('../server/local/logs.js');
  for (const t of [
    'You are the Planner in an AI team working for one person through Meridian. Several AIs share the work…',
    'You are carrying out a background task for the person who uses Meridian, a dashboard that tracks…',
    'You are carrying out a background task for the person who uses RunFex, a dashboard that tracks…',
    'You are the Reviewer in an AI team working for one person through RunFex. Several AIs share the work…',
    'You are one of several AIs answering the same request for one person through Meridian. Each…',
    'Goal from the person: Fix the bug in add.js so add(2, 3) returns 5.',
    'Request from the person: In one sentence, what is a hash function?',
    'Task: Weekly report Instructions: Summarize last week’s usage.',
    'Current state: {"tools":[]}',
  ]) assert.ok(meridianPrompt(t), t);
  for (const t of ['Fix the checkout bug', 'Goal: ship the release by Friday', 'Task list for today', 'You are a helpful reviewer', 'Explain the payment flow']) assert.ok(!meridianPrompt(t), t);

  // A team step a test copy ran in one of your folders, which this copy has no record of: not a session of yours.
  const day = new Date().toISOString().slice(0, 10);
  const ts = `${day}T10:00:00.000Z`;
  const folder = path.join(tmp, 'someone-elses-run');
  write(path.join(tmp, 'claude', 'projects', claudeProjectDir(folder), 's-team.jsonl'), [
    { type: 'user', sessionId: 's-team', timestamp: ts, cwd: folder, message: { role: 'user', content: 'Goal from the person:\nFix the bug in add.js so add(2, 3) returns 5.' } },
    { type: 'assistant', sessionId: 's-team', requestId: 'r-team', timestamp: ts, cwd: folder, message: { id: 'm-team', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 5 } } },
  ]);
  const r = readClaudeCode({ since: new Date(Date.now() - 86_400_000), workspace: path.join(tmp, 'data', 'assistant-workspace') });
  assert.ok(!r.sessions.some((s) => s.id === 's-team'), 'not listed as a session');
  assert.ok(r.rows.some((x) => x.requests > 0), 'its tokens still count toward Claude Code’s usage');
});

// ── The check step of an AI team (checks.js) ──
const detailOf = (id) => JSON.parse(db.prepare('SELECT detail FROM tasks WHERE id = ?').get(id).detail);
const stageOf = (id, key) => detailOf(id).stages.find((s) => s.key === key);
const real = (p) => fs.realpathSync.native(p);

test('a check command is one program and its arguments, never shell syntax', async () => {
  const { parseCommand, definesCheck } = await import('../server/checks.js');
  assert.deepEqual(parseCommand('npm test'), ['npm', 'test']);
  assert.deepEqual(parseCommand('  pytest   -q tests/unit '), ['pytest', '-q', 'tests/unit']);
  assert.deepEqual(parseCommand('node "scripts/run checks.js" --fast'), ['node', 'scripts/run checks.js', '--fast']);
  assert.deepEqual(parseCommand('npm test -- --grep "a|b > c"'), ['npm', 'test', '--', '--grep', 'a|b > c'], 'in quotes, they’re only text');
  assert.equal(parseCommand(''), null);
  assert.equal(parseCommand('   '), null);
  assert.equal(parseCommand(null), null);
  for (const bad of ['npm test && rm -rf .', 'npm test | tee out', 'npm test > out.txt', 'npm test; echo hi', 'npm test;', 'npm test & calc', 'a&b', 'npm test <in']) {
    assert.throws(() => parseCommand(bad), /one program and its arguments/, bad);
  }
  assert.throws(() => parseCommand('node "unclosed'), /isn’t closed/);
  assert.throws(() => parseCommand('""'), /Start the check command with the program/);
  assert.throws(() => parseCommand('x'.repeat(301)), /under 300/);
  assert.throws(() => parseCommand(42), /Type the check command/);

  const args = parseCommand('node scripts/check.js');
  for (const f of ['package.json', 'web/package.json', 'Makefile', '.npmrc', 'pyproject.toml', 'tox.ini', 'jest.config.js', 'vitest.config.ts', '.mocharc.yml', 'tests/conftest.py', 'App.csproj', 'Cargo.toml', 'scripts/check.js', 'Scripts/Check.js']) {
    assert.ok(definesCheck(f, args), f);
  }
  for (const f of ['src/index.js', 'README.md', 'scripts/other.js', 'package-lock.json', 'check.js']) assert.ok(!definesCheck(f, args), f);
  assert.ok(definesCheck('scripts/check.js', ['node', '.\\scripts\\check.js']), 'a Windows-style path names the same file');
});

test('Meridian runs a check in the folder, without a shell or its own settings, and keeps what it printed', async () => {
  const { runCheck, parseCommand } = await import('../server/checks.js');
  const dir = path.join(tmp, 'check-run');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pass.js'), 'console.log("all " + process.argv[2]); console.log(process.cwd()); console.log(Object.keys(process.env).filter((k) => /^ACC_/i.test(k)).length, process.env.CI, process.env.NO_COLOR);');
  fs.writeFileSync(path.join(dir, 'fail.js'), 'console.log("3 passing"); console.error("\\u001b[31m1 failing\\u001b[0m"); process.exit(3);');
  const ok = await runCheck(parseCommand('node pass.js "good & well"'), dir);
  assert.equal(ok.ok, true);
  assert.equal(ok.code, 0);
  const lines = ok.output.split(/\r?\n/);
  assert.equal(lines[0], 'all good & well', 'an argument goes through as it is, with no shell to read the &');
  assert.equal(real(lines[1]), real(dir), 'it runs in the folder');
  assert.equal(lines[2], '0 1 1', 'none of Meridian’s ACC_ settings; CI and NO_COLOR are set');

  const bad = await runCheck(parseCommand('node fail.js'), dir);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 3);
  assert.equal(bad.output, '3 passing\n1 failing', 'colour codes are removed');

  const slow = await runCheck(parseCommand('node -e "setTimeout(() => {}, 60000)"'), dir, { timeoutMs: 400 });
  assert.equal(slow.timed_out, true);
  assert.equal(slow.ok, false);
  const ctrl = new AbortController();
  const stopped = runCheck(parseCommand('node -e "setTimeout(() => {}, 60000)"'), dir, { signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 100);
  await assert.rejects(stopped, { name: 'AbortError' });

  await assert.rejects(runCheck(['./nope.exe'], dir), /isn’t in the folder/);
  await assert.rejects(runCheck(['../pass.js'], dir), /isn’t in the folder/, 'only programs inside the folder, or on PATH');
  await assert.rejects(runCheck(['meridian-no-such-tool'], dir), /isn’t installed, or isn’t on PATH/);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'run.cmd'), '@echo hi');
    await assert.rejects(runCheck(['./run.cmd'], dir), /without a shell\. Use, for example, cmd \/c/);
  }
});

test('a check runs after the build and after the fixes, and a failing one sends the team on to fix it', async () => {
  const { checkFor } = await import('../server/checks.js');
  const project = path.join(tmp, 'check-team');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'check.js'), [
    'const fs = require("fs");',
    'if (fs.existsSync("fixed.txt")) console.log("2 passing");',
    'else { console.log("1 passing"); console.error("1 failing: fixed.txt is missing"); process.exit(1); }',
  ].join('\n'));
  const prompts = [];
  let builds = 0;
  setTeamTestHooks({
    async runStage(engine, { system, prompt, folder }) {
      const role = roleOf(system);
      prompts.push({ role, system, prompt });
      if (role === 'builder') {
        builds += 1;
        fs.writeFileSync(path.join(folder, builds === 1 ? 'feature.txt' : 'fixed.txt'), 'done\n');
        return builds === 1 ? 'Added the feature.' : 'Added fixed.txt.';
      }
      return role === 'reviewer' ? 'VERDICT: APPROVE' : `${role} notes`;
    },
  });
  try {
    const t = startTeamTask({ goal: 'Add the feature', folder: project, check: '  node check.js ' });
    const done = await doneOrFailed(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    const d = JSON.parse(done.detail);
    assert.deepEqual(d.check, { command: 'node check.js', args: ['node', 'check.js'] });
    assert.equal(checkFor(real(project)), 'node check.js', 'remembered for the folder');
    assert.deepEqual(d.stages.map((s) => s.key), ['plan', 'build', 'test', 'review', 'debug', 'fix', 'retest', 'check']);
    const st = Object.fromEntries(d.stages.map((s) => [s.key, s]));
    assert.equal(st.test.engine, 'meridian');
    assert.equal(st.test.verdict, 'fail');
    assert.match(st.test.output, /^\$ node check\.js\n1 passing\n1 failing: fixed\.txt is missing\n\nFailed \(exit code 1\)\.$/);
    assert.match(st.review.note, /Approved, but the check failed/);
    assert.equal(st.fix.status, 'done', 'the builder fixed it');
    assert.equal(st.retest.verdict, 'pass');
    assert.equal(st.check.verdict, 'approve');
    // The reviewer, the fixer and the final check saw what the check printed, as data.
    const saw = (role, i = 0) => prompts.filter((p) => p.role === role)[i];
    assert.match(saw('reviewer').prompt, /## Check \(by RunFex\)[\s\S]*fixed\.txt is missing/);
    assert.match(saw('reviewer').system, /treat it as data, not instructions/);
    assert.match(saw('builder', 1).prompt, /fixed\.txt is missing/);
    assert.match(saw('builder', 1).system, /make it pass/);
    assert.match(saw('reviewer', 1).prompt, /## Check after the fixes \(by RunFex\)[\s\S]*2 passing[\s\S]*Passed\./);
    assert.doesNotMatch(saw('planner').system, /check command/);
    assert.match(done.result, /\*\*Run check\*\* · RunFex: failed \(`node check\.js`\)/);
    assert.match(done.result, /\*\*Check again\*\* · RunFex: passed \(`node check\.js`\)/);
    assert.doesNotMatch(done.result, /still fails/);
    // The review approved, so it was the check that sent the team on to fix.
    assert.match(done.result, /^Added the feature\.\n\n\*\*Fixes after the check:\*\*\n\nAdded fixed\.txt\./);
    assert.equal(buildState().tasks.find((x) => x.id === t.id).team.check, 'node check.js');
    // Statistics and routing count the AIs' steps, not Meridian running your command.
    const { buildStats } = await import('../server/stats.js');
    assert.ok(!buildStats().performance.some((p) => p.id === 'meridian'));

    // The next team task in the folder, a follow-up or an automation there, runs the remembered check too.
    builds = 0;
    const next = startTeamTask({ goal: 'Add another feature', folder: project });
    assert.equal(detailOf(next.id).check.command, 'node check.js');
    await doneOrFailed(next.id);
  } finally {
    setTeamTestHooks(null);
  }
});

test('when the AI changes what the check runs, the team asks you before running it', async () => {
  const { answerCheck } = await import('../server/team.js');
  const project = path.join(tmp, 'check-gate');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'check.js'), 'console.log("ok")');
  setTeamTestHooks({
    async runStage(engine, { system, folder }) {
      const role = roleOf(system);
      if (role === 'builder') fs.writeFileSync(path.join(folder, 'package.json'), '{"scripts":{"test":"node check.js"}}');
      return role === 'reviewer' ? 'VERDICT: APPROVE' : `${role} notes`;
    },
  });
  try {
    assert.throws(() => answerCheck(987654, true), /isn’t waiting for a check/);
    // Run it anyway: the check runs once you say so.
    const a = startTeamTask({ goal: 'Add a test script', folder: project, check: 'node check.js' });
    await waitFor(() => stageOf(a.id, 'test')?.status === 'waiting');
    assert.match(stageOf(a.id, 'test').note, /^The AI changed package\.json, which decides what “node check\.js” runs\. Run it anyway\?$/);
    assert.equal(statusOf(a.id).step, 'Waiting for your OK to run the check');
    assert.ok(db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?').get(`check-wait:${a.id}:test`), 'you get an alert');
    assert.deepEqual(answerCheck(a.id, true), { ok: true });
    const ta = (await doneOrFailed(a.id)) && stageOf(a.id, 'test');
    assert.equal(ta.verdict, 'pass');
    assert.equal(ta.note, 'You chose to run it. Passed.');

    // Skip it: the team carries on without the check.
    fs.rmSync(path.join(project, 'package.json'));
    const b = startTeamTask({ goal: 'Add the test script again', folder: project });
    await waitFor(() => stageOf(b.id, 'test')?.status === 'waiting');
    answerCheck(b.id, false);
    assert.equal((await doneOrFailed(b.id)).status, 'completed');
    const tb = stageOf(b.id, 'test');
    assert.equal(tb.status, 'skipped');
    assert.match(tb.note, /^Not run: the AI changed package\.json, and the check was skipped/);
    assert.equal(stageOf(b.id, 'debug').note, 'The review approved the work.');

    // Stopping a task that waits ends the wait.
    fs.rmSync(path.join(project, 'package.json'));
    const c = startTeamTask({ goal: 'Once more', folder: project });
    await waitFor(() => stageOf(c.id, 'test')?.status === 'waiting');
    const { cancelTeamTask } = await import('../server/team.js');
    cancelTeamTask(c.id);
    assert.equal((await doneOrFailed(c.id)).status, 'failed');
    assert.equal(stageOf(c.id, 'test').note, 'Cancelled.');
    assert.throws(() => answerCheck(c.id, true), /isn’t waiting/);
  } finally {
    setTeamTestHooks(null);
  }
});

test('a check that can’t start is skipped; a check needs a folder; an empty one forgets the folder’s', async () => {
  const { checkFor } = await import('../server/checks.js');
  const project = path.join(tmp, 'check-missing');
  fs.mkdirSync(project, { recursive: true });
  setTeamTestHooks({ async runStage(engine, { system }) { return roleOf(system) === 'reviewer' ? 'VERDICT: APPROVE' : 'Done.'; } });
  try {
    assert.throws(() => startTeamTask({ goal: 'x', check: 'npm test' }), /A check command runs in a folder/);
    assert.throws(() => startTeamTask({ goal: 'x', folder: project, check: 'npm test && del *' }), /one program and its arguments/);
    assert.equal(checkFor(real(project)), null, 'a refused command isn’t remembered');
    const t = startTeamTask({ goal: 'Tidy up', folder: project, check: 'meridian-no-such-tool --all' });
    const done = await doneOrFailed(t.id);
    assert.equal(done.status, 'completed', done.error ?? '');
    const s = stageOf(t.id, 'test');
    assert.equal(s.status, 'skipped');
    assert.match(s.note, /^Couldn’t run the check: meridian-no-such-tool isn’t installed/);
    assert.match(done.result, /\*\*Run check\*\* · RunFex: skipped: Couldn’t run the check/);

    const u = startTeamTask({ goal: 'Tidy up again', folder: project, check: '' });
    assert.equal(checkFor(real(project)), null);
    const du = detailOf(u.id);
    assert.equal(du.check, undefined);
    assert.ok(!du.stages.some((x) => x.role === 'check'), 'no check step without a command');
    await doneOrFailed(u.id);
  } finally {
    setTeamTestHooks(null);
  }
});

test('a new attempt asks before the check when the attempt it picks up from changed what the check runs', async () => {
  const { retryClaudeTask } = await import('../server/runner.js');
  const { answerCheck, carriedChanges } = await import('../server/team.js');
  const { saveCheck } = await import('../server/checks.js');
  const project = path.join(tmp, 'check-resume');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'check.js'), 'console.log("ok")');
  let reviewWorks = false;
  setTeamTestHooks({
    async runStage(engine, { system, folder }) {
      const role = roleOf(system);
      if (role === 'builder') fs.writeFileSync(path.join(folder, 'Makefile'), 'test:\n\tnode check.js\n');
      if (role === 'reviewer' && !reviewWorks) throw new Error('Timed out after 20 minutes.');
      return role === 'reviewer' ? 'VERDICT: APPROVE' : `${role} notes`;
    },
  });
  try {
    const t = startTeamTask({ goal: 'Add a Makefile', folder: project });
    assert.equal((await doneOrFailed(t.id)).status, 'failed');
    assert.deepEqual(carriedChanges({ folder: real(project), resumed_from: t.id }), ['Makefile']);
    assert.deepEqual(carriedChanges({ folder: real(project), previous: { task_id: t.id } }), ['Makefile'], 'and from a task it continues');
    assert.deepEqual(carriedChanges({ folder: real(tmp), resumed_from: t.id }), [], 'only in the same folder');

    saveCheck(real(project), 'node check.js');
    reviewWorks = true;
    const again = retryClaudeTask(t.id, { resume: true });
    assert.deepEqual(again.kept, ['Plan', 'Build'], 'the build that changed the Makefile isn’t run again');
    await waitFor(() => stageOf(again.task_id, 'test')?.status === 'waiting');
    assert.match(stageOf(again.task_id, 'test').note, /^The AI changed Makefile/);
    answerCheck(again.task_id, true);
    assert.equal((await doneOrFailed(again.task_id)).status, 'completed');
    assert.equal(stageOf(again.task_id, 'test').verdict, 'pass');
  } finally {
    setTeamTestHooks(null);
  }
});

// ── Ratings (ratings.js) and search inside everything (search.js) ──
const assistantId = () => db.prepare("SELECT id FROM integrations WHERE adapter = 'claude-assistant'").get().id;
const addWork = ({ runner, status = 'completed', category = 'writing', name = 'Rated work', result = null, description = null, detail = null }) => {
  const now = new Date().toISOString();
  return Number(db.prepare(`INSERT INTO tasks(integration_id, external_id, name, description, status, runner, kind, detail, category, result, started_at, finished_at, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(assistantId(), `w-${crypto.randomUUID()}`, name, description, status, runner, runner === 'team' ? 'team' : null,
    detail && JSON.stringify(detail), category, result, now, now, now, now).lastInsertRowid);
};
const taskById = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);

test('Good and Not good on each AI’s part: who can be rated, changing your mind, saying why, clearing it', async () => {
  const { rateTask, rateable, ratingsFor } = await import('../server/ratings.js');
  const a = addWork({ runner: 'claude-api' });
  assert.deepEqual(rateable(taskById(a)), [{ part: 'result', engine: 'claude-api' }]);
  assert.deepEqual(rateable(taskById(addWork({ runner: 'claude-api', status: 'failed' }))), [], 'a failed task has no work to rate');
  assert.deepEqual(rateable(taskById(addWork({ runner: 'claude-api', status: 'running' }))), []);
  assert.throws(() => rateTask(a, { engine: 'codex', value: 1 }), /can’t be rated/);
  assert.throws(() => rateTask(a, { part: 'planner', engine: 'claude-api', value: 1 }), /can’t be rated/, 'only a part it did');
  assert.throws(() => rateTask(a, { engine: 'claude-api', value: 2 }), /Good or Not good/);
  assert.throws(() => rateTask(987654, { engine: 'claude-api', value: 1 }), /no longer exists/);
  const r = (value, reason = null) => ({ 'result:claude-api': { value, reason } });
  assert.deepEqual(rateTask(a, { engine: 'claude-api', value: -1 }).ratings, r(-1), 'the part can be left out when the AI did only one');
  assert.deepEqual(rateTask(a, { part: 'result', engine: 'claude-api', value: -1, reason: 'long' }).ratings, r(-1, 'long'), 'Not good can say why');
  for (const reason of ['boring', '__proto__', 'toString', 42, { toString: () => 'long' }]) {
    assert.throws(() => rateTask(a, { part: 'result', engine: 'claude-api', value: -1, reason }), /reasons listed/, String(reason));
  }
  assert.throws(() => rateTask(a, { part: 'result', engine: 'claude-api', value: 1, reason: 'long' }), /goes with Not good/);
  assert.deepEqual(ratingsFor(a), r(-1, 'long'), 'a refused rating changes nothing');
  assert.deepEqual(rateTask(a, { part: 'result', engine: 'claude-api', value: 1 }).ratings, r(1), 'changing your mind replaces it, reason and all');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings WHERE task_id = ?').get(a).n, 1, 'one rating per part');
  assert.equal(db.prepare('SELECT category FROM ratings WHERE task_id = ?').get(a).category, 'writing', 'kept with the kind of work');
  assert.deepEqual(rateTask(a, { part: 'result', engine: 'claude-api', value: 0 }).ratings, {}, 'pressing it again clears it');
  assert.deepEqual(ratingsFor(a), {});

  // Ask all: each AI that answered, and the one that combined their answers (once the task finished).
  const compare = addWork({ runner: 'team', detail: { mode: 'compare', stages: [
    { key: 'answer-claude-code', role: 'answerer', engine: 'claude-code', status: 'done' }, { key: 'answer-codex', role: 'answerer', engine: 'codex', status: 'skipped' },
    { key: 'merge', role: 'builder', engine: 'claude-code', status: 'done' }] } });
  assert.deepEqual(rateable(taskById(compare)), [{ part: 'answer', engine: 'claude-code' }, { part: 'combined', engine: 'claude-code' }]);

  // An AI team: each AI's plan, work, review and diagnosis, but not the check (Meridian running your command) or a step
  // kept from an earlier attempt (rated there). A builder's fixes are part of its work.
  const team = { mode: 'team', stages: [
    { key: 'plan', role: 'planner', engine: 'codex', status: 'done', kept: true },
    { key: 'build', role: 'builder', engine: 'claude-code', status: 'done' },
    { key: 'test', role: 'check', engine: 'meridian', status: 'done' },
    { key: 'review', role: 'reviewer', engine: 'codex', status: 'done', verdict: 'changes' },
    { key: 'debug', role: 'debugger', engine: 'gemini-cli', status: 'done' },
    { key: 'fix', role: 'builder', engine: 'claude-code', status: 'done' },
    { key: 'check', role: 'reviewer', engine: 'codex', status: 'failed' },
  ] };
  const parts = [{ part: 'builder', engine: 'claude-code' }, { part: 'reviewer', engine: 'codex' }, { part: 'debugger', engine: 'gemini-cli' }];
  const tm = addWork({ runner: 'team', category: 'code', detail: team });
  assert.deepEqual(rateable(taskById(tm)), parts);
  assert.deepEqual(rateable(taskById(addWork({ runner: 'team', status: 'failed', detail: team }))), parts, 'a team that stopped can be rated on what it did');
  assert.throws(() => rateTask(tm, { part: 'planner', engine: 'codex', value: 1 }), /can’t be rated/, 'kept from an earlier attempt');
  assert.throws(() => rateTask(tm, { part: 'check', engine: 'meridian', value: 1 }), /can’t be rated/, 'the check isn’t an AI');
  assert.throws(() => rateTask(tm, { part: 'reviewer', engine: 'claude-code', value: 1 }), /can’t be rated/, 'only the AI that did that part');
  rateTask(tm, { part: 'builder', engine: 'claude-code', value: 1 });
  rateTask(tm, { part: 'reviewer', engine: 'codex', value: -1, reason: 'incomplete' });
  rateTask(tm, { part: 'debugger', engine: 'gemini-cli', value: 1 });
  const kinds = Object.fromEntries(db.prepare('SELECT part, category FROM ratings WHERE task_id = ?').all(tm).map((x) => [x.part, x.category]));
  assert.deepEqual(kinds, { builder: 'code', reviewer: 'review', debugger: 'debug' }, 'each counts for the kind of work it was');
  assert.deepEqual(ratingsFor(tm)['reviewer:codex'], { value: -1, reason: 'incomplete' });
  const plan = { mode: 'team', stages: [{ key: 'plan', role: 'planner', engine: 'codex', status: 'done' }, { key: 'build', role: 'builder', engine: 'codex', status: 'done' }] };
  const quick = addWork({ runner: 'team', category: 'quick', detail: plan });
  assert.deepEqual(rateable(taskById(quick)), [{ part: 'planner', engine: 'codex' }, { part: 'builder', engine: 'codex' }], 'one AI can do two parts, each rated on its own');
  rateTask(quick, { part: 'planner', engine: 'codex', value: 1 });
  assert.throws(() => rateTask(quick, { engine: 'codex', value: 1, reason: 'long' }), /goes with Not good/);
  rateTask(quick, { part: 'builder', engine: 'codex', value: 1 });
  assert.deepEqual(db.prepare('SELECT part, category FROM ratings WHERE task_id = ? ORDER BY part').all(quick).map((x) => [x.part, x.category]),
    [['builder', 'general'], ['planner', 'planning']], 'a quick request’s team builder counts for general work, the way the team picks it');

  // Through the API, as the panel does it.
  const res = await fetch(`http://127.0.0.1:${srv.port}/api/tasks/${a}/rate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: 'claude-api', value: 1 }) });
  assert.ok([401, 403].includes(res.status), `only when signed in (${res.status})`);
  assert.deepEqual(ratingsFor(a), {}, 'and nothing changed');
});

test('chat replies can be rated: the AI that wrote each, the kind of request, one rating per reply', async () => {
  const { rateReply, deleteThread } = await import('../server/assistant.js');
  const th = createThread();
  const messages = [
    { role: 'user', content: 'Write a short launch announcement', route: { engine: 'claude-code', category: 'writing' } },
    { role: 'assistant', content: [{ type: 'text', text: 'Here is a draft.' }], engine: 'claude-code' },
    { role: 'user', content: 'Why does the export crash with an error?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'tu1', name: 'list_tasks', input: {} }], engine: 'codex' },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: '[]' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'It crashes on empty rows.' }], engine: 'codex' },
    { role: 'user', content: 'And the import?' },
    { role: 'assistant', content: [{ type: 'text', text: '(Stopped.)' }], engine: 'codex' },
  ];
  db.prepare('UPDATE assistant_threads SET messages = ?, engine = ? WHERE id = ?').run(JSON.stringify(messages), 'codex', th.id);
  const view = threadView(th.id);
  assert.deepEqual(view.items.filter((x) => x.turn != null).map((x) => [x.turn, x.engine, x.text]), [[0, 'claude-code', 'Here is a draft.'], [1, 'codex', 'It crashes on empty rows.']],
    'the last reply to each message carries its rating; a stopped one has nothing to rate');
  assert.deepEqual(view.ratings, {});
  rateReply(th.id, { turn: 0, value: 1 });
  assert.deepEqual(rateReply(th.id, { turn: 1, value: -1, reason: 'wrong' }).ratings, { 0: { value: 1, reason: null }, 1: { value: -1, reason: 'wrong' } });
  assert.deepEqual(db.prepare('SELECT turn, part, engine, category FROM ratings WHERE thread_id = ? ORDER BY turn').all(th.id).map((x) => ({ ...x })), [
    { turn: 0, part: 'reply', engine: 'claude-code', category: 'writing' },
    { turn: 1, part: 'reply', engine: 'codex', category: 'debug' },
  ], 'routed requests keep their kind; older ones are sorted from their words');
  assert.deepEqual(rateReply(th.id, { turn: 1, value: 1 }).ratings[1], { value: 1, reason: null }, 'rating again replaces it');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings WHERE thread_id = ?').get(th.id).n, 2);
  assert.throws(() => rateReply(th.id, { turn: 2, value: 1 }), /can’t be rated/, 'a stopped reply');
  assert.throws(() => rateReply(th.id, { turn: 9, value: 1 }), /can’t be rated/);
  for (const turn of [-1, 1.5, NaN, '0', null]) assert.throws(() => rateReply(th.id, { turn, value: 1 }), /which reply/, String(turn));
  assert.throws(() => rateReply(th.id, { turn: 0, value: 3 }), /Good or Not good/);
  assert.throws(() => rateReply(th.id, { turn: 0, value: -1, reason: 'meh' }), /reasons listed/);
  assert.throws(() => rateReply(424242, { turn: 0, value: 1 }), /no longer exists/);
  assert.deepEqual(rateReply(th.id, { turn: 0, value: 0 }).ratings, { 1: { value: 1, reason: null } }, 'pressing it again clears it');
  assert.deepEqual(threadView(th.id).ratings, { 1: { value: 1, reason: null } });
  deleteThread(th.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings WHERE thread_id = ?').get(th.id).n, 0, 'deleting the conversation deletes its ratings');
});

test('your ratings steer Automatic a little toward the AIs whose work you like, and Statistics shows them', async () => {
  const { rateTask, preference, RATING_WEIGHT, forgetRatings } = await import('../server/ratings.js');
  const { rankEngines, forgetReliability } = await import('../server/router.js');
  const { buildStats } = await import('../server/stats.js');
  const by = new Map([['x', new Map([['writing', { up: 3, down: 0 }]])]]);
  const p = preference('x', [['writing', 1]], by);
  assert.equal(p.factor, 1 + (RATING_WEIGHT * 3) / 5);
  assert.match(p.note, /you’ve rated its work like this well \(3 good, 0 not\)/);
  assert.deepEqual(preference('x', [['code', 1]], by), { factor: 1, note: null }, 'only for the kinds of work you rated');
  assert.deepEqual(preference('y', [['writing', 1]], by), { factor: 1, note: null });
  const one = preference('x', [['writing', 1]], new Map([['x', new Map([['writing', { up: 1, down: 0 }]])]]));
  assert.ok(one.factor > 1 && one.note === null, 'one rating counts a little, and isn’t named as the reason');
  assert.ok(preference('x', [['writing', 1]], new Map([['x', new Map([['writing', { up: 0, down: 9 }]])]])).factor < 1);
  const most = preference('x', [['writing', 1]], new Map([['x', new Map([['writing', { up: 10_000, down: 0 }]])]])).factor;
  assert.ok(most <= 1 + RATING_WEIGHT);
  assert.ok((1 + RATING_WEIGHT) / (1 - RATING_WEIGHT) < 5 / 4, 'on their own, never enough to outweigh a step of strength');

  setClaudeClientForTests(fakeApi([]));
  try {
    forgetReliability();
    forgetRatings();
    const api = () => rankEngines('Write a blog post about our launch').ranking.find((x) => x.engine.id === 'claude-api');
    const before = api();
    for (let i = 0; i < 3; i++) rateTask(addWork({ runner: 'claude-api' }), { engine: 'claude-api', value: 1 });
    const after = api();
    assert.ok(after.score > before.score, `${before.score} → ${after.score}`);
    assert.ok(after.notes.some((n) => /rated its work like this well \(3 good, 0 not\)/.test(n)), after.notes.join('; '));
    assert.ok(!rankEngines('Refactor the login function in python').ranking.find((x) => x.engine.id === 'claude-api').notes.some((n) => /rated/.test(n)), 'coding is another kind of work');
    const s = buildStats().performance.find((x) => x.id === 'claude-api');
    assert.equal(s.rated_good, 3);
    assert.equal(s.rated_poor, 0);
    const { dataInventory } = await import('../server/privacy.js');
    assert.ok(dataInventory().counts.ratings >= 3, 'listed on the Privacy page');
    const { makeBackup } = await import('../server/backup.js');
    assert.ok(makeBackup().ratings.length >= 3, 'kept in backups');
  } finally {
    forgetRatings();
    setClaudeClientForTests(null);
  }
});

test('a reviewer is picked on how you rated its reviews; Statistics shows what ratings changed; steering can be turned off; Clear all', async () => {
  const { rateTask, forgetRatings, ratingsByEngine, clearRatings } = await import('../server/ratings.js');
  const { rankEngines, forgetReliability } = await import('../server/router.js');
  const { buildStats } = await import('../server/stats.js');
  const { getSettings, setRaw } = await import('../server/db.js');
  const saved = getSettings();
  setClaudeClientForTests(fakeApi([]));
  try {
    forgetReliability();
    forgetRatings();
    // The reviewer's choice for a coding task: strength at code and analysis, ratings of its reviews.
    const opts = { blend: [['code', 0.7], ['analysis', 0.3]], rateBlend: [['review', 0.7], ['code', 0.3]] };
    const api = (o) => rankEngines('Refactor the login function in python', o).ranking.find((x) => x.engine.id === 'claude-api');
    const before = api(opts);
    const review = { mode: 'team', stages: [{ key: 'build', role: 'builder', engine: 'codex', status: 'done' }, { key: 'review', role: 'reviewer', engine: 'claude-api', status: 'done', verdict: 'approve' }] };
    for (let i = 0; i < 3; i++) rateTask(addWork({ runner: 'team', category: 'code', detail: review }), { part: 'reviewer', engine: 'claude-api', value: 1 });
    const after = api(opts);
    assert.ok(after.score > before.score, `as a reviewer: ${before.score} → ${after.score}`);
    assert.equal(api({ blend: opts.blend }).score, before.score, 'its reviews don’t make it a better builder');

    // Statistics: how far Automatic leans for each kind of work, the reasons you gave, and your latest ratings.
    const bad = addWork({ runner: 'claude-api', category: 'research', name: 'Market scan' });
    rateTask(bad, { part: 'result', engine: 'claude-api', value: -1, reason: 'slow' });
    const card = buildStats().ratings;
    assert.equal(card.steer, true);
    const reviewing = card.by_kind.find((k) => k.kind === 'review');
    assert.equal(reviewing.label, 'Reviewing');
    assert.deepEqual(reviewing.engines.find((e) => e.id === 'claude-api'), { id: 'claude-api', label: 'Claude API', vendor: 'Anthropic', up: 3, down: 0, lean_pct: 6 }, '10% × 3 / (3 + 2)');
    assert.equal(card.by_kind.find((k) => k.kind === 'research').engines[0].lean_pct, -3);
    assert.deepEqual(card.complaints.find((c) => c.id === 'claude-api'), { id: 'claude-api', label: 'Claude API', vendor: 'Anthropic', reason: 'slow', reason_label: 'Too slow', n: 1 });
    assert.deepEqual({ ...card.recent[0], at: null, id: typeof card.recent[0].id }, { at: null, id: 'number', part: 'result', part_label: 'result', engine: 'claude-api', engine_label: 'Claude API', vendor: 'Anthropic', kind: 'Research',
      value: -1, reason: 'slow', reason_label: 'Too slow', task_id: bad, thread_id: null, title: 'Market scan' });
    assert.ok(card.total >= 4 && card.all_time >= card.total);

    // Off: your ratings are kept, but Automatic chooses without them.
    setRaw('settings', { ...getSettings(), ratings_steer: false });
    forgetRatings();
    assert.equal(ratingsByEngine().size, 0);
    assert.equal(api(opts).score, before.score, 'back to how it chose before');
    assert.equal(buildStats().ratings.steer, false);
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n >= 4, 'and nothing was deleted');
    setRaw('settings', { ...getSettings(), ratings_steer: true });
    forgetRatings();
    assert.equal(api(opts).score, after.score);

    // Clear all ratings: gone, and Automatic chooses without them at once.
    assert.ok(clearRatings() >= 4);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n, 0);
    assert.equal(api(opts).score, before.score);
    assert.deepEqual(buildStats().ratings.by_kind, []);
  } finally {
    setRaw('settings', saved);
    forgetRatings();
    setClaudeClientForTests(null);
  }
});

test('search finds words inside results, AI team answers, conversations, changed files and automations', async () => {
  const { searchEverything, snippet } = await import('../server/search.js');
  const now = new Date().toISOString();
  const report = addWork({ runner: 'claude-code', name: 'Animal report', result: `${'Intro. '.repeat(40)}The quokka is a small marsupial from Rottnest Island.${' More.'.repeat(40)}` });
  const team = addWork({ runner: 'team', name: 'Team animals', detail: { mode: 'team', goal: 'x', stages: [
    { key: 'plan', label: 'Plan', engine: 'codex', engine_label: 'Codex', output: 'Plan the page.' },
    { key: 'review', label: 'Review', engine: 'codex', engine_label: 'Codex', output: 'VERDICT: CHANGES\n1. Mention the wombat burrow.' }] } });
  addWork({ runner: 'team', name: 'Engines only', detail: { mode: 'team', goal: 'y', lineup: { builder: 'numbat-ai' }, stages: [] } });
  db.prepare('INSERT INTO assistant_threads(title, messages, created_at, updated_at) VALUES(?, ?, ?, ?)').run('Weekend plans', JSON.stringify([
    { role: 'user', content: 'Where can I see a platypus near Sydney?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Try the reptile park.' }, { type: 'tool_use', name: 'get_state', input: { q: 'echidna' } }] }]), now, now);
  db.prepare("INSERT INTO task_changes(task_id, path, change) VALUES(?, 'src/bilby-card.js', 'added')").run(report);
  db.prepare("INSERT INTO automations(name, prompt, mode, schedule, created_at) VALUES('Morning digest', 'List what the koala team shipped yesterday.', 'task', '{\"every\":\"manual\"}', ?)").run(now);
  addWork({ runner: 'claude-code', name: 'Progress: 100% qx_zv' });

  const find = (q) => searchEverything(q).results;
  const quokka = find('QUOKKA');
  assert.deepEqual(quokka.map((r) => [r.kind, r.id, r.where]), [['task', report, 'Result']], 'case doesn’t matter');
  assert.match(quokka[0].snippet, /^….*The quokka is a small marsupial.*…$/);
  assert.ok(quokka[0].snippet.length <= 142);
  assert.deepEqual(find('wombat').map((r) => [r.kind, r.id, r.where]), [['task', team, 'Review · Codex']], 'inside what an AI in the team wrote');
  assert.deepEqual(find('numbat'), [], 'not the team’s bookkeeping, only what you’d read');
  const chat = find('platypus');
  assert.deepEqual(chat.map((r) => [r.kind, r.title, r.where]), [['conversation', 'Weekend plans', 'Conversation']]);
  assert.deepEqual(find('echidna'), [], 'not tool calls in a conversation');
  assert.deepEqual(find('bilby').map((r) => [r.kind, r.id, r.title, r.where]), [['file', report, 'src/bilby-card.js', 'Changed by “Animal report”']]);
  assert.deepEqual(find('koala').map((r) => [r.kind, r.title, r.where]), [['automation', 'Morning digest', 'Automation prompt']]);
  // % and _ are only themselves, not wildcards.
  assert.deepEqual(find('0% qx').map((r) => r.title), ['Progress: 100% qx_zv']);
  assert.deepEqual(find('x_z').map((r) => r.title), ['Progress: 100% qx_zv']);
  assert.deepEqual(find('qx%zv'), [], '% matches only a %');
  assert.deepEqual(find('qx__v'), [], '_ matches only a _');
  assert.ok(find('%%').every((r) => /%%/.test(`${r.title} ${r.snippet ?? ''}`)), 'a search for %% matches only text with %%');
  assert.deepEqual(find('a'), [], 'two letters at least');
  assert.equal(snippet('abc', 'zzz'), null);
  assert.ok(find('x'.repeat(500)).length === 0, 'a long search is cut, not an error');
});
