import { db, tx, getSettings, addEvent, notify, DATA_DIR } from './db.js';
import { adapters } from './adapters/index.js';
import { workspaceDir } from './adapters/local.js';
import { decrypt } from './crypto.js';
import { evaluateAlerts } from './alerts.js';
import { maybeRefreshSummary } from './summary.js';
import { pruneSessions } from './auth.js';
import { runDueAutomations } from './automations.js';
import { sendDueReminders, weeklyDigest } from './reminders.js';
import { maybeCheckForUpdate } from './updates.js';
import { maybePrune } from './privacy.js';
import { AdapterError, addDays, nowIso, startOfUtcDay, startOfUtcMonth, utcDay } from './util.js';
import { stillBlocked } from './blocked.js';
import { parseTask, upsertTask } from './ingest.js';
import { maybeCloudSync } from './cloud-sync.js';
import { maybeSendStats } from './cloud-stats.js';

/**
 * Tasks an API tool reports in its own feed (the Cloud Runner's jobs) are saved like tasks your scripts report. The
 * first time, its earlier tasks come in without an activity entry or alert each; after that, changes are announced.
 * A task the tool reports malformed is skipped rather than guessed at.
 */
function saveFeedTasks(row, tasks) {
  const first = !db.prepare('SELECT 1 FROM tasks WHERE integration_id = ? LIMIT 1').get(row.id);
  let skipped = 0;
  tasks.forEach((t, i) => {
    let parsed;
    try {
      parsed = parseTask({ ...t, description: typeof t?.model === 'string' && t.model ? `Gemini model: ${t.model.slice(0, 80)}` : t?.description }, i);
    } catch {
      skipped++;
      return;
    }
    upsertTask({ id: row.id, name: row.name }, parsed, { silent: first });
  });
  return skipped;
}

const inFlight = new Map();
const LOCAL_SYNC_MINUTES = 2; // local logs are cheap to read, so local tools stay close to live
const SESSION_ACTIVE_MS = 3 * 60_000; // a session written to in the last 3 minutes counts as running
const MAX_SESSIONS = 60;

/** Pulls month-to-date usage (and the 8 days before today, for spike checks) and replaces the stored rows. */
export function syncIntegration(id) {
  if (!inFlight.has(id)) {
    const start = Date.now();
    inFlight.set(id, runSync(id).then((r) => {
      logSync(id, r, Date.now() - start);
      return r;
    }).finally(() => inFlight.delete(id)));
  }
  return inFlight.get(id);
}

const SYNC_LOG_KEEP = 20;
/** Notes how a sync went, keeping each tool's last SYNC_LOG_KEEP. A tool with nothing to sync isn't noted. */
function logSync(id, r, ms) {
  try {
    if (!db.prepare('SELECT 1 FROM integrations WHERE id = ?').get(id) || r.error === 'This tool has nothing to sync.') return;
    db.prepare('INSERT INTO sync_log(integration_id, at, ok, ms) VALUES(?, ?, ?, ?)').run(id, nowIso(), r.ok ? 1 : 0, Math.max(0, Math.round(ms)));
    db.prepare('DELETE FROM sync_log WHERE integration_id = ? AND id NOT IN (SELECT id FROM sync_log WHERE integration_id = ? ORDER BY id DESC LIMIT ?)').run(id, id, SYNC_LOG_KEEP);
  } catch (err) {
    console.error('[acc] sync log:', err.message);
  }
}


/** Installed and signed in: ok. Installed only: signin. Not found: missing. */
export const localStatusOf = (st) => (!st?.installed ? 'missing' : !st.signed_in ? 'signin' : 'ok');

/**
 * Sessions read from a CLI's logs become tasks of kind 'session'. They are not announced in the feed. Their detail
 * holds the folder, the app's own session ID, the model and the tokens, for Projects and Resume (projects.js).
 */
