// The rules every settings value follows, wherever it comes from: the Settings page (PUT /api/settings) or a backup
// being restored. A backup file can come from anyone, so restoring one goes through exactly these checks.
import { MODEL_NAME } from './db.js';
import { HttpError, QUIET_HOURS } from './util.js';
import { LOCAL_ADAPTERS } from './adapters/local.js';
import { CATEGORIES } from './router.js';
import { ROLES } from './team.js';
import { RETENTION_CHOICES } from './privacy.js';

export const ENGINE_CHOICES = ['auto', 'claude-code', 'codex', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'cursor-cli', 'claude-api'];
/** Keys that bring the desktop app forward from any program (electron/main.js). 'off' registers none. */
export const SHORTCUTS = ['off', 'Ctrl+Alt+M', 'Ctrl+Alt+Space', 'Ctrl+Shift+Space'];

export function cleanBudget(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new HttpError(400, 'Budget must be a dollar amount from 0 to 1,000,000.');
  return n || null;
}

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * Applies the settings in `body` to `s` (a copy of the current settings), checking each one. Throws HttpError 400 at
 * the first value that breaks a rule. Returns whether automations should resume and whether privacy settings changed.
 */
export function applySettings(s, body) {
  const intIn = (v, min, max, label) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  if ('usage_warn_pct' in body) s.usage_warn_pct = intIn(body.usage_warn_pct, 1, 99, 'Warning level');
  if ('monthly_ceiling_usd' in body) s.monthly_ceiling_usd = cleanBudget(body.monthly_ceiling_usd);
  if ('sync_minutes' in body) s.sync_minutes = intIn(body.sync_minutes, 5, 1440, 'Sync interval');
  if ('summary_interval_hours' in body) s.summary_interval_hours = intIn(body.summary_interval_hours, 1, 168, 'Summary interval');
  if ('spike_multiplier' in body) {
    const n = Number(body.spike_multiplier);
    if (!(n >= 1.2 && n <= 20)) throw new HttpError(400, 'Spike threshold must be between 1.2× and 20×.');
    s.spike_multiplier = n;
  }
  for (const k of ['assistant_web_search', 'ratings_steer', 'ratings_ask', 'pause_at_ceiling']) if (k in body) s[k] = Boolean(body[k]);
  if ('assistant_engine' in body) {
    if (!ENGINE_CHOICES.includes(body.assistant_engine)) throw new HttpError(400, 'Choose one of the listed assistants.');
    s.assistant_engine = body.assistant_engine;
  }
  if (isObj(body.engine_models)) {
    for (const [id, v] of Object.entries(body.engine_models)) {
      if (!LOCAL_ADAPTERS.some((a) => a.id === id)) throw new HttpError(400, 'Unknown AI app.');
      const m = typeof v === 'string' ? v.trim() : '';
      if (m && !MODEL_NAME.test(m)) throw new HttpError(400, 'A model name has only letters, numbers, dots, dashes, slashes and colons.');
      if (m) s.engine_models[id] = m;
      else delete s.engine_models[id];
    }
  }
  if (isObj(body.route_prefs)) {
    for (const [kind, v] of Object.entries(body.route_prefs)) {
      if (!Object.hasOwn(CATEGORIES, kind) || !ENGINE_CHOICES.includes(v)) throw new HttpError(400, 'Choose one of the listed AIs for each kind of task.');
      if (v === 'auto') delete s.route_prefs[kind];
      else s.route_prefs[kind] = v;
    }
  }
  if ('summary_mode' in body) {
    if (!['ai', 'rules'].includes(body.summary_mode)) throw new HttpError(400, 'The summary is written by AI or built from rules.');
    s.summary_mode = body.summary_mode;
  }
  if (isObj(body.desktop)) {
    for (const k of Object.keys(s.desktop)) {
      if (!(k in body.desktop)) continue;
      if (k === 'quiet') {
        if (!QUIET_HOURS.includes(body.desktop.quiet)) throw new HttpError(400, 'Choose one of the listed quiet hours.');
        s.desktop.quiet = body.desktop.quiet;
      } else if (k !== 'shortcut') s.desktop[k] = Boolean(body.desktop[k]);
      else if (SHORTCUTS.includes(body.desktop.shortcut)) s.desktop.shortcut = body.desktop.shortcut;
      else throw new HttpError(400, 'Choose one of the listed shortcuts.');
    }
  }
  let resume = false;
  if ('automations_paused' in body) {
    resume = Boolean(s.automations_paused) && !body.automations_paused;
    s.automations_paused = Boolean(body.automations_paused);
  }
  let privacyChanged = false;
  if (isObj(body.privacy)) {
    const p = body.privacy;
    if ('retention_days' in p) {
      if (!RETENTION_CHOICES.includes(p.retention_days)) throw new HttpError(400, 'Choose how long to keep finished work from the list.');
      s.privacy.retention_days = p.retention_days;
    }
    for (const k of ['read_sessions', 'session_titles']) if (k in p) s.privacy[k] = Boolean(p[k]);
    privacyChanged = true;
  }
  if (isObj(body.team_roles)) {
    for (const [role, v] of Object.entries(body.team_roles)) {
      if (!Object.hasOwn(ROLES, role) || !ENGINE_CHOICES.includes(v)) throw new HttpError(400, 'Choose one of the listed AIs for each role.');
      s.team_roles[role] = v;
    }
  }
  if (isObj(body.notify)) {
    for (const k of Object.keys(s.notify)) if (k in body.notify) s.notify[k] = Boolean(body.notify[k]);
  }
  return { resume, privacyChanged };
}

/**
 * The settings a restored backup leaves you with: each of the backup's values that passes the Settings page's checks,
 * one at a time, so a single bad value is skipped instead of failing the restore. Anything the checks don't know (a key
 * this version doesn't have, or one made up in the file) is ignored; whatever isn't taken keeps its current value.
 */
export function restoredSettings(current, saved) {
  const s = structuredClone(current);
  if (!isObj(saved)) return s;
  const tryApply = (body) => {
    try {
      applySettings(s, body);
    } catch {
      /* skipped: this value breaks a rule */
    }
  };
  for (const [k, v] of Object.entries(saved)) {
    if (['engine_models', 'route_prefs', 'team_roles'].includes(k) && isObj(v)) {
      for (const [id, x] of Object.entries(v)) tryApply({ [k]: { [id]: x } });
    } else if (['desktop', 'privacy', 'notify'].includes(k) && isObj(v)) {
      for (const [id, x] of Object.entries(v)) tryApply({ [k]: { [id]: x } });
    } else if (k !== 'automations_paused') {
      tryApply({ [k]: v });
    }
  }
  // Restored automations all come back switched off, so the pause switch keeps its current value.
  return s;
}
