/**
 * Your ratings of the AIs' work: Good or Not good on a task's result, on each part an AI did in an AI team (the plan,
 * the work, the review, the diagnosis), on each answer in Ask all, and on the chat's replies. With Not good you can say
 * why. On Automatic, an AI you've rated well for a kind of work is picked a little more for it, and one you've rated
 * poorly a little less: up to 10% either way, enough to settle a close call between AIs that are about as strong. On
 * their own, ratings never outweigh a step of strength (5 against 4 is 25%; 1.1 / 0.9 is 22%), a plan limit or a run
 * that just failed. Ratings from the last 90 days count, unless you turn that off in Settings → Smart routing.
 *
 * Only you set ratings, from the app's own buttons: no AI tool or assistant function can.
 */
import crypto from 'node:crypto';
import { db, getSettings, tx } from './db.js';
import { HttpError, nowIso } from './util.js';

export const RATING_WEIGHT = 0.1;
export const WINDOW_DAYS = 90;

/** What can be rated: the part of the work, and the kind of work a rating of it counts for. */
export const PARTS = {
  result: { label: 'result' },
  answer: { label: 'answer' },
  combined: { label: 'combined answer' },
  planner: { label: 'plan', kind: 'planning' },
  builder: { label: 'work' },
  reviewer: { label: 'review', kind: 'review' },
  debugger: { label: 'diagnosis', kind: 'debug' },
  reply: { label: 'reply' },
};
const ROLE_PARTS = ['planner', 'builder', 'reviewer', 'debugger'];

/** Why something was Not good. Optional, and one at most. */
export const REASONS = {
  wrong: 'Wrong or made up',
  incomplete: 'Incomplete',
  instructions: 'Didn’t do what I asked',
  slow: 'Too slow',
  long: 'Too long',
};

const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};

/**
 * The parts of a task you can rate, and the AI that did each: [{ part, engine }]. An assistant task's result; each
 * answer in Ask all and the answer that combines them; in an AI team, each AI's plan, work, review and diagnosis. Only finished work Meridian ran, and only
 * steps that finished in this task (not ones kept from an earlier attempt, which are rated there).
 */
export function rateable(t) {
  if (!t?.runner || !['completed', 'failed'].includes(t.status)) return [];
  if (t.runner !== 'team') return t.status === 'completed' ? [{ part: 'result', engine: t.runner }] : [];
  const d = parse(t.detail);
  if (!Array.isArray(d?.stages)) return [];
  if (d.mode === 'compare') {
    const out = d.stages.filter((s) => String(s.key).startsWith('answer-') && s.status === 'done' && s.engine).map((s) => ({ part: 'answer', engine: s.engine }));
    // The answer that combines them is the task's result, written by one AI.
    const merge = d.stages.find((s) => s.key === 'merge' && s.status === 'done' && s.engine);
    if (merge && t.status === 'completed') out.push({ part: 'combined', engine: merge.engine });
    return out;
  }
  const out = [];
  for (const s of d.stages) {
    if (s.status !== 'done' || s.kept || !ROLE_PARTS.includes(s.role) || !s.engine) continue;
    if (!out.some((x) => x.part === s.role && x.engine === s.engine)) out.push({ part: s.role, engine: s.engine });
  }
  return out;
}

/**
 * The kind of work a rating counts for: a plan is planning, a diagnosis debugging, a review reviewing; otherwise the
 * request's. An AI team picks its builder for a quick request as general work (team.js), so that's what it counts for.
 */
const kindFor = (part, category) => PARTS[part]?.kind ?? (ROLE_PARTS.includes(part) && category === 'quick' ? 'general' : category || 'general');

/** Whether a string is one of the reasons you can give for a Not good. */
export const isRateReason = (x) => typeof x === 'string' && Object.hasOwn(REASONS, x);

function checkValue(value, reason) {
  if (![1, -1, 0].includes(value)) throw new HttpError(400, 'Rate it Good or Not good.');
  if (reason != null && reason !== '') {
    if (typeof reason !== 'string' || !Object.hasOwn(REASONS, reason)) throw new HttpError(400, 'Pick one of the reasons listed.');
    if (value !== -1) throw new HttpError(400, 'A reason goes with Not good.');
  }
  return value === -1 && reason ? reason : null;
}

/**
 * Rates an AI's part of a task: 1 (Good), -1 (Not good) or 0 (clears it), with an optional reason for Not good. `part`
 * may be left out when the AI did only one rateable part (the 1.15 way to call it).
 */
