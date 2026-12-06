/**
 * Your week, for the top of Statistics: the last 7 days (UTC) next to the 7 before. Work your AIs ran here, how it went
 * and by which AI, sessions in your AI apps, automation runs, your ratings, and tokens and spend your tools reported.
 * Every figure is a count or a sum of what the app holds; a total no tool reported is null, never 0.
 */
import { db } from './db.js';
import { adapters } from './adapters/index.js';
import { REASONS } from './ratings.js';
import { lastNDays } from './util.js';

const ENGINE_LABEL = (id) => (id === 'team' ? 'AI team' : adapters[id]?.engine?.label ?? (id === 'claude-api' ? 'Claude API' : id));

/** Sums one usage field over enabled tools for these days; null when no tool reported it on any of them. */
function usageTotals(days) {
  const rows = db.prepare(`SELECT u.* FROM usage_daily u JOIN integrations i ON i.id = u.integration_id
    WHERE i.enabled = 1 AND u.day >= ? AND u.day <= ?`).all(days[0], days.at(-1));
  const sum = (fields) => {
    const have = rows.filter((r) => fields.some((f) => r[f] != null));
    return have.length ? have.reduce((a, r) => a + fields.reduce((b, f) => b + (r[f] ?? 0), 0), 0) : null;
  };
  const byDay = new Map();
  for (const r of rows) {
    const t = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'].some((f) => r[f] != null)
      ? (r.input_tokens ?? 0) + (r.output_tokens ?? 0) + (r.cache_read_tokens ?? 0) + (r.cache_write_tokens ?? 0) : null;
    if (t != null) byDay.set(r.day, (byDay.get(r.day) ?? 0) + t);
  }
  const busiest = [...byDay].sort((a, b) => b[1] - a[1])[0] ?? null;
  return {
    tokens: sum(['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens']),
    cost_usd: sum(['cost_usd']),
    busiest_day: busiest ? { day: busiest[0], tokens: busiest[1] } : null,
  };
}

/** One 7-day stretch: [from, to) as ISO times for task and rating times, and its UTC days for usage. */
function stretch(days) {
  const from = `${days[0]}T00:00:00.000Z`;
  const end = new Date(Date.parse(`${days.at(-1)}T00:00:00.000Z`) + 86_400_000).toISOString();
  // Work your AIs ran here (the assistant, AI team, Ask all), finished in these days.
  const work = db.prepare(`SELECT runner, status FROM tasks WHERE runner IS NOT NULL AND (kind IS NULL OR kind != 'session')
    AND status IN ('completed', 'failed') AND finished_at >= ? AND finished_at < ?`).all(from, end);
  const ratings = db.prepare('SELECT value, reason FROM ratings WHERE at >= ? AND at < ?').all(from, end);
  const reasons = new Map();
  for (const r of ratings) if (r.value < 0 && REASONS[r.reason]) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
  const top = [...reasons].sort((a, b) => b[1] - a[1])[0] ?? null;
  return {
    from: days[0],
    to: days.at(-1),
    completed: work.filter((t) => t.status === 'completed').length,
    failed: work.filter((t) => t.status === 'failed').length,
    work,
    sessions: db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE kind = 'session' AND updated_at >= ? AND updated_at < ?").get(from, end).n,
    automation_runs: db.prepare('SELECT COUNT(*) AS n FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id WHERE t.created_at >= ? AND t.created_at < ?').get(from, end).n,
    good: ratings.filter((r) => r.value > 0).length,
    poor: ratings.filter((r) => r.value < 0).length,
    top_reason: top ? { reason: top[0], label: REASONS[top[0]], n: top[1] } : null,
    ...usageTotals(days),
  };
}

export function weekReview(now = new Date()) {
  const fourteen = lastNDays(14, now);
  const { work, ...week } = stretch(fourteen.slice(7));
  const { work: _prev, ...previous } = stretch(fourteen.slice(0, 7));
  // Which AIs did the work this week, most first.
  const by = new Map();
  for (const t of work) {
    const e = by.get(t.runner) ?? { engine: t.runner, label: ENGINE_LABEL(t.runner), completed: 0, failed: 0 };
    e[t.status]++;
    by.set(t.runner, e);
  }
  const byAi = [...by.values()].sort((a, b) => b.completed + b.failed - (a.completed + a.failed) || a.label.localeCompare(b.label));
  return { ...week, by_ai: byAi, previous };
}

/**
 * Work your AIs finished each day over the last 12 weeks (UTC days, oldest first), for the activity grid on
 * Statistics: how many completed and how many failed. Days with nothing are listed with zeros.
 */
export function activityDays(now = new Date(), weeks = 12) {
  const days = lastNDays(weeks * 7, now);
  const rows = db.prepare(`SELECT substr(finished_at, 1, 10) AS day, SUM(status = 'completed') AS completed, SUM(status = 'failed') AS failed
    FROM tasks WHERE runner IS NOT NULL AND (kind IS NULL OR kind != 'session') AND status IN ('completed', 'failed') AND finished_at >= ?
    GROUP BY day`).all(`${days[0]}T00:00:00.000Z`);
  const by = new Map(rows.map((r) => [r.day, r]));
  return days.map((day) => ({ day, completed: by.get(day)?.completed ?? 0, failed: by.get(day)?.failed ?? 0 }));
}

/**
 * Your tags and how the work under each went, most-used first (the top 12): tasks with the tag, how many finished and
 * how many failed, and when one was last updated. For the By tag card on Statistics. Counts only; tags stay local.
 */
export function tagStats() {
  const by = new Map();
  for (const t of db.prepare("SELECT tags, status, updated_at FROM tasks WHERE tags IS NOT NULL AND tags != '[]'").all()) {
    let list;
    try {
      list = JSON.parse(t.tags);
    } catch {
      continue;
    }
    if (!Array.isArray(list)) continue;
    for (const tag of list.slice(0, 5)) {
      if (typeof tag !== 'string') continue;
      const key = tag.toLowerCase();
      const e = by.get(key) ?? { tag, tasks: 0, completed: 0, failed: 0, last_at: null };
      e.tasks++;
      if (t.status === 'completed') e.completed++;
      if (t.status === 'failed') e.failed++;
      if (!e.last_at || t.updated_at > e.last_at) e.last_at = t.updated_at;
      by.set(key, e);
    }
  }
  return [...by.values()].sort((a, b) => b.tasks - a.tasks || a.tag.localeCompare(b.tag)).slice(0, 12);
}
