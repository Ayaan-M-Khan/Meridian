/**
 * Automations: saved prompts that run on a schedule, as an assistant task, an AI team task or Ask all.
 *
 * Schedules: every hour, day, weekday or week; once, on a date and at a time; or only when you run it (a saved prompt
 * you start with Run now or from Ctrl+P). Times are in this computer's local time. Runs happen while the app is running
 * (keep it in the tray to be sure). A run that was due while the app was closed is skipped and noted, instead of
 * firing late or many times at once. "Pause all" stops every scheduled run until you resume; runs that came due in
 * between are skipped, not caught up. Each run goes through smart routing like any other request, and its task
 * notifies you when it finishes.
 */
import { db, getSettings, notify } from './db.js';
import { startClaudeTask } from './runner.js';
import { finishedHooks } from './ingest.js';
import { cleanFolder, startTeamTask } from './team.js';
import { HttpError, nowIso } from './util.js';
import { mainRateable, ratingOf } from './ratings.js';
import { adapters } from './adapters/index.js';

export const MODES = { task: 'Assistant task', team: 'AI team', compare: 'Ask all' };
export const EVERY = ['manual', 'once', 'hour', 'day', 'weekday', 'week'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LATE_LIMIT_MS = 30 * 60_000;

/** A date and time in this computer's local time ("2026-11-28", "21:00"), or null if it isn't a real one. */
const localTime = (date, at) => {
  const d = new Date(`${date}T${at}:00`);
  if (Number.isNaN(d.getTime())) return null;
  // No rolling over: "2026-02-30" isn't a date.
  const back = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return back === date ? d : null;
};

export function cleanSchedule(s) {
  if (!s || typeof s !== 'object' || !EVERY.includes(s.every)) throw new HttpError(400, 'Choose how often it runs.');
  if (s.every === 'manual') return { every: 'manual' };
  const at = typeof s.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.at) ? s.at : null;
  if (!at) throw new HttpError(400, 'Choose a time, like 09:00.');
  if (s.every === 'once') {
    const date = typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : null;
    const d = date && localTime(date, at);
    if (!d || d.getFullYear() > 2100) throw new HttpError(400, 'Choose the date it runs on.');
    return { every: 'once', at, date };
  }
  const day = Number(s.day);
  if (s.every === 'week' && !(Number.isInteger(day) && day >= 0 && day <= 6)) throw new HttpError(400, 'Choose a day of the week.');
  return { every: s.every, at, ...(s.every === 'week' ? { day } : {}) };
}

/** The next time a schedule fires after `after`, in this computer's local time. Null: it doesn't fire on its own. */
export function nextRun(schedule, after = new Date()) {
  if (schedule.every === 'manual') return null;
  if (schedule.every === 'once') {
    const d = localTime(schedule.date, schedule.at);
    return d && d > after ? d : null;
  }
  const [h, m] = schedule.at.split(':').map(Number);
  if (schedule.every === 'hour') {
    const d = new Date(after);
    d.setMinutes(m, 0, 0);
    if (d <= after) d.setHours(d.getHours() + 1);
    return d;
  }
  for (let i = 0; i < 9; i++) {
    const d = new Date(after);
    d.setDate(d.getDate() + i);
    d.setHours(h, m, 0, 0);
    if (d <= after) continue;
    const wd = d.getDay();
    if (schedule.every === 'weekday' && (wd === 0 || wd === 6)) continue;
    if (schedule.every === 'week' && wd !== schedule.day) continue;
    return d;
  }
  return null;
}

export function describeSchedule(s) {
  if (s.every === 'manual') return 'When you run it';
  if (s.every === 'once') {
    const d = localTime(s.date, s.at);
    return `Once, ${d ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : s.date} at ${s.at}`;
  }
  if (s.every === 'hour') return `Every hour at :${s.at.slice(3)}`;
  if (s.every === 'day') return `Every day at ${s.at}`;
  if (s.every === 'weekday') return `Every weekday at ${s.at}`;
  return `Every ${DAYS[s.day]} at ${s.at}`;
}

