/**
 * The Statistics page. Everything comes from data the app already holds: usage your tools reported, the tasks and AI
 * team stages your AIs ran here, and smart-routing decisions. Nothing is estimated; a figure no tool reports is null.
 */
import { db, getSettings } from './db.js';
import { adapters } from './adapters/index.js';
import { CATEGORIES } from './router.js';
import { PARTS, RATING_WEIGHT, REASONS, WINDOW_DAYS, leanOf, waitingForRating, windowStart } from './ratings.js';
import { lastNDays, startOfUtcMonth, utcDay } from './util.js';
import { activityDays, tagStats, weekReview } from './review.js';

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const nz = (v) => v ?? 0;
const ENGINE_LABEL = (id) => adapters[id]?.engine?.label ?? (id === 'claude-api' ? 'Claude API' : id);
const ENGINE_VENDOR = (id) => adapters[id]?.vendor ?? (id === 'claude-api' ? 'Anthropic' : null);
// Kinds of work your ratings count for: smart routing's, plus reviewing (how you rated an AI team's reviews).
const KIND_LABEL = { ...CATEGORIES, review: 'Reviewing' };

/**
 * What your ratings taught Automatic: for each kind of work, how far it leans toward or away from each AI you rated
 * (up to 10%), the reason you gave most often for each AI's Not good, and your latest ratings.
 */
const RATING_ROWS = `SELECT r.id, r.at, r.part, r.engine, r.category, r.value, r.reason, r.task_id, r.thread_id, t.name AS task_name, a.title AS thread_title
  FROM ratings r LEFT JOIN tasks t ON t.id = r.task_id LEFT JOIN assistant_threads a ON a.id = r.thread_id`;

/** One rating as the interface shows it: who, what, the kind of work, the reason, and what it rated. */
const ratingRow = (r) => ({
  id: r.id, at: r.at, part: r.part, part_label: PARTS[r.part]?.label ?? r.part, engine: r.engine, engine_label: ENGINE_LABEL(r.engine), vendor: ENGINE_VENDOR(r.engine),
  kind: KIND_LABEL[r.category] ?? r.category, value: r.value, reason: r.reason, reason_label: r.reason ? REASONS[r.reason] ?? r.reason : null,
  task_id: r.task_id, thread_id: r.thread_id, title: r.task_name ?? r.thread_title ?? null,
});

const ENGINE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * Your ratings, newest first, a page at a time; for one AI when `engine` is given, with how they lean it for each kind of
 * work (last 90 days) and its totals. `value` 'good' or 'poor' keeps only Good or Not good. `engines` lists every AI
 * you've rated, for the filter.
 */
/** Whether `kind` is a kind of work a rating can count for. */
export const isRatingKind = (kind) => typeof kind === 'string' && Object.hasOwn(KIND_LABEL, kind);

/** The WHERE clause for the list's filters: one AI, Good or Not good, one kind of work. Unknown values are ignored. */
function ratingFilter({ engine = null, value = null, kind = null } = {}) {
  const one = typeof engine === 'string' && ENGINE_ID.test(engine) ? engine : null;
  const sign = value === 'good' ? 1 : value === 'poor' ? -1 : null;
  const conds = [];
  const args = [];
  if (one) conds.push('r.engine = ?') && args.push(one);
  if (sign) conds.push('r.value = ?') && args.push(sign);
  if (isRatingKind(kind)) conds.push("COALESCE(r.category, 'general') = ?") && args.push(kind);
  return { one, sign, kind: isRatingKind(kind) ? kind : null, where: conds.length ? `WHERE ${conds.join(' AND ')}` : '', args };
}

/** The last `n` calendar months (UTC) as 'YYYY-MM', oldest first. */
function lastMonths(n, now = new Date()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}