export function saveSessions(integrationId, sessions, now = Date.now(), { titles = true, label = 'AI app' } = {}) {
  const cutoff = now - 30 * 86_400_000;
  const keep = sessions
    .filter((s) => s.last_at && Date.parse(s.last_at) >= cutoff)
    .sort((a, b) => b.last_at.localeCompare(a.last_at))
    .slice(0, MAX_SESSIONS);
  const up = db.prepare(
    `INSERT INTO tasks(integration_id, external_id, name, description, status, progress, started_at, finished_at, kind, detail, created_at, updated_at)
     VALUES(?, ?, ?, ?, ?, NULL, ?, ?, 'session', ?, ?, ?)
     ON CONFLICT(integration_id, external_id) DO UPDATE SET
       name = excluded.name, description = excluded.description, status = excluded.status, started_at = excluded.started_at,
       finished_at = excluded.finished_at, kind = 'session', detail = excluded.detail, updated_at = excluded.updated_at`,
  );
  const ids = [];
  for (const s of keep) {
    const running = now - Date.parse(s.last_at) < SESSION_ACTIVE_MS;
    const line = [s.where && `in ${s.where}`, s.model, s.tokens ? `${s.tokens.toLocaleString('en-US')} tokens` : null].filter(Boolean).join(' · ');
    const detail = JSON.stringify({
      folder: typeof s.cwd === 'string' && s.cwd ? s.cwd : null,
      session_id: String(s.id).slice(0, 200),
      model: typeof s.model === 'string' ? s.model.slice(0, 120) : null,
      tokens: Number.isFinite(s.tokens) ? s.tokens : null, // null: the app didn't report tokens, not zero
      // Claude Code: the folder it files the session under, where its resume finds it (null: none it ran in).
      ...(s.resume_cwd !== undefined ? { resume_folder: s.resume_cwd } : {}),
    });
    const ext = `session:${s.id}`;
    ids.push(ext);
    // With session names off, a session is listed without what you first typed in it.
    up.run(integrationId, ext, titles ? String(s.name).slice(0, 200) : `${label} session`, line || null, running ? 'running' : 'completed', s.started_at, running ? null : s.last_at, detail, s.started_at ?? s.last_at, s.last_at);
  }
  const stale = db.prepare("SELECT id, external_id FROM tasks WHERE integration_id = ? AND kind = 'session'").all(integrationId).filter((t) => !ids.includes(t.external_id));
  const del = db.prepare('DELETE FROM tasks WHERE id = ?');
  for (const t of stale) del.run(t.id);
}