function clean({ name, prompt, mode, schedule, folder }) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new HttpError(400, 'Give it a name of 1–80 characters.');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) throw new HttpError(400, 'Write what it should do, up to 4,000 characters.');
  if (!MODES[mode]) throw new HttpError(400, 'Choose how it runs.');
  // An assistant task or an AI team can work in a folder (a git request there runs git); Ask all gives a text result.
  return { name: name.trim(), prompt: prompt.trim(), mode, schedule: cleanSchedule(schedule), folder: mode === 'compare' ? null : cleanFolder(folder) };
}

function row(id) {
  const r = db.prepare('SELECT * FROM automations WHERE id = ?').get(Number(id));
  if (!r) throw new HttpError(404, 'That automation no longer exists.');
  return r;
}

/**
 * The part of a finished task to ask about (Ask all's combined answer, an AI team's work, or the result), who did it,
 * and your rating of it so far; null for work that failed, was stopped or is still going. Used on automation cards and
 * on the Alerts page's "finished" notices. `unrated`: the caller knows the task has no ratings, so it isn't looked up.
 */
export function finishedRate(t, { unrated = false } = {}) {
  const main = t?.status === 'completed' ? mainRateable(t) : null;
  if (!main) return null;
  const engine_label = adapters[main.engine]?.engine?.label ?? (main.engine === 'claude-api' ? 'Claude API' : main.engine);
  return { ...main, engine_label, current: unrated ? null : ratingOf(t.id, main.part, main.engine) };
}

/**
 * How you rated an automation's runs: runs you rated Good, runs with a Not good (any part), and finished ones you
 * haven't rated. Counts the runs Meridian still has; deleting a task takes it out.
 */
function runRatings(automationId) {
  const out = { good: 0, poor: 0, to_rate: 0 };
  const runs = db.prepare(`SELECT t.id, t.status, t.finished_at, t.runner, t.detail, t.category,
      (SELECT SUM(value > 0) FROM ratings WHERE task_id = t.id) AS up, (SELECT SUM(value < 0) FROM ratings WHERE task_id = t.id) AS down
    FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id WHERE ar.automation_id = ?`).all(automationId);
  for (const t of runs) {
    if (t.down) out.poor++;
    else if (t.up) out.good++;
    else if (finishedRate(t)) out.to_rate++;
  }
  return out;
}

/** Its last 10 finished runs: how many completed, and how long a completed one usually takes (the median). Null: none yet. */
function runRecord(automationId) {
  const runs = db.prepare(`SELECT t.status, t.started_at, t.finished_at FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id
    WHERE ar.automation_id = ? AND t.status IN ('completed', 'failed') ORDER BY ar.task_id DESC LIMIT 10`).all(automationId);
  if (!runs.length) return null;
  const ms = runs.filter((t) => t.status === 'completed' && t.started_at && t.finished_at)
    .map((t) => Date.parse(t.finished_at) - Date.parse(t.started_at)).filter((x) => x >= 0).sort((a, b) => a - b);
  return { completed: runs.filter((t) => t.status === 'completed').length, of: runs.length, typical_ms: ms.length ? ms[Math.floor(ms.length / 2)] : null };
}

const view = (r) => {
  const schedule = JSON.parse(r.schedule);
  const last = r.last_task_id ? db.prepare('SELECT id, status, finished_at, runner, detail, category FROM tasks WHERE id = ?').get(r.last_task_id) : null;
  // Its last run, once finished: the part to rate on the card, who did it, and your rating of it so far.
  const rate = last ? finishedRate(last) : null;
  return {
    id: r.id, name: r.name, prompt: r.prompt, mode: r.mode, mode_label: MODES[r.mode], folder: r.folder ?? null, schedule, schedule_text: describeSchedule(schedule),
    manual: schedule.every === 'manual',
    // A one-time automation that has had its run: kept, with its result, until you delete it or give it a new time.
    done: schedule.every === 'once' && !r.enabled && Boolean(r.last_run_at) && !(localTime(schedule.date, schedule.at) > new Date()),
    enabled: Boolean(r.enabled), next_run_at: r.enabled ? r.next_run_at : null, last_run_at: r.last_run_at, last_error: r.last_error,
    last_task: last ? { id: last.id, status: last.status, finished_at: last.finished_at, rate } : null, created_at: r.created_at,
    // You skipped its next run: the one it would have had from now is earlier than the one it has.
    skipped: Boolean(r.enabled && r.next_run_at && schedule.every !== 'once' && schedule.every !== 'manual' && (nextRun(schedule)?.toISOString() ?? '') < r.next_run_at),
    run_ratings: runRatings(r.id),
    run_record: runRecord(r.id),
    // Chained: the automation that runs when one of this one's runs completes.
    then: (() => { const t = r.then_id ? db.prepare('SELECT id, name FROM automations WHERE id = ?').get(r.then_id) : null; return t ? { id: t.id, name: t.name } : null; })(),
    // Its runs Meridian still has, newest first (the latest 50), for its History.
    run_ids: db.prepare('SELECT task_id FROM automation_runs WHERE automation_id = ? ORDER BY task_id DESC LIMIT 50').all(r.id).map((x) => x.task_id),
  };
};