export function rateTask(taskId, { part, engine, value, reason = null }) {
  const t = db.prepare('SELECT id, runner, status, detail, category FROM tasks WHERE id = ?').get(Number(taskId));
  if (!t) throw new HttpError(404, 'That task no longer exists.');
  const why = checkValue(value, reason);
  const can = rateable(t);
  const p = part ?? can.find((x) => x.engine === engine)?.part;
  if (typeof engine !== 'string' || !can.some((x) => x.part === p && x.engine === engine)) throw new HttpError(400, 'That AI’s work on this task can’t be rated.');
  tx(() => {
    db.prepare('DELETE FROM ratings WHERE task_id = ? AND part = ? AND engine = ?').run(t.id, p, engine);
    if (value) {
      db.prepare('INSERT INTO ratings(task_id, part, engine, category, value, reason, at) VALUES(?, ?, ?, ?, ?, ?, ?)')
        .run(t.id, p, engine, kindFor(p, t.category), value, why, nowIso());
    }
  });
  forgetRatings();
  return { ok: true, ratings: ratingsFor(t.id) };
}

/** Your ratings on one task: { 'builder:claude-code': { value: 1, reason: null } }. */
export function ratingsFor(taskId) {
  return Object.fromEntries(db.prepare('SELECT part, engine, value, reason FROM ratings WHERE task_id = ?').all(Number(taskId))
    .map((r) => [`${r.part}:${r.engine}`, { value: r.value, reason: r.reason }]));
}

/**
 * Rates a chat reply (assistant.js finds which AI wrote it and what kind of request it answered). One rating per
 * reply: rating again replaces it, and 0 clears it.
 */
export function saveReplyRating(threadId, turn, { engine, category, value, reason = null }) {
  const why = checkValue(value, reason);
  tx(() => {
    db.prepare('DELETE FROM ratings WHERE thread_id = ? AND turn = ?').run(threadId, turn);
    if (value) {
      db.prepare("INSERT INTO ratings(thread_id, turn, part, engine, category, value, reason, at) VALUES(?, ?, 'reply', ?, ?, ?, ?, ?)")
        .run(threadId, turn, engine, kindFor('reply', category), value, why, nowIso());
    }
  });
  forgetRatings();
  return replyRatings(threadId);
}

/** Your ratings on a conversation's replies, by the request they answered: { 0: { value: 1, reason: null } }. */
export function replyRatings(threadId) {
  return Object.fromEntries(db.prepare('SELECT turn, value, reason FROM ratings WHERE thread_id = ? AND turn IS NOT NULL').all(Number(threadId))
    .map((r) => [r.turn, { value: r.value, reason: r.reason }]));
}

/** Removes one rating, by its id. Returns whether there was one. */
// Ratings you just removed, kept in memory for a while so Undo can put them back as they were. Never saved anywhere.
const UNDO_MS = 10 * 60_000;
const removed = new Map();

/** Removes one rating. Returns a one-time Undo token, or null when it was already gone. */
export function removeRating(id) {
  const row = db.prepare('SELECT task_id, thread_id, turn, part, engine, category, value, reason, at FROM ratings WHERE id = ?').get(Number(id));
  if (!row) return null;
  db.prepare('DELETE FROM ratings WHERE id = ?').run(Number(id));
  forgetRatings();
  for (const [k, v] of removed) if (Date.now() - v.at > UNDO_MS) removed.delete(k);
  while (removed.size >= 50) removed.delete(removed.keys().next().value);
  const token = crypto.randomBytes(16).toString('hex');
  removed.set(token, { row: { ...row }, at: Date.now() });
  return token;
}

/** Puts a removed rating back as it was, once. Returns its new id. */
export function undoRemove(token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) throw new HttpError(400, 'That can’t be undone.');
  const u = removed.get(token);
  removed.delete(token);
  if (!u || Date.now() - u.at > UNDO_MS) throw new HttpError(404, 'It’s too late to undo that. Rate it again instead.');
  const r = u.row;
  const there = r.task_id != null
    ? db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(r.task_id)
    : db.prepare('SELECT 1 FROM assistant_threads WHERE id = ?').get(r.thread_id);
  if (!there) throw new HttpError(404, 'What you rated has been deleted.');
  const res = db.prepare('INSERT OR IGNORE INTO ratings(task_id, thread_id, turn, part, engine, category, value, reason, at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(r.task_id, r.thread_id, r.turn, r.part, r.engine, r.category, r.value, r.reason, r.at);
  if (!Number(res.changes)) throw new HttpError(409, 'You’ve rated it again since, so that rating stays.');
  forgetRatings();
  return Number(res.lastInsertRowid);
}