async function runSync(id) {
  const row = db.prepare('SELECT * FROM integrations WHERE id = ?').get(id);
  const adapter = adapters[row?.adapter];
  if (!row || !adapter?.sync) return { ok: false, error: 'This tool has nothing to sync.' };
  const isLocal = adapter.kind === 'local';
  const source = isLocal ? 'local' : 'api';

  const monthStart = startOfUtcMonth();
  const eightDaysAgo = addDays(startOfUtcDay(), -8);
  const since = monthStart < eightDaysAgo ? monthStart : eightDaysAgo;

  try {
    const secret = isLocal ? null : decrypt(row.secret_enc, row.id);
    // The app's own runs in your folders, so their sessions aren't listed as yours.
    const ownRuns = isLocal ? db.prepare('SELECT folder, started_at, finished_at FROM app_runs WHERE engine = ?').all(row.adapter) : [];
    const out = await adapter.sync({ secret, since, workspace: workspaceDir(DATA_DIR), ownRuns });
    let status = isLocal ? localStatusOf(out.localStatus) : 'ok';
    // Signed in, but a run found the account can't use the app (blocked.js): it stays not ready, with the reason.
    const blocked = isLocal && status === 'ok' ? stillBlocked(row, out.localStatus) : null;
    if (blocked) status = 'error';
    const meta = out.meta ? JSON.stringify(blocked ? { ...out.meta, blocked } : out.meta) : row.meta;
    tx(() => {
      db.prepare('DELETE FROM usage_daily WHERE integration_id = ? AND source = ? AND day >= ?').run(id, source, utcDay(since));
      const ins = db.prepare(
        `INSERT INTO usage_daily(integration_id, day, model, source, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, cost_usd)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of out.rows) {
        ins.run(id, r.day, r.model ?? '', source, r.input_tokens ?? null, r.output_tokens ?? null, r.cache_read_tokens ?? null,
          r.cache_write_tokens ?? null, r.requests ?? null, r.cost_usd ?? null);
      }
      const privacy = getSettings().privacy ?? {};
      if (out.sessions && privacy.read_sessions !== false) saveSessions(id, out.sessions, Date.now(), { titles: privacy.session_titles !== false, label: row.name });
      if (Array.isArray(out.tasks)) saveFeedTasks(row, out.tasks);
      db.prepare('UPDATE integrations SET status = ?, last_sync_at = ?, last_error = ?, data_refreshed_at = ?, meta = ? WHERE id = ?').run(
        status, nowIso(), blocked?.reason ?? null, out.dataRefreshedAt ?? null, meta, id);
    });
    if (row.status === 'error' && status === 'ok') addEvent(id, 'connection', `${row.name} reconnected`);
    if (isLocal && status !== row.status && row.status !== 'pending') {
      addEvent(id, 'connection', status === 'ok' ? `${row.name} is signed in and ready` : status === 'signin' ? `${row.name} is no longer signed in`
        : status === 'error' ? `${row.name} can’t be used with this account: ${blocked?.reason ?? ''}` : `${row.name} was not found on this computer`);
    }
    return { ok: true, rows: out.rows.length, status };
  } catch (err) {
    const message = err instanceof AdapterError ? err.message : `Sync failed: ${err.message}`;
    if (!(err instanceof AdapterError)) console.error(`[acc] sync ${row.name}:`, err);
    db.prepare("UPDATE integrations SET status = 'error', last_sync_at = ?, last_error = ? WHERE id = ?").run(nowIso(), message, id);
    if (row.status !== 'error') addEvent(id, 'connection', `${row.name} sync failed: ${message}`);
    notify({ kind: 'connection', severity: 'err', title: `${row.name} could not sync`, body: message, dedupe: `conn:${id}:${utcDay()}` });
    return { ok: false, error: message };
  }
}

/** The clock's work first (automations, reminders), so a slow tool sync never makes them late. */
function onTime() {
  try {
    runDueAutomations();
  } catch (err) {
    console.error('[acc] automations:', err);
  }
  try {
    sendDueReminders();
    weeklyDigest();
  } catch (err) {
    console.error('[acc] reminders:', err);
  }
}

async function tick() {
  onTime();
  const minutes = getSettings().sync_minutes;
  const due = db
    .prepare('SELECT id, adapter, last_sync_at FROM integrations WHERE enabled = 1')
    .all()
    .filter((r) => {
      const a = adapters[r.adapter];
      if (!a?.sync) return false;
      const every = a.kind === 'local' ? LOCAL_SYNC_MINUTES : minutes;
      return !r.last_sync_at || Date.now() - Date.parse(r.last_sync_at) >= every * 60_000 - 5_000;
    });
  // Tools sync side by side; each has its own time limit and records its own failure (syncIntegration).
  await Promise.all(due.map((r) => syncIntegration(r.id)));
  evaluateAlerts();
  try {
    maybePrune();
  } catch (err) {
    console.error('[acc] retention:', err);
  }
  maybeCheckForUpdate(getSettings());
  try {
    maybeCloudSync(); // runs on its own; failures are recorded and alerted there
  } catch (err) {
    console.error('[acc] cloud sync:', err);
  }
  try {
    maybeSendStats(); // usage stats on the runner's page; runs on its own, never alerts
  } catch (err) {
    console.error('[acc] cloud stats:', err);
  }
  await maybeRefreshSummary();
  pruneSessions();
}

export function startScheduler() {
  // A tick still syncing when the next minute comes isn't run twice; the clock's work still happens on time.
  let busy = false;
  const run = () => {
    if (busy) return onTime();
    busy = true;
    tick().catch((err) => console.error('[acc] scheduler:', err)).finally(() => { busy = false; });
  };
  run();
  setInterval(run, 60_000).unref();
}