// Saved prompts you run yourself first, then by when they next run, then paused and finished ones.
export const listAutomations = () => db.prepare(`SELECT * FROM automations
  ORDER BY CASE WHEN json_extract(schedule, '$.every') = 'manual' THEN 0 WHEN enabled = 1 THEN 1 ELSE 2 END, next_run_at, id`).all().map(view);

const PASSED = 'Choose a time that hasn’t passed yet.';

export function createAutomation(input) {
  const a = clean(input);
  const now = nowIso();
  const next = nextRun(a.schedule)?.toISOString() ?? null;
  if (a.schedule.every === 'once' && !next) throw new HttpError(400, PASSED);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO automations(name, prompt, mode, folder, schedule, enabled, next_run_at, created_at) VALUES(?, ?, ?, ?, ?, 1, ?, ?)')
    .run(a.name, a.prompt, a.mode, a.folder, JSON.stringify(a.schedule), next, now);
  if ('then_id' in input) setChain(lastInsertRowid, input.then_id);
  return view(row(lastInsertRowid));
}

const CHAIN_MAX = 5; // automations one finished run can set off in a row

/**
 * "Then run": when one of this automation's runs completes, another automation starts. null removes it. Refused when
 * it would come back round to this one (a loop) or the chain would be longer than CHAIN_MAX.
 */
export function setChain(id, thenId) {
  if (thenId == null) {
    db.prepare('UPDATE automations SET then_id = NULL WHERE id = ?').run(Number(id));
    return;
  }
  if (!Number.isInteger(thenId) || thenId <= 0) throw new HttpError(400, 'Choose one of your automations to run next.');
  if (thenId === Number(id)) throw new HttpError(400, 'An automation can’t run itself next.');
  row(thenId); // it exists
  // How many come before this one (the longest way in), and how many after: the whole chain stays short.
  const before = (at, seen = new Set()) => {
    if (seen.has(at)) return CHAIN_MAX;
    seen.add(at);
    const ins = db.prepare('SELECT id FROM automations WHERE then_id = ? AND id != ?').all(at, Number(id));
    return ins.length ? 1 + Math.max(...ins.map((r) => before(r.id, seen))) : 0;
  };
  let after = 0;
  for (let at = thenId; at != null && after <= CHAIN_MAX; after++) {
    if (at === Number(id)) throw new HttpError(400, 'That would make a loop: the chain comes back round to this automation.');
    at = db.prepare('SELECT then_id FROM automations WHERE id = ?').get(at)?.then_id ?? null;
  }
  if (before(Number(id)) + 1 + after > CHAIN_MAX) throw new HttpError(400, `A chain can be up to ${CHAIN_MAX} automations long.`);
  db.prepare('UPDATE automations SET then_id = ? WHERE id = ?').run(thenId, Number(id));
}

// How far along a chain each run started by one is, so a chain can never run on without end.
const chainDepth = new Map();