/** The part a waiting task asks about: Ask all's combined answer, an AI team's work, or the result. */
const MAIN_PART = ['combined', 'builder', 'result'];

/** The one part of a finished task to ask about, with who did it, or null. */
export function mainRateable(t) {
  const can = rateable(t);
  return MAIN_PART.map((p) => can.find((x) => x.part === p)).find(Boolean) ?? null;
}

/** Your rating of one part of a task: { value, reason } or null. */
export function ratingOf(taskId, part, engine) {
  const r = db.prepare('SELECT value, reason FROM ratings WHERE task_id = ? AND part = ? AND engine = ?').get(Number(taskId), part, engine);
  return r ? { value: r.value, reason: r.reason } : null;
}

/**
 * Finished work from the last two weeks that you haven't rated at all, newest first: what to ask about on Statistics.
 * Empty when you've turned off "Ask me to rate recent work".
 */
export function waitingForRating(limit = 3) {
  if (getSettings().ratings_ask === false) return [];
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const out = [];
  const rows = db.prepare(`SELECT id, name, runner, status, detail, category, finished_at FROM tasks
    WHERE status = 'completed' AND finished_at >= ? AND NOT EXISTS (SELECT 1 FROM ratings WHERE ratings.task_id = tasks.id)
    ORDER BY finished_at DESC, id DESC LIMIT 60`).all(since);
  for (const t of rows) {
    const main = mainRateable(t);
    if (main) out.push({ task_id: t.id, title: t.name, finished_at: t.finished_at, part: main.part, engine: main.engine });
    if (out.length >= limit) break;
  }
  return out;
}

/** Clears every rating. Automatic goes back to choosing on strength, limits and reliability alone. */
export function clearRatings() {
  removed.clear(); // nothing cleared comes back one at a time
  const n = Number(db.prepare('DELETE FROM ratings').run().changes);
  forgetRatings();
  return n;
}

let preferenceCache = null;

/**
 * Net ratings by AI and kind of work over the last 90 days: Map<engine, Map<category, { up, down }>>. Empty when you've
 * turned off "Let my ratings steer Automatic"; your ratings are kept either way.
 */
export function ratingsByEngine() {
  if (preferenceCache && Date.now() - preferenceCache.at < 30_000) return preferenceCache.value;
  const out = new Map();
  if (getSettings().ratings_steer !== false) {
    for (const r of db.prepare('SELECT engine, category, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE at >= ? GROUP BY engine, category').all(windowStart())) {
      if (!out.has(r.engine)) out.set(r.engine, new Map());
      out.get(r.engine).set(r.category, { up: r.up, down: r.down });
    }
  }
  preferenceCache = { at: Date.now(), value: out };
  return out;
}

export const windowStart = () => new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();

/** How far ratings lean an AI for one kind of work, from -1 to 1. One rating doesn't count for much; many count more. */
export const leanOf = (up, down) => (up - down) / (up + down + 2);

/**
 * How your ratings nudge an AI for a mix of kinds of work: a factor around 1, and a note when they changed something.
 * (up − down) / (up + down + 2) keeps one rating from counting for much, and lets many count for more.
 */
export function preference(engineId, mix, byEngine = ratingsByEngine()) {
  const per = byEngine.get(engineId);
  if (!per) return { factor: 1, note: null };
  let lean = 0;
  let weight = 0;
  let up = 0;
  let down = 0;
  for (const [cat, w] of mix) {
    const r = per.get(cat);
    if (!r) continue;
    lean += w * leanOf(r.up, r.down);
    weight += w;
    up += r.up;
    down += r.down;
  }
  if (!weight) return { factor: 1, note: null };
  const l = Math.max(-1, Math.min(1, lean / weight));
  const factor = 1 + RATING_WEIGHT * l;
  const note = up + down < 2 || Math.abs(l) < 0.2 ? null : l > 0 ? `you’ve rated its work like this well (${up} good, ${down} not)` : `you’ve rated its work like this poorly (${up} good, ${down} not)`;
  return { factor, note };
}

export function forgetRatings() {
  preferenceCache = null;
}
