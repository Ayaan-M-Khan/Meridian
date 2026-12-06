import { db, tx, getSettings, setRaw, addEvent } from './db.js';
import { adapters, catalog } from './adapters/index.js';
import { encrypt, secretHint, sha256, randomToken } from './crypto.js';
import { syncIntegration } from './sync.js';
import { clearUnusable } from './blocked.js';
import { buildState, publicSettings } from './state.js';
import { demoProjects, demoState, demoStats } from './demo.js';
import { refreshSummary, SUMMARY_KEY_AAD } from './summary.js';
import { evaluateAlerts } from './alerts.js';
import { parseUsage, upsertUsage } from './ingest.js';
import { AdapterError, HttpError, NOTE_MAX, QUIET_HOURS, cleanTags, nowIso } from './util.js';
import { startClaudeTask, cancelClaudeTask, retryClaudeTask, followUpTask, deleteTask, runningCount } from './runner.js';
import { putBack, taskChanges } from './changes.js';
import { ToolInputError } from './assistant-tools.js';
import { chooseEngine, listEngines } from './engine-list.js';
import { LOCAL_ADAPTERS } from './adapters/local.js';
import { openConsole, forgetResolved } from './local/cli.js';
import { createThread, deleteThread, listThreads, rateReply, renameThread, sendMessage, stopThread, threadView } from './assistant.js';
import { ROLES, answerCheck, cleanFolder, lineupView, startTeamTask, teamRunningCount } from './team.js';
import { checkFor } from './checks.js';
import { clearRatings, forgetRatings, rateTask, rateable, ratingsFor, removeRating, undoRemove } from './ratings.js';
import { searchEverything } from './search.js';
import { makeBackup, restoreBackup } from './backup.js';
import { backUpNow, cloudSyncBrief, cloudSyncView, deleteCloudBackups, disableCloudSync, enableCloudSync, keepThroughRestore, listCloudBackups, restoreFromCloud } from './cloud-sync.js';
import { cancelRunnerLink, pollRunnerLink, startRunnerLink } from './cloud-link.js';
import { cloudStatsView, sendStats, setCloudStats } from './cloud-stats.js';
import { listProjects, resumeSession } from './projects.js';
import { CATEGORIES, classify, routeTask } from './router.js';
import { buildStats, isRatingKind, listRatings, ratingById, ratingsCsv } from './stats.js';
import { createAutomation, deleteAutomation, listAutomations, resumeAutomations, runAutomation, skipNextRun, updateAutomation } from './automations.js';
import { checkForUpdate, installUpdate, updateView } from './updates.js';
import { APP_VERSION } from './version.js';
import { DATA_FLOWS, RETENTION_CHOICES, applySessionPrivacy, dataInventory, eraseEverything, pruneOldData } from './privacy.js';
import { issueSetupCode, verifyPassword } from './auth.js';
import { renameTag } from './tags.js';

const ENGINE_CHOICES = ['auto', 'claude-code', 'codex', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'cursor-cli', 'claude-api'];
/** Keys that bring the desktop app forward from any program (electron/main.js). 'off' registers none. */
export const SHORTCUTS = ['off', 'Ctrl+Alt+M', 'Ctrl+Alt+Space', 'Ctrl+Shift+Space'];

function localAdapter(id) {
  const a = LOCAL_ADAPTERS.find((x) => x.id === id);
  if (!a) throw new HttpError(404, 'That app isn’t supported.');
  return a;
}

const connectedRow = (adapterId) => db.prepare('SELECT * FROM integrations WHERE adapter = ? ORDER BY id LIMIT 1').get(adapterId);

/** What the add-tool screen and the sidebar need to know about an app on this computer. */
async function localView(a, { fresh = false } = {}) {
  const st = await a.status({ fresh });
  const row = connectedRow(a.id);
  return {
    id: a.id,
    name: a.name,
    vendor: a.vendor,
    account_kind: a.account,
    installed: st.installed,
    signed_in: st.signed_in,
    version: st.version,
    account: st.account,
    detail: st.detail,
    install: a.cli.install.text,
    install_url: a.cli.install.url,
    login: a.cli.login.text,
    login_help: a.cli.login.help,
    connected_id: row?.id ?? null,
  };
}

function getIntegration(id) {
  const row = db.prepare('SELECT * FROM integrations WHERE id = ?').get(Number(id));
  if (!row) throw new HttpError(404, 'That tool no longer exists.');
  return row;
}

function cleanName(v) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > 80) throw new HttpError(400, 'Name must be 1–80 characters.');
  return v.trim();
}

function cleanBudget(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new HttpError(400, 'Budget must be a dollar amount from 0 to 1,000,000.');
  return n || null;
}