/** A run of an automation completed: start the one it's chained to, unless automations are paused. */
function runChained(taskId, t) {
  if (t.status !== 'completed') return;
  const depth = chainDepth.get(Number(taskId)) ?? 0;
  chainDepth.delete(Number(taskId));
  const a = db.prepare('SELECT a.id, a.name, a.then_id FROM automation_runs ar JOIN automations a ON a.id = ar.automation_id WHERE ar.task_id = ?').get(Number(taskId));
  if (!a?.then_id || depth + 1 >= CHAIN_MAX || getSettings().automations_paused) return;
  const next = db.prepare('SELECT id, enabled FROM automations WHERE id = ?').get(a.then_id);
  if (!next?.enabled) return; // its switch is off, or it was a one-time run that's done
  // After the finishing task has settled, not inside it.
  setImmediate(() => {
    try {
      const r = runAutomation(next.id);
      if (r.task_id) chainDepth.set(Number(r.task_id), depth + 1);
    } catch (err) {
      console.error('[acc] chain:', err.message); // runAutomation has already alerted and noted it on the card
    }
  });
}
finishedHooks.push(runChained);

export const FAIL_LIMIT = 3;
/**
 * A repeating automation whose last FAIL_LIMIT runs all failed is turned off, with an alert and a note on its card, so
 * it doesn't keep spending on runs that fail. Turning it back on clears the note. Stopped runs don't count.
 */
function stopAfterFailures(taskId, t) {
  if (t.status !== 'failed') return;
  const a = db.prepare('SELECT a.* FROM automation_runs ar JOIN automations a ON a.id = ar.automation_id WHERE ar.task_id = ?').get(Number(taskId));
  if (!a?.enabled) return;
  const every = JSON.parse(a.schedule).every;
  if (every === 'manual' || every === 'once') return;
  const before = db.prepare(`SELECT t.status FROM automation_runs ar JOIN tasks t ON t.id = ar.task_id
    WHERE ar.automation_id = ? AND ar.task_id != ? AND t.status IN ('completed', 'failed') ORDER BY ar.task_id DESC LIMIT ?`).all(a.id, Number(taskId), FAIL_LIMIT - 1);
  if (before.length < FAIL_LIMIT - 1 || before.some((r) => r.status !== 'failed')) return;
  db.prepare('UPDATE automations SET enabled = 0, next_run_at = NULL, last_error = ? WHERE id = ?')
    .run(`Turned off after ${FAIL_LIMIT} failed runs in a row. Look at the last one, then turn it back on.`, a.id);
  notify({ kind: 'my_task_done', severity: 'err', title: `Automation turned off: ${a.name}`,
    body: `Its last ${FAIL_LIMIT} runs failed, so it won’t run again until you turn it back on.`, dedupe: `auto-off:${a.id}:${taskId}` });
}
finishedHooks.push(stopAfterFailures);

export function updateAutomation(id, patch) {
  const cur = row(id);
  const merged = { name: cur.name, prompt: cur.prompt, mode: cur.mode, folder: cur.folder, schedule: JSON.parse(cur.schedule), ...patch };
  const a = clean(merged);
  // Giving a one-time automation a new time schedules it again, even after it ran.
  const rescheduled = 'schedule' in patch && a.schedule.every === 'once';
  const enabled = 'enabled' in patch ? (patch.enabled ? 1 : 0) : rescheduled ? 1 : cur.enabled;
  const next = enabled ? nextRun(a.schedule)?.toISOString() ?? null : null;
  if (enabled && a.schedule.every === 'once' && !next) throw new HttpError(400, PASSED);
  db.prepare('UPDATE automations SET name = ?, prompt = ?, mode = ?, folder = ?, schedule = ?, enabled = ?, next_run_at = ?, last_error = CASE WHEN ? THEN NULL ELSE last_error END WHERE id = ?')
    .run(a.name, a.prompt, a.mode, a.folder, JSON.stringify(a.schedule), enabled, next, enabled && !cur.enabled ? 1 : 0, cur.id);
  if ('then_id' in patch) setChain(cur.id, patch.then_id);
  return view(row(cur.id));
}

/**
 * After "Pause all" is turned off: every scheduled automation waits for its next time from now, so nothing that came
 * due while paused runs all at once. A one-time automation whose time passed is turned off, with a note saying so.
 */
