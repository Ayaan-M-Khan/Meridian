/**
 * Projects: the folders your AI apps worked in, built from their sessions (read from each app's own logs on this
 * computer: the ones listed on Tasks) and the tasks Meridian ran in a folder. Each project lists which apps worked there, how
 * many sessions, their tokens and when, newest first.
 *
 * Resume opens a session again in its own app, in its own folder, continuing that conversation. Each app's command
 * was checked against its own help: `claude --resume <id>`, `codex resume <id>`, `gemini --resume <id>` and
 * `copilot --resume=<id>`. An app without one, a session without an ID or folder, or a folder that's gone gets no
 * Resume, with the reason.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { adapters } from './adapters/index.js';
import { openConsole, IS_WIN } from './local/cli.js';
import { HttpError } from './util.js';
import { finishedRate } from './automations.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 40;

let openImpl = openConsole;
export const setConsoleOpenerForTests = (fn) => (openImpl = fn ?? openConsole);

const parse = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

/** Folders compare the way the system does: case doesn't matter on Windows. */
const keyOf = (folder) => {
  const p = path.resolve(folder);
  return IS_WIN ? p.toLowerCase() : p;
};

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

const binOf = (a) => [].concat(a.cli.bin)[0];
const shown = (arg) => (/[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

/**
 * Whether a session can be resumed, without touching the disk: its app can resume, it has the app's session ID and
 * its folder is known. { ok, id, folder, command } or { ok: false, reason }.
 */
export function resumeInfo(task, adapterId) {
  const a = adapters[adapterId];
  if (task.kind !== 'session') return { ok: false, reason: 'Only sessions from your AI apps can be resumed.' };
  if (!a?.cli?.resume) return { ok: false, reason: `${a?.name ?? 'This app'} can’t continue a session from a command.` };
  const d = parse(task.detail);
  const id = String(d?.session_id ?? String(task.external_id ?? '').replace(/^session:/, ''));
  if (!UUID.test(id)) return { ok: false, reason: `${a.name} didn’t record an ID this session can be resumed with.` };
  const folder = typeof d?.folder === 'string' && d.folder ? d.folder : null;
  if (!folder) return { ok: false, reason: `${a.name} didn’t record which folder this session ran in.` };
  // Claude Code only finds a session again from the folder it filed it under (logs.js works that out).
  let runIn = folder;
  if (d && Object.hasOwn(d, 'resume_folder')) {
    if (typeof d.resume_folder !== 'string' || !d.resume_folder) return { ok: false, reason: `${a.name} filed this session under a different folder than the ones it ran in, so it can’t find it again from here.` };
    runIn = d.resume_folder;
  }
  return { ok: true, id, folder: runIn, command: [binOf(a), ...a.cli.resume(id)].map(shown).join(' ') };
}

/** Opens the session in its app, in a console window in its folder. Windows; elsewhere it returns the command. */
export function resumeSession(taskId) {
  const t = db.prepare("SELECT t.*, i.adapter FROM tasks t JOIN integrations i ON i.id = t.integration_id WHERE t.id = ? AND t.kind = 'session'").get(Number(taskId));
  if (!t) throw new HttpError(404, 'That session is no longer listed.');
  const r = resumeInfo(t, t.adapter);
  if (!r.ok) throw new HttpError(400, r.reason);
  if (!isDir(r.folder)) throw new HttpError(400, `Its folder, ${r.folder}, no longer exists.`);
  const a = adapters[t.adapter];
  const cli = a.resolve();
  if (!cli) throw new HttpError(400, `${a.name} isn’t installed on this computer, so the session can’t be resumed here.`);
  const opened = openImpl(cli.command, [...cli.prefix, ...a.cli.resume(r.id)], { title: `${a.name} (resumed)`, cwd: r.folder });
  return { opened: Boolean(opened), command: r.command, folder: r.folder, app: a.name };
}

const appOf = (row) => {
  if (row.kind === 'session') {
    const a = adapters[row.adapter];
    return { id: row.adapter, name: a?.name ?? row.tool_name, vendor: a?.vendor ?? null };
  }
  if (row.kind === 'team') return { id: 'team', name: 'AI team', vendor: 'Meridian' };
  const a = adapters[row.runner];
  return { id: row.runner ?? 'claude-api', name: a?.engine?.label ?? a?.name ?? 'Claude API', vendor: a?.vendor ?? 'Anthropic' };
};

const sumNullable = (values) => {
  const known = values.filter((v) => Number.isFinite(v));
  return known.length ? known.reduce((x, y) => x + y, 0) : null;
};

/** Your ratings of a project's work: tasks you rated Good, ones with a Not good (any part), and finished ones not rated yet. */
export function projectRatings(items) {
  const out = { good: 0, poor: 0, to_rate: 0 };
  for (const i of items) {
    if (i.rated?.up && !i.rated.down) out.good++;
    else if (i.rated?.down) out.poor++;
    else if (i.rate && !i.rated) out.to_rate++;
  }
  return out;
}

/** Every project, newest activity first. Sessions whose folder wasn't recorded are grouped last. */
export function listProjects() {
  const rows = db.prepare(
    `SELECT t.id, t.kind, t.name, t.status, t.started_at, t.updated_at, t.created_at, t.detail, t.external_id, t.runner,
            i.adapter, i.name AS tool_name
       FROM tasks t JOIN integrations i ON i.id = t.integration_id
      WHERE t.kind = 'session' OR (t.detail IS NOT NULL AND t.detail LIKE '%"folder"%')`,
  ).all();
  const groups = new Map();
  for (const r of rows) {
    const d = parse(r.detail);
    const folder = typeof d?.folder === 'string' && d.folder ? d.folder : null;
    if (!folder && r.kind !== 'session') continue; // a Meridian task without a folder isn't in a project
    const key = folder ? keyOf(folder) : '';
    const g = groups.get(key) ?? { key, folder, rows: [] };
    if (folder && (!g.latest || r.updated_at > g.latest)) {
      g.folder = folder; // shown the way the newest session wrote it
      g.latest = r.updated_at;
    }
    g.rows.push({ r, d });
    groups.set(key, g);
  }
  // How you rated each task (any part of it). A finished task you haven't rated asks how it was, right in its project.
  const ratedBy = new Map(db.prepare('SELECT task_id, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE task_id IS NOT NULL GROUP BY task_id').all()
    .map((x) => [x.task_id, { up: Number(x.up), down: Number(x.down) }]));
  const projects = [...groups.values()].map((g) => {
    const exists = g.folder ? isDir(g.folder) : false;
    const items = g.rows
      .sort((x, y) => (y.r.updated_at ?? '').localeCompare(x.r.updated_at ?? ''))
      .map(({ r, d }) => {
        const app = appOf(r);
        const res = resumeInfo(r, r.adapter);
        const ok = res.ok && exists;
        const rated = r.kind === 'session' ? null : ratedBy.get(r.id) ?? null;
        const rate = r.kind === 'session' ? null : finishedRate(r);
        return {
          task_id: r.id,
          kind: r.kind === 'session' ? 'session' : 'task',
          app,
          name: r.name,
          status: r.status,
          started_at: r.started_at ?? r.created_at,
          last_at: r.updated_at,
          tokens: r.kind === 'session' && Number.isFinite(d?.tokens) ? d.tokens : null,
          model: typeof d?.model === 'string' ? d.model : null,
          resume: ok ? { command: res.command } : null,
          resume_why: ok ? null : r.kind === 'session' ? (res.ok ? 'Its folder no longer exists.' : res.reason) : null,
          rated,
          rate, // the part to ask about once it finished, with your rating of it so far
        };
      });
    const apps = new Map();
    for (const it of items) {
      const a = apps.get(it.app.id) ?? { ...it.app, sessions: 0, last_at: null };
      a.sessions++;
      if (!a.last_at || it.last_at > a.last_at) a.last_at = it.last_at;
      apps.set(it.app.id, a);
    }
    return {
      key: g.key,
      name: g.folder ? path.basename(path.resolve(g.folder)) || g.folder : 'Folder not recorded',
      folder: g.folder,
      exists,
      sessions: items.filter((i) => i.kind === 'session').length,
      tasks: items.filter((i) => i.kind === 'task').length,
      tokens: sumNullable(items.map((i) => i.tokens)),
      running: items.some((i) => i.status === 'running'),
      ratings: projectRatings(items),
      last_at: items[0]?.last_at ?? null,
      first_at: items.map((i) => i.started_at).filter(Boolean).sort()[0] ?? null,
      apps: [...apps.values()].sort((x, y) => y.sessions - x.sessions || (y.last_at ?? '').localeCompare(x.last_at ?? '')),
      items: items.slice(0, MAX_ITEMS),
      more: Math.max(0, items.length - MAX_ITEMS),
      open_task_id: g.folder && exists ? items[0]?.task_id ?? null : null, // a task in it, for Open folder
    };
  });
  projects.sort((x, y) => (x.key === '') - (y.key === '') || (y.last_at ?? '').localeCompare(x.last_at ?? ''));
  return { projects };
}
