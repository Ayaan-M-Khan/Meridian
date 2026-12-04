/**
 * Your ratings of the AIs' work: Good or Not good on a task's result, and on each AI's answer in Ask all. On
 * Automatic, an AI you've rated well for a kind of work is picked a little more for it, and one you've rated poorly
 * a little less: up to 10% either way, enough to settle a close call between AIs that are about as strong. On their
 * own, ratings never outweigh a step of strength (5 against 4 is 25%; 1.1 / 0.9 is 22%), a plan limit or a run that
 * just failed. Ratings from the last 90 days count.
 */
import { db, tx } from './db.js';
import { HttpError, nowIso } from './util.js';

export const RATING_WEIGHT = 0.1;
const WINDOW_DAYS = 90;

const parse = (s) => {
  try {
    return JSON.parse(s ?? 'null');
  } catch {
    return null;
  }
};

/**
 * The AIs whose work on a task you can rate: the AI that ran an assistant task, the builder of an AI team, and each
 * AI that answered in Ask all. Only for finished work Meridian ran.
 */
export function rateable(t) {
  if (!t?.runner || !['completed', 'failed'].includes(t.status)) return [];
  if (t.runner !== 'team') return t.status === 'completed' ? [t.runner] : [];
  const d = parse(t.detail);
  if (!d?.stages) return [];
  if (d.mode === 'compare') return d.stages.filter((s) => s.key.startsWith('answer-') && s.status === 'done').map((s) => s.engine);
  const build = d.stages.find((s) => s.key === 'build' && s.status === 'done');
  return t.status === 'completed' && build ? [build.engine] : [];
}

/** Rates an AI's work on a task: 1 (Good), -1 (Not good) or 0 (clears your rating). */
export function rateTask(taskId, { engine, value }) {
  const t = db.prepare('SELECT id, runner, status, detail, category FROM tasks WHERE id = ?').get(Number(taskId));
  if (!t) throw new HttpError(404, 'That task no longer exists.');
  if (![1, -1, 0].includes(value)) throw new HttpError(400, 'Rate it Good or Not good.');
  const can = rateable(t);
  if (!can.includes(engine)) throw new HttpError(400, 'That AI’s work on this task can’t be rated.');
  tx(() => {
    if (value === 0) db.prepare('DELETE FROM ratings WHERE task_id = ? AND engine = ?').run(t.id, engine);
    else {
      db.prepare(`INSERT INTO ratings(task_id, engine, category, value, at) VALUES(?, ?, ?, ?, ?)
        ON CONFLICT(task_id, engine) DO UPDATE SET value = excluded.value, at = excluded.at`).run(t.id, engine, t.category ?? 'general', value, nowIso());
    }
  });
  preferenceCache = null;
  return { ok: true, ratings: ratingsFor(t.id) };
}

/** Your ratings on one task, by AI: { 'claude-code': 1 }. */
export function ratingsFor(taskId) {
  return Object.fromEntries(db.prepare('SELECT engine, value FROM ratings WHERE task_id = ?').all(Number(taskId)).map((r) => [r.engine, r.value]));
}

let preferenceCache = null;

/** Net ratings by AI and kind of work over the last 90 days: Map<engine, Map<category, { up, down }>>. */
export function ratingsByEngine() {
  if (preferenceCache && Date.now() - preferenceCache.at < 30_000) return preferenceCache.value;
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  const out = new Map();
  for (const r of db.prepare('SELECT engine, category, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE at >= ? GROUP BY engine, category').all(since)) {
    if (!out.has(r.engine)) out.set(r.engine, new Map());
    out.get(r.engine).set(r.category, { up: r.up, down: r.down });
  }
  preferenceCache = { at: Date.now(), value: out };
  return out;
}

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
    lean += w * ((r.up - r.down) / (r.up + r.down + 2));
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

export const forgetRatings = () => {
  preferenceCache = null;
};
