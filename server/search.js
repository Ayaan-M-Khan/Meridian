/**
 * Search inside everything Meridian keeps: tasks (their names, instructions, results and errors), what each AI wrote
 * in an AI team or Ask all, conversations, the files tasks changed, and automations. For Ctrl+P. It all stays on this
 * computer: the search runs in the app's own database.
 */
import { db } from './db.js';
import { adapters } from './adapters/index.js';
import { storedTags } from './util.js';

const MAX_Q = 200;
const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};

/** A short piece of text from just before the first match, for the result's second line (shown two lines long). */
export function snippet(text, q, width = 140) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const i = flat.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const start = Math.max(0, i - Math.min(36, Math.floor((width - q.length) / 2)));
  const end = Math.min(flat.length, start + width);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/** The text of a conversation's messages (what you wrote and what the AI answered), without tool calls. */
function conversationText(messages) {
  const out = [];
  for (const m of parse(messages) ?? []) {
    if (typeof m.content === 'string') out.push(m.content);
    else for (const b of m.content ?? []) if (b?.type === 'text' && typeof b.text === 'string') out.push(b.text);
  }
  return out.join('\n');
}

/**
 * Everything that matches `q` (case doesn't matter), newest first within each kind: up to 40 results, each with
 * where it matched and a snippet.
 */
export function searchEverything(query) {
  const q = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_Q);
  if (q.length < 2) return { q, results: [] };
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const results = [];

  const tasks = db.prepare(`SELECT t.id, t.name, t.kind, t.status, t.runner, t.description, t.result, t.error, t.detail, t.note, t.tags, t.updated_at, i.name AS tool_name
    FROM tasks t JOIN integrations i ON i.id = t.integration_id
    WHERE t.name LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR t.result LIKE ? ESCAPE '\\' OR t.error LIKE ? ESCAPE '\\'
      OR t.note LIKE ? ESCAPE '\\' OR t.tags LIKE ? ESCAPE '\\' OR (t.runner = 'team' AND t.detail LIKE ? ESCAPE '\\')
    ORDER BY t.updated_at DESC LIMIT 25`).all(like, like, like, like, like, like, like);
  for (const t of tasks) {
    let where = null;
    let text = null;
    for (const [w, v] of [['Name', t.name], ['Tag', storedTags(t.tags).join(', ')], ['Result', t.result], [t.kind === 'session' ? 'Session' : 'Instructions', t.description], ['Error', t.error], ['Your note', t.note]]) {
      const s = snippet(v, q);
      if (s) {
        where = w;
        text = w === 'Name' ? null : s;
        break;
      }
    }
    if (!where && t.runner === 'team') {
      for (const s of parse(t.detail)?.stages ?? []) {
        const hit = snippet(s.output, q);
        if (hit) {
          where = `${s.label} · ${s.engine_label}`;
          text = hit;
          break;
        }
      }
    }
    if (!where) continue; // the match was in the task's bookkeeping, not in anything you'd read
    // Who did it: the AI that ran a task here (or the AI team, or Ask all), else the tool that reported it.
    const who = t.runner === 'team' ? (parse(t.detail)?.mode === 'compare' ? 'Ask all' : 'AI team')
      : t.runner ? adapters[t.runner]?.engine?.label ?? (t.runner === 'claude-api' ? 'Claude API' : t.runner) : t.tool_name;
    results.push({ kind: t.kind === 'session' ? 'session' : 'task', id: t.id, title: t.name, where, snippet: text, at: t.updated_at, sub: who });
  }

  for (const c of db.prepare("SELECT id, title, messages, updated_at FROM assistant_threads WHERE title LIKE ? ESCAPE '\\' OR messages LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 15").all(like, like)) {
    const inTitle = c.title.toLowerCase().includes(q.toLowerCase());
    const text = inTitle ? null : snippet(conversationText(c.messages), q);
    if (!inTitle && !text) continue;
    results.push({ kind: 'conversation', id: c.id, title: c.title, where: inTitle ? 'Name' : 'Conversation', snippet: text, at: c.updated_at });
  }

  for (const f of db.prepare(`SELECT c.task_id, c.path, c.change, t.name, t.updated_at FROM task_changes c JOIN tasks t ON t.id = c.task_id
    WHERE c.path LIKE ? ESCAPE '\\' ORDER BY t.updated_at DESC LIMIT 15`).all(like)) {
    results.push({ kind: 'file', id: f.task_id, title: f.path, where: `Changed by “${f.name}”`, snippet: null, at: f.updated_at, change: f.change });
  }

  for (const a of db.prepare("SELECT id, name, prompt, created_at FROM automations WHERE name LIKE ? ESCAPE '\\' OR prompt LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 10").all(like, like)) {
    const inName = a.name.toLowerCase().includes(q.toLowerCase());
    results.push({ kind: 'automation', id: a.id, title: a.name, where: inName ? 'Automation' : 'Automation prompt', snippet: inName ? null : snippet(a.prompt, q), at: a.created_at });
  }
  return { q, results: results.slice(0, 40) };
}