export function resumeAutomations(now = new Date()) {
  for (const r of db.prepare('SELECT id, schedule FROM automations WHERE enabled = 1').all()) {
    const s = JSON.parse(r.schedule);
    if (s.every === 'manual') continue;
    const next = nextRun(s, now)?.toISOString() ?? null;
    if (s.every === 'once' && !next) {
      db.prepare('UPDATE automations SET enabled = 0, next_run_at = NULL, last_error = ? WHERE id = ?').run('Its time passed while automations were paused, so it didn’t run.', r.id);
    } else {
      db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(next, r.id);
    }
  }
}

/**
 * Skips the next run of a repeating automation: it next runs at the time after. With undo, it puts the next run back to its
 * usual time from now. One-time and run-yourself automations have nothing to skip.
 */
export function skipNextRun(id, { undo = false, now = new Date() } = {}) {
  const r = row(id);
  const schedule = JSON.parse(r.schedule);
  if (schedule.every === 'once' || schedule.every === 'manual' || !r.enabled || !r.next_run_at)
    throw new HttpError(400, 'Only a repeating automation that is on has a next run to skip.');
  const from = undo ? now : new Date(Math.max(Date.parse(r.next_run_at), now.getTime()) + 60_000);
  const next = nextRun(schedule, from)?.toISOString() ?? null;
  db.prepare('UPDATE automations SET next_run_at = ? WHERE id = ?').run(next, r.id);
  return view(row(r.id));
}

export function deleteAutomation(id) {
  const r = row(id);
  db.prepare('UPDATE automations SET then_id = NULL WHERE then_id = ?').run(r.id); // chains to it end there
  db.prepare('DELETE FROM automations WHERE id = ?').run(r.id);
}

/** Starts one run now. Scheduled runs also move the next run forward. */
export function runAutomation(id, { scheduled = false, now = new Date() } = {}) {
  const r = row(id);
  const schedule = JSON.parse(r.schedule);
  const next = scheduled ? nextRun(schedule, now)?.toISOString() ?? null : r.next_run_at;
  // A one-time automation is done once its scheduled run starts (Run now beforehand leaves its time as it is).
  const done = scheduled && schedule.every === 'once' ? 1 : 0;
  try {
    const t = r.mode === 'task'
      ? startClaudeTask({ name: r.name, instructions: r.prompt, folder: r.folder ?? null })
      : startTeamTask({ goal: r.prompt, mode: r.mode, name: r.name, folder: r.mode === 'team' ? r.folder : null });
    db.prepare('UPDATE automations SET last_run_at = ?, last_task_id = ?, last_error = NULL, next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?')
      .run(now.toISOString(), t.id, next, done, r.id);
    db.prepare('INSERT OR IGNORE INTO automation_runs(automation_id, task_id) VALUES(?, ?)').run(r.id, t.id);
    return { ok: true, task_id: t.id, status: t.status };
  } catch (err) {
    db.prepare('UPDATE automations SET last_run_at = ?, last_error = ?, next_run_at = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?')
      .run(now.toISOString(), err.message, next, done, r.id);
    notify({ kind: 'my_task_done', severity: 'err', title: `Automation couldn’t start: ${r.name}`, body: err.message, dedupe: `auto:${r.id}:${now.toISOString().slice(0, 16)}` });
    if (!scheduled) throw err;
    return { ok: false, error: err.message };
  }
}

/** Runs automations that are due. Called every minute by the scheduler. Nothing runs while they're all paused. */
export function runDueAutomations(now = new Date()) {
  if (getSettings().automations_paused) return;
  const due = db.prepare('SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?').all(now.toISOString());
  for (const r of due) {
    const late = now.getTime() - Date.parse(r.next_run_at);
    if (late > LATE_LIMIT_MS) {
      const schedule = JSON.parse(r.schedule);
      const next = nextRun(schedule, now)?.toISOString() ?? null;
      const missed = new Date(r.next_run_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      db.prepare('UPDATE automations SET next_run_at = ?, last_error = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END WHERE id = ?')
        .run(next, `Skipped the run due ${missed} because the app wasn’t running then.`, schedule.every === 'once' ? 1 : 0, r.id);
      continue;
    }
    runAutomation(r.id, { scheduled: true, now });
  }
}
