/**
 * Alerts that come from the clock rather than from a task or a tool: reminders you set on tasks, and the Monday
 * summary of your week. Called every minute by the scheduler (sync.js). Both are deduplicated, so running it more
 * often never sends one twice.
 */
import { db, getSettings, notify } from './db.js';
import { weekReview } from './review.js';

/** Sends every reminder that has come due, then clears it from its task. */
export function sendDueReminders(now = new Date()) {
  const due = db.prepare('SELECT id, name, status, remind_at FROM tasks WHERE remind_at IS NOT NULL AND remind_at <= ?').all(now.toISOString());
  for (const t of due) {
    notify({
      kind: 'reminder',
      severity: 'info',
      title: `Reminder: ${t.name}`,
      body: t.status === 'running' ? 'It’s still running.' : t.status === 'failed' ? 'It failed; the error is on the task.' : 'You asked to be reminded about this task.',
      dedupe: `remind:${t.id}:${t.remind_at}`,
    });
    db.prepare('UPDATE tasks SET remind_at = NULL WHERE id = ? AND remind_at = ?').run(t.id, t.remind_at);
  }
  return due.length;
}

const usd = (n) => `$${n.toFixed(2)}`;
/** Monday from 8 am (this computer's time): a summary of the last 7 days, once a week. Figures only, no task names. */
export function weeklyDigest(now = new Date()) {
  if (now.getDay() !== 1 || now.getHours() < 8) return false;
  if (getSettings().notify.digest === false) return false;
  const w = weekReview(now);
  const done = w.completed + w.failed;
  if (!done && !w.sessions && !w.automation_runs) return false; // a quiet week isn't worth an alert
  const parts = [
    `${w.completed} finished${w.failed ? `, ${w.failed} failed` : ''}`,
    w.sessions ? `${w.sessions} session${w.sessions === 1 ? '' : 's'} in your AI apps` : null,
    w.automation_runs ? `${w.automation_runs} automation run${w.automation_runs === 1 ? '' : 's'}` : null,
    w.cost_usd != null ? `${usd(w.cost_usd)} reported` : null,
  ].filter(Boolean);
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return notify({ kind: 'digest', severity: 'info', title: 'Your week with your AIs', body: `${parts.join(' · ')}. More on Statistics.`, dedupe: `digest:${day}` });
}