export function listRatings({ engine = null, value = null, kind = null, offset = 0, limit = 50 } = {}) {
  const { one, sign, kind: k, where, args } = ratingFilter({ engine, value, kind });
  const off = Math.max(0, Math.min(100_000, Math.trunc(Number(offset)) || 0));
  const lim = Math.max(1, Math.min(100, Math.trunc(Number(limit)) || 50));
  const rows = db.prepare(`${RATING_ROWS} ${where} ORDER BY r.at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...args, lim, off).map(ratingRow);
  const total = db.prepare(`SELECT COUNT(*) AS n, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings r ${where}`).get(...args);
  const out = { rows, total: total.n, up: total.up ?? 0, down: total.down ?? 0, offset: off, limit: lim, value: sign ? value : null, kind: k };
  out.engines = db.prepare('SELECT engine, COUNT(*) AS n FROM ratings GROUP BY engine ORDER BY n DESC, engine').all()
    .map((r) => ({ id: r.engine, label: ENGINE_LABEL(r.engine), n: r.n }));
  out.kinds_rated = db.prepare("SELECT COALESCE(category, 'general') AS kind, COUNT(*) AS n FROM ratings GROUP BY 1 ORDER BY n DESC, kind").all()
    .map((r) => ({ kind: r.kind, label: KIND_LABEL[r.kind] ?? r.kind, n: r.n }));
  if (one) {
    out.engine = { id: one, label: ENGINE_LABEL(one), vendor: ENGINE_VENDOR(one) };
    out.kinds = db.prepare('SELECT category, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE engine = ? AND at >= ? GROUP BY category').all(one, windowStart())
      .map((r) => ({ kind: r.category, label: KIND_LABEL[r.category] ?? r.category, up: r.up, down: r.down, lean_pct: Math.round(100 * RATING_WEIGHT * leanOf(r.up, r.down)) }))
      .sort((a, b) => b.up + b.down - (a.up + a.down));
    out.reasons = db.prepare('SELECT reason, COUNT(*) AS n FROM ratings WHERE engine = ? AND value < 0 AND reason IS NOT NULL GROUP BY reason ORDER BY n DESC').all(one)
      .map((r) => ({ reason: r.reason, label: REASONS[r.reason] ?? r.reason, n: r.n }));
    out.window_days = WINDOW_DAYS;
    out.steer = getSettings().ratings_steer !== false;
    // Good and Not good by month, the last six (UTC), for the AI's page.
    const months = lastMonths(6);
    const got = new Map(db.prepare('SELECT substr(at, 1, 7) AS m, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE engine = ? AND at >= ? GROUP BY m')
      .all(one, `${months[0]}-01`).map((r) => [r.m, r]));
    out.months = months.map((m) => ({ month: m, up: got.get(m)?.up ?? 0, down: got.get(m)?.down ?? 0 }));
  }
  return out;
}

/**
 * A spreadsheet cell. Text a spreadsheet would run as a formula (starting =, +, -, @, tab or return) gets a leading
 * apostrophe, since titles can come from what an AI wrote.
 */
const csvCell = (v) => {
  if (v == null) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Every rating that matches the filters, newest first, as CSV (up to 100,000). */
export function ratingsCsv(filters = {}) {
  const { where, args } = ratingFilter(filters);
  const rows = db.prepare(`${RATING_ROWS} ${where} ORDER BY r.at DESC, r.id DESC LIMIT 100000`).all(...args).map(ratingRow);
  const head = ['rated_at_utc', 'ai', 'part', 'kind_of_work', 'rating', 'reason', 'rated_in', 'title'];
  const lines = rows.map((r) => [r.at, r.engine_label, r.part_label, r.kind, r.value > 0 ? 'Good' : 'Not good', r.reason_label,
    r.task_id ? 'task' : r.thread_id ? 'conversation' : '', r.title].map(csvCell).join(','));
  return `${[head.join(','), ...lines].join('\r\n')}\r\n`;
}

/** One rating as the interface shows it, or null. */
export function ratingById(id) {
  const r = db.prepare(`${RATING_ROWS} WHERE r.id = ?`).get(Number(id));
  return r ? ratingRow(r) : null;
}

/** Recent finished work you haven't rated, with who did the part it asks about. */
export function waitingRows() {
  return waitingForRating().map((w) => ({ ...w, engine_label: ENGINE_LABEL(w.engine), part_label: PARTS[w.part]?.label ?? w.part }));
}

export function ratingsCard() {
  const since = windowStart();
  const rows = db.prepare('SELECT engine, category, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE at >= ? GROUP BY engine, category').all(since);
  const kinds = new Map();
  for (const r of rows) {
    const kind = r.category ?? 'general';
    if (!kinds.has(kind)) kinds.set(kind, []);
    kinds.get(kind).push({ id: r.engine, label: ENGINE_LABEL(r.engine), vendor: ENGINE_VENDOR(r.engine), up: r.up, down: r.down, lean_pct: Math.round(100 * RATING_WEIGHT * leanOf(r.up, r.down)) });
  }
  const byKind = [...kinds].map(([kind, engines]) => ({
    kind,
    label: KIND_LABEL[kind] ?? kind,
    rated: engines.reduce((a, e) => a + e.up + e.down, 0),
    engines: engines.sort((a, b) => b.lean_pct - a.lean_pct || b.up + b.down - (a.up + a.down)),
  })).sort((a, b) => b.rated - a.rated);
  const complaints = [];
  for (const r of db.prepare('SELECT engine, reason, COUNT(*) AS n FROM ratings WHERE at >= ? AND value < 0 AND reason IS NOT NULL GROUP BY engine, reason ORDER BY n DESC, MAX(at) DESC').all(since)) {
    if (!complaints.some((c) => c.id === r.engine)) complaints.push({ id: r.engine, label: ENGINE_LABEL(r.engine), vendor: ENGINE_VENDOR(r.engine), reason: r.reason, reason_label: REASONS[r.reason] ?? r.reason, n: r.n });
  }
  const recent = db.prepare(`${RATING_ROWS} ORDER BY r.at DESC, r.id DESC LIMIT 8`).all().map(ratingRow);
  return {
    steer: getSettings().ratings_steer !== false,
    ask: getSettings().ratings_ask !== false,
    waiting: waitingRows(),
    window_days: WINDOW_DAYS,
    max_pct: Math.round(100 * RATING_WEIGHT),
    total: rows.reduce((a, r) => a + r.up + r.down, 0),
    all_time: db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n,
    by_kind: byKind,
    complaints,
    recent,
  };
}

export function buildStats(now = new Date()) {
  const monthStart = utcDay(startOfUtcMonth(now));
  const days = lastNDays(30, now);
  const from = days[0] < monthStart ? days[0] : monthStart;
  const tools = db.prepare('SELECT id, adapter, name, enabled FROM integrations WHERE enabled = 1').all();
  const usage = db.prepare('SELECT * FROM usage_daily WHERE day >= ?').all(from);

  // ── Usage: share by tool, cache reuse, daily totals ──
  const perTool = tools.map((t) => {
    const rows = usage.filter((r) => r.integration_id === t.id && r.day >= monthStart);
    const has = (f) => rows.some((r) => r[f] != null);
    const sum = (f) => rows.reduce((a, r) => a + nz(r[f]), 0);
    const tokens = has('input_tokens') || has('output_tokens') || has('cache_read_tokens') ? sum('input_tokens') + sum('output_tokens') + sum('cache_read_tokens') + sum('cache_write_tokens') : null;
    const cacheBase = sum('input_tokens') + sum('cache_read_tokens') + sum('cache_write_tokens');
    return {
      id: t.id,
      name: t.name,
      adapter: t.adapter,
      vendor: adapters[t.adapter]?.vendor ?? null,
      tokens,
      requests: has('requests') ? sum('requests') : null,
      output_tokens: has('output_tokens') ? sum('output_tokens') : null,
      cache_read: has('cache_read_tokens') ? sum('cache_read_tokens') : null,
      cache_pct: has('cache_read_tokens') && cacheBase > 0 ? (100 * sum('cache_read_tokens')) / cacheBase : null,
    };
  });
  const totalTokens = perTool.reduce((a, t) => a + nz(t.tokens), 0);
  const share = perTool.filter((t) => t.tokens).map((t) => ({ ...t, share: totalTokens ? (100 * t.tokens) / totalTokens : null })).sort((a, b) => b.tokens - a.tokens);

  const daily = days.map((d) => {
    const rows = usage.filter((r) => r.day === d);
    const any = rows.some((r) => r.input_tokens != null || r.output_tokens != null);
    return {
      day: d,
      tokens: any ? rows.reduce((a, r) => a + nz(r.input_tokens) + nz(r.output_tokens) + nz(r.cache_read_tokens) + nz(r.cache_write_tokens), 0) : null,
      requests: rows.some((r) => r.requests != null) ? rows.reduce((a, r) => a + nz(r.requests), 0) : null,
    };
  });
  const known = daily.filter((d) => d.tokens != null);
  const busiest = known.length ? known.reduce((a, b) => (b.tokens > a.tokens ? b : a)) : null;

  // ── How your AIs did on work run here: background tasks, AI team stages, Ask all answers ──
  const since = days[0];
  const perf = new Map();
  const entry = (id) => {
    if (!perf.has(id)) perf.set(id, { id, label: ENGINE_LABEL(id), vendor: ENGINE_VENDOR(id), runs: 0, ok: 0, failed: 0, durations: [], reviews: 0, approved: 0, reviewed: 0, passed: 0 });
    return perf.get(id);
  };
  const took = (a, b) => (a && b ? Date.parse(b) - Date.parse(a) : null);
  const tasks = db.prepare("SELECT * FROM tasks WHERE runner IS NOT NULL AND (finished_at >= ? OR status IN ('running', 'queued'))").all(since);
  let teamRuns = 0;
  const teamDurations = [];
  for (const t of tasks) {
    if (t.status !== 'completed' && t.status !== 'failed') continue;
    if (/^Cancelled/.test(t.error ?? '')) continue;
    if (t.runner !== 'team') {
      const e = entry(t.runner);
      e.runs += 1;
      if (t.status === 'completed') e.ok += 1;
      else e.failed += 1;
      const ms = took(t.started_at, t.finished_at);
      if (ms > 0) e.durations.push(ms);
      continue;
    }
    teamRuns += 1;
    const ms = took(t.started_at, t.finished_at);
    if (ms > 0 && t.status === 'completed') teamDurations.push(ms);
    let d = null;
    try {
      d = JSON.parse(t.detail ?? 'null');
    } catch {
      d = null;
    }
    const builder = d?.stages?.find((s) => s.key === 'build')?.engine;
    for (const s of d?.stages ?? []) {
      if (s.status !== 'done' && s.status !== 'failed') continue;
      if (s.role === 'check') continue; // the check step is Meridian running your command, not an AI
      const e = entry(s.engine);
      e.runs += 1;
      if (s.status === 'done') e.ok += 1;
      else e.failed += 1;
      const sm = took(s.started_at, s.finished_at);
      if (sm > 0) e.durations.push(sm);
      // The first review says how the builder's work held up, and how often this reviewer asks for changes.
      if (s.key === 'review' && s.verdict) {
        e.reviews += 1;
        if (s.verdict === 'approve') e.approved += 1;
        if (builder) {
          const b = entry(builder);
          b.reviewed += 1;
          if (s.verdict === 'approve') b.passed += 1;
        }
      }
    }
  }
  // Your Good / Not good ratings of each AI's work over the same days (ratings.js).
  for (const r of db.prepare('SELECT engine, SUM(value > 0) AS up, SUM(value < 0) AS down FROM ratings WHERE at >= ? GROUP BY engine').all(`${since}T00:00:00.000Z`)) {
    const e = perf.get(r.engine);
    if (e) Object.assign(e, { rated_good: r.up, rated_poor: r.down });
  }
  const performance = [...perf.values()]
    .filter((e) => e.runs)
    .map(({ durations, ...e }) => ({
      rated_good: 0,
      rated_poor: 0,
      ...e,
      success_pct: (100 * e.ok) / e.runs,
      median_ms: median(durations),
      passed_review_pct: e.reviewed ? (100 * e.passed) / e.reviewed : null,
    }))
    .sort((a, b) => b.runs - a.runs);

  // ── What you ask for, and where Automatic sent it ──
  const log = db.prepare('SELECT * FROM routing_log WHERE at >= ? ORDER BY id DESC').all(`${since}T00:00:00.000Z`);
  const byCategory = Object.entries(CATEGORIES).map(([k, label]) => ({ category: k, label, count: log.filter((r) => r.category === k).length })).filter((c) => c.count).sort((a, b) => b.count - a.count);
  const byEngine = [...new Set(log.map((r) => r.engine))].map((id) => ({ id, label: ENGINE_LABEL(id), vendor: ENGINE_VENDOR(id), count: log.filter((r) => r.engine === id).length })).sort((a, b) => b.count - a.count);

  const runsThisMonth = tasks.filter((t) => (t.finished_at ?? '') >= monthStart && (t.status === 'completed' || t.status === 'failed'));
  const done = runsThisMonth.filter((t) => t.status === 'completed').length;

  return {
    generated_at: now.toISOString(),
    week: weekReview(now),
    activity: activityDays(now),
    tags: tagStats(),
    totals: {
      tokens_mtd: totalTokens || null,
      requests_mtd: perTool.some((t) => t.requests != null) ? perTool.reduce((a, t) => a + nz(t.requests), 0) : null,
      runs_mtd: runsThisMonth.length,
      success_pct: runsThisMonth.length ? (100 * done) / runsThisMonth.length : null,
      team_runs: teamRuns,
      team_median_ms: median(teamDurations),
      busiest_day: busiest,
    },
    share,
    cache: perTool.filter((t) => t.cache_pct != null).map(({ id, name, adapter, vendor, cache_pct, cache_read }) => ({ id, name, adapter, vendor, cache_pct, cache_read })).sort((a, b) => b.cache_pct - a.cache_pct),
    daily,
    performance,
    asks: { by_category: byCategory, by_engine: byEngine, total: log.length },
    recent_routes: log.slice(0, 10).map((r) => ({ at: r.at, kind: r.kind, category: CATEGORIES[r.category] ?? r.category, engine: r.engine, engine_label: ENGINE_LABEL(r.engine), why: r.why, preview: r.preview })),
    ratings: ratingsCard(),
  };
}