function cleanSecret(v) {
  if (typeof v !== 'string' || v.trim().length < 8 || v.length > 500) throw new HttpError(400, 'Paste the full key.');
  return v.trim();
}

async function testSecret(adapter, secret) {
  if (!adapter.test) return null;
  try {
    return await adapter.test({ secret });
  } catch (err) {
    throw new HttpError(400, err instanceof AdapterError ? err.message : `Connection test failed: ${err.message}`);
  }
}

function setSecret(id, secret) {
  db.prepare('UPDATE integrations SET secret_enc = ?, secret_hint = ? WHERE id = ?').run(encrypt(secret, id), secretHint(secret), id);
}

function issueIngestToken(id) {
  const token = `acc_${randomToken(24)}`;
  db.prepare('UPDATE integrations SET ingest_hash = ? WHERE id = ?').run(sha256(token), id);
  return token;
}

export function apiRoutes(app) {
  app.get('/api/state', (req, res) => res.json({ ...buildState(), cloud_sync: cloudSyncBrief() }));
  app.get('/api/demo', (req, res) => res.json(demoState()));
  app.get('/api/stats', (req, res) => res.json(buildStats()));
  app.get('/api/demo/stats', (req, res) => res.json(demoStats()));
  app.get('/api/demo/projects', (req, res) => res.json(demoProjects()));
  app.get('/api/catalog', (req, res) => res.json(catalog()));
  app.get('/api/engines', (req, res) => res.json(listEngines()));

  // ── Apps on this computer, signed in with your account ──
  app.get('/api/local', async (req, res) => {
    const fresh = req.query.fresh === '1';
    if (fresh) forgetResolved();
    res.json(await Promise.all(LOCAL_ADAPTERS.map((a) => localView(a, { fresh }))));
  });

  /** Checks the app again (after signing in or installing) and refreshes its connection. */
  app.post('/api/local/:adapter/check', async (req, res) => {
    const a = localAdapter(req.params.adapter);
    forgetResolved();
    a.forgetStatus();
    const view = await localView(a, { fresh: true });
    if (view.connected_id) {
      clearUnusable(view.connected_id); // checking again means trying it again
      await syncIntegration(view.connected_id);
      evaluateAlerts();
    }
    res.json(view);
  });

  /** Opens the app's own sign-in in a console window. It signs in with your account in the browser. */
  app.post('/api/local/:adapter/login', async (req, res) => {
    const a = localAdapter(req.params.adapter);
    const cli = a.resolve();
    if (!cli) throw new HttpError(400, `${a.name} isn’t installed yet. Install it first.`);
    a.forgetStatus();
    const opened = openConsole(cli.command, [...cli.prefix, ...a.cli.login.args], { title: `Sign in to ${a.name}` });
    res.json({ opened, command: a.cli.login.text, help: a.cli.login.help });
  });

  app.post('/api/local/:adapter/install', async (req, res) => {
    const a = localAdapter(req.params.adapter);
    const { command, args, text } = a.cli.install;
    const opened = openConsole(command, args, { title: `Installing ${a.name}` });
    res.json({ opened, command: text });
  });

  app.post('/api/integrations', async (req, res) => {
    const { adapter: adapterId, name, secret, budget_usd } = req.body ?? {};
    const adapter = adapters[adapterId];
    if (!adapter || adapter.kind === 'builtin') throw new HttpError(400, 'Choose a tool from the list.');
    if (adapter.kind === 'local' && connectedRow(adapter.id)) throw new HttpError(409, `${adapter.name} is already connected. It’s in the sidebar.`);
    const clean = { name: cleanName(name ?? adapter.name), budget: cleanBudget(budget_usd) };
    let key = null;
    let test = null;
    if (adapter.credential) {
      key = cleanSecret(secret);
      test = await testSecret(adapter, key);
    }
    const id = tx(() => {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO integrations(adapter, name, budget_usd, status, created_at) VALUES(?, ?, ?, ?, ?)')
        .run(adapter.id, clean.name, clean.budget, adapter.sync ? 'pending' : 'tracked', nowIso());
      const newId = Number(lastInsertRowid);
      if (key) setSecret(newId, key);
      return newId;
    });
    // Local apps report on their own; they don't take task reports from scripts, so they get no ingest token.
    const ingestToken = adapter.kind === 'local' ? null : issueIngestToken(id);
    addEvent(id, 'connection', `${clean.name} was added`);
    let sync = null;
    if (adapter.sync) sync = await syncIntegration(id);
    evaluateAlerts();
    refreshSummary().catch((err) => console.error('[acc] summary:', err));
    res.status(201).json({ id, ingest_token: ingestToken, test, status: sync?.status ?? null });
  });

  app.patch('/api/integrations/:id', async (req, res) => {
    const row = getIntegration(req.params.id);
    const body = req.body ?? {};
    if ('name' in body) db.prepare('UPDATE integrations SET name = ? WHERE id = ?').run(cleanName(body.name), row.id);
    if ('budget_usd' in body) db.prepare('UPDATE integrations SET budget_usd = ? WHERE id = ?').run(cleanBudget(body.budget_usd), row.id);
    if ('enabled' in body) db.prepare('UPDATE integrations SET enabled = ? WHERE id = ?').run(body.enabled ? 1 : 0, row.id);
    if ('secret' in body) {
      const adapter = adapters[row.adapter];
      if (!adapter?.credential) throw new HttpError(400, 'This tool does not use a key.');
      const key = cleanSecret(body.secret);
      await testSecret(adapter, key);
      setSecret(row.id, key);
      await syncIntegration(row.id);
    }
    evaluateAlerts();
    res.json({ ok: true });
  });

  app.delete('/api/integrations/:id', (req, res) => {
    const row = getIntegration(req.params.id);
    db.prepare('DELETE FROM integrations WHERE id = ?').run(row.id);
    refreshSummary().catch((err) => console.error('[acc] summary:', err));
    res.json({ ok: true });
  });

  app.post('/api/integrations/:id/sync', async (req, res) => {
    const row = getIntegration(req.params.id);
    const result = await syncIntegration(row.id);
    evaluateAlerts();
    res.json(result);
  });

  app.post('/api/integrations/:id/ingest-token', (req, res) => {
    const row = getIntegration(req.params.id);
    res.json({ ingest_token: issueIngestToken(row.id) });
  });

  app.post('/api/integrations/:id/manual-usage', (req, res) => {
    const row = getIntegration(req.params.id);
    const u = parseUsage(req.body ?? {}, 0);
    if ([u.input_tokens, u.output_tokens, u.requests, u.cost_usd].every((v) => v == null))
      throw new HttpError(400, 'Enter at least one of tokens, requests or cost.');
    upsertUsage(row.id, u, 'manual');
    evaluateAlerts();
    res.json({ ok: true });
  });

  // Snoozed alerts are left alone by Mark all read and Clear read, so they come back as they were.
  const AWAKE = '(snoozed_until IS NULL OR snoozed_until <= ?)';
  app.post('/api/notifications/read-all', (req, res) => {
    db.prepare(`UPDATE notifications SET read = 1 WHERE read = 0 AND ${AWAKE}`).run(nowIso());
    res.json({ ok: true });
  });

  /**
   * Snoozes one alert: hidden from Alerts for an hour or until 8 am tomorrow (this computer's time), then back as
   * unread. Only those two choices; the time is worked out here, never taken from the request.
   */
  app.post('/api/notifications/:id/snooze', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(404, 'Alert not found.');
    const until = req.body?.until;
    if (until !== 'hour' && until !== 'tomorrow') throw new HttpError(400, 'Snooze for an hour or until tomorrow.');
    const at = new Date();
    if (until === 'hour') at.setTime(at.getTime() + 3600_000);
    else {
      at.setDate(at.getDate() + 1);
      at.setHours(8, 0, 0, 0);
    }
    const r = db.prepare('UPDATE notifications SET snoozed_until = ?, read = 0 WHERE id = ? AND cleared IS NULL').run(at.toISOString(), Number(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Alert not found.');
    res.json({ ok: true, snoozed_until: at.toISOString() });
  });

  /** Brings every snoozed alert back now. */
  app.post('/api/notifications/wake', (req, res) => {
    res.json({ ok: true, woken: Number(db.prepare('UPDATE notifications SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL').run().changes) });
  });

  /**
   * Clears the alerts you've already read from the list; unread ones stay. They're hidden rather than deleted, so an
   * alert that's raised once per month or per run (a budget warning, say) doesn't come back as new.
   */
  app.delete('/api/notifications/read', (req, res) => {
    res.json({ ok: true, removed: Number(db.prepare(`UPDATE notifications SET cleared = 1 WHERE read = 1 AND cleared IS NULL AND ${AWAKE}`).run(nowIso()).changes) });
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.put('/api/settings', (req, res) => {
    const body = req.body ?? {};
    const s = getSettings();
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
    if ('assistant_web_search' in body) s.assistant_web_search = Boolean(body.assistant_web_search);
    if ('ratings_steer' in body) s.ratings_steer = Boolean(body.ratings_steer);
    if ('ratings_ask' in body) s.ratings_ask = Boolean(body.ratings_ask);
    if ('pause_at_ceiling' in body) s.pause_at_ceiling = Boolean(body.pause_at_ceiling);
    if ('assistant_engine' in body) {
      if (!ENGINE_CHOICES.includes(body.assistant_engine)) throw new HttpError(400, 'Choose one of the listed assistants.');
      s.assistant_engine = body.assistant_engine;
    }
    if (body.engine_models && typeof body.engine_models === 'object') {
      for (const [id, v] of Object.entries(body.engine_models)) {
        if (!LOCAL_ADAPTERS.some((a) => a.id === id)) throw new HttpError(400, 'Unknown AI app.');
        const m = typeof v === 'string' ? v.trim() : '';
        if (m && !/^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,79}$/.test(m)) throw new HttpError(400, 'A model name has only letters, numbers, dots, dashes, slashes and colons.');
        if (m) s.engine_models[id] = m;
        else delete s.engine_models[id];
      }
    }
    if (body.route_prefs && typeof body.route_prefs === 'object') {
      for (const [kind, v] of Object.entries(body.route_prefs)) {
        if (!CATEGORIES[kind] || !ENGINE_CHOICES.includes(v)) throw new HttpError(400, 'Choose one of the listed AIs for each kind of task.');
        if (v === 'auto') delete s.route_prefs[kind];
        else s.route_prefs[kind] = v;
      }
    }
    if ('summary_mode' in body) {
      if (!['ai', 'rules'].includes(body.summary_mode)) throw new HttpError(400, 'The summary is written by AI or built from rules.');
      s.summary_mode = body.summary_mode;
    }
    if (body.desktop && typeof body.desktop === 'object') {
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
    if (body.privacy && typeof body.privacy === 'object') {
      const p = body.privacy;
      if ('retention_days' in p) {
        if (!RETENTION_CHOICES.includes(p.retention_days)) throw new HttpError(400, 'Choose how long to keep finished work from the list.');
        s.privacy.retention_days = p.retention_days;
      }
      for (const k of ['read_sessions', 'session_titles']) if (k in p) s.privacy[k] = Boolean(p[k]);
      privacyChanged = true;
    }
    if (body.team_roles && typeof body.team_roles === 'object') {
      for (const [role, v] of Object.entries(body.team_roles)) {
        if (!ROLES[role] || !ENGINE_CHOICES.includes(v)) throw new HttpError(400, 'Choose one of the listed AIs for each role.');
        s.team_roles[role] = v;
      }
    }
    if (body.notify && typeof body.notify === 'object') {
      for (const k of Object.keys(s.notify)) if (k in body.notify) s.notify[k] = Boolean(body.notify[k]);
    }
    setRaw('settings', s);
    if ('ratings_steer' in body) forgetRatings(); // routing picks up the change at once
    if (resume) resumeAutomations();
    if (body.desktop && typeof globalThis.accApplyDesktopSettings === 'function') globalThis.accApplyDesktopSettings(s.desktop);
    if (privacyChanged) {
      applySessionPrivacy(s.privacy);
      if (s.privacy.retention_days) pruneOldData(s.privacy.retention_days);
    }
    if ('summary_key' in body) {
      if (body.summary_key) {
        const key = cleanSecret(body.summary_key);
        setRaw('summary_key_enc', encrypt(key, SUMMARY_KEY_AAD));
        setRaw('summary_key_hint', secretHint(key));
      } else {
        setRaw('summary_key_enc', undefined);
        setRaw('summary_key_hint', undefined);
      }
    }
    evaluateAlerts();
    res.json(publicSettings());
  });

  app.post('/api/summary/refresh', async (req, res) => res.json(await refreshSummary()));

  // ── Automations ──
  app.get('/api/automations', (req, res) => res.json(listAutomations()));
  app.post('/api/automations', (req, res) => res.status(201).json(createAutomation(req.body ?? {})));
  app.patch('/api/automations/:id', (req, res) => res.json(updateAutomation(req.params.id, req.body ?? {})));
  app.delete('/api/automations/:id', (req, res) => {
    deleteAutomation(req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/automations/:id/run', (req, res) => res.json(runAutomation(req.params.id)));
  app.post('/api/automations/:id/skip', (req, res) => res.json(skipNextRun(req.params.id, { undo: req.body?.undo === true })));

  // ── Your data ──
  app.get('/api/privacy', (req, res) => res.json({ ...dataInventory(), flows: DATA_FLOWS, retention_choices: RETENTION_CHOICES, settings: getSettings().privacy, desktop_app: Boolean(globalThis.accDesktop) }));
  app.post('/api/privacy/open-folder', async (req, res) => {
    if (typeof globalThis.accOpenDataFolder !== 'function') throw new HttpError(501, 'Open the folder from your file manager.');
    await globalThis.accOpenDataFolder();
    res.json({ ok: true });
  });
  /** Erases everything after checking your password again. The app then starts over with a new setup code. */
  app.post('/api/privacy/erase', async (req, res) => {
    const { password, confirm } = req.body ?? {};
    if (confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
    if (!row || typeof password !== 'string' || !(await verifyPassword(password, row.pass_hash))) throw new HttpError(403, 'That password isn’t right.');
    const busy = runningCount() + teamRunningCount();
    if (busy) throw new HttpError(409, `${busy} task${busy === 1 ? ' is' : 's are'} running. Cancel ${busy === 1 ? 'it' : 'them'} first, then erase.`);
    eraseEverything();
    res.setHeader('Set-Cookie', 'acc_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    res.json({ ok: true, setup_code: issueSetupCode() });
  });

  // ── Updates ──
  app.get('/api/update', (req, res) => res.json(updateView()));
  app.post('/api/update/check', async (req, res) => {
    await checkForUpdate({ force: true });
    res.json(updateView());
  });
  app.post('/api/update/install', async (req, res) => res.json(await installUpdate({ busy: runningCount() + teamRunningCount() })));

  // ── Backups ──
  app.get('/api/backup', (req, res) => {
    const b = makeBackup(APP_VERSION);
    res.setHeader('Content-Disposition', `attachment; filename="meridian-backup-${b.exported_at.slice(0, 10)}.json"`);
    res.json(b);
  });
  // Replaces everything, so like erasing it asks for your password again (a session alone isn't enough).
  const checkPassword = async (userId, password) => {
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(userId);
    if (!row || typeof password !== 'string' || !(await verifyPassword(password, row.pass_hash))) throw new HttpError(403, 'That password isn’t right.');
  };
  const afterRestore = () => {
    evaluateAlerts();
    // Tools that read their data again on their own catch up now instead of on the next tick.
    for (const r of db.prepare('SELECT id, adapter FROM integrations WHERE enabled = 1').all()) {
      if (adapters[r.adapter]?.kind === 'local') syncIntegration(r.id).catch(() => {});
    }
  };
  app.post('/api/restore', async (req, res) => {
    const { password, backup } = req.body ?? {};
    await checkPassword(req.user.id, password);
    const counts = restoreBackup(backup, { keep: keepThroughRestore() });
    afterRestore();
    res.json({ ok: true, ...counts });
  });

  // ── Connecting the Cloud Runner by signing in with Google (cloud-link.js) ──
  app.post('/api/cloud-runner/link/start', (req, res) => res.json(startRunnerLink(req, { runner: req.body?.runner, device: req.body?.device })));
  app.post('/api/cloud-runner/link/poll', (req, res) => res.json(pollRunnerLink(req.body?.flow)));
  app.post('/api/cloud-runner/link/cancel', (req, res) => {
    cancelRunnerLink(req.body?.flow);
    res.json({ ok: true });
  });

  // ── Cloud sync (cloud-sync.js): an encrypted copy of your data in your Cloud Runner ──
  // The card also shows usage stats on the runner's page (cloud-stats.js), so every answer carries both.
  const syncView = () => ({ ...cloudSyncView(), stats: cloudStatsView() });
  app.get('/api/cloud-sync', (req, res) => res.json(syncView()));
  app.post('/api/cloud-sync/enable', async (req, res) => {
    await enableCloudSync({ passphrase: req.body?.passphrase, device: req.body?.device, newPassphrase: req.body?.new_passphrase === true });
    res.json(syncView());
  });
  app.post('/api/cloud-sync/disable', (req, res) => {
    disableCloudSync();
    res.json(syncView());
  });
  app.post('/api/cloud-sync/upload', async (req, res) => {
    await backUpNow({ force: true });
    res.json(syncView());
  });
  app.get('/api/cloud-sync/backups', async (req, res) => res.json({ backups: await listCloudBackups() }));
  app.post('/api/cloud-sync/delete', async (req, res) => res.json({ ...(await deleteCloudBackups()), ...syncView() }));
  app.post('/api/cloud-sync/restore', async (req, res) => {
    const { password, id, passphrase, keep_syncing } = req.body ?? {};
    await checkPassword(req.user.id, password);
    const counts = await restoreFromCloud({ id, passphrase, keepSyncing: keep_syncing !== false });
    afterRestore();
    res.json({ ok: true, ...counts, cloud_sync: syncView() });
  });
  // Usage stats on the runner's page: on or off, and send them now.
  app.post('/api/cloud-stats', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Say whether to send usage stats: enabled true or false.');
    const { removed } = await setCloudStats(req.body.enabled);
    res.json({ ...syncView(), removed });
  });
  app.post('/api/cloud-stats/send', async (req, res) => {
    await sendStats({ force: true });
    res.json(syncView());
  });

  // ── Tasks ──
  /** Pins a task (listed first on Tasks, kept by the retention clean-up) or unpins it. */
  app.put('/api/tasks/:id/pin', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    if (typeof req.body?.pinned !== 'boolean') throw new HttpError(400, 'Say whether to pin it.');
    const n = db.prepare('UPDATE tasks SET pinned = ? WHERE id = ?').run(req.body.pinned ? 1 : null, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, pinned: req.body.pinned });
  });
  /** Your own note on a task: kept here, searched on Tasks, never sent to an AI. Empty removes it. */
  app.put('/api/tasks/:id/note', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    const note = req.body?.note;
    if (typeof note !== 'string') throw new HttpError(400, 'A note is text.');
    if (note.length > NOTE_MAX) throw new HttpError(400, `Keep a note under ${NOTE_MAX.toLocaleString('en-US')} characters.`);
    const text = note.replace(/\r\n?/g, '\n').trim() || null;
    const n = db.prepare('UPDATE tasks SET note = ? WHERE id = ?').run(text, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, note: text });
  });
  // Your tags on a task (util.js cleanTags). Like notes, never part of what an AI reads.
  app.put('/api/tasks/:id/tags', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    const tags = cleanTags(req.body?.tags);
    const n = db.prepare('UPDATE tasks SET tags = ? WHERE id = ?').run(tags.length ? JSON.stringify(tags) : null, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, tags });
  });
  // Rename a tag on every task that has it ({ from, to }), or take it off them all ({ from, to: null }).
  app.post('/api/tags/rename', (req, res) => res.json(renameTag(req.body?.from, req.body?.to ?? null)));
  /**
   * A reminder about a task: an alert at that time (in the next year), or null to remove it. Checked every minute
   * while the app runs; one that came due while it was closed is sent when it next starts.
   */
  app.put('/api/tasks/:id/remind', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a task.');
    const at = req.body?.at;
    let iso = null;
    if (at !== null) {
      const ms = typeof at === 'string' && at.length <= 40 ? Date.parse(at) : NaN;
      if (!Number.isFinite(ms)) throw new HttpError(400, 'Choose a date and time.');
      if (ms <= Date.now() + 30_000) throw new HttpError(400, 'Choose a time that hasn’t passed yet.');
      if (ms > Date.now() + 366 * 86_400_000) throw new HttpError(400, 'Choose a time within the next year.');
      iso = new Date(ms).toISOString();
    }
    const n = db.prepare('UPDATE tasks SET remind_at = ? WHERE id = ?').run(iso, Number(req.params.id)).changes;
    if (!n) throw new HttpError(404, 'That task no longer exists.');
    res.json({ ok: true, remind_at: iso });
  });
  app.get('/api/tasks/:id', (req, res) => {
    const t = db.prepare('SELECT id, description, result, detail, runner, status, category FROM tasks WHERE id = ?').get(Number(req.params.id));
    if (!t) throw new HttpError(404, 'That task no longer exists.');
    const progress = db.prepare('SELECT at, progress FROM task_progress WHERE task_id = ? ORDER BY at').all(t.id);
    let detail = null;
    try {
      detail = t.detail ? JSON.parse(t.detail) : null;
    } catch {
      detail = null;
    }
    res.json({ id: t.id, description: t.description, result: t.result, detail, progress, changes: taskChanges(t.id), rateable: rateable(t), ratings: ratingsFor(t.id) });
  });
  /**
   * Good (1), Not good (-1) or clear (0) for one AI's part of a task: its result, an Ask all answer, or in an AI team
   * its plan, work, review or diagnosis. Not good can say why (ratings.js).
   */
  app.post('/api/tasks/:id/rate', (req, res) => {
    const b = req.body ?? {};
    const part = b.part == null ? undefined : typeof b.part === 'string' ? b.part : '';
    res.json(rateTask(req.params.id, { part, engine: typeof b.engine === 'string' ? b.engine : '', value: Number(b.value), reason: b.reason ?? null }));
  });
  /** Clears every rating you've given (Statistics). Automatic goes back to choosing without them. */
  app.delete('/api/ratings', (req, res) => res.json({ ok: true, cleared: clearRatings() }));
  /** The list's filters, each checked: one of your AIs, Good or Not good, a kind of work. */
  const ratingFilters = (q) => {
    const engine = q.engine ?? null;
    if (engine != null && (typeof engine !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(engine))) throw new HttpError(400, 'That isn’t one of your AIs.');
    const value = q.value ?? null;
    if (value != null && value !== 'good' && value !== 'poor') throw new HttpError(400, 'Show Good or Not good ratings.');
    const kind = q.kind ?? null;
    if (kind != null && !isRatingKind(kind)) throw new HttpError(400, 'That isn’t a kind of work.');
    return { engine, value, kind };
  };
  app.get('/api/ratings', (req, res) => {
    res.json(listRatings({ ...ratingFilters(req.query), offset: req.query.offset, limit: req.query.limit }));
  });
  /** Your ratings as a spreadsheet file (CSV), with the same filters. */
  app.get('/api/ratings/export', (req, res) => {
    const csv = ratingsCsv(ratingFilters(req.query));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="meridian-ratings-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${csv}`);
  });
  app.delete('/api/ratings/:id', (req, res) => {
    if (!/^\d{1,12}$/.test(req.params.id)) throw new HttpError(400, 'That isn’t a rating.');
    const undo = removeRating(req.params.id);
    if (!undo) throw new HttpError(404, 'That rating was already removed.');
    res.json({ ok: true, undo });
  });
  /** Puts back a rating you just removed (within 10 minutes, once). */
  app.post('/api/ratings/undo', (req, res) => {
    const id = undoRemove(req.body?.token);
    res.json({ ok: true, rating: ratingById(id) });
  });
  /** Search inside results, AI team and Ask all outputs, conversations, changed files and automations (search.js). */
  app.get('/api/search', (req, res) => {
    res.json(searchEverything(typeof req.query.q === 'string' ? req.query.q : ''));
  });
  app.delete('/api/tasks/:id', (req, res) => res.json(deleteTask(req.params.id)));

  // ── Projects and resuming sessions (projects.js) ──
  app.get('/api/projects', (req, res) => res.json(listProjects()));
  /** Opens a session again in its own app and folder, continuing it. */
  app.post('/api/sessions/:id/resume', (req, res) => res.json(resumeSession(req.params.id)));
  /** Puts back what a task changed in its folder: all of it, or the files listed (changes.js). */
  app.post('/api/tasks/:id/put-back', (req, res) => res.json(putBack(req.params.id, { paths: req.body?.paths ?? null })));
  /** The desktop app opens the folder a task worked in, in File Explorer. */
  app.post('/api/tasks/:id/open-folder', async (req, res) => {
    if (typeof globalThis.accOpenFolder !== 'function') throw new HttpError(501, 'Open the folder from your file manager.');
    const t = db.prepare('SELECT detail FROM tasks WHERE id = ?').get(Number(req.params.id));
    if (!t) throw new HttpError(404, 'That task no longer exists.');
    let folder = null;
    try {
      folder = JSON.parse(t.detail ?? 'null')?.folder ?? null;
    } catch {
      folder = null;
    }
    if (typeof folder !== 'string' || !folder) throw new HttpError(404, 'This task didn’t work in a folder.');
    try {
      await globalThis.accOpenFolder(folder);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    res.json({ ok: true });
  });

  // ── AI team ──
  app.get('/api/team', (req, res) => res.json({ lineup: lineupView({ folder: req.query.folder === '1', text: typeof req.query.text === 'string' && req.query.text.trim() ? req.query.text.slice(0, 4000) : null }) }));

  /** Where a request would go, for the live hint under the command bar. Costs nothing: no AI is asked. */
  app.post('/api/route', (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 4000) : '';
    if (!text.trim()) return res.json(null);
    const kind = classify(text);
    if (req.body?.mode === 'team') return res.json({ ...kind, lineup: lineupView({ text }) });
    if ((getSettings().assistant_engine ?? 'auto') !== 'auto') return res.json({ ...kind, fixed: true });
    const r = routeTask(text, { needsTools: true });
    res.json(r && { category: r.category, label: r.label, why: r.why, engine: { id: r.engine.id, label: r.engine.label, vendor: r.engine.vendor } });
  });
  app.post('/api/team-tasks', (req, res) => {
    // `check`: the folder's check command (remembered for it); absent runs the one saved for the folder, if any.
    const check = typeof req.body?.check === 'string' ? req.body.check : undefined;
    const t = startTeamTask({ goal: req.body?.goal, folder: req.body?.folder || null, mode: req.body?.mode ?? 'team', check });
    res.status(201).json({ id: t.id, status: t.status, lineup: t.lineup, mode: t.mode });
  });
  /** The check command remembered for a folder, to fill in the AI team form. */
  app.get('/api/check', (req, res) => {
    const folder = typeof req.query.folder === 'string' && req.query.folder.trim() ? req.query.folder : null;
    let dir = null;
    try {
      dir = folder ? cleanFolder(folder) : null;
    } catch {
      dir = null; // not a usable folder (yet): nothing saved for it
    }
    res.json({ command: dir ? checkFor(dir) : null });
  });
  /** Your answer when an AI team's check waits for your OK, because the AI changed what the command runs. */
  app.post('/api/tasks/:id/check', (req, res) => res.json(answerCheck(req.params.id, req.body?.run === true)));
  /** The desktop app sets globalThis.accPickFolder to show a native folder picker. */
  app.post('/api/pick-folder', async (req, res) => {
    if (typeof globalThis.accPickFolder !== 'function') throw new HttpError(501, 'Type or paste the folder’s full path.');
    res.json({ path: (await globalThis.accPickFolder()) ?? null });
  });

  app.post('/api/claude-tasks', (req, res) => {
    const { name, instructions, folder } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new HttpError(400, 'Give the task a name of 1–80 characters.');
    if (typeof instructions !== 'string' || !instructions.trim() || instructions.length > 2000) throw new HttpError(400, 'Write the instructions, up to 2,000 characters.');
    const t = startClaudeTask({ name: name.trim(), instructions: instructions.trim(), folder: folder || null });
    res.status(201).json({ id: t.id, status: t.status, runner: t.runner });
  });

  const control = (fn) => (req, res) => {
    try {
      res.json(fn(Number(req.params.id)));
    } catch (err) {
      if (err instanceof ToolInputError) throw new HttpError(400, err.message);
      throw err;
    }
  };
  app.post('/api/tasks/:id/cancel', control(cancelClaudeTask));
  app.post('/api/tasks/:id/retry', (req, res) => {
    const engine = req.body?.engine ?? null;
    if (engine != null && !ENGINE_CHOICES.includes(engine)) throw new HttpError(400, 'Choose one of the listed AIs.');
    try {
      res.json(retryClaudeTask(Number(req.params.id), { engine, resume: req.body?.resume === true }));
    } catch (err) {
      if (err instanceof ToolInputError) throw new HttpError(400, err.message);
      throw err;
    }
  });
  app.post('/api/tasks/:id/follow-up', (req, res) => {
    const engine = req.body?.engine ?? null;
    if (engine != null && (engine === 'auto' || !ENGINE_CHOICES.includes(engine))) throw new HttpError(400, 'Choose one of the AIs that answered.');
    try {
      res.status(201).json(followUpTask(Number(req.params.id), req.body?.text, { engine }));
    } catch (err) {
      if (err instanceof ToolInputError) throw new HttpError(400, err.message);
      throw err;
    }
  });

  // ── Assistant ──
  app.get('/api/assistant/threads', (req, res) => res.json(listThreads()));
  app.post('/api/assistant/threads', (req, res) => res.status(201).json(createThread()));
  app.get('/api/assistant/threads/:id', (req, res) => res.json(threadView(req.params.id)));
  app.patch('/api/assistant/threads/:id', (req, res) => res.json(renameThread(req.params.id, req.body?.title)));
  app.delete('/api/assistant/threads/:id', (req, res) => {
    deleteThread(req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/assistant/threads/:id/stop', (req, res) => {
    stopThread(req.params.id);
    res.json({ ok: true });
  });
  /** Good / Not good on the reply to one of your messages; `turn` counts your messages from 0 (assistant.js). */
  app.post('/api/assistant/threads/:id/rate', (req, res) => {
    const b = req.body ?? {};
    const turn = typeof b.turn === 'number' ? b.turn : typeof b.turn === 'string' && /^\d{1,6}$/.test(b.turn) ? Number(b.turn) : NaN;
    res.json(rateReply(req.params.id, { turn, value: Number(b.value), reason: b.reason ?? null }));
  });
  app.post('/api/assistant/threads/:id/messages', async (req, res) => {
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'Type a message first.');
    if (text.length > 8000) throw new HttpError(400, 'Keep messages under 8,000 characters.');
    threadView(req.params.id); // 404 before streaming starts
    const engine = req.body?.engine;
    if (engine != null && !ENGINE_CHOICES.includes(engine)) throw new HttpError(400, 'Choose one of the listed assistants.');
    chooseEngine(engine ?? undefined); // a readable error before streaming starts when nothing is ready
    res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const emit = (ev) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(ev)}\n`);
    };
    try {
      await sendMessage(req.params.id, text.trim(), emit, { engine: engine ?? undefined });
    } catch (err) {
      emit({ type: 'error', message: err instanceof HttpError ? err.message : 'Something went wrong on the server.', unsent: text });
      if (!(err instanceof HttpError)) console.error('[acc] assistant:', err);
    }
    res.end();
  });
}
