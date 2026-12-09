import { mountMap, buildMapModel, mapListHtml } from './map.js';

// ── Helpers ──────────────────────────────────────────────────────────────
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtUsd = (n) => (n == null ? null : n >= 1000 ? `$${Math.round(n).toLocaleString()}` : `$${n.toFixed(2)}`);
const fmtNum = (n) =>
  n == null ? null : n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n));
const fmtPct = (n) => (n == null ? null : `${Math.round(n)}%`);
const or = (v, label = 'Not available') => (v == null ? `<span class="faint">${esc(label)}</span>` : esc(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cap1 = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
function rel(iso) {
  if (!iso) return null;
  const s = (Date.now() - Date.parse(iso)) / 1000;
  const a = Math.abs(s);
  if (a < 60) return 'just now';
  const v = a < 3600 ? `${Math.round(a / 60)}m` : a < 86400 ? `${Math.round(a / 3600)}h` : `${Math.round(a / 86400)}d`;
  return s < 0 ? `in ${v}` : `${v} ago`;
}
const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
const utcToday = () => new Date().toISOString().slice(0, 10);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const reportingCost = (n) => `From ${plural(n, 'tool')} that report${n === 1 ? 's' : ''} cost`;
const sumOrNull = (xs) => (xs.some((v) => v != null) ? xs.reduce((a, v) => a + (v ?? 0), 0) : null);

const svg = (body, attrs = 'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"') =>
  `<svg viewBox="0 0 16 16" ${attrs} aria-hidden="true">${body}</svg>`;
const ICON = {
  copy: svg('<rect x="5" y="5" width="8.5" height="8.5" rx="1.6"/><path d="M11 5V3.6A1.1 1.1 0 0 0 9.9 2.5H3.6A1.1 1.1 0 0 0 2.5 3.6v6.3A1.1 1.1 0 0 0 3.6 11H5"/>'),
  tag: svg('<path d="M2.5 2.5h5.2l6 6-5.2 5.2-6-6z"/><circle cx="5.3" cy="5.3" r=".9"/>'),
  columns: svg('<rect x="1.5" y="2.5" width="13" height="11" rx="1.6"/><path d="M8 2.5v11"/>'),
  pin:svg('<path d="M6 2h4l-.6 4 2.6 2.4V10H4V8.4L6.6 6 6 2z"/><path d="M8 10v4"/>'),
  note: svg('<path d="M3 2.5h7l3 3v8H3z"/><path d="M10 2.5v3h3M5.5 8.5h5M5.5 11h3.5"/>'),
  grid: svg('<rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.4"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1.4"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1.4"/><rect x="9" y="9" width="5.5" height="5.5" rx="1.4"/>', 'fill="currentColor"'),
  tools: svg('<rect x="2" y="2" width="12" height="4" rx="1.2"/><rect x="2" y="10" width="12" height="4" rx="1.2"/><circle cx="5" cy="4" r=".6" fill="currentColor"/><circle cx="5" cy="12" r=".6" fill="currentColor"/>'),
  chart: svg('<path d="M2 14h12"/><path d="M4 11V8M8 11V4M12 11V6.5"/>'),
  tasks: svg('<path d="M6 4h8M6 8h8M6 12h8"/><path d="M2 4l.8.8L4 3.4M2 8l.8.8L4 7.4M2 12l.8.8L4 11.4"/>'),
  bell: svg('<path d="M8 2a4.5 4.5 0 0 0-4.5 4.5V9L2.5 11h11l-1-2V6.5A4.5 4.5 0 0 0 8 2z"/><path d="M6.5 13.2a1.6 1.6 0 0 0 3 0"/>'),
  gear: svg('<circle cx="8" cy="8" r="2.3"/><path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3"/>'),
  refresh: svg('<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.5 2.5v3h-3"/>'),
  close: svg('<path d="M4 4l8 8M12 4l-8 8"/>', 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"'),
  play: svg('<path d="M5 3.5v9l7-4.5z"/>', 'fill="currentColor"'),
  clock: svg('<circle cx="8" cy="8" r="5.8"/><path d="M8 5v3.2l2 1.3"/>'),
  check: svg('<path d="M3.5 8.3l3 3 6-6.5"/>', 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'),
  x: svg('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>', 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"'),
  warn: svg('<path d="M8 2.2l6 10.6H2z"/><path d="M8 6.5v2.8M8 11.2v.1"/>'),
  info: svg('<circle cx="8" cy="8" r="5.8"/><path d="M8 7.3v3.6M8 5.2v.1"/>'),
  spark: svg('<path d="M8 1.2l1.7 4.6 4.6 1.7-4.6 1.7L8 13.8 6.3 9.2 1.7 7.5l4.6-1.7z"/>', 'fill="currentColor"'),
  send: svg('<path d="M8 13V3M3.5 7.5L8 3l4.5 4.5"/>', 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"'),
  stop: svg('<rect x="4" y="4" width="8" height="8" rx="1.5"/>', 'fill="currentColor"'),
  plus: svg('<path d="M8 3v10M3 8h10"/>', 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"'),
  trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'),
  terminal: svg('<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M4.5 6.5l2 1.5-2 1.5M8.5 10h3"/>'),
  key: svg('<circle cx="5.5" cy="10.5" r="3"/><path d="M7.7 8.3L13.5 2.5M11.5 4.5l1.5 1.5M10 6l1.2 1.2"/>'),
  pencil: svg('<path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/>'),
  signin: svg('<path d="M9.5 2.5h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3"/><path d="M2.5 8h7M6.5 5l3 3-3 3"/>'),
  download: svg('<path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5"/><path d="M2.5 13.5h11"/>'),
  chevron: svg('<path d="M6 3.5L10.5 8 6 12.5"/>'),
  external: svg('<path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5"/><path d="M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>'),
  chat: svg('<path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11h0A1.5 1.5 0 0 1 2.5 9.5z"/>'),
  sun: svg('<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M12.6 3.4l-1 1M4.4 11.6l-1 1"/>'),
  bolt: svg('<path d="M9 1.5L3.5 9h4L7 14.5 12.5 7h-4z"/>'),
  team: svg('<circle cx="8" cy="3.6" r="2"/><circle cx="3.4" cy="11.6" r="2"/><circle cx="12.6" cy="11.6" r="2"/><path d="M7 5.4L4.4 9.8M9 5.4l2.6 4.4M5.4 11.6h5.2"/>'),
  folder: svg('<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/>'),
  pulse: svg('<path d="M1.5 8.5h3l1.8-4.5 3.2 8 1.8-3.5h3.2"/>'),
  repeat: svg('<path d="M2.8 7A5.2 5.2 0 0 1 12.4 4.4M13.2 9a5.2 5.2 0 0 1-9.6 2.6"/><path d="M12.8 1.8v2.9H9.9M3.2 14.2v-2.9h2.9"/>'),
  search: svg('<circle cx="7" cy="7" r="4.6"/><path d="M10.4 10.4l3.6 3.6"/>'),
  // Meridian's mark: a globe with one meridian, and a marker at its north point.
  brand: svg('<circle cx="8" cy="8.7" r="5.5"/><ellipse cx="8" cy="8.7" rx="2.15" ry="5.5"/><circle cx="8" cy="3.2" r="1.55" style="fill: var(--brand-dot, #3d8bfd); stroke: none"/>', 'fill="none" stroke="currentColor" stroke-width="1.35"'),
  shield: svg('<path d="M8 1.6l5.2 2v4.1c0 3.2-2.2 5.6-5.2 6.7-3-1.1-5.2-3.5-5.2-6.7V3.6z"/><path d="M5.8 8l1.6 1.6 2.9-3"/>'),
  map: svg('<path d="M1.8 3.6l4-1.6 4.4 1.8 4-1.6v10.2l-4 1.6-4.4-1.8-4 1.6z"/><path d="M5.8 2v10.2M10.2 3.8V14"/>'),
  pause: svg('<path d="M5.5 3.5v9M10.5 3.5v9"/>', 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"'),
  undo: svg('<path d="M5.5 3.5 2.5 6.5l3 3"/><path d="M2.8 6.5h6.7a3.75 3.75 0 0 1 0 7.5H7"/>'),
  thumb: svg('<path d="M4.5 7.2v6.3h-2V7.2z"/><path d="M4.5 7.2 7 2.9c.5-.8 1.8-.5 1.8.5L8.6 6.2h3.6c.8 0 1.4.7 1.2 1.5l-.9 4.7c-.1.6-.6 1.1-1.3 1.1H4.5"/>'),
  file: svg('<path d="M4 1.8h5.2L12 4.6v9.6H4z"/><path d="M9.2 1.8v2.8H12"/>'),
};
ICON.claude = ICON.spark;

const PAGES = {
  dashboard: { title: 'Overview', icon: 'grid', short: 'Home' },
  map: { title: 'Map', icon: 'map', short: 'Map' },
  assistant: { title: 'Assistant', icon: 'chat', short: 'Assistant' },
  tasks: { title: 'Tasks', icon: 'tasks', short: 'Tasks' },
  projects: { title: 'Projects', icon: 'folder', short: 'Projects' },
  automations: { title: 'Automations', icon: 'repeat', short: 'Auto' },
  usage: { title: 'Usage & Costs', icon: 'chart', short: 'Usage' },
  stats: { title: 'Statistics', icon: 'pulse', short: 'Stats' },
  notifications: { title: 'Alerts', icon: 'bell', short: 'Alerts' },
  security: { title: 'Sign-in & security', icon: 'key', short: 'Security' },
  privacy: { title: 'Privacy & data', icon: 'shield', short: 'Privacy' },
  tools: { title: 'AI Tools', icon: 'tools', short: 'Tools' },
  settings: { title: 'Settings', icon: 'gear', short: 'Settings' },
  tool: { title: 'Tool', icon: 'tools', short: 'Tool' },
};
const TASK_STATUS = {
  running: { label: 'Running', icon: 'play', pill: 's-running' },
  queued: { label: 'Queued', icon: 'clock', pill: 's-queued' },
  scheduled: { label: 'Scheduled', icon: 'clock', pill: 's-scheduled' },
  completed: { label: 'Completed', icon: 'check', pill: 's-completed' },
  failed: { label: 'Failed', icon: 'x', pill: 's-failed' },
};
const SESSION_STATUS = { running: { label: 'Active', pill: 's-running' }, completed: { label: 'Idle', pill: 's-queued' } };
const SEVERITY_ICON = { err: 'x', warn: 'warn', ok: 'check', info: 'info' };
const CAP_NAME = { usage: 'Usage', cost: 'Cost', limits: 'Limits', tasks: 'Tasks', control: 'Controls' };
const CAP_SHORT = { api: 'API', local: 'This computer', manual: 'You log it', webhook: 'Your scripts', app: 'This app', none: 'None' };
const CAP_LONG = {
  api: 'Read automatically from the provider’s official API',
  local: 'Read from the app’s own files on this computer',
  manual: 'Entered by you in this app',
  webhook: 'Reported by your own scripts with the ingest token',
  app: 'Measured or controlled by this app itself',
  none: 'Not available for this service',
};
const NOTIFY_LABELS = {
  my_task_done: ['Your tasks', 'When an assistant or AI team task you started finishes or fails'],
  security: ['Sign-in and security', 'New sign-ins, password changes and two-step verification changes'],
  update: ['App updates', 'When a new version of Meridian is available'],
  task_failed: ['Failed tasks', 'When a reported task fails'],
  task_completed: ['Completed tasks', 'When a reported task finishes'],
  task_stalled: ['Stalled tasks', 'When a task that reports progress stops updating'],
  task_overdue: ['Overdue tasks', 'When a task runs well past its expected finish'],
  scheduled: ['Upcoming scheduled tasks', 'An hour before a scheduled task starts'],
  usage_warning: ['Budget warnings', 'When a tool or your total passes the warning level'],
  limit_reached: ['Budget reached', 'When a tool or your total reaches its budget'],
  connection: ['Connection failures', 'When a tool can’t sync'],
  spike: ['Unusual spending', 'When a day costs far more than the previous week’s average'],
  reminder: ['Reminders', 'At the time you asked to be reminded about a task'],
  digest: ['Your week', 'Monday mornings: how last week went, in figures'],
};
const HUE = { Anthropic: 'clay', OpenAI: 'mint', Google: 'blue', GitHub: 'slate', Anysphere: 'slate', 'Perplexity AI': 'teal', 'Your own': 'violet', 'Meridian': 'brand' };
const KIND_LABEL = { local: 'Your account, no API key', api: 'API key', manual: 'Tracked manually', builtin: 'Built in' };

/** Task filters you can land on (taskGroups). */
const TASK_FILTERS = ['all', 'pinned', 'running', 'upcoming', 'completed', 'failed', 'team', 'sessions', 'torate', 'notgood'];
const S = {
  user: null,
  data: null,
  demo: readStore('acc-demo') === '1',
  ...routeFromHash(),
  taskFilter: TASK_FILTERS.includes(readStore('acc-task-filter')) ? readStore('acc-task-filter') : 'all', // the one you last chose
  projectOpen: readProjectOpen(),
  selecting: false, // Select mode on Tasks
  selected: new Set(),
  catalog: null,
  local: null,
  localLoading: null,
  add: null,
  charts: [],
  loadError: null,
  timer: null,
  waiting: {}, // adapter id -> 'signin' | 'install' while the app waits for you to finish
  flashTool: null,
  confirmRemove: null,
  heroMode: ['team', 'compare'].includes(readStore('acc-hero-mode')) ? readStore('acc-hero-mode') : 'ask',
  dock: readStore('acc-dock') === '1',
  chat: { loaded: false, threads: [], thread: null, streaming: false, pending: null, draft: '' },
};

/** Sets the task filter; one you chose is remembered for next time. */
function setTaskFilter(f) {
  S.taskFilter = TASK_FILTERS.includes(f) ? f : 'all';
  if (S.taskFilter !== 'torate') S.rateKept = null;
  writeStore('acc-task-filter', S.taskFilter === 'all' ? null : S.taskFilter);
}
/** The projects you had open on Projects, kept between visits. null until you open or close one. */
function readProjectOpen() {
  try {
    const keys = JSON.parse(readStore('acc-proj-open') ?? 'null');
    return Array.isArray(keys) ? new Set(keys.filter((k) => typeof k === 'string').slice(0, 50)) : null;
  } catch {
    return null;
  }
}

function readStore(k) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function writeStore(k, v) {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
}
function routeFromHash() {
  const h = location.hash.slice(1);
  const m = h.match(/^tool-(\d+)$/);
  if (m) return { page: 'tool', toolId: Number(m[1]) };
  return { page: PAGES[h] && h !== 'tool' ? h : 'dashboard', toolId: null };
}

async function api(path, { method = 'GET', body, timeout = method === 'GET' ? 30_000 : 0 } = {}) {
  const headers = { 'x-acc-request': '1' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    // Reads give up after 30 s so a stuck request never freezes a page; changes wait for their answer.
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}) });
  } catch (err) {
    throw new Error(err?.name === 'TimeoutError' ? 'Meridian’s server took too long to answer. It tries again shortly.'
      : 'Can’t reach Meridian’s server. If the app is restarting, it reconnects by itself in a few seconds.');
  }
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  if (res.status === 401 && !path.startsWith('/api/auth')) {
    S.user = null;
    await showAuth();
    throw new Error(json.error || 'Sign in to continue.');
  }
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status}).`);
  return json;
}

let toastTimer;
/**
 * One CSV cell. Text that starts like a formula (= + - @, tab, return) gets a leading ' so a spreadsheet shows it
 * as text instead of running it: a tool's name comes from you or from what a connected tool reports.
 */
function csvCell(v) {
  if (v == null) return '';
  let t = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
window.accCsvCell = csvCell; // for the interface checks

/** Groups a newest-first list under Today, Yesterday and then each earlier day ("Monday, December 1"), in order. */
function byDay(list, at) {
  const key = (iso) => new Date(iso).toDateString();
  const today = key(Date.now());
  const yesterday = key(Date.now() - 86_400_000);
  const out = [];
  for (const it of list) {
    const k = key(at(it));
    const label = k === today ? 'Today' : k === yesterday ? 'Yesterday' : new Date(at(it)).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    if (out.at(-1)?.[0] === label) out.at(-1)[1].push(it);
    else out.push([label, [it]]);
  }
  return out;
}

/** A short message at the bottom. With an action ({ label, run }), it has a button and stays a little longer. */
function toast(msg, isErr = false, action = null) {
  const t = $('#toast');
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      t.hidden = true;
      action.run();
    }, { once: true });
    t.append(' ', b);
  }
  t.className = isErr ? 'err' : '';
  t.setAttribute('role', isErr ? 'alert' : 'status');
  t.setAttribute('aria-live', isErr ? 'assertive' : 'polite');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isErr ? 6500 : action ? 7000 : 3200);
}

// ── Logos ────────────────────────────────────────────────────────────────
const MONO = { 'claude-code': 'CC', codex: 'Cx', 'gemini-cli': 'Ge', 'antigravity-cli': 'Ag', 'copilot-cli': 'GH', 'cursor-cli': 'Cu', anthropic: 'An', openai: 'OA', 'claude-api': 'An', 'cloud-runner': 'CR' };
function monogram(name) {
  const words = String(name ?? '').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return esc(words[0].slice(0, 2).replace(/^./, (c) => c.toUpperCase()));
  return esc((words[0][0] + words[1][0]).toUpperCase());
}
/** A vendor-tinted monogram tile. It is a label, not the vendor's logo. */
function logo(item, size = '') {
  const hue = HUE[item.vendor] ?? 'slate';
  const inner = item.kind === 'builtin' ? ICON.spark : MONO[item.adapter] ?? monogram(item.adapter_name ?? item.name);
  return `<span class="logo ${size} hue-${hue}" aria-hidden="true">${inner}</span>`;
}
const engineLogo = (e, size = '') => logo({ vendor: e.vendor, name: e.label, adapter: e.id }, size);
const ENGINE_VENDOR = { 'claude-code': 'Anthropic', 'claude-api': 'Anthropic', codex: 'OpenAI', 'gemini-cli': 'Google', 'antigravity-cli': 'Google', 'copilot-cli': 'GitHub', 'cursor-cli': 'Anysphere' };
const engineById = (id, label) => engineLogo({ id, label, vendor: ENGINE_VENDOR[id] }, 'xs');

// ── Sign-in ──────────────────────────────────────────────────────────────
// Google's "G" mark, used as Google's sign-in branding guidelines describe (on a plain button, with "Continue with Google").
const GOOGLE_G = '<svg viewBox="0 0 48 48" aria-hidden="true" width="18" height="18"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const EYE = svg('<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>');
/** The username last signed in here, so the next sign-in only asks for the password. Kept on this computer only. */
const LAST_USER = 'acc-last-user';
/** Behind the sign-in page's brand panel: a globe's meridians, turning slowly (still if you prefer less motion). */
const SI_ART = `<svg class="si-art" viewBox="0 0 400 400" aria-hidden="true" focusable="false">
  <circle cx="200" cy="200" r="190"/><path d="M10 200H390M23.4 130H376.6M23.4 270H376.6M61.4 70H338.6M61.4 330H338.6"/>
  <ellipse class="m" cx="200" cy="200" rx="190" ry="190"/><ellipse class="m" cx="200" cy="200" rx="190" ry="190"/>
  <ellipse class="m" cx="200" cy="200" rx="190" ry="190"/><ellipse class="m" cx="200" cy="200" rx="190" ry="190"/></svg>`;

async function showAuth(view = null, message = '') {
  closeModal();
  if (S.pal) closePalette({ restore: false });
  document.body.classList.remove('dock-open');
  clearTimeout(S.timer);
  S.mapInst?.destroy();
  S.mapInst = null;
  const st = await fetch('/api/auth/status').then((r) => r.json()).catch(() => ({ setupRequired: false }));
  S.auth = { setup: Boolean(st.setupRequired), google: Boolean(st.google), version: st.version ?? '', view: view ?? (st.setupRequired ? 'setup' : 'login'), challenge: null, flow: null, message };
  renderAuth();
}

/** How strong a new password looks, 0–4, from its length and variety. The server's rules decide. */
function passwordScore(pw, username = '') {
  if (!pw) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((r) => r.test(pw)).length;
  let score = pw.length >= 20 ? 3 : pw.length >= 16 ? 2 : pw.length >= 12 ? 1 : 0;
  if (score && kinds >= 3) score += 1;
  if (username && pw.toLowerCase().includes(username.toLowerCase())) score = Math.min(score, 1);
  if (new Set(pw).size < 6) score = 0;
  return Math.min(4, score);
}
const SCORE_LABEL = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

function renderAuth() {
  const a = S.auth;
  const preset = new URLSearchParams(location.search).get('setup');
  const passField = (id, label, auto, extra = '') => `<div class="si-field"><label for="${id}">${label}</label>
    <div class="si-pass"><input class="si-input" id="${id}" name="${id === 'f-pass' ? 'password' : id === 'f-pass2' ? 'confirm' : 'password'}" type="password" autocomplete="${auto}" required maxlength="200" ${extra}>
      <button type="button" class="si-eye" data-action="toggle-pass" data-target="${id}" aria-label="Show password" aria-pressed="false" title="Show password">${EYE}</button></div></div>`;
  const remember = `<label class="si-check"><input type="checkbox" name="remember" id="f-remember" value="1"><span>Keep me signed in on this computer for 30 days</span></label>`;
  const errorBox = `<div class="si-error" data-error role="alert">${esc(a.message ?? '')}</div>`;
  let main;
  if (a.view === 'setup') {
    main = `<form class="si-form" data-form="setup" autocomplete="on">
      <div class="si-step">First run</div>
      <h1>Create your account</h1>
      <p class="si-lead">This is the only account for Meridian on this computer. You’ll use it to sign in each time.</p>
      <p class="si-note">${ICON.repeat}<span><b>Moving from another computer?</b> Create your account here first, then bring your data over from your Cloud Runner. Meridian shows you how once you’re in.</span></p>
      <div class="si-field"><label for="f-user">Username</label><input class="si-input" id="f-user" name="username" autocomplete="username" required autocapitalize="off" spellcheck="false" maxlength="64"></div>
      ${passField('f-pass', 'Password', 'new-password', 'minlength="12" aria-describedby="pw-rules"')}
      <div class="si-meter" aria-hidden="true"><i id="pw-bar"></i></div>
      <ul class="si-rules" id="pw-rules"><li data-rule="len">At least 12 characters</li><li data-rule="mix">A mix of letters, numbers or symbols</li><li data-rule="user">Doesn’t contain your username</li></ul>
      ${passField('f-pass2', 'Confirm password', 'new-password')}
      ${preset ? `<input type="hidden" name="setupCode" value="${esc(preset)}">` : '<div class="si-field"><label for="f-code">Setup code</label><input class="si-input" id="f-code" name="setupCode" autocomplete="one-time-code" required spellcheck="false"><span class="si-help">Printed in the server console when it started.</span></div>'}
      ${remember}
      <button class="si-btn primary" type="submit">Create account</button>
      ${errorBox}
      <p class="si-fine">Your account and everything the app keeps stay on this computer. There’s no analytics or tracking. Data goes to an AI company only when you use that AI, under your own account with it. You can see, export or delete all of it under Privacy &amp; data.</p>
    </form>`;
  } else if (a.view === 'verify') {
    main = `<form class="si-form" data-form="verify" autocomplete="off">
      <div class="si-step">Two-step verification</div>
      <h1>Enter your code</h1>
      <p class="si-lead">Open your authenticator app and enter the 6-digit code for Meridian.</p>
      <div class="si-field"><label for="f-code2">Verification code</label><input class="si-input si-code" id="f-code2" name="code" inputmode="text" autocomplete="one-time-code" required maxlength="16" spellcheck="false" placeholder="123 456"></div>
      <button class="si-btn primary" type="submit">Verify and sign in</button>
      ${errorBox}
      <p class="si-fine">Lost your phone? Enter one of your recovery codes, like 7KQ4-M2XP-R9TB, instead. Each works once.</p>
      <button type="button" class="si-link" data-action="auth-back">Use a different account</button>
    </form>`;
  } else if (a.view === 'google-wait') {
    main = `<div class="si-form">
      <div class="si-step">Sign in with Google</div>
      <h1>Continue in your browser</h1>
      <p class="si-lead">Google’s sign-in page opened in your web browser. Choose your account there; this window signs you in as soon as you’re done.</p>
      <div class="si-wait"><span class="spin"></span><span>Waiting for Google…</span></div>
      ${errorBox}
      <div class="si-row"><button type="button" class="si-btn" data-action="google-reopen">Open the page again</button><button type="button" class="si-link" data-action="google-cancel">Cancel</button></div>
      <p class="si-fine">Google doesn’t allow its sign-in page inside apps, so it opens in your browser. Nothing from your browser is shared with this app except the sign-in result.</p>
    </div>`;
  } else {
    // Signed in here before: just the password, with your name to show whose account it is.
    const known = readStore(LAST_USER);
    const who = known
      ? `<div class="si-who"><span class="si-avatar" aria-hidden="true">${esc([...known][0] ?? '')}</span><span class="si-who-name"><b>${esc(known)}</b><span>Your Meridian account on this computer</span></span><button type="button" class="si-link" data-action="auth-other-user">Not you?</button></div>
        <input id="f-user" name="username" autocomplete="username" value="${esc(known)}" hidden>`
      : `<p class="si-lead">Use your Meridian account on this computer.</p>
        <div class="si-field"><label for="f-user">Username</label><input class="si-input" id="f-user" name="username" autocomplete="username" required autocapitalize="off" spellcheck="false" maxlength="64"></div>`;
    main = `<form class="si-form" data-form="login" autocomplete="on">
      ${known ? '<div class="si-step">Welcome back</div>' : ''}
      <h1>Sign in</h1>
      ${who}
      ${passField('f-pass', 'Password', 'current-password')}
      <div class="si-caps" id="caps" hidden>Caps Lock is on</div>
      ${remember}
      <button class="si-btn primary" type="submit">Sign in</button>
      ${errorBox}
      ${a.google ? `<div class="si-or" role="separator"><span>or</span></div><button type="button" class="si-btn google" data-action="google-signin">${GOOGLE_G}<span>Continue with Google</span></button>` : ''}
      <p class="si-fine">Forgot your password? ${a.google ? 'Continue with Google, then set a new one in Sign-in &amp; security.' : 'There’s no email reset, because nothing leaves this computer. Once signed in, link a Google account in Sign-in &amp; security, and you can use it to set a new password if you forget this one.'}</p>
    </form>`;
  }
  $('#root').innerHTML = `<div class="si">
    <div class="si-shell">
      <aside class="si-brand" aria-label="About Meridian">
        ${SI_ART}
        <div class="si-mark">${ICON.brand}</div>
        <div class="si-name">Meridian</div>
        <h2 class="si-tag">Your AI tools, usage and work, in one secure place.</h2>
        <ul class="si-points">
          <li>${ICON.shield}<span><b>Stays on this computer.</b> Your data leaves it only when you use an AI, under your own account.</span></li>
          <li>${ICON.repeat}<span><b>Backed up, encrypted.</b> Cloud sync keeps a copy in your own Cloud Runner that only your passphrase opens, ready for your other computers.</span></li>
          <li>${ICON.key}<span><b>Protected.</b> Passwords are hashed, keys are encrypted, sign-in attempts are limited, and two-step verification adds a code from your phone.</span></li>
        </ul>
        <div class="si-foot">${a.version ? `Version ${esc(a.version)} · ` : ''}Not affiliated with the AI companies whose tools it shows.</div>
      </aside>
      <main class="si-main">${main}</main>
    </div></div>`;
  const first = a.view === 'login' && $('#f-user')?.hidden ? $('#f-pass') : $('#f-user') ?? $('#f-code2') ?? $('.si-main button');
  first?.focus();
}

/** Opens Google's sign-in page in the browser and waits for the result. */
async function googleFlow(path, body, onDone) {
  const r = await api(path, { method: 'POST', body });
  S.googleFlow = { flow: r.flow, url: r.url, started: Date.now() };
  window.open(r.url, '_blank', 'noopener');
  const tick = async () => {
    const g = S.googleFlow;
    if (!g || g.flow !== r.flow) return;
    if (Date.now() - g.started > 10 * 60_000) {
      S.googleFlow = null;
      return onDone({ status: 'expired' });
    }
    try {
      const p = await api('/api/auth/google/poll', { method: 'POST', body: { flow: g.flow } });
      if (p.status === 'pending') {
        g.timer = setTimeout(tick, 1500);
        return;
      }
      S.googleFlow = null;
      onDone(p);
    } catch (err) {
      g.timer = setTimeout(tick, 3000);
    }
  };
  S.googleFlow.timer = setTimeout(tick, 1500);
}
function stopGoogleFlow() {
  const g = S.googleFlow;
  if (!g) return;
  clearTimeout(g.timer);
  S.googleFlow = null;
  api('/api/auth/google/cancel', { method: 'POST', body: { flow: g.flow } }).catch(() => {});
}

/** The strength bar and rule ticks under a new password. */
function updatePasswordRules(form) {
  const pw = form.querySelector('#f-pass, #cp-next')?.value ?? '';
  const user = form.querySelector('#f-user')?.value ?? S.user?.username ?? '';
  const score = passwordScore(pw, user);
  const bar = form.querySelector('#pw-bar, #cp-bar');
  if (bar) {
    bar.style.width = `${pw ? Math.max(8, score * 25) : 0}%`;
    bar.dataset.score = String(score);
    bar.parentElement.title = pw ? SCORE_LABEL[score] : '';
  }
  const rules = { len: pw.length >= 12, mix: [/[a-z]/i, /\d/, /[^\w\s]/].filter((r) => r.test(pw)).length >= 2, user: !user || !pw.toLowerCase().includes(user.toLowerCase()) };
  for (const li of form.querySelectorAll('[data-rule]')) li.classList.toggle('ok', Boolean(pw) && rules[li.dataset.rule]);
}

// ── Shell ────────────────────────────────────────────────────────────────
function renderShell() {
  const act = (key) => `<a href="#${key}" class="wb-act" data-nav="${key}" title="${esc(PAGES[key].title)}" aria-label="${esc(PAGES[key].title)}">${ICON[PAGES[key].icon]}<span class="dot-badge" data-count="${key}" hidden></span></a>`;
  const tab = (key) => `<a href="#${key}" data-nav="${key}">${ICON[PAGES[key].icon]}<span>${PAGES[key].short}</span><span class="dot-badge" data-count="${key}" hidden></span></a>`;
  $('#root').innerHTML = `
  <button class="skip-link" data-action="skip">Skip to content</button>
  <div class="wb">
    <nav class="wb-activity" aria-label="Main">
      <a class="wb-logo" href="#dashboard" title="Meridian" aria-label="Meridian overview">${ICON.brand}</a>
      ${['dashboard', 'map', 'assistant', 'tasks', 'projects', 'automations', 'usage', 'stats', 'notifications'].map(act).join('')}
      <div class="wb-grow"></div>
      ${['tools', 'security', 'privacy', 'settings'].map(act).join('')}
    </nav>
    <aside class="wb-side sidebar" aria-label="Explorer">
      <div class="wb-side-head"><span>Explorer</span>
        <div class="wb-side-actions">
          <button class="wb-icon" data-action="open-palette" title="Search and commands (Ctrl+P)" aria-label="Search and commands">${ICON.search}</button>
          <button class="wb-icon" data-action="add-tool" title="Connect a tool" aria-label="Connect a tool">${ICON.plus}</button>
          <button class="wb-icon" data-action="reload" title="Refresh" aria-label="Refresh">${ICON.refresh}</button>
        </div></div>
      <div class="wb-tree nav">
        <details class="wb-sec" open><summary>${ICON.chevron}<span>Connected</span><span class="wb-sec-n" id="sec-n-tools"></span></summary><div class="nav-tools" id="nav-tools"></div></details>
        <details class="wb-sec" open><summary>${ICON.chevron}<span>Running</span><span class="wb-sec-n" id="sec-n-running"></span></summary><div id="nav-running"></div></details>
        <details class="wb-sec" open><summary>${ICON.chevron}<span>Up next</span><span class="wb-sec-n" id="sec-n-next"></span></summary><div id="nav-next"></div></details>
      </div>
      <div class="sidebar-foot"><span class="avatar">${esc(S.user.username.slice(0, 1).toUpperCase())}</span><span class="who">${esc(S.user.username)}</span><button class="btn small ghost" data-action="logout">Sign out</button></div>
    </aside>
    <div class="wb-main main">
      <div class="wb-tabs" id="wb-tabs" role="tablist" aria-label="Open pages"></div>
      <header class="wb-bar topbar">
        <nav class="wb-crumbs topbar-title" aria-label="You are here"><span class="wb-crumb-root">Meridian</span><span class="wb-crumb-sep" aria-hidden="true">›</span><h1 id="page-title"></h1></nav>
        <button class="wb-search" data-action="open-palette" aria-label="Search or run a command">${ICON.search}<span>Search or run a command</span><kbd>Ctrl P</kbd></button>
        <button class="btn icon-btn ghost" data-action="toggle-dock" aria-pressed="false" aria-label="Chat panel" title="Chat panel (Ctrl+L)">${ICON.chat}</button>
        <a class="btn icon-btn ghost" href="#notifications" aria-label="Alerts" title="Alerts">${ICON.bell}<span class="dot-badge" id="bell-count" hidden></span></a>
        <a class="btn icon-btn ghost hide-lg" href="#settings" aria-label="Settings">${ICON.gear}</a>
      </header>
      <div class="demo-banner" id="demo-banner" hidden>
        <span>You’re looking at demo data. None of it comes from your accounts.</span>
        <button class="btn small" data-action="toggle-demo">Exit demo</button>
      </div>
      <div class="wb-body">
        <main class="content" id="content" tabindex="-1"></main>
        <aside class="wb-dock" id="dock" aria-label="Chat" hidden></aside>
      </div>
      <nav class="tabbar" aria-label="Main">${['dashboard', 'map', 'assistant', 'tasks', 'tools'].map(tab).join('')}</nav>
    </div>
  </div>
  <footer class="wb-status" id="wb-status" aria-label="Status">
    <div class="wb-status-left" id="wb-status-left"></div>
    <div class="wb-status-right"><span class="wb-si updated" id="updated"></span><a class="wb-si update-pill" id="update-pill" href="#settings" data-action="go-update" hidden></a><span class="wb-si" id="wb-version"></span></div>
  </footer>
  <div id="palette-root"></div>`;
}

// ── Tabs, explorer and status bar ────────────────────────────────────────
const tabKey = () => (S.page === 'tool' ? `tool-${S.toolId}` : S.page);
S.tabs = (() => {
  try {
    const t = JSON.parse(readStore('acc-tabs') ?? '[]');
    return Array.isArray(t) ? t.filter((k) => typeof k === 'string' && (PAGES[k] || /^tool-\d+$/.test(k))).slice(0, 10) : [];
  } catch {
    return [];
  }
})();
const saveTabs = () => writeStore('acc-tabs', JSON.stringify(S.tabs));

function tabLabel(key) {
  const m = key.match(/^tool-(\d+)$/);
  if (m) {
    const t = S.data?.tools.find((x) => x.id === Number(m[1]));
    return t ? { text: t.name, icon: logo(t, 'xs') } : null;
  }
  return PAGES[key] ? { text: PAGES[key].title, icon: ICON[PAGES[key].icon] } : null;
}

/** Open pages as tabs, like an editor: the current page is added, and tabs for removed tools disappear. */
function updateTabs() {
  const el = $('#wb-tabs');
  if (!el) return;
  const cur = tabKey();
  if (!S.tabs.includes(cur)) {
    S.tabs.push(cur);
    while (S.tabs.length > 10) S.tabs.splice(S.tabs.findIndex((k) => k !== cur), 1);
  }
  // Until the data arrives, tool tabs can't be named yet; keep them rather than dropping them.
  if (S.data) S.tabs = S.tabs.filter((k) => tabLabel(k) || k === cur);
  saveTabs();
  el.innerHTML = S.tabs.map((k) => {
    const l = tabLabel(k) ?? { text: currentTitle(), icon: ICON.grid };
    const on = k === cur;
    return `<div class="wb-tab ${on ? 'on' : ''}" role="presentation"><a role="tab" aria-selected="${on}" href="#${k}" title="${esc(l.text)}">${l.icon}<span>${esc(l.text)}</span></a>
      <button class="wb-tab-x" data-action="close-tab" data-key="${esc(k)}" aria-label="Close ${esc(l.text)}" title="Close">${ICON.close}</button></div>`;
  }).join('');
  el.querySelector('.wb-tab.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function closeTab(key) {
  const i = S.tabs.indexOf(key);
  if (i < 0) return;
  // Ctrl+Shift+T opens it again (the last 10 closed, this session only).
  (S.closedTabs ??= []).push(key);
  if (S.closedTabs.length > 10) S.closedTabs.shift();
  S.tabs.splice(i, 1);
  saveTabs();
  if (key === tabKey()) location.hash = `#${S.tabs[Math.min(i, S.tabs.length - 1)] ?? 'dashboard'}`;
  else updateTabs();
}

/** Opens the tab closed most recently, if its page still exists. */
function reopenTab() {
  while (S.closedTabs?.length) {
    const k = S.closedTabs.pop();
    if (tabLabel(k)) return void (location.hash = `#${k}`);
  }
}

/** Every keyboard shortcut, for the "?" panel. */
const SHORTCUTS = [
  ['Ctrl K or Ctrl P', 'Search or run a command'],
  ['/', 'Go to the search on Tasks or Projects, or to the command bar'],
  ['Ctrl L', 'Open or close the chat panel'],
  ['Ctrl Tab', 'Next tab'],
  ['Ctrl Shift Tab', 'Previous tab'],
  ['Alt 1 to 9', 'Go to tab 1 to 9'],
  ['Ctrl W', 'Close this tab'],
  ['Ctrl Shift T', 'Open the last closed tab again'],
  ['Esc', 'Close a panel or the palette'],
  ['?', 'Show these shortcuts'],
];
function openShortcuts() {
  const keys = (k) => k.split(' or ').map((alt) => alt.split(' ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')).join(' <span class="faint">or</span> ');
  openPanel('Keyboard shortcuts', `<dl class="shortcuts">${SHORTCUTS.map(([k, what]) => `<dt>${keys(k)}</dt><dd>${esc(what)}</dd>`).join('')}</dl>`, { center: true });
}

/** How a tool's recent syncs went: "19 of the last 20 worked · usually 1.4 s · last failed 1d ago". */
function syncRecordText(t) {
  const r = t.sync_record;
  const ms = r.typical_ms == null ? null : r.typical_ms < 1000 ? `${r.typical_ms} ms` : `${(r.typical_ms / 1000).toFixed(1)} s`;
  const what = t.kind === 'local' ? 'checks' : 'syncs';
  return [r.of > 1 ? `${r.ok} of the last ${r.of} ${what} worked` : r.ok ? `Its last ${what.slice(0, -1)} worked` : `Its last ${what.slice(0, -1)} failed`, ms && `usually ${ms}`, r.last_fail_at && r.ok ? `last failed ${rel(r.last_fail_at)}` : null].filter(Boolean).join(' · ');
}

/** The explorer's Running and Up next sections. */
function updateExplorer() {
  const d = S.data;
  const run = $('#nav-running');
  const next = $('#nav-next');
  if (!d || !run || !next) return;
  const running = d.tasks.filter((t) => t.status === 'running').sort((a, b) => (a.kind === 'session') - (b.kind === 'session')).slice(0, 6);
  run.innerHTML = running.length
    ? running.map((t) => `<button class="wb-item" data-action="open-task" data-id="${t.id}" title="${esc(`${t.name} · ${t.tool_name}`)}"><span class="nav-dot d-ok pulse"></span><span class="wb-item-name">${esc(t.name)}</span><span class="wb-item-meta">${t.progress != null && t.kind !== 'session' ? `${Math.round(t.progress)}%` : t.kind === 'session' ? 'live' : ''}</span></button>`).join('')
    : '<div class="wb-empty">Nothing running</div>';
  const autos = d.automations_paused ? [] : (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
  const reminders = d.tasks.filter((t) => t.remind_at).sort((a, b) => a.remind_at.localeCompare(b.remind_at)).slice(0, 3);
  const items = [
    ...reminders.map((t) => `<button class="wb-item" data-action="open-task" data-id="${t.id}" title="${esc(`Reminder: ${t.name} · ${when(t.remind_at)}`)}">${ICON.bell}<span class="wb-item-name">${esc(t.name)}</span><span class="wb-item-meta">${esc(rel(t.remind_at))}</span></button>`),
    ...d.upcoming.slice(0, 3).map((t) => `<button class="wb-item" data-action="open-task" data-id="${t.id}" title="${esc(t.name)}">${ICON.clock}<span class="wb-item-name">${esc(t.name)}</span><span class="wb-item-meta">${esc(t.status)}</span></button>`),
    ...autos.slice(0, 4).map((a) => `<a class="wb-item" href="#automations" title="${esc(`${a.name} · ${a.schedule_text}`)}">${ICON.repeat}<span class="wb-item-name">${esc(a.name)}</span><span class="wb-item-meta">${esc(rel(a.next_run_at))}</span></a>`),
  ];
  const paused = d.automations_paused && (d.automations ?? []).some((a) => a.enabled && a.next_run_at);
  next.innerHTML = items.length || paused ? `${items.join('')}${paused ? `<a class="wb-item" href="#automations" title="Nothing runs on a schedule until you resume them">${ICON.pause}<span class="wb-item-name">Automations paused</span></a>` : ''}` : '<div class="wb-empty">Nothing scheduled</div>';
  const setN = (id, n) => {
    const e = $(id);
    if (e) e.textContent = n ? String(n) : '';
  };
  setN('#sec-n-tools', d.tools.filter((t) => t.kind !== 'builtin').length);
  setN('#sec-n-running', running.length);
  setN('#sec-n-next', items.length);
}

/** The status bar: which AI answers, connections, live work, the next automation, and the app's version. */
function updateStatus() {
  const d = S.data;
  const left = $('#wb-status-left');
  if (!left) return;
  if (!d) {
    left.innerHTML = '';
    return;
  }
  const s = d.stats;
  const engine = d.engine_choice === 'auto' ? 'Automatic' : d.engine?.label ?? 'No AI';
  const next = (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at))[0];
  const cloud = syncStanding(d.cloud_sync);
  const cloudDot = { ok: 'd-ok', pending: 'd-info', retry: 'd-warn', warn: 'd-warn' };
  left.innerHTML = [
    d.demo ? '<button class="wb-si wb-si-demo" data-action="toggle-demo" title="Exit demo">Demo data</button>' : '',
    `<a class="wb-si" href="#settings" title="Which AI answers">${ICON.spark}<span>${esc(engine)}</span></a>`,
    `<a class="wb-si ${s.needs_attention ? 'warn' : ''}" href="#tools" title="Connected tools"><span class="nav-dot ${s.needs_attention ? 'd-warn' : 'd-ok'}"></span><span>${plural(s.connected, 'tool')}${s.needs_attention ? ` · ${s.needs_attention} need attention` : ''}</span></a>`,
    cloud ? `<button class="wb-si ${cloud.tone === 'warn' ? 'warn' : ''}" data-action="go-cloud-sync" title="Cloud sync">${cloud.tone === 'busy' ? '<span class="spin"></span>' : `<span class="nav-dot ${cloudDot[cloud.tone]}"></span>`}<span>${esc(cloud.text)}</span></button>` : '',
    `<a class="wb-si" href="#tasks" title="Running now">${ICON.play}<span>${s.running} running</span></a>`,
    next && d.automations_paused ? `<a class="wb-si hide-md" href="#automations" title="Nothing runs on a schedule until you resume them">${ICON.pause}<span>Automations paused</span></a>`
      : next ? `<a class="wb-si hide-md" href="#automations" title="${esc(next.name)}">${ICON.repeat}<span>${esc(next.name)} ${esc(rel(next.next_run_at))}</span></a>` : '',
  ].join('');
  const v = $('#wb-version');
  if (v) v.textContent = d.update?.current ? `v${d.update.current}` : '';
}

function navTools() {
  const el = $('#nav-tools');
  if (!el) return;
  const tools = (S.data?.tools ?? []).filter((t) => t.kind !== 'builtin');
  // AI apps already installed and signed in on this computer but not connected here: one click connects them.
  if (S.local === null && !S.demo && S.data) loadLocal().then(() => navTools());
  // Checked against the tools too, so an app connected some other way (the AI Tools page, a restore) isn't offered again.
  const connected = new Set(tools.map((t) => t.adapter));
  const found = (S.demo ? [] : S.local ?? []).filter((l) => l.installed && l.signed_in && !l.connected_id && !connected.has(l.id));
  const foundRows = found.map((l) => `<button class="nav-tool nav-found" type="button" data-action="connect-local" data-id="${esc(l.id)}" title="${esc(`${l.name} is installed and signed in on this computer. Connect it to use it here.`)}">
      ${engineById(l.id, l.name)}<span class="nav-tool-name">${esc(l.name)}</span><span class="nav-found-tag">Connect</span></button>`).join('');
  if (!tools.length) {
    el.innerHTML = `${foundRows}<button class="nav-empty" data-action="add-tool">Connect your first AI tool</button>`;
    return;
  }
  el.innerHTML = tools.map((t) => {
    const st = toolStatus(t);
    const busy = t.sessions_running || t.current_activity;
    const cur = S.page === 'tool' && S.toolId === t.id ? 'aria-current="page"' : '';
    // Entries tracked by hand from early versions sit next to their sign-in replacements under the same name.
    const manual = t.replaced_by ? ' · tracked by hand' : '';
    return `<a href="#tool-${t.id}" class="nav-tool ${S.flashTool === t.id ? 'flash' : ''}" ${cur} title="${esc(`${t.name}${manual} · ${st.label}`)}">
      ${logo(t, 'xs')}<span class="nav-tool-name">${esc(t.name)}${manual ? '<span class="nav-tool-sub">manual</span>' : ''}</span>
      <span class="nav-dot d-${st.dot} ${busy ? 'pulse' : ''}" aria-label="${esc(st.label)}"></span></a>`;
  }).join('') + foundRows;
}

function currentTitle() {
  if (S.page === 'tool') return S.data?.tools.find((t) => t.id === S.toolId)?.name ?? 'Tool';
  return PAGES[S.page].title;
}

function updateChrome() {
  // Before sign-in, or while the app starts, there's no app frame to update yet.
  if (!$('#page-title')) return;
  const d = S.data;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === S.page || (S.page === 'tool' && a.dataset.nav === 'tools' && a.closest('.tabbar'));
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  $('#page-title').textContent = currentTitle();
  // The window's title (and its taskbar button) says how many alerts are unread.
  document.title = `${d?.unread && !S.demo ? `(${d.unread}) ` : ''}${currentTitle()} · Meridian`;
  $('#demo-banner').hidden = !S.demo;
  $('#updated').textContent = S.loadError ? 'Couldn’t refresh' : d ? `Updated ${rel(d.generated_at)}` : '';
  const counts = d ? { tools: d.stats.needs_attention, tasks: d.stats.running, notifications: d.unread } : {};
  document.querySelectorAll('[data-count]').forEach((el) => {
    const n = counts[el.dataset.count];
    el.hidden = !n;
    el.textContent = n || '';
    el.classList.toggle('alert', el.dataset.count !== 'tasks');
  });
  const bell = $('#bell-count');
  bell.hidden = !d?.unread;
  bell.textContent = d?.unread || '';
  const up = $('#update-pill');
  if (up) {
    up.hidden = !d?.update?.available || d.demo;
    up.innerHTML = d?.update?.available ? `${ICON.download}<span>Update to ${esc(d.update.latest)}</span>` : '';
  }
  updateTabs();
  updateExplorer();
  updateStatus();
  navTools();
}

async function load({ force = false } = {}) {
  try {
    S.data = await api(S.demo ? '/api/demo' : '/api/state');
    S.loadError = null;
  } catch (err) {
    S.loadError = err.message;
    if (!S.user) return;
  }
  updateChrome();
  const typing = document.activeElement?.closest?.('#content') && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  // Settings and the chat keep their own state on screen, so background refreshes leave them alone.
  const keep = ['settings', 'assistant', 'privacy', 'map', 'security'].includes(S.page) && $('#content')?.dataset.page === S.page;
  if (keep && S.page === 'map') refreshMap();
  if (keep && S.page === 'settings') loadCloudSync(); // a background upload shows on the card
  if (force ? !(S.page === 'assistant' && keep && S.chat.streaming) : !(typing || keep)) renderPage();
  refreshOpenTask();
}

/** Refresh every 30 seconds, or every 10 while tasks are running so their ETAs stay current. */
function schedulePoll() {
  clearTimeout(S.timer);
  // After a failed refresh, try again sooner so the page recovers soon after the server is back.
  const ms = S.loadError ? 5_000 : S.data?.stats?.running ? 10_000 : 30_000;
  S.timer = setTimeout(async () => {
    if (!document.hidden && S.user) await load();
    if (S.user) schedulePoll();
  }, ms);
}

/** Where keyboard focus is inside `root`, as a selector (and which match it is) that finds the same control after a redraw. */
function focusSpot(root) {
  const a = document.activeElement;
  if (!a || a === document.body || !root.contains(a)) return null;
  const sel = a.id ? `#${CSS.escape(a.id)}` : ['data-action', 'data-id', 'data-value', 'data-reason', 'data-turn', 'data-filter', 'data-setting', 'data-tab', 'name', 'href']
    .filter((n) => a.hasAttribute(n)).map((n) => `[${n}="${CSS.escape(a.getAttribute(n))}"]`).join('');
  if (!sel) return null;
  const full = a.id ? sel : `${a.tagName.toLowerCase()}${sel}`;
  return { sel: full, i: [...root.querySelectorAll(full)].indexOf(a) };
}

function renderPage() {
  S.charts.forEach((c) => c.destroy());
  S.charts = [];
  S.mapInst?.destroy();
  S.mapInst = null;
  const el = $('#content');
  if (!el) return;
  if (!S.data) {
    delete el.dataset.page;
    el.innerHTML = S.loadError ? `<div class="page"><div class="callout err">${esc(S.loadError)}</div></div>` : '<div class="empty">Loading…</div>';
    return;
  }
  const key = S.page === 'tool' ? `tool-${S.toolId}` : S.page;
  // A short fade only when you move to another page, not when the same page refreshes.
  const entering = el.dataset.page !== key;
  // When the same page redraws (a refresh, new figures), keyboard focus stays on the control it was on.
  const spot = entering ? null : focusSpot(el);
  el.dataset.page = key;
  el.innerHTML = `<div class="page page-${S.page}${entering ? ' page-enter' : ''}">${S.loadError ? `<div class="callout err">Couldn’t refresh: ${esc(S.loadError)}</div>` : ''}${VIEWS[S.page]()}</div>`;
  AFTER[S.page]?.();
  if (spot && !el.contains(document.activeElement)) (el.querySelectorAll(spot.sel)[spot.i] ?? el.querySelector(spot.sel))?.focus({ preventScroll: true });
  const dock = $('#dock');
  if (dock && dock.hidden === dockShown()) renderDock();
}

// ── Shared fragments ─────────────────────────────────────────────────────
const statusIcon = (status) => `<div class="status-ico ${TASK_STATUS[status].pill}">${ICON[TASK_STATUS[status].icon]}</div>`;
const pill = (cls, label) => `<span class="pill ${cls}">${esc(label)}</span>`;
const barCls = (pct, warnAt) => (pct >= 100 ? 'err' : pct >= warnAt ? 'warn' : '');
const bar = (pct, cls = '', thin = false) => `<div class="bar ${cls} ${thin ? 'thin' : ''}"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;

function toolStatus(t) {
  const local = t.kind === 'local';
  return {
    ok: { label: local ? 'Signed in' : 'Synced', cls: 's-ok', dot: 'ok' },
    pending: { label: 'Checking…', cls: 's-info', dot: 'info' },
    signin: { label: 'Needs sign-in', cls: 's-warn', dot: 'warn' },
    missing: { label: 'Not installed', cls: 's-warn', dot: 'warn' },
    error: { label: local ? 'Problem' : 'Sync failed', cls: 's-err', dot: 'err' },
    tracked: { label: t.kind === 'builtin' ? 'Built in' : 'Tracked manually', cls: 's-queued', dot: 'idle' },
    disabled: { label: 'Off', cls: 's-queued', dot: 'off' },
  }[t.status] ?? { label: t.status, cls: 's-queued', dot: 'idle' };
}

function accountLine(t) {
  const a = t.account;
  if (t.kind !== 'local') return null;
  if (t.status === 'missing') return `${t.adapter_name} isn’t installed on this computer`;
  if (!a) return t.status === 'signin' ? `Not signed in to your ${t.account_kind ?? 'account'}` : null;
  const who = a.email || a.user ? `Signed in as ${a.email ?? a.user}` : `Signed in${a.method ? ` with ${a.method}` : ''}`;
  return `${who}${a.plan ? ` · ${cap1(a.plan)} plan` : ''}`;
}

function capShort(key, level) {
  if (key === 'limits' && level === 'manual') return 'Your budget';
  return CAP_SHORT[level] ?? level;
}

function taskWhen(t) {
  if (t.kind === 'session') return t.status === 'running' ? `Active ${rel(t.updated_at)}` : `Last active ${rel(t.updated_at)}`;
  if (t.status === 'running') return t.started_at ? `Started ${rel(t.started_at)}` : 'Running';
  if (t.status === 'scheduled' && t.scheduled_for && Date.parse(t.scheduled_for) < Date.now()) return `Was due ${when(t.scheduled_for)}, no update since`;
  if (t.status === 'scheduled') return t.scheduled_for ? `Scheduled ${when(t.scheduled_for)}` : 'Scheduled';
  if (t.status === 'queued') return `Queued ${rel(t.updated_at)}`;
  return t.finished_at ? `${TASK_STATUS[t.status].label} ${rel(t.finished_at)}` : TASK_STATUS[t.status].label;
}

/** A duration in words: "40 s", "8 min", "2 h 5 min". */
function dur(ms) {
  if (ms < 59_500) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
const ETA_BASIS = { reported: 'reported by the task', progress: 'estimated from its progress', history: 'based on earlier runs' };

/** What the ETA watcher knows about a running task, as one short line. */
function etaInfo(t) {
  if (t.status !== 'running') return null;
  if (t.kind === 'session') return { text: 'Interactive session', basis: 'no set end, so no finish estimate', cls: 'none' };
  if (t.stalled) return { text: `No progress for ${dur(Date.now() - Date.parse(t.updated_at))}`, basis: 'it may be stuck', cls: 'err' };
  if (t.overdue) return { text: `Past its expected finish of ${when(t.eta_at)}`, basis: ETA_BASIS[t.eta_source], cls: 'warn' };
  if (t.eta_at) {
    const left = Date.parse(t.eta_at) - Date.now();
    return { text: left < 60_000 ? 'Finishing now' : `About ${dur(left)} left`, basis: ETA_BASIS[t.eta_source], cls: 'info' };
  }
  if (t.longer_than_usual) return { text: 'Running longer than usual', basis: `earlier runs took about ${dur(t.typical_ms)}`, cls: 'warn' };
  return { text: 'No finish estimate yet', basis: 'it hasn’t reported progress or an ETA', cls: 'none' };
}
const etaLine = (t) => {
  const e = etaInfo(t);
  return e ? `<div class="eta ${e.cls}">${esc(e.text)}${e.basis ? `<span> · ${esc(e.basis)}</span>` : ''}</div>` : '';
};

/** A small, safe Markdown subset for the assistant's replies: escapes everything first, then adds formatting. */
function md(src) {
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  const out = [];
  let list = null;
  let code = null;
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const line of String(src ?? '').split('\n')) {
    if (code !== null) {
      if (/^```/.test(line)) {
        out.push(`<pre class="code">${esc(code.join('\n'))}</pre>`);
        code = null;
      } else code.push(line);
      continue;
    }
    if (/^```/.test(line)) {
      closeList();
      code = [];
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    const ul = line.match(/^\s*[-*•]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (h) {
      closeList();
      const lv = Math.min(6, h[1].length + 3);
      out.push(`<h${lv}>${inline(h[2])}</h${lv}>`);
    } else if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      if (list !== kind) {
        closeList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((ul ?? ol)[1])}</li>`);
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  if (code !== null) out.push(`<pre class="code">${esc(code.join('\n'))}</pre>`);
  closeList();
  return out.join('');
}

function taskRow(t, { compact = false } = {}) {
  const session = t.kind === 'session';
  const prog = t.status === 'running' && t.progress != null;
  const st = session ? SESSION_STATUS[t.status] ?? SESSION_STATUS.completed : TASK_STATUS[t.status];
  const badge = session ? '<span class="tag">Session</span>' : t.runner_label ? `<span class="tag accent">${esc(t.runner_label)}</span>${t.follows ? ' <span class="tag">Follow-up</span>' : ''}` : '';
  return `<button class="row" data-action="open-task" data-id="${t.id}">
    ${session ? `<div class="status-ico ${t.status === 'running' ? 's-running' : 's-queued'}">${ICON.terminal}</div>` : statusIcon(t.status)}
    <div class="row-main">
      <div class="row-title">${t.pinned ? `<span class="row-pin" role="img" aria-label="Pinned" title="Pinned">${ICON.pin}</span>` : ''}${esc(t.name)} ${badge}${ratedMark(t.rated)}${compact ? '' : (t.tags ?? []).map((g) => ` <span class="tag-chip sm">${esc(g)}</span>`).join('')}</div>
      <div class="row-sub">${esc(t.tool_name)} · ${esc(taskWhen(t))}${t.step && (t.status === 'running' || t.status === 'queued') ? ` · ${esc(t.step)}` : ''}${t.changes?.files ? ` · ${plural(t.changes.files, 'file')} changed${t.changes.put_back ? (t.changes.put_back >= t.changes.files ? ', all put back' : `, ${t.changes.put_back} put back`) : ''}` : ''}</div>
      ${prog ? `<div class="row-progress"><div>${bar(t.progress, t.stalled ? 'err' : 'info', true)}</div><span class="num">${Math.round(t.progress)}%</span></div>` : ''}
      ${compact && session ? '' : etaLine(t)}
      ${t.note && !compact ? `<div class="row-sub row-note">${ICON.note}<span class="ellipsis">${esc(t.note.split('\n')[0])}</span></div>` : ''}
      ${t.status === 'failed' && t.error && !compact ? `<div class="row-sub err-text">${esc(t.error)}</div>` : ''}
      ${!compact && S.page === 'tasks' && S.taskFilter === 'notgood' && t.rated?.down ? `<div class="row-sub row-why">${ICON.thumb}${t.rated.why?.length ? esc(t.rated.why.map((x) => RATE_REASONS[x] ?? x).join(' · ')) : 'No reason given'}</div>` : ''}
    </div>
    ${compact ? '' : pill(st.pill, st.label)}
  </button>`;
}

/** How you rated a task, in its row: a thumb, green for Good, red for Not good, both when its parts differ. */
function ratedMark(r) {
  if (!r || !(r.up || r.down)) return '';
  const kind = r.up && r.down ? 'mixed' : r.up ? 'good' : 'poor';
  const why = r.why?.length ? `: ${r.why.map((x) => RATE_REASONS[x] ?? x).join(', ')}` : '';
  const label = (kind === 'mixed' ? `You rated parts of it Good (${r.up}) and Not good (${r.down})` : kind === 'good' ? 'You rated it Good' : 'You rated it Not good') + why;
  return ` <span class="row-rated ${kind}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${ICON.thumb}</span>`;
}

function emptyBlock(title, text, action = '') {
  return `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}${action ? `<div class="empty-action">${action}</div>` : ''}</div>`;
}

/** A tiny trend line for a stat tile. Missing days are gaps, never zeros. */
function sparkline(values) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 4) return ''; // too few days to show a trend
  const max = Math.max(...pts.map(([, v]) => v), 1);
  const w = 100;
  const h = 28;
  const x = (i) => (i / (values.length - 1)) * w;
  const y = (v) => h - 2 - (v / max) * (h - 4);
  const d = pts.map(([i, v], k) => `${k && pts[k - 1][0] === i - 1 ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}

function tile(label, value, sub, { cls = '', na = 'Not reported', icon = null, trend = null } = {}) {
  return `<div class="tile ${cls}"><div class="tile-top"><span class="tile-label">${esc(label)}</span>${icon ? `<span class="tile-ico">${ICON[icon]}</span>` : ''}</div>
    ${value == null ? `<div class="tile-value na">${esc(na)}</div>` : `<div class="tile-value">${esc(value)}</div>`}
    <div class="tile-sub">${esc(sub)}</div>${trend && value != null ? sparkline(trend) : ''}</div>`;
}

const dailyTotal = (d, key, n = 14) => d.usage.days.slice(-n).map((_, i) => sumOrNull(d.usage.series.map((s) => s[key][s[key].length - n + i])));

function limitMeters(t) {
  const L = t.limits;
  if (!L) return '';
  const win = (w, fallback) => {
    if (!w) return '';
    const name = w.window_minutes ? (w.window_minutes >= 1440 ? `${Math.round(w.window_minutes / 1440)}-day limit` : `${Math.round(w.window_minutes / 60)}-hour limit`) : fallback;
    return `<div class="meter"><div class="meter-top"><span>${esc(name)}</span><b>${esc(fmtPct(w.used_percent))} used</b></div>${bar(w.used_percent, barCls(w.used_percent, 75))}
      ${w.resets_at ? `<div class="meter-sub">Resets ${esc(Date.parse(w.resets_at) > Date.now() ? rel(w.resets_at) : 'soon')}</div>` : ''}</div>`;
  };
  return `${win(L.primary, 'Short-term limit')}${win(L.secondary, 'Longer-term limit')}
    <p class="fine">${L.plan ? `${esc(cap1(L.plan))} plan · ` : ''}As of ${esc(rel(L.observed_at) ?? 'the last session')}, from ${esc(t.adapter_name)}’s own logs.</p>`;
}

// ── Assistant: overview command bar and chat ─────────────────────────────
function suggestions(d) {
  const out = ['What needs my attention right now?'];
  if (d.tasks.some((t) => t.status === 'running' && t.kind !== 'session')) out.push('When will my running tasks finish?');
  const failed = d.tasks.find((t) => t.status === 'failed');
  if (failed) out.push(`Why did “${failed.name}” fail, and what should I do?`);
  if (d.tools.some((t) => t.kind === 'local' && t.tokens_today)) out.push('How much have I used my AI apps today?');
  out.push('How is my spending this month compared to my budgets?');
  out.push('Draft a short report of this month’s AI usage');
  return out.slice(0, 4);
}

function connectPrompt(d) {
  const local = S.local;
  // Connected but not ready yet (not signed in, not installed): point to its page to finish.
  const pending = d.engines.filter((e) => e.kind === 'cli' && e.integration_id && !e.ready);
  const found = (local ?? []).filter((l) => l.installed && !l.connected_id);
  const buttons = [
    ...pending.map((e) => `<a class="btn primary" href="#tool-${e.integration_id}">${engineLogo(e, 'xs')}Finish setting up ${esc(e.label)}</a>`),
    ...found.map((l) => `<button class="btn" data-action="connect-local" data-id="${esc(l.id)}">${logo({ vendor: l.vendor, name: l.name, adapter: l.id }, 'xs')}Connect ${esc(l.name)}</button>`),
  ];
  if (!buttons.length) buttons.push('<button class="btn" data-action="add-tool">Connect an AI app</button>');
  const why = pending.length ? ` ${pending.map((e) => e.reason).join(' ')}` : '';
  return `<div class="hero-connect">
    <p>Sign in to Claude Code, Codex, Gemini CLI, GitHub Copilot or Cursor with your own account to ask questions and run tasks from here. No API key needed.${esc(why)}</p>
    <div class="form-actions">${buttons.join('')}<a class="btn ghost" href="#settings">Use an API key instead</a></div></div>`;
}

function hero(d) {
  const e = d.engine;
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const ask = d.demo
    ? `<p class="hero-note">The assistant works with your real data. Exit demo to ask it something.</p>${d.team?.lineup ? `<div class="lineup-label">AI team lineup</div>${lineupStrip(d.team.lineup)}` : ''}`
    : !e
      ? connectPrompt(d)
      : heroCommand(d);
  return `<section class="hero a-hero">
    <div class="hero-top"><div><div class="eyebrow">${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</div>
      <h2>${esc(greet)}, ${esc(S.user.username)}</h2></div></div>
    ${ask}
    ${rateNudge(d)}
  </section>`;
}

/**
 * Finished work from the last two weeks you haven't rated, as one quiet line on Overview. Not in the demo, and not
 * once you've turned off "Ask me to rate recent work".
 */
function rateNudge(d) {
  if (d.demo || d.settings?.ratings_ask === false) return '';
  const since = Date.now() - 14 * 86_400_000;
  const n = d.tasks.filter((t) => t.to_rate && Date.parse(t.finished_at ?? t.updated_at) >= since).length;
  if (!n) return '';
  return `<div class="hero-rate">${ICON.thumb}<span class="grow">${n === 1 ? 'A finished task from the last two weeks is' : `${n} finished tasks from the last two weeks are`} waiting for your rating.</span>
    <button class="btn small" data-action="open-torate">Rate ${n === 1 ? 'it' : 'them'}</button><button class="btn small ghost" data-action="ratings-ask-off">Don’t ask me</button></div>`;
}

/** Tasks on the To rate filter, with focus on the filter. */
function openToRate() {
  openTaskFilter('torate');
}

/** Tasks on one of its filters, with focus on that filter's chip. */
function openTaskFilter(f) {
  setTaskFilter(f);
  const focusFilter = () => $(`[data-action="task-filter"][data-filter="${S.taskFilter}"]`)?.focus();
  if (location.hash === '#tasks') {
    renderPage();
    focusFilter();
  } else {
    // After the page's own hashchange handler has drawn Tasks.
    window.addEventListener('hashchange', focusFilter, { once: true });
    location.hash = '#tasks';
  }
}

const TEAM_ORDER = [['planner', 'Plan'], ['builder', 'Build'], ['reviewer', 'Review'], ['debugger', 'Debug']];

/** Who does each part of an AI team task, as a row of steps. */
function lineupStrip(l) {
  if (!l) return '<p class="fine">Connect an AI to use the team.</p>';
  return `<div class="lineup">${TEAM_ORDER.map(([r, label], i) => `${i ? '<span class="lineup-arrow" aria-hidden="true">→</span>' : ''}<span class="lineup-step">${engineById(l[r].id, l[r].label)}<span><b>${label}</b> ${esc(l[r].label)}</span></span>`).join('')}</div>`;
}

/** The overview's command bar: ask the assistant, or hand the goal to the AI team. */
function heroCommand(d) {
  const e = d.engine;
  const team = S.heroMode === 'team';
  const all = S.heroMode === 'compare';
  const ready = d.engines.filter((x) => x.ready);
  const smart = d.engine_choice === 'auto' && ready.length > 1;
  const toggle = `<div class="mode-switch" role="group" aria-label="How to run it">
    <button type="button" class="mode-btn" data-action="hero-mode" data-mode="ask" aria-pressed="${!team && !all}">${ICON.chat}${smart ? 'Ask' : `Ask ${esc(e.label)}`}</button>
    <button type="button" class="mode-btn" data-action="hero-mode" data-mode="team" aria-pressed="${team}">${ICON.team}AI team</button>
    <button type="button" class="mode-btn" data-action="hero-mode" data-mode="compare" aria-pressed="${all}">${ICON.grid}Ask all</button></div>`;
  if (all) {
    return `${toggle}<form class="command" data-form="team-quick" data-mode="compare">
        <span class="command-engine team-mark">${ICON.grid}</span>
        <input class="command-input" name="goal" placeholder="Ask every connected AI the same thing…" autocomplete="off" maxlength="4000" aria-label="Question for every AI">
        <button class="btn primary" type="submit">${ICON.send}<span class="hide-sm">Ask all</span></button>
      </form>
      <div class="lineup">${ready.map((x) => `<span class="lineup-step">${engineLogo(x, 'xs')}<span>${esc(x.label)}</span></span>`).join('')}<span class="lineup-arrow" aria-hidden="true">→</span><span class="lineup-step">${d.team?.lineup ? engineById(d.team.lineup.builder.id, d.team.lineup.builder.label) : ''}<span><b>Combine</b> ${esc(d.team?.lineup?.builder.label ?? '')}</span></span></div>
      <p class="hero-foot">${ready.length > 1 ? `Sends your question to all ${ready.length} AIs, each under your account with its company. Each answers on its own, then the answers are combined into one; you can read every answer on the task.` : 'Connect more AIs to compare their answers. With one, you get its answer.'}</p>`;
  }
  if (!team) {
    return `${toggle}<form class="command" data-form="ask">
        <span class="command-engine" id="route-logo" title="${esc(smart ? 'Automatic: the best AI for each request' : `${e.label}, ${e.via}`)}">${smart ? `<span class="logo sm hue-brand">${ICON.spark}</span>` : engineLogo(e, 'sm')}</span>
        <input class="command-input" name="text" data-route="ask" placeholder="${smart ? 'Ask anything, or hand it work. The best AI for it answers…' : `Ask ${esc(e.label)} about your tools, or tell it what to do…`}" autocomplete="off" maxlength="8000" aria-label="Ask the assistant">
        <button class="btn primary" type="submit">${ICON.send}<span class="hide-sm">Ask</span></button>
      </form>
      <div class="route-hint" id="route-hint" aria-live="polite"></div>
      <div class="chips">${suggestions(d).map((p) => `<button class="chip" data-action="ask" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>
      <p class="hero-foot">${smart ? `<b>Automatic</b>: each request goes to whichever of your ${ready.length} AIs suits it best, using your plans before any API key` : `Runs through <b>${esc(e.label)}</b> with ${esc(e.via)}`} · <a href="#assistant">Open chat</a> · <a href="#settings">Change</a></p>`;
  }
  return `${toggle}<form class="command" data-form="team-quick">
      <span class="command-engine team-mark">${ICON.team}</span>
      <input class="command-input" name="goal" data-route="team" placeholder="Describe what the team should make…" autocomplete="off" maxlength="4000" aria-label="Goal for the AI team">
      <button class="btn primary" type="submit">${ICON.play}<span class="hide-sm">Start</span></button>
    </form>
    <div id="team-lineup">${lineupStrip(d.team?.lineup)}</div>
    <div class="route-hint" id="route-hint" aria-live="polite"></div>
    <p class="hero-foot">Each AI does the part it’s best at, in the background. Follow it on the Tasks page. <button class="link" type="button" data-action="team-folder">${ICON.folder}Work on files in a folder</button> · <a href="#settings">Change who does what</a></p>`;
}

let routeTimer = 0;
let routeSeq = 0;
/** As you type in the command bar, shows where the request would go. No AI is asked, so it costs nothing. */
function previewRoute(input) {
  clearTimeout(routeTimer);
  const text = input.value.trim();
  const mode = input.dataset.route;
  const hint = $('#route-hint');
  if (!hint) return;
  if (text.length < 4) {
    hint.innerHTML = '';
    return;
  }
  routeTimer = setTimeout(async () => {
    const seq = ++routeSeq;
    const r = await api('/api/route', { method: 'POST', body: { text, mode } }).catch(() => null);
    if (seq !== routeSeq || !r || !$('#route-hint')) return;
    if (mode === 'team') {
      if (r.lineup) $('#team-lineup').innerHTML = lineupStrip(r.lineup);
      $('#route-hint').innerHTML = `<span class="route-kind">${esc(r.label)}</span><span class="faint">Roles picked for this kind of task</span>`;
    } else if (r.fixed) {
      $('#route-hint').innerHTML = `<span class="route-kind">${esc(r.label)}</span>`;
    } else {
      const why = r.why.replace(/^[^:]+:\s*/, '');
      $('#route-hint').innerHTML = `<span class="route-kind">${esc(r.label)}</span>${engineById(r.engine.id, r.engine.label)}<span class="route-why">${esc(why)}</span>`;
      const logoBox = $('#route-logo');
      if (logoBox) logoBox.innerHTML = engineLogo({ id: r.engine.id, label: r.engine.label, vendor: r.engine.vendor }, 'sm');
    }
  }, 280);
}

function routeNote(r) {
  return `<div class="route-note" title="${esc(r.why ?? '')}">${engineById(r.engine, r.engine_label)}<span>Automatic: ${esc(r.category_label ?? 'this request')} → <b>${esc(r.engine_label)}</b>${r.from ? ` <span class="faint">(switched from ${esc(r.from)})</span>` : ''}${r.handoff ? ` <span class="faint">· ${esc(r.handoff)}</span>` : ''}</span></div>`;
}

/**
 * Good / Not good on a chat reply: small thumbs beside Copy, on the last reply to each of your messages. They count
 * for the AI that wrote it and the kind of request it was, so Automatic leans toward the AIs whose replies you like.
 */
function replyRate(turn, r, label) {
  const v = r?.value ?? 0;
  const from = label ? ` from ${label}` : '';
  const why = v === -1 && r?.reason ? `: ${RATE_REASONS[r.reason] ?? r.reason}` : '';
  const btn = (value, name, now) => `<button type="button" class="bubble-rate${value < 0 ? ' down' : ''}" data-action="rate-reply" data-turn="${turn}" data-value="${value}"
    aria-pressed="${v === value}" aria-label="${esc(name)}" title="${esc(v === value ? `${now}. Press again to clear it.` : name)}">${ICON.thumb}</button>`;
  return btn(1, `Good reply${from}`, 'You rated this reply good') + btn(-1, `Not good reply${from}`, `You rated this reply not good${why}`);
}

function chatItem(it, i) {
  if (it.role === 'user') return `<div class="msg user"><div class="bubble">${esc(it.text)}</div></div>${it.route ? routeNote(it.route) : ''}`;
  if (it.role === 'assistant') {
    // The AI that wrote this reply: on Automatic, different requests in one conversation can go to different AIs.
    const tid = it.engine ?? S.chat.thread?.route?.engine ?? S.chat.thread?.engine;
    const e = (tid && S.data?.engines.find((x) => x.id === tid)) || S.data?.engine;
    const idle = it.text && !S.chat.streaming;
    const copy = idle ? `<button class="bubble-copy" data-action="copy-reply" data-index="${i}" aria-label="Copy this reply" title="Copy">${ICON.check}<span>Copy</span></button>` : '';
    const rating = it.turn != null ? S.chat.thread?.ratings?.[it.turn] : null;
    const rate = idle && it.turn != null && !S.data?.demo ? replyRate(it.turn, rating, e?.label) : '';
    // After Not good: why, if you want to say (the chips stay until your next message).
    const why = rate && rating?.value === -1 && S.chat.why === it.turn
      ? `<div class="reply-why">${reasonChips(rating.reason, `data-action="reply-reason" data-turn="${it.turn}"`)}</div>` : '';
    const tools = copy || rate ? `<div class="bubble-tools${rating?.value ? ' rated' : ''}">${rate}${copy}</div>` : '';
    return `<div class="msg ai">${e ? engineLogo(e, 'xs') : `<span class="logo xs hue-brand">${ICON.spark}</span>`}<div class="bubble md">${it.text ? md(it.text) : '<span class="typing"><i></i><i></i><i></i></span>'}</div>${tools}</div>${why}`;
  }
  if (it.role === 'action') {
    const icon = it.pending ? '<span class="spin"></span>' : it.ok ? ICON.check : ICON.x;
    return `<div class="act ${it.pending ? '' : it.ok ? 'ok' : 'err'}">${icon}<span>${esc(it.label)}${it.error ? ` · ${esc(it.error)}` : ''}</span></div>`;
  }
  return `<div class="chat-note ${it.role === 'error' ? 'err' : ''}">${esc(it.text)}</div>`;
}

function renderMsgs() {
  const el = $('#msgs');
  if (!el) return;
  const c = S.chat;
  const items = c.thread?.items ?? [];
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  const e = S.data.engine;
  // Conversations from before per-message routing have one route for the whole thread; show it at the top.
  const r = c.thread?.route;
  const top = r && !items.some((it) => it.route) ? routeNote(r) : '';
  el.innerHTML = items.length
    ? top + items.map(chatItem).join('')
    : `<div class="chat-empty">${e ? engineLogo(e, 'lg') : ''}<h3>What can I do for you?</h3>
        <p>I can read your tools, tasks, spending and alerts, change budgets, sync tools, and run tasks in the background that show up on the Tasks page with live progress.</p>
        <div class="chips">${suggestions(S.data).map((p) => `<button class="chip" data-action="ask-here" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div></div>`;
  if (nearBottom || c.streaming) el.scrollTop = el.scrollHeight;
  const form = $('#chat-form');
  if (form) {
    form.querySelector('[data-role="send"]').hidden = c.streaming;
    form.querySelector('[data-role="stop"]').hidden = !c.streaming;
  }
}

let msgFrame = 0;
const renderMsgsSoon = () => {
  if (!msgFrame) msgFrame = requestAnimationFrame(() => {
    msgFrame = 0;
    renderMsgs();
  });
};

async function loadThreads() {
  S.chat.threads = await api('/api/assistant/threads');
  S.chat.loaded = true;
}

async function openThread(id) {
  S.chat.thread = await api(`/api/assistant/threads/${id}`);
  S.chat.why = null;
  if (chatOnScreen()) renderChat();
}

/** Sends a message and reads the reply as it streams in. */
async function sendChat(text) {
  const c = S.chat;
  text = text.trim();
  if (!text || c.streaming) return;
  if (!c.thread) {
    c.thread = await api('/api/assistant/threads', { method: 'POST' });
    c.threads.unshift({ id: c.thread.id, title: 'New conversation', updated_at: c.thread.updated_at });
  }
  const thread = c.thread;
  thread.items.push({ role: 'user', text });
  c.streaming = true;
  c.draft = '';
  c.why = null; // a reply's 'Why?' chips close when you send the next message
  let current = null; // the assistant bubble being written
  let turnEngine = null; // the AI this request went to, once the server says
  const assistantBubble = () => {
    if (!current) {
      current = { role: 'assistant', text: '', engine: turnEngine };
      thread.items.push(current);
    }
    return current;
  };
  assistantBubble();
  renderMsgs();
  const finishPending = () => thread.items.forEach((it) => {
    if (it.pending) {
      it.pending = false;
      it.ok = true;
    }
  });
  const dropEmpty = () => {
    if (current && !current.text) thread.items.splice(thread.items.indexOf(current), 1);
    current = null;
  };

  try {
    const res = await fetch(`/api/assistant/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: { 'x-acc-request': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.error || `Request failed (${res.status}).`), { unsent: text });
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'route') {
          thread.route = ev;
          turnEngine = ev.engine;
          const asked = [...thread.items].reverse().find((x) => x.role === 'user');
          if (asked) asked.route = ev;
          if (current) current.engine = ev.engine;
        } else if (ev.type === 'text') {
          finishPending();
          assistantBubble().text += ev.delta;
        } else if (ev.type === 'searching') {
          dropEmpty();
          thread.items.push({ role: 'action', label: 'Searching the web', pending: true });
        } else if (ev.type === 'tool') {
          dropEmpty();
          thread.items.push({ role: 'action', label: ev.label, pending: true });
        } else if (ev.type === 'tool_done') {
          const it = [...thread.items].reverse().find((x) => x.role === 'action' && x.pending);
          if (it) Object.assign(it, { pending: false, ok: ev.ok, label: ev.label, error: ev.error });
        } else if (ev.type === 'turn') {
          if (current?.text) current = null;
          assistantBubble();
        } else if (ev.type === 'notice' || ev.type === 'error') {
          dropEmpty();
          thread.items.push({ role: ev.type === 'error' ? 'error' : 'notice', text: ev.type === 'error' ? ev.message : ev.text, handoff: Boolean(ev.handoff) });
          if (ev.unsent) c.draft = ev.unsent;
        } else if (ev.type === 'done') {
          if (S.chat.thread?.id === ev.thread.id) {
            const notes = thread.items.filter((x) => (x.role === 'error' || x.role === 'notice') && !x.handoff);
            S.chat.thread = { ...ev.thread, items: [...ev.thread.items, ...notes] };
          }
          const entry = c.threads.find((x) => x.id === ev.thread.id);
          if (entry) entry.title = ev.thread.title;
        }
        renderMsgsSoon();
      }
    }
  } catch (err) {
    dropEmpty();
    thread.items.push({ role: 'error', text: err.message });
    c.draft = err.unsent ?? text;
  } finally {
    c.streaming = false;
    finishPending();
    if (chatOnScreen()) {
      renderChat();
      $('#chat-input')?.focus();
    }
    load({ force: true }); // the assistant may have changed budgets or started tasks
  }
}

/** Opens the chat in a new conversation and sends a prompt, from the overview, a tool page or a task. */
function askAssistant(prompt) {
  S.chat.thread = null;
  S.chat.pending = prompt;
  if (S.page === 'assistant') renderPage();
  else if (dockShown()) renderDock();
  else location.hash = '#assistant';
}

async function useEngine(id, { quiet = false } = {}) {
  if (S.data.settings.assistant_engine === id) return;
  await api('/api/settings', { method: 'PUT', body: { assistant_engine: id } });
  await load({ force: true });
  if (!quiet) toast(id === 'auto' ? 'The assistant picks an AI automatically' : `The assistant now uses ${S.data.engines.find((e) => e.id === id)?.label ?? id}`);
}

/** `answering`: on Automatic, the AI answering the open conversation, named beside "Automatic". */
function engineOptions(d, answering = null) {
  return `<option value="auto" ${d.engine_choice === 'auto' ? 'selected' : ''}>Automatic${answering ? ` (${esc(answering.label)})` : ''}</option>
    ${d.engines.map((e) => `<option value="${e.id}" ${d.engine_choice === e.id ? 'selected' : ''} ${e.ready ? '' : 'disabled'}>${esc(e.label)} · ${esc(e.ready ? e.via : e.reason)}</option>`).join('')}`;
}

// ── Views ────────────────────────────────────────────────────────────────
const VIEWS = {
  dashboard() {
    const d = S.data;
    const s = d.stats;
    const tools = d.tools.filter((t) => t.kind !== 'builtin');
    if (!d.demo && !tools.length) return welcome();
    const warnAt = d.settings.usage_warn_pct;
    const ceilPct = s.ceiling_usd && s.cost_mtd != null ? (s.cost_mtd / s.ceiling_usd) * 100 : null;
    const running = d.tasks.filter((t) => t.status === 'running');
    const budgeted = d.tools.filter((t) => t.enabled && t.budget_usd);
    const limited = d.tools.filter((t) => t.enabled && t.limits);
    const sm = d.summary;
    const smSource = !sm ? '' : sm.source === 'ai' ? `AI-generated by ${sm.by ?? 'the assistant'} from your data` : sm.source === 'demo' ? 'Sample summary' : 'Generated from your data';
    const work = running.filter((t) => t.kind !== 'session');
    const stalled = work.filter((t) => t.stalled).length;
    const nextEta = work.map((t) => t.eta_at && !t.overdue && Date.parse(t.eta_at)).filter(Boolean).sort((a, b) => a - b)[0];
    const runningSub = stalled ? `${stalled} may be stuck` : nextEta ? `Next one done ${rel(new Date(nextEta).toISOString())}` : s.sessions_running ? `${plural(s.sessions_running, 'live session')} · ${s.queued} queued` : `${s.queued} queued · ${s.scheduled} scheduled`;

    return `<div class="dash">
      ${hero(d)}
      <div class="tiles a-tiles">
        ${tile('Running now', s.running, runningSub, { cls: stalled ? 'warn' : s.running ? 'info' : '', icon: 'play' })}
        ${tile('Tokens today', fmtNum(s.tokens_today), 'From tools that report tokens', { icon: 'bolt', trend: dailyTotal(d, 'tokens') })}
        ${tile('Spend this month', fmtUsd(s.cost_mtd), ceilPct != null ? `${Math.round(ceilPct)}% of ${fmtUsd(s.ceiling_usd)} ceiling` : reportingCost(s.tools_reporting_cost), { cls: ceilPct == null ? '' : barCls(ceilPct, warnAt), trend: dailyTotal(d, 'cost'), na: 'No cost data' })}
        ${tile('Completed today', s.completed_today, 'Tasks your tools reported', { icon: 'check' })}
        ${tile('Failed today', s.failed_today, s.failed_today ? 'Open Tasks to see why' : 'Nothing has failed', { cls: s.failed_today ? 'err' : '', icon: 'x' })}
        ${tile('Tools connected', s.connected, s.needs_attention ? `${s.needs_attention} need attention` : `${s.active} active now`, { cls: s.needs_attention ? 'warn' : '', icon: 'tools' })}
      </div>

      <section class="card a-running">
        <div class="card-head"><h3>Running now</h3><a class="aside" href="#tasks">All tasks ${ICON.chevron}</a></div>
        ${running.length ? `<div class="rows">${running.slice(0, 6).map((t) => taskRow(t, { compact: true })).join('')}</div>` : emptyBlock('Nothing is running', 'Tasks and live sessions show up here as they happen.')}
      </section>

      <section class="card summary a-summary">
        <div class="card-head">${ICON.spark}<h3>Daily summary</h3></div>
        <p>${esc(sm?.text ?? 'No summary yet. It is generated after the first sync, or you can generate one now.')}</p>
        <div class="meta">
          ${sm ? `<span>${esc(smSource)} · ${esc(rel(sm.generated_at))}</span>` : ''}
          ${sm?.error ? `<span class="warn-text">${esc(sm.error)}</span>` : ''}
          ${!d.demo ? '<button class="btn small ghost" data-action="refresh-summary">Regenerate</button>' : ''}
        </div>
      </section>

      <section class="card a-tools">
        <div class="card-head"><h3>Your AI tools</h3><a class="aside" href="#map">${ICON.map} Map</a><button class="aside link aside-next" data-action="add-tool">${ICON.plus} Connect</button></div>
        <div class="rows">${tools.map((t) => {
          const st = toolStatus(t);
          const sub = t.current_activity ? `Running: ${t.current_activity}` : accountLine(t) ?? KIND_LABEL[t.kind];
          const fig = t.tokens_today != null ? `${fmtNum(t.tokens_today)} today` : t.cost_mtd != null ? `${fmtUsd(t.cost_mtd)} this month` : '';
          return `<a class="row tool-row" href="#tool-${t.id}">${logo(t, 'sm')}<div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(sub)}</div></div>
            <div class="row-end"><span class="num">${esc(fig)}</span>${pill(st.cls, st.label)}</div></a>`;
        }).join('')}</div>
      </section>

      <section class="card a-upcoming">
        <div class="card-head"><h3>Up next</h3><a class="aside" href="#automations">Automations ${ICON.chevron}</a></div>
        ${upNext(d)}
      </section>

      <section class="card a-limits">
        <div class="card-head"><h3>Budgets and limits</h3><a class="aside" href="#usage">Usage ${ICON.chevron}</a></div>
        ${s.ceiling_usd ? `<div class="meter"><div class="meter-top"><span>All tools this month</span><b>${or(fmtUsd(s.cost_mtd), 'No cost data')} / ${esc(fmtUsd(s.ceiling_usd))}</b></div>${bar(ceilPct ?? 0, barCls(ceilPct ?? 0, warnAt))}</div>` : ''}
        ${budgeted.map((t) => `<div class="meter"><div class="meter-top"><span>${esc(t.name)}</span><b>${t.budget_pct == null ? '<span class="faint">No cost data</span>' : `${esc(fmtUsd(t.cost_mtd))} / ${esc(fmtUsd(t.budget_usd))}`}</b></div>${bar(t.budget_pct ?? 0, barCls(t.budget_pct ?? 0, warnAt))}</div>`).join('')}
        ${limited.map((t) => `<div class="limit-group"><div class="limit-name">${logo(t, 'xs')}${esc(t.name)} plan limits</div>${limitMeters(t)}</div>`).join('')}
        ${!budgeted.length && !s.ceiling_usd && !limited.length ? emptyBlock('No budgets set', 'Set a monthly budget on a tool, or a ceiling in Settings, to track limits here.') : ''}
        <p class="fine">Claude.ai and ChatGPT plan limits aren’t available through their APIs. Codex’s limits appear here when Codex reports them in its logs.</p>
      </section>

      <section class="card a-activity">
        <div class="card-head"><h3>Recent activity</h3></div>
        ${d.feed.length ? `<div class="rows">${d.feed.slice(0, 8).map((e) => {
          const sev = e.kind.includes('failed') ? 'err' : e.kind === 'connection' && /fail|no longer|not found/.test(e.message) ? 'err' : e.kind.includes('completed') || /ready|reconnected/.test(e.message) ? 'ok' : 'info';
          return `<div class="row"><div class="status-ico s-${sev}">${ICON[SEVERITY_ICON[sev]]}</div><div class="row-main"><div class="row-sub strong">${esc(e.message)}</div></div><div class="row-time">${esc(rel(e.created_at))}</div></div>`;
        }).join('')}</div>` : emptyBlock('No activity yet', 'Syncs, task updates and connection changes are listed here.')}
      </section>
    </div>`;
  },

  assistant() {
    const d = S.data;
    if (d.demo) return `<div class="card">${emptyBlock('The assistant works with your real data', 'Exit demo to chat about your tools and tasks.', '<button class="btn" data-action="toggle-demo">Exit demo</button>')}</div>`;
    if (!d.engine) return assistantSetup(d);
    return `<div class="chat-page">${chatBody(d)}</div>`;
  },

  tools() {
    const d = S.data;
    const warnAt = d.settings.usage_warn_pct;
    const card = (t) => {
      const st = toolStatus(t);
      const activity = t.last_error
        ? `<span class="dotx err"></span><span class="err-text">${esc(t.last_error)}</span>`
        : t.current_activity
          ? `<span class="dotx on"></span><span>Running: ${esc(t.current_activity)}</span>`
          : `<span class="dotx"></span><span>${esc(accountLine(t) ?? (t.active ? 'Recently active' : 'Idle'))}</span>`;
      const last = t.last_activity_at ? `Active ${rel(t.last_activity_at)}` : t.last_usage_day ? `Last usage ${shortDay(t.last_usage_day)}` : 'No activity yet';
      return `<a class="card tool" href="#tool-${t.id}">
        <div class="tool-head">${logo(t)}
          <div class="min0" title="${esc(`${t.name} · ${KIND_LABEL[t.kind] ?? t.adapter_name} · ${t.vendor}`)}"><div class="tool-name">${esc(t.name)}</div><div class="tool-kind">${esc(KIND_LABEL[t.kind] ?? t.adapter_name)} · ${esc(t.vendor)}</div></div>
          ${pill(st.cls, st.label)}</div>
        <dl class="kv">
          <div><dt>Tokens this month</dt><dd class="${t.tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.tokens_mtd))}</dd></div>
          <div><dt>Spend this month</dt><dd class="${t.cost_mtd == null ? 'na' : ''}">${or(fmtUsd(t.cost_mtd), t.kind === 'local' ? 'Included in plan' : 'Not available')}</dd></div>
        </dl>
        ${t.budget_usd ? `<div class="meter flat"><div class="meter-top"><span class="muted">Monthly budget</span><b>${t.budget_pct == null ? '<span class="faint">No cost data</span>' : `${esc(fmtPct(t.budget_pct))} of ${esc(fmtUsd(t.budget_usd))}`}</b></div>${bar(t.budget_pct ?? 0, barCls(t.budget_pct ?? 0, warnAt))}</div>` : ''}
        <div class="tool-activity">${activity}</div>
        ${t.sync_record ? `<div class="tool-conn small ${t.sync_record.ok < t.sync_record.of ? 'warn-text' : 'faint'}" title="${esc(syncRecordText(t))}">${ICON.refresh}<span>${esc(syncRecordText(t))}</span></div>` : ''}
        <div class="tool-foot"><span>${esc(last)}</span><span class="go">Open ${ICON.chevron}</span></div>
      </a>`;
    };
    return `<div class="page-head"><div><h2>AI Tools</h2><p>${plural(d.tools.length, 'tool')} · each card shows what that connection can actually see.</p></div>
      <button class="btn primary" data-action="add-tool" ${d.demo ? 'disabled title="Demo data is read-only"' : ''}>${ICON.plus}Connect a tool</button></div>
      ${d.tools.length ? `<div class="tools-grid">${d.tools.map(card).join('')}</div>` : `<div class="card">${emptyBlock('No tools yet', 'Connect one to start tracking it.', '<button class="btn primary" data-action="add-tool">Connect a tool</button>')}</div>`}
      <div class="card"><div class="card-head"><h3>What the labels mean</h3></div>
        <dl class="detail-grid">${Object.entries(CAP_SHORT).map(([k, v]) => `<dt>${esc(v)}</dt><dd>${esc(CAP_LONG[k])}</dd>`).join('')}<dt>Your budget</dt><dd>A monthly dollar budget you set. Provider plan limits are not read.</dd></dl>
      </div>`;
  },

  tool() {
    const d = S.data;
    const t = d.tools.find((x) => x.id === S.toolId);
    if (!t) return `<div class="card">${emptyBlock('This tool isn’t connected', 'It may have been removed.', '<a class="btn" href="#tools">See all tools</a>')}</div>`;
    const st = toolStatus(t);
    const demo = d.demo;
    const warnAt = d.settings.usage_warn_pct;
    const engine = d.engines.find((e) => e.integration_id === t.id);
    const waiting = t.cli ? S.waiting[t.adapter] : null;
    const tasks = d.tasks.filter((x) => x.integration_id === t.id);
    const series = d.usage.series.find((x) => x.id === t.id);
    const acct = accountLine(t);

    const actions = [];
    if (!demo && engine?.ready) actions.push(`<button class="btn primary" data-action="chat-with" data-engine="${engine.id}">${ICON.chat}Chat with ${esc(engine.label)}</button>`);
    if (!demo && t.kind === 'local' && t.status === 'signin') actions.push(`<button class="btn primary" data-action="local-login" data-id="${esc(t.adapter)}">${ICON.signin}Sign in with your ${esc(t.account_kind ?? 'account')}</button>`);
    if (!demo && t.kind === 'local' && t.status === 'missing') actions.push(`<button class="btn primary" data-action="local-install" data-id="${esc(t.adapter)}">${ICON.download}Install ${esc(t.adapter_name)}</button>`);
    if (!demo && t.kind === 'local') actions.push(`<button class="btn" data-action="local-check" data-id="${esc(t.adapter)}">${ICON.refresh}Check again</button>`);
    if (!demo && t.kind === 'api') actions.push(`<button class="btn" data-action="sync" data-id="${t.id}">${ICON.refresh}Sync now</button>`);

    const setup = t.kind === 'local' && t.status !== 'ok' && t.status !== 'disabled' ? `
      <section class="card setup">
        <div class="card-head"><h3>Finish setting up ${esc(t.adapter_name)}</h3></div>
        <ol class="steps">
          <li class="${t.status !== 'missing' ? 'done' : 'now'}"><b>Install ${esc(t.adapter_name)}</b>
            <span>${t.status !== 'missing' ? `Installed${t.version ? ` (version ${esc(t.version)})` : ''}.` : `Run <code>${esc(t.cli?.install)}</code>, or choose Install and the app opens a window that does it.`}</span></li>
          <li class="${t.status === 'signin' ? 'now' : t.status === 'missing' ? '' : 'done'}"><b>Sign in with your ${esc(t.account_kind ?? 'account')}</b>
            <span>${esc(t.cli?.login_help ?? '')} No API key is needed.</span></li>
          <li><b>Use it here</b><span>Its usage and sessions appear on this page, and the assistant can run through it.</span></li>
        </ol>
        ${waiting ? `<div class="callout info waiting"><span class="spin"></span>${waiting === 'install' ? 'Waiting for the install to finish. This page updates when it’s done.' : 'Waiting for you to finish signing in. This page updates when you’re signed in.'}</div>` : ''}
        ${t.last_error ? `<div class="callout err">${esc(t.last_error)}</div>` : ''}
      </section>` : '';

    const capRows = Object.entries(t.capabilities).map(([k, v]) => `<tr><td><b>${CAP_NAME[k]}</b><div class="faint small">${esc(k === 'limits' && v === 'manual' ? 'The monthly budget you set below' : CAP_LONG[v])}</div></td><td>${pill(v === 'none' ? 's-queued' : v === 'api' || v === 'local' ? 's-ok' : 's-info', capShort(k, v))}</td></tr>`).join('');

    return `
      <section class="tool-hero">
        ${logo(t, 'xl')}
        <div class="tool-hero-main">
          <div class="eyebrow">${esc(KIND_LABEL[t.kind] ?? '')} · ${esc(t.vendor)}</div>
          <h2>${esc(t.name)}</h2>
          <div class="tool-hero-meta">${pill(st.cls, st.label)}${acct ? `<span>${esc(acct)}</span>` : ''}${t.version ? `<span class="faint">v${esc(t.version)}</span>` : ''}${t.secret_hint ? `<span class="faint">key ${esc(t.secret_hint)}</span>` : ''}</div>
        </div>
        <div class="tool-hero-actions">${actions.join('')}</div>
      </section>
      ${t.replaced_by && !demo ? (() => {
        const have = d.tools.find((x) => x.adapter === t.replaced_by.id);
        return `<div class="callout info upgrade">${ICON.signin}<span class="grow">${esc(t.notes[0] ?? '')} This entry is tracked by hand.</span>${have ? `<a class="btn small primary" href="#tool-${have.id}">Open ${esc(have.name)}</a>` : `<button class="btn small primary" data-action="connect-local" data-id="${esc(t.replaced_by.id)}">Connect ${esc(t.replaced_by.name)}</button>`}</div>`;
      })() : ''}
      ${t.last_error && !setup ? `<div class="callout err">${esc(t.last_error)}</div>` : ''}
      ${t.status === 'pending' ? '<div class="callout info">The first check hasn’t finished yet.</div>' : ''}
      ${setup}

      <div class="tiles tiles-5">
        ${tile('Tokens this month', fmtNum(t.tokens_mtd), t.input_tokens_mtd != null ? `${fmtNum(t.input_tokens_mtd)} in · ${fmtNum(t.output_tokens_mtd)} out, plus cache` : 'Input, output and cache', { icon: 'bolt' })}
        ${tile('Tokens today', fmtNum(t.tokens_today), 'UTC day', { trend: series?.tokens.slice(-14) })}
        ${tile('Requests this month', t.requests_mtd?.toLocaleString() ?? null, t.kind === 'local' ? 'Model responses in its logs' : 'Where the tool reports them')}
        ${tile('Spend this month', fmtUsd(t.cost_mtd), t.budget_usd ? `Budget ${fmtUsd(t.budget_usd)}` : t.kind === 'local' ? 'Plan usage isn’t priced per token' : 'No budget set', { na: t.kind === 'local' ? 'Included in plan' : 'Not reported', cls: t.budget_pct == null ? '' : barCls(t.budget_pct, warnAt) })}
        ${tile(t.kind === 'local' ? 'Live sessions' : 'Running tasks', t.kind === 'local' ? t.sessions_running : tasks.filter((x) => x.status === 'running').length, t.last_activity_at ? `Last active ${rel(t.last_activity_at)}` : 'No activity yet', { icon: 'play' })}
      </div>

      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h3>Daily tokens</h3><span class="aside">Last 30 days</span></div>
          ${series ? '<div class="chart"><canvas id="ch-tool" aria-label="Daily tokens"></canvas></div>' : emptyBlock('No usage yet', t.kind === 'local' ? `Usage appears after ${t.adapter_name} has been used on this computer.` : 'Charts fill in once usage is reported.')}
        </section>
        ${engine?.ready && !demo ? `<section class="card ask-tool">
          <div class="card-head">${ICON.chat}<h3>Ask ${esc(engine.label)}</h3></div>
          <p class="muted small">Ask about your tools and tasks, or hand it work. It runs with ${esc(engine.via)} and can use this app’s functions.</p>
          <form class="command compact" data-form="ask-tool" data-engine="${engine.id}"><input class="command-input" name="text" placeholder="e.g. Draft a summary of this week’s usage" autocomplete="off" maxlength="8000" aria-label="Ask ${esc(engine.label)}"><button class="btn primary" type="submit">${ICON.send}</button></form>
          <div class="chips">${['What did I use this for today?', 'Am I close to any limits?', 'Start a task: write a weekly usage report'].map((p) => `<button class="chip" data-action="ask-tool" data-engine="${engine.id}" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        </section>` : t.limits ? `<section class="card"><div class="card-head"><h3>Plan limits</h3></div>${limitMeters(t)}</section>` : `<section class="card"><div class="card-head"><h3>This month</h3></div><dl class="detail-grid">
          <dt>Spend</dt><dd>${or(fmtUsd(t.cost_mtd), t.kind === 'local' ? 'Included in plan' : 'Not available')}</dd>
          <dt>Budget</dt><dd>${t.budget_usd ? `${esc(fmtUsd(t.budget_usd))}${t.budget_pct != null ? ` · ${esc(fmtPct(t.budget_pct))} used` : ''}` : '<span class="faint">Not set</span>'}</dd>
          ${t.can_sync ? `<dt>Last ${t.kind === 'local' ? 'check' : 'sync'}</dt><dd>${or(t.last_sync_at && when(t.last_sync_at), 'Not yet')}</dd>` : ''}
          ${t.sync_record ? `<dt>Connection</dt><dd>${esc(syncRecordText(t))}</dd>` : ''}
          ${t.data_refreshed_at && t.kind === 'api' ? `<dt>Data complete to</dt><dd>${esc(when(t.data_refreshed_at))}</dd>` : ''}
        </dl></section>`}
      </div>
      ${engine?.ready && t.limits && !demo ? `<section class="card"><div class="card-head"><h3>Plan limits</h3></div>${limitMeters(t)}</section>` : ''}
      ${toolRatingsCard(engine)}

      <section class="card">
        <div class="card-head"><h3>${t.kind === 'local' ? 'Sessions' : 'Tasks'}</h3><span class="aside">${plural(tasks.length, t.kind === 'local' ? 'session' : 'task')}</span></div>
        ${tasks.length ? `<div class="rows">${tasks.slice(0, 12).map((x) => taskRow(x)).join('')}</div>` : emptyBlock(t.kind === 'local' ? 'No sessions in the last 30 days' : 'No tasks reported yet', t.kind === 'local' ? `Sessions appear here when you use ${t.adapter_name} on this computer.` : t.kind === 'builtin' ? 'Background tasks the assistant runs are listed here.' : 'Your scripts can report tasks with the ingest token below.')}
      </section>

      <div class="grid-2">
        <section class="card"><div class="card-head"><h3>What this connection can see</h3></div><table class="cap-table"><tbody>${capRows}</tbody></table></section>
        <section class="card"><div class="card-head"><h3>Good to know</h3></div><ul class="notes">${t.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></section>
      </div>

      ${demo ? '<div class="callout warn">Demo data is read-only.</div>' : manageSection(t)}`;
  },

  usage() {
    const d = S.data;
    const s = d.stats;
    const warnAt = d.settings.usage_warn_pct;
    const ceilPct = s.ceiling_usd && s.cost_mtd != null ? (s.cost_mtd / s.ceiling_usd) * 100 : null;
    const synced = d.tools.filter((t) => t.can_sync && t.enabled);
    const rows = d.tools.filter((t) => t.enabled).map((t) => `<tr>
      <td><a class="cell-tool" href="#tool-${t.id}">${logo(t, 'xs')}<span><b>${esc(t.name)}</b>${t.adapter_name && t.adapter_name !== t.name ? `<span class="faint small block">${esc(t.adapter_name)}</span>` : ''}</span></a></td>
      <td class="r ${t.cost_mtd == null ? 'na' : ''}">${or(fmtUsd(t.cost_mtd), t.kind === 'local' ? 'In plan' : '—')}</td>
      <td class="r ${t.tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.tokens_mtd), '—')}</td>
      <td class="r ${t.input_tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.input_tokens_mtd), '—')}</td>
      <td class="r ${t.output_tokens_mtd == null ? 'na' : ''}">${or(fmtNum(t.output_tokens_mtd), '—')}</td>
      <td class="r ${t.requests_mtd == null ? 'na' : ''}">${or(t.requests_mtd == null ? null : t.requests_mtd.toLocaleString(), '—')}</td>
      <td class="budget-cell">${t.budget_pct != null ? `<div class="row-progress"><div>${bar(t.budget_pct, barCls(t.budget_pct, warnAt), true)}</div><span class="num">${esc(fmtPct(t.budget_pct))}</span></div>` : `<span class="faint">${t.budget_usd ? 'No cost data' : 'No budget'}</span>`}</td>
      <td class="muted small">${esc(capShort('usage', t.capabilities.usage))}</td>
    </tr>`).join('');
    const models = d.usage.by_model.map((m) => `<tr><td><code>${esc(m.model)}</code></td><td class="r">${or(fmtNum(m.tokens), '—')}</td><td class="r">${or(fmtUsd(m.cost_usd), '—')}</td><td class="r">${or(m.requests?.toLocaleString(), '—')}</td></tr>`).join('');
    const hasSeries = d.usage.series.length > 0;
    const hasCost = d.usage.series.some((x) => x.cost.some((v) => v != null));

    return `<div class="page-head"><div><h2>Usage & Costs</h2><p>This month so far. Days are in UTC, the same as the providers report.</p></div>
      ${hasSeries ? `<button class="btn" data-action="usage-csv">${ICON.download}Download CSV</button>` : ''}</div>
      <div class="tiles tiles-5">
        ${tile('Spend this month', fmtUsd(s.cost_mtd), reportingCost(s.tools_reporting_cost), { na: 'No cost data' })}
        ${tile('Tokens this month', fmtNum(s.tokens_mtd), 'Input, output and cache', { trend: dailyTotal(d, 'tokens', 30) })}
        ${tile('Requests this month', s.requests_mtd?.toLocaleString() ?? null, 'Where the tool reports them')}
        ${tile('At this pace', paceOf(s.cost_mtd)?.projected == null ? null : fmtUsd(paceOf(s.cost_mtd).projected), paceText(s, d.tools), { na: paceOf(s.cost_mtd) ? 'Too early to tell' : 'No cost data', cls: paceCls(s, warnAt) })}
        ${tile('Ceiling used', ceilPct == null ? null : fmtPct(ceilPct), s.ceiling_usd ? `Of ${fmtUsd(s.ceiling_usd)} this month` : 'Set a ceiling in Settings', { cls: ceilPct == null ? '' : barCls(ceilPct, warnAt), na: s.ceiling_usd ? 'No cost data' : 'No ceiling' })}
      </div>
      <div class="grid-2">
        <section class="card"><div class="card-head"><h3>Daily tokens</h3><span class="aside">Last 30 days</span></div>
          ${hasSeries ? '<div class="chart"><canvas id="ch-tokens" aria-label="Daily tokens by tool"></canvas></div><div class="legend" id="lg-tokens"></div>' : emptyBlock('No usage data yet', 'Token counts appear for tools that report them.')}</section>
        <section class="card"><div class="card-head"><h3>Daily spend</h3><span class="aside">Last 30 days</span></div>
          ${hasCost ? '<div class="chart"><canvas id="ch-cost" aria-label="Daily spend by tool"></canvas></div><div class="legend" id="lg-cost"></div>' : emptyBlock('No cost data yet', 'Spend appears for API tools and tools you log costs for. Apps signed in with your account are included in your plan.')}</section>
      </div>
      <section class="card"><div class="card-head"><h3>By tool</h3><span class="aside">This month</span></div>
        ${rows ? `<div class="table-wrap"><table><thead><tr><th>Tool</th><th class="r">Spend</th><th class="r">Tokens</th><th class="r">Input</th><th class="r">Output</th><th class="r">Requests</th><th>Budget</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyBlock('No tools yet', 'Add a tool to see its usage.')}
        <p class="fine">A dash means the tool does not report that figure. It is not zero. “In plan” means usage counts toward your subscription instead of being billed per token.</p></section>
      <section class="card"><div class="card-head"><h3>By model</h3><span class="aside">This month</span></div>
        ${models ? `<div class="table-wrap"><table><thead><tr><th>Model</th><th class="r">Tokens</th><th class="r">Spend</th><th class="r">Requests</th></tr></thead><tbody>${models}</tbody></table></div>` : emptyBlock('No model data', 'Per-model figures come from API tools and AI apps on this computer.')}
        <p class="fine">OpenAI reports cost per day without a model split, so its models show tokens but no spend.</p></section>
      ${synced.length ? `<section class="card"><div class="card-head"><h3>Data freshness</h3></div><div class="rows">${synced.map((t) => `<div class="row">${logo(t, 'xs')}<div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${t.last_sync_at ? `${t.kind === 'local' ? 'Logs read' : 'Synced'} ${esc(rel(t.last_sync_at))}` : 'Not synced yet'}${t.sync_record ? ` · <span class="${t.sync_record.ok < t.sync_record.of ? 'warn-text' : ''}">${esc(syncRecordText(t))}</span>` : ''}${t.data_refreshed_at && t.kind === 'api' ? ` · provider data complete up to ${esc(when(t.data_refreshed_at))}` : ''}</div></div>${pill(toolStatus(t).cls, toolStatus(t).label)}</div>`).join('')}</div>
        <p class="fine">Anthropic usually publishes usage within 4 hours (up to 24). OpenAI cost data is daily. Apps on this computer are read every 2 minutes.</p></section>` : ''}`;
  },

  stats() {
    const st = S.stats;
    const head = `<div class="page-head"><div><h2>Statistics</h2><p>This month and the last 30 days, from what your tools report and the work your AIs did here. Nothing is estimated.</p></div>
      <a class="btn" href="#usage">${ICON.chart}Usage & Costs</a></div>`;
    if (!st) return `${head}<div class="card">${emptyBlock('Loading statistics…', '')}</div>`;
    const t = st.totals;
    const pct = (n) => (n == null ? null : `${Math.round(n)}%`);
    const sev = (p) => (p < 60 ? 'err' : p < 90 ? 'warn' : '');
    const hbar = (name, value, max, fig, title = '') => `<div class="hbar"${title ? ` title="${esc(title)}"` : ''}>${name}<div class="bar thin"><i style="width:${(100 * value) / max}%"></i></div><b class="num">${esc(fig)}</b></div>`;
    const named = (icon, label) => `<span class="cell-tool">${icon}<span class="min0 ellipsis">${esc(label)}</span></span>`;

    // Share of tokens: a thin segmented bar above a list that names every part. Up to six tools keep the color they
    // have on Usage & Costs; any beyond that are folded into one gray part, so no color repeats.
    const top = st.share.slice(0, st.share.length > 6 ? 5 : 6);
    const slots = toolColors(top.map((s) => s.id));
    const parts = top.map((s) => ({ ...s, color: `var(--c${slots.get(s.id) + 1})` }));
    const rest = st.share.slice(top.length);
    if (rest.length) parts.push({ name: plural(rest.length, 'other tool'), tokens: rest.reduce((a, s) => a + s.tokens, 0), share: rest.reduce((a, s) => a + (s.share ?? 0), 0), color: 'var(--text-3)' });
    const share = parts.length ? `<div class="segbar" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${pct(p.share)}`).join(', '))}">${parts.map((p) => `<i style="flex-grow:${p.share ?? 0};background:${p.color}" title="${esc(`${p.name}: ${fmtNum(p.tokens)} tokens, ${pct(p.share)}`)}"></i>`).join('')}</div>
      <div class="share-list">${parts.map((p) => `<div class="share-row"><i style="background:${p.color}"></i><span class="grow min0 ellipsis">${esc(p.name)}</span><span class="num faint">${esc(fmtNum(p.tokens))}</span><b class="num">${esc(pct(p.share))}</b></div>`).join('')}</div>`
      : emptyBlock('No token usage yet', 'Shares appear once tools report tokens.');

    const hasDaily = st.daily.some((x) => x.tokens != null);
    const daily = hasDaily ? `<div class="chart chart-sm"><canvas id="ch-daily" aria-label="Tokens per day, last 30 days"></canvas></div>
      <table class="sr-only"><caption>Tokens per day</caption><thead><tr><th>Day</th><th>Tokens</th></tr></thead><tbody>${st.daily.map((x) => `<tr><td>${esc(shortDay(x.day))}</td><td>${x.tokens == null ? 'Not reported' : esc(fmtNum(x.tokens))}</td></tr>`).join('')}</tbody></table>`
      : emptyBlock('No usage yet', 'Daily totals appear once tools report tokens.');

    const perfRows = st.performance.map((p) => `<tr>
      <td>${named(engineById(p.id, p.label), p.label)}</td>
      <td class="r">${p.runs}</td>
      <td><div class="meter-cell" title="${esc(`${p.ok} of ${p.runs} finished successfully`)}"><span class="bar thin ${sev(p.success_pct)}"><i style="width:${p.success_pct}%"></i></span><span class="num">${esc(pct(p.success_pct))}</span></div></td>
      <td class="r">${or(p.median_ms == null ? null : dur(p.median_ms), '—')}</td>
      <td class="r"${p.reviewed ? ` title="${esc(`${pct(p.passed_review_pct)} of its work passed the first review`)}"` : ''}>${or(p.reviewed ? `${p.passed} of ${p.reviewed}` : null, '—')}</td>
      <td class="r">${or(p.reviews ? `${p.approved} of ${p.reviews}` : null, '—')}</td>
      <td class="r">${p.rated_good || p.rated_poor ? `<span class="rated" title="${esc(`You rated its work ${plural(p.rated_good, 'time')} good and ${plural(p.rated_poor, 'time')} not good`)}"><span class="good">${ICON.thumb}${p.rated_good}</span><span class="poor">${ICON.thumb}${p.rated_poor}</span></span>` : or(null, '—')}</td></tr>`).join('');

    const maxCat = Math.max(1, ...st.asks.by_category.map((c) => c.count));
    const maxEng = Math.max(1, ...st.asks.by_engine.map((c) => c.count));
    const asks = st.asks.by_category.length
      ? `<section class="card"><div class="card-head"><h3>What you ask for</h3><span class="aside">${plural(st.asks.total, 'request')}</span></div>
          <div class="hbars">${st.asks.by_category.map((c) => hbar(`<span class="ellipsis">${esc(c.label)}</span>`, c.count, maxCat, c.count)).join('')}</div></section>
        <section class="card"><div class="card-head"><h3>Where Automatic sent it</h3><span class="aside">Last 30 days</span></div>
          <div class="hbars">${st.asks.by_engine.map((c) => hbar(named(engineById(c.id, c.label), c.label), c.count, maxEng, c.count)).join('')}</div></section>`
      : `<section class="card span-2"><div class="card-head"><h3>What you ask for</h3></div>${emptyBlock('Nothing routed yet', 'With the assistant on Automatic, every request is sorted by kind and sent to the best AI for it.')}</section>`;
    const cache = `<section class="card"><div class="card-head"><h3>Cache reuse</h3><span class="aside">This month</span></div>
      ${st.cache.length ? `<div class="hbars">${st.cache.map((c) => hbar(named(logo({ vendor: c.vendor, name: c.name, adapter: c.adapter }, 'xs'), c.name), c.cache_pct, 100, pct(c.cache_pct), `${fmtNum(c.cache_read)} tokens read from cache`)).join('')}</div>
        <p class="fine">Input read back from the provider’s cache instead of sent fresh. Higher is cheaper.</p>`
        : emptyBlock('No cache figures yet', 'Shown for tools that report cache reads, such as Claude Code.')}</section>`;

    // Routing decisions: the reason repeats the kind of request first ("Debugging: …"), which the tag already shows.
    const routeRow = (r) => {
      const why = r.why && r.category && r.why.startsWith(`${r.category}: `) ? r.why.slice(r.category.length + 2) : r.why;
      return `<div class="route-row">${engineById(r.engine, r.engine_label)}
        <div class="min0"><div class="route-title ellipsis">${esc(r.preview || r.category)}</div>${why ? `<div class="route-why ellipsis" title="${esc(why)}">${esc(why)}</div>` : ''}</div>
        <span class="tag">${esc(r.category)}</span><span class="route-time">${esc(rel(r.at))}</span></div>`;
    };
    // What your ratings taught Automatic: for each kind of work, how far it leans toward or away from each AI you rated.
    const rt = st.ratings;
    const ratingsCard = (() => {
      if (!rt) return '';
      const head = `<div class="card-head">${ICON.thumb}<h3 id="ratings-title" tabindex="-1">What your ratings taught Automatic</h3><span class="aside">Last ${rt.window_days} days</span></div>`;
      const waiting = !st.demo && rt.waiting?.length
        ? `<div class="rate-waiting"><div class="lineup-label rate-list-head"><span>Waiting for your rating</span><button class="link" data-action="ratings-ask-off">Don’t ask me</button></div>
            ${rt.waiting.map((w) => `<div class="wait-row"><div class="wait-what min0"><button class="link" data-action="open-task" data-id="${w.task_id}"><span class="ellipsis">${esc(w.title)}</span></button><span class="faint small">Finished ${esc(rel(w.finished_at))}</span></div>${rateRow(w.task_id, w.part, w.engine, w.engine_label, null)}</div>`).join('')}${(() => {
              // More than these few waiting (of any age): Tasks → To rate lists them all, with Good and Not good.
              const all = (S.data?.tasks ?? []).filter((t) => t.to_rate).length;
              return all > rt.waiting.length ? `<button class="link see-all-rate" data-action="open-torate">See all ${all} waiting</button>` : '';
            })()}</div>`
        : '';
      if (!rt.all_time) {
        return `<section class="card">${head}${waiting}${emptyBlock('No ratings yet', `Rate a task’s result, each AI’s part in an AI team, the answers in Ask all, or a reply in the chat. Automatic then leans toward the AIs whose work you like, by up to ${rt.max_pct}% for that kind of work.`)}</section>`;
      }
      const sign = signPct;
      const lean = (n) => leanBar(n, rt.max_pct);
      const kinds = rt.by_kind.map((k) => `<div class="lean-kind"><div class="lean-head"><b>${esc(k.label)}</b><span class="faint small">${plural(k.rated, 'rating')}</span></div>
        ${k.engines.map((e) => `<div class="lean-row" title="${esc(`${e.label}: ${e.up} Good, ${e.down} Not good`)}">${named(engineById(e.id, e.label), e.label)}${lean(e.lean_pct)}<b class="num">${esc(sign(e.lean_pct))}</b>
          <span class="sr-only">${esc(`${e.up} good, ${e.down} not good`)}</span></div>`).join('')}</div>`).join('');
      const reasons = rt.complaints.length ? `<p class="small rate-reasons"><span class="faint">What you said was wrong most:</span> ${rt.complaints.map((c) => `${esc(c.label)}: <b>${esc(c.reason_label)}</b>${c.n > 1 ? ` <span class="faint">(${c.n})</span>` : ''}`).join(' · ')}</p>` : '';
      const clear = st.demo ? '' : S.confirmClearRatings
        ? `<div class="callout warn inline del-confirm"><span class="grow"><b>Clear all ${plural(rt.all_time, 'rating')}?</b> Automatic goes back to choosing without them. This can’t be undone.</span>
            <button class="btn small danger" data-action="ratings-clear">${ICON.trash}Clear all ratings</button><button class="btn small ghost" data-action="ratings-clear-cancel">Keep them</button></div>`
        : `<div class="form-actions"><button class="btn small ghost" data-action="ratings-clear-ask">${ICON.trash}Clear all ratings</button></div>`;
      return `<section class="card">${head}
        ${rt.steer ? '' : '<div class="callout inline rate-off">Your ratings aren’t steering Automatic right now. <a href="#settings">Turn it back on in Settings → Smart routing.</a></div>'}
        ${waiting}
        <div class="rate-card">
          <div class="min0">${rt.total ? `<div class="lean-grid">${kinds}</div>` : `<p class="muted small">None of your ratings are from the last ${rt.window_days} days, so they don’t lean Automatic now.</p>`}${reasons}</div>
          <div class="min0">${allRatings(rt, st.demo)}</div>
        </div>
        <p class="fine">A rating counts for the kind of work it was: a plan for planning, a review for reviewing, a diagnosis for debugging, anything else for the kind of request. Each AI moves by ${rt.max_pct}% at most, so ratings settle close calls between AIs that are about as strong, and never outweigh a stronger AI, a plan limit or a failed run.</p>
        ${clear}</section>`;
    })();

    const routes = st.recent_routes;
    const recent = routes.length
      ? `<div class="route-list">${routes.slice(0, 5).map(routeRow).join('')}</div>${routes.length > 5 ? `<details class="route-more"><summary>Show ${routes.length - 5} more</summary><div class="route-list">${routes.slice(5).map(routeRow).join('')}</div></details>` : ''}`
      : emptyBlock('No decisions yet', 'They appear here when Automatic picks an AI for a chat, task or team.');

    return `${head}
      <div class="tiles tiles-5">
        ${tile('Tokens this month', fmtNum(t.tokens_mtd), 'All tools, cache included')}
        ${tile('Requests this month', t.requests_mtd?.toLocaleString() ?? null, 'Where tools report them')}
        ${tile('AI runs this month', t.runs_mtd, t.success_pct == null ? 'Tasks your AIs ran here' : `${pct(t.success_pct)} finished successfully`)}
        ${tile('AI team tasks', t.team_runs, t.team_median_ms == null ? 'Last 30 days' : `Usually take ${dur(t.team_median_ms)}`)}
        ${tile('Busiest day', t.busiest_day ? fmtNum(t.busiest_day.tokens) : null, t.busiest_day ? `${shortDay(t.busiest_day.day)}, in tokens` : 'No usage yet', { na: 'No usage yet' })}
      </div>
      ${st.week ? weekCard(st.week) : ''}
      ${activityCard(st.activity)}
      ${tagCard(st.tags)}
      <div class="stats-top">
        <section class="card"><div class="card-head"><h3>Tokens per day</h3>${hasDaily ? '<div class="legend-inline" aria-hidden="true"><span><i></i>Tokens</span><span><i class="line"></i>7-day average</span></div>' : ''}</div>${daily}</section>
        <section class="card"><div class="card-head"><h3>Share of tokens</h3><span class="aside">This month</span></div>${share}</section>
      </div>
      <section class="card"><div class="card-head"><h3>How your AIs perform</h3><span class="aside">Last 30 days</span></div>
        ${perfRows ? `<div class="table-wrap"><table class="table-compact"><thead><tr><th>AI</th><th class="r">Runs</th><th>Succeeded</th><th class="r">Typical time</th><th class="r" title="How often the first review approved what this AI built">Work approved</th><th class="r" title="How often this AI approved the work it reviewed">Approvals given</th><th class="r" title="Good and Not good you gave its results, its parts in AI teams, its Ask all answers and its chat replies">You rated</th></tr></thead><tbody>${perfRows}</tbody></table></div>
          <p class="fine">Assistant tasks, AI team stages and Ask all answers. Smart routing steers work away from an AI that keeps failing here, and leans toward the AIs whose work you rate good for that kind of request.</p>`
          : emptyBlock('No runs yet', 'Start an assistant task, an AI team task or Ask all to see how each AI does.')}
      </section>
      ${ratingsCard}
      <div class="grid-3">${asks}${cache}</div>
      <section class="card"><div class="card-head"><h3>Recent routing decisions</h3><span class="aside">Newest first</span></div>${recent}</section>`;
  },

  tasks() {
    const d = S.data;
    const { groups, labels } = taskGroups(d);
    const canRun = !d.demo && d.engine;
    return `<div class="page-head"><div><h2>Tasks</h2><p>What your agents and apps report, live sessions from AI apps on this computer, and work the assistant and the AI team do here.</p></div>
      <div class="form-actions"><a class="btn ghost" href="#automations">${ICON.repeat}Automations</a>${canRun ? `<button class="btn" data-action="new-claude-task">${ICON.spark}New assistant task</button><button class="btn primary" data-action="new-team-task">${ICON.team}New AI team task</button>` : ''}</div></div>
      <div class="task-tools">
        <div class="chips" role="group" aria-label="Filter tasks">${Object.keys(groups).map((k) => `<button class="chip" data-action="task-filter" data-filter="${k}" aria-pressed="${S.taskFilter === k}">${labels[k]} <span class="n num">${groups[k].length}</span></button>`).join('')}</div>
        <input class="input task-search" id="task-search" type="search" placeholder="Search tasks" value="${esc(S.taskQuery ?? '')}" aria-label="Search tasks" autocomplete="off">
        ${d.demo || !d.tasks.length ? '' : `<button class="btn ghost" data-action="task-select" aria-pressed="${Boolean(S.selecting)}">${ICON.check}${S.selecting ? 'Done selecting' : 'Select'}</button>`}
      </div>
      ${(() => {
        // One chip per tag whatever its case on each task ("alpha" and "Alpha" are the same tag), spelled as first seen.
        const seen = new Map();
        for (const g of d.tasks.flatMap((t) => t.tags ?? [])) if (!seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g);
        const tags = [...seen.values()].sort((a, b) => a.localeCompare(b));
        if (S.taskTag) S.taskTag = seen.get(S.taskTag.toLowerCase()) ?? null;
        const reminders = d.tasks.filter((t) => t.remind_at).length;
        if (!reminders) S.taskRemind = false;
        if (!tags.length && !reminders) return '';
        const n = S.taskTag ? d.tasks.filter((t) => hasTag(t, S.taskTag)).length : 0;
        // With a tag picked: rename it, or take it off every task that has it.
        const manage = !S.taskTag || d.demo ? ''
          : S.tagEdit === 'rename' ? `<form class="tag-manage" data-form="tag-rename" data-tag="${esc(S.taskTag)}"><input class="input" name="to" value="${esc(S.taskTag)}" maxlength="24" required aria-label="New name for the tag ${esc(S.taskTag)}"><button class="btn small primary" type="submit">Rename</button><button class="btn small ghost" type="button" data-action="tag-manage" data-do="">Cancel</button><span class="err-text small" data-error></span></form>`
          : S.tagEdit === 'remove' ? `<span class="tag-manage" role="group"><span class="small">Take “${esc(S.taskTag)}” off ${plural(n, 'task')}?</span><button class="btn small danger" data-action="tag-remove-all">Remove</button><button class="btn small ghost" data-action="tag-manage" data-do="">Keep</button></span>`
          : `<span class="tag-manage"><button class="btn small ghost" data-action="tag-manage" data-do="rename">${ICON.pencil}Rename</button><button class="btn small ghost" data-action="tag-manage" data-do="remove">${ICON.trash}Remove from all</button></span>`;
        return `<div class="tag-filter" role="group" aria-label="Show tasks with a tag or a reminder">${tags.length ? `<span class="faint small">${ICON.tag}Tags</span>${tags.map((g) => `<button class="chip small" data-action="task-tag-filter" data-tag="${esc(g)}" aria-pressed="${S.taskTag === g}">${esc(g)}</button>`).join('')}` : ''}${reminders ? `<button class="chip small remind-chip" data-action="task-remind-filter" aria-pressed="${Boolean(S.taskRemind)}">${ICON.bell}Reminders <span class="n num">${reminders}</span></button>` : ''}${manage}</div>`;
      })()}
      <section class="card" id="task-list">${taskListHtml(groups, labels)}</section>`;
  },

  projects() {
    const d = S.data;
    const head = `<div class="page-head"><div><h2>Projects</h2><p>The folders your AI apps worked in recently, from the sessions listed on Tasks and the tasks Meridian ran in a folder. Resume a session to pick it up where it left off.</p></div></div>`;
    // Loaded for the current mode: the demo has sample projects, so it never shows your real folders.
    if (!S.projects || S.projects.demo !== Boolean(d.demo)) return `${head}<section class="card"><div class="empty">Loading…</div></section>`;
    return `${head}<div class="task-tools"><input class="input task-search" id="project-search" type="search" placeholder="Search projects and sessions" value="${esc(S.projectQuery ?? '')}" aria-label="Search projects and sessions" autocomplete="off"></div>
      <div id="project-list">${projectListHtml()}</div>`;
  },

  automations() {
    const d = S.data;
    const list = d.automations ?? [];
    const canEdit = !d.demo;
    const timed = list.filter((a) => !a.manual);
    const on = timed.filter((a) => a.enabled).length;
    const saved = list.length - timed.length;
    const paused = Boolean(d.automations_paused);
    const firstNext = timed.filter((a) => a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at))[0]?.next_run_at;
    const ideas = AUTO_TEMPLATES.map((t, i) => ({ t, i })).filter(({ t }) => !list.some((a) => a.name === t.name));
    return `<div class="page-head"><div><h2>Automations</h2><p>Prompts that run on a schedule, once at a time you pick, or whenever you start them. Each run goes to the AI best suited to it, shows up in Tasks with live progress, and alerts you when it finishes.</p></div>
      <div class="form-actions">${canEdit && timed.length ? `<button class="btn" data-action="pause-automations" aria-pressed="${paused}">${paused ? `${ICON.play}Resume all` : `${ICON.pause}Pause all`}</button>` : ''}
      ${canEdit ? `<button class="btn primary" data-action="new-automation">${ICON.plus}New automation</button>` : ''}</div></div>
      ${!d.demo && !d.engine ? '<div class="callout warn">Connect an AI app or add a Claude API key first. Automations need one to run.</div>' : ''}
      ${paused ? `<div class="callout warn auto-paused">${ICON.pause}<span class="grow"><b>Automations are paused.</b> Nothing runs on a schedule until you resume them; runs that come due meanwhile are skipped. Saved prompts and Run now still work.</span>${canEdit ? '<button class="btn small" data-action="pause-automations">Resume all</button>' : ''}</div>` : ''}
      ${list.length ? `<p class="auto-summary">${[timed.length ? `${plural(timed.length, 'scheduled automation')} · ${paused ? 'all paused' : `${on} on`}${on && !paused ? ` · next run ${esc(rel(firstNext) ?? 'not scheduled')}` : ''}` : '', saved ? plural(saved, 'saved prompt') : ''].filter(Boolean).join(' · ')}</p>
        <div class="autos">${list.map(autoCard).join('')}</div>` : ''}
      ${ideas.length ? `<section class="card">
        <div class="card-head"><h3>${list.length ? 'More ideas' : 'Start from an idea'}</h3><span class="aside">Edit any of them before saving</span></div>
        <div class="auto-ideas">${ideas.map(({ t, i }) => `<button class="auto-idea" data-action="new-automation" data-template="${i}" ${canEdit ? '' : 'disabled'}>
          <span class="auto-ico sm">${ICON[t.mode === 'team' ? 'team' : t.mode === 'compare' ? 'chat' : 'repeat']}</span>
          <span class="min0"><b>${esc(t.name)}</b><span class="faint small block">${esc(scheduleText(t.schedule))} · ${esc(MODE_LABEL[t.mode])}</span></span></button>`).join('')}</div>
      </section>` : ''}
      <p class="fine">Times are this computer’s local time. Automations run while Meridian is open or in the tray. A run that was due while the app was closed is skipped rather than run late.</p>`;
  },

  notifications() {
    const d = S.data;
    const unreadOnly = S.alertFilter === 'unread';
    // Newest first, so each day is one group whatever order they came in.
    const list = (unreadOnly ? d.notifications.filter((n) => !n.read) : [...d.notifications]).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const read = d.notifications.length - d.unread;
    const seg = d.notifications.length ? `<div class="seg" role="group" aria-label="Which alerts">${[['all', 'All', d.notifications.length], ['unread', 'Unread', d.unread]].map(([v, t, n]) => `<button type="button" class="seg-btn" data-action="alert-filter" data-filter="${v}" aria-pressed="${(S.alertFilter ?? 'all') === v}">${t} <span class="num faint">${n}</span></button>`).join('')}</div>` : '';
    const clearing = S.clearAlerts && read && !d.demo;
    const actions = d.demo ? '' : clearing
      ? `<div class="callout warn inline del-confirm" role="group" aria-label="Clear read alerts"><span class="grow">Clear ${plural(read, 'read alert')} from this list? Unread ones stay.</span><button class="btn small danger" data-action="clear-read-alerts">Clear</button><button class="btn small ghost" data-action="clear-read-cancel">Keep</button></div>`
      : `${d.unread ? '<button class="btn" data-action="read-all">Mark all as read</button>' : ''}${read ? `<button class="btn ghost" data-action="clear-read-ask">${ICON.trash}Clear read</button>` : ''}`;
    const snoozed = d.snoozed && !d.demo ? ` · ${plural(d.snoozed, 'snoozed alert')} <button class="link" data-action="wake-alerts">Bring back now</button>` : '';
    return `<div class="page-head"><div><h2>Alerts</h2><p>${d.unread ? `${d.unread} unread` : 'All caught up'}${snoozed} · choose which alerts you get in Settings.</p></div>
      <div class="form-actions">${d.notifications.length ? `<button class="btn ghost" data-action="alerts-csv" title="Save every alert here as a spreadsheet file">${ICON.download}CSV</button>` : ''}${actions}</div></div>
      ${seg ? `<div class="task-tools">${seg}</div>` : ''}
      <section class="card">${list.length ? byDay(list, (n) => n.created_at).map(([day, items]) => `<h3 class="day-head">${esc(day)}</h3><div class="rows">${items.map((n) => notifRow(n, d.demo)).join('')}</div>`).join('')
        : unreadOnly && d.notifications.length ? emptyBlock('No unread alerts', 'You’ve read everything here.') : emptyBlock('No alerts yet', 'Failed tasks, budget warnings and connection problems show up here.')}</section>`;
  },

  map() {
    const d = S.data;
    const tools = d.tools.filter((t) => t.kind !== 'builtin');
    return `<div class="page-head"><div><h2>Map</h2><p>Your command center and the AI tools around it, grouped by company, with the routes your requests take.</p></div>
        <div class="form-actions"><button class="btn" data-action="add-tool">${ICON.plus}Connect a tool</button></div></div>
      <div class="map" id="map" tabindex="0" aria-label="AI map. Arrow keys move it, plus and minus zoom, 0 shows everything, Tab moves between places."></div>
      <details class="map-list card" ${tools.length ? '' : 'hidden'}><summary>${ICON.tasks}<span>Every place as a list</span></summary><div id="map-list"></div></details>`;
  },

  security() {
    const d = S.data;
    const x = S.sec;
    const head = `<div class="page-head"><div><h2>Sign-in &amp; security</h2><p>How you sign in to Meridian, and who is signed in.</p></div></div>`;
    if (d.demo) return `${head}<div class="callout warn">Exit the demo to change how you sign in.</div>`;
    if (!x) return `${head}<section class="card"><div class="empty">Loading…</div></section>`;
    const pwField = (id, name, label, auto, extra = '') => `<div class="field"><label for="${id}">${label}</label><div class="si-pass"><input class="input" id="${id}" name="${name}" type="password" autocomplete="${auto}" required maxlength="200" ${extra}><button type="button" class="si-eye" data-action="toggle-pass" data-target="${id}" aria-label="Show password" aria-pressed="false">${EYE}</button></div></div>`;
    const status = (on, yes, no) => `<span class="pill ${on ? 's-ok' : 's-queued'}">${on ? yes : no}</span>`;

    // Password
    const password = `<section class="card sec-card"><div class="card-head">${ICON.key}<h3>Password</h3><span class="aside">Changed ${esc(rel(x.password_changed_at) ?? 'at setup')}</span></div>
      <form class="form" data-form="change-password">
        ${x.can_reset_without_password ? '<div class="callout info small">You signed in with Google just now, so you can set a new password without the old one for a few minutes.</div>' : pwField('cp-current', 'current', 'Current password', 'current-password')}
        <div class="form-row">${pwField('cp-next', 'next', 'New password', 'new-password', 'minlength="12"')}${pwField('cp-confirm', 'confirm', 'Confirm new password', 'new-password')}</div>
        <div class="si-meter" aria-hidden="true"><i id="cp-bar"></i></div>
        <ul class="si-rules"><li data-rule="len">At least 12 characters</li><li data-rule="mix">A mix of letters, numbers or symbols</li><li data-rule="user">Doesn’t contain your username</li></ul>
        <div class="form-actions"><button class="btn primary" type="submit">Change password</button><span class="faint small">Everyone else signed in is signed out.</span></div>
        <div class="error-text" data-error></div>
      </form></section>`;

    // Two-step verification
    let twoStep;
    if (S.secCodes) {
      twoStep = `<div class="callout warn"><b>Save these recovery codes now.</b> Each signs you in once if you lose your phone. They won’t be shown again.</div>
        <ol class="sec-codes" id="sec-codes">${S.secCodes.map((c) => `<li><code>${esc(c)}</code></li>`).join('')}</ol>
        <pre id="sec-codes-raw" hidden>${esc(`Meridian recovery codes for ${x.username}\nEach works once.\n\n${S.secCodes.join('\n')}`)}</pre>
        <div class="form-actions"><button class="btn" data-action="copy" data-target="sec-codes-raw">Copy</button><button class="btn" data-action="save-codes">${ICON.download}Save as file</button><button class="btn primary" data-action="codes-done">I’ve saved them</button></div>`;
    } else if (x.two_factor) {
      twoStep = `<p class="muted small">Signing in with your password also needs a code from your authenticator app. ${plural(x.recovery_left ?? 0, 'recovery code')} left.</p>
        ${S.secForm === '2fa-off' || S.secForm === '2fa-recovery' ? `<form class="form sec-inline" data-form="${S.secForm}">
          <div class="form-row">${pwField('tf-pass', 'password', 'Your password', 'current-password')}${S.secForm === '2fa-off' ? '<div class="field"><label for="tf-code">Code or recovery code</label><input class="input" id="tf-code" name="code" inputmode="text" autocomplete="one-time-code" required maxlength="16"></div>' : ''}</div>
          <div class="form-actions"><button class="btn ${S.secForm === '2fa-off' ? 'danger' : 'primary'}" type="submit">${S.secForm === '2fa-off' ? 'Turn off two-step verification' : 'Make new recovery codes'}</button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div>
          ${S.secForm === '2fa-recovery' ? '<p class="fine">Your old recovery codes stop working.</p>' : ''}
          <div class="error-text" data-error></div></form>`
        : `<div class="form-actions"><button class="btn" data-action="sec-form" data-form-name="2fa-recovery">New recovery codes</button><button class="btn danger" data-action="sec-form" data-form-name="2fa-off">Turn off</button></div>`}`;
    } else if (S.secSetup) {
      twoStep = `<div class="sec-setup">
        <div class="sec-qr" role="img" aria-label="QR code for your authenticator app">${S.secSetup.qr}</div>
        <div class="min0">
          <ol class="sec-steps"><li>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</li><li>Scan this QR code, or enter the key below by hand.</li><li>Type the 6-digit code it shows, and your password.</li></ol>
          <div class="field"><label>Key</label><div class="secret-box"><code id="sec-key">${esc(S.secSetup.secret)}</code><button class="btn small" data-action="copy" data-target="sec-key">Copy</button></div></div>
          <form class="form" data-form="2fa-on">
            <div class="form-row"><div class="field"><label for="tf-code">6-digit code</label><input class="input" id="tf-code" name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="7"></div>${pwField('tf-pass', 'password', 'Your password', 'current-password')}</div>
            <div class="form-actions"><button class="btn primary" type="submit">Turn on</button><button class="btn ghost" type="button" data-action="sec-2fa-cancel">Cancel</button></div>
            <div class="error-text" data-error></div></form>
        </div></div>`;
    } else {
      twoStep = `<p class="muted small">Add a second step to signing in with your password: a 6-digit code from an authenticator app on your phone. Someone who learns your password still can’t get in.</p>
        <div class="form-actions"><button class="btn primary" data-action="sec-2fa-start">Set up two-step verification</button></div>`;
    }
    const twoStepCard = `<section class="card sec-card"><div class="card-head">${svg('<rect x="4" y="1.8" width="8" height="12.4" rx="1.6"/><path d="M7 11.6h2"/>')}<h3>Two-step verification</h3>${status(x.two_factor, 'On', 'Off')}</div>${twoStep}</section>`;

    // Google
    const g = x.google;
    let google;
    if (!g.configured) {
      google = `<p class="muted small">Sign in with your Google account instead of your password. Google needs to know which app is asking, so you register Meridian in your own Google Cloud account first. It’s free and takes a few minutes:</p>
        <ol class="sec-steps">
          <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console → APIs &amp; Services → Credentials</a> and pick or create a project.</li>
          <li>If asked, set up the consent screen (Google Auth Platform): app name “Meridian”, audience <b>External</b>, your email as the contact. Under <b>Audience → Test users</b>, add the Google account you’ll sign in with.</li>
          <li>Choose <b>Create credentials → OAuth client ID</b>, application type <b>Desktop app</b>, name it, and create it.</li>
          <li>Copy the <b>Client ID</b> and <b>Client secret</b> into the boxes below.</li>
        </ol>
        <form class="form" data-form="google-client">
          <div class="form-row"><div class="field"><label for="gc-id">Client ID</label><input class="input" id="gc-id" name="client_id" autocomplete="off" spellcheck="false" required placeholder="1234…apps.googleusercontent.com"></div>
            <div class="field"><label for="gc-secret">Client secret</label><input class="input" id="gc-secret" name="client_secret" type="password" autocomplete="off" spellcheck="false" required placeholder="GOCSPX-…"></div></div>
          <div class="form-row">${pwField('gc-pass', 'password', 'Your Meridian password', 'current-password')}</div>
          <div class="form-actions"><button class="btn primary" type="submit">Save</button><span class="faint small">The secret is encrypted on this computer.</span></div>
          <div class="error-text" data-error></div></form>`;
    } else if (!g.linked) {
      google = `<p class="muted small">Your Google client is set up (${esc(g.client_id.slice(0, 14))}…). Now link the Google account you’ll sign in with. Google’s page opens in your browser.</p>
        ${S.secLinking ? '<div class="si-wait"><span class="spin"></span><span>Waiting for Google in your browser…</span><button class="btn small ghost" data-action="sec-link-cancel">Cancel</button></div>'
          : S.secForm === 'link' ? `<form class="form sec-inline" data-form="google-link"><div class="form-row">${pwField('gl-pass', 'password', 'Your password', 'current-password')}</div>
          <div class="form-actions"><button class="btn google-btn" type="submit">${GOOGLE_G}<span>Continue to Google</span></button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div>
          <p class="faint small">A linked Google account can sign you in and set a new password, so linking one needs your password.</p><div class="error-text" data-error></div></form>`
          : `<div class="form-actions"><button class="btn google-btn" data-action="sec-form" data-form-name="link">${GOOGLE_G}<span>Link a Google account</span></button><button class="btn ghost" data-action="sec-form" data-form-name="remove-client">Remove client</button></div>`}
        ${S.secForm === 'remove-client' && !S.secLinking ? `<form class="form sec-inline" data-form="google-remove-client"><div class="form-row">${pwField('grc-pass', 'password', 'Your password', 'current-password')}</div>
          <div class="form-actions"><button class="btn danger" type="submit">Remove client</button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div><div class="error-text" data-error></div></form>` : ''}`;
    } else {
      google = `<p class="muted small">Linked to <b>${esc(g.email ?? 'your Google account')}</b>. “Continue with Google” on the sign-in page signs you in. When two-step verification is on, its code is asked for after Google too.</p>
        ${S.secForm === 'unlink' ? `<form class="form sec-inline" data-form="google-unlink"><div class="form-row">${pwField('gu-pass', 'password', 'Your password', 'current-password')}</div>
          <div class="form-actions"><button class="btn danger" type="submit">Unlink</button><button class="btn ghost" type="button" data-action="sec-form" data-form-name="">Cancel</button></div><div class="error-text" data-error></div></form>`
          : '<div class="form-actions"><button class="btn" data-action="sec-form" data-form-name="unlink">Unlink</button></div>'}`;
    }
    const googleCard = `<section class="card sec-card"><div class="card-head"><span class="sec-g">${GOOGLE_G}</span><h3>Sign in with Google</h3>${status(g.linked, 'Linked', g.configured ? 'Not linked' : 'Not set up')}</div>${google}</section>`;

    // Sessions
    const others = x.sessions.filter((t) => !t.current).length;
    const sessions = `<section class="card sec-card"><div class="card-head">${ICON.grid}<h3>Signed-in sessions</h3><span class="aside">${plural(x.sessions.length, 'session')}</span></div>
      <div class="rows">${x.sessions.map((t) => `<div class="row"><div class="status-ico ${t.current ? 's-ok' : 's-queued'}">${t.device.startsWith('Desktop') ? ICON.grid : ICON.external}</div>
        <div class="row-main"><div class="row-title">${esc(t.device)} ${t.current ? '<span class="tag accent">This session</span>' : ''}</div>
          <div class="row-sub">${esc(t.method === 'google' ? 'Signed in with Google' : t.method === 'google+2fa' ? 'Google and code' : t.method === 'password+2fa' ? 'Password and code' : 'Password')} · started ${esc(rel(t.created_at) ?? 'earlier')} · active ${esc(rel(t.last_seen) ?? 'earlier')} · ${t.persistent ? 'kept signed in' : 'ends when closed'}</div></div>
        ${t.current ? '' : `<button class="btn small" data-action="sec-end" data-id="${esc(t.id)}">Sign out</button>`}</div>`).join('')}</div>
      ${others ? `<div class="form-actions"><button class="btn" data-action="sec-end-others">Sign out everywhere else</button></div>` : ''}
    </section>`;

    return `${head}<div class="sec-grid">${password}${twoStepCard}${googleCard}${sessions}</div>
      <p class="fine">Signing in is limited to 10 tries per 15 minutes, and 20 wrong passwords lock the account for 15 minutes. Each new sign-in raises an alert. Turn those alerts on or off in <a href="#settings">Settings</a>.</p>`;
  },

  privacy() {
    const d = S.data;
    const p = S.privacyInfo;
    const head = `<div class="page-head"><div><h2>Privacy &amp; data</h2><p>What Meridian keeps, where your data goes, and how to control or delete it.</p></div></div>`;
    if (!p) return `${head}<section class="card"><div class="empty">Loading…</div></section>`;
    const dis = d.demo ? 'disabled' : '';
    const c = p.counts;
    const kv = (label, value, sub = '') => `<div class="pv-kv"><span>${esc(label)}</span><b class="num">${esc(value)}</b>${sub ? `<span class="faint small">${esc(sub)}</span>` : ''}</div>`;
    const mb = p.database_bytes == null ? 'Unknown' : p.database_bytes < 1e6 ? `${Math.max(1, Math.round(p.database_bytes / 1024))} KB` : `${(p.database_bytes / 1e6).toFixed(1)} MB`;
    const st = p.settings ?? {};
    const days = (n) => (n === 0 ? 'Keep until I delete it' : n === 365 ? '1 year' : `${n} days`);
    const pruned = p.last_pruned ? `Last clean-up ${rel(p.last_pruned.at)}: ${plural(p.last_pruned.tasks ?? 0, 'task')}, ${plural(p.last_pruned.conversations ?? 0, 'conversation')} and ${plural(p.last_pruned.alerts ?? 0, 'alert')} removed.` : '';
    const sw = (k, label, help) => `<label class="switch"><span><span class="switch-label">${esc(label)}</span><span class="faint small">${esc(help)}</span></span><input type="checkbox" data-privacy="${k}" ${st[k] !== false ? 'checked' : ''} ${dis}></label>`;
    return `${head}
      ${d.demo ? '<div class="callout warn">You’re looking at demo data elsewhere in the app. This page always describes your real data, and its controls are off while the demo is showing.</div>' : ''}
      <section class="card pv-hero">
        <span class="pv-badge">${ICON.shield}</span>
        <div class="min0"><h3>Your data stays on this computer</h3>
          <p>Everything the app keeps is in one folder on this computer. There’s no analytics, tracking or advertising, and nothing is sent to the makers of this app. Data leaves this computer only to the services you connect, and only when you use them.</p>
          <div class="pv-path"><code title="${esc(p.folder)}">${esc(p.folder)}</code>${p.desktop_app ? `<button class="btn small" data-action="open-data-folder">${ICON.folder}Open folder</button>` : ''}</div></div>
      </section>
      <div class="pv-grid">
        <section class="card"><div class="card-head">${ICON.folder}<h3>What’s kept here</h3><span class="aside">${esc(mb)}</span></div>
          <div class="pv-kvs">
            ${kv('Connected tools', c.tools, 'Names and budgets; keys are encrypted')}
            ${kv('Your tasks and results', c.tasks)}
            ${kv('Files tasks changed', c.changed_files ?? 0, 'Which files, the lines added and removed, and earlier copies for Put back (30 days)')}
            ${kv('Ratings you gave', c.ratings ?? 0, 'Good or Not good on an AI’s work; the last 90 days steer Automatic')}
            ${kv('Sessions from AI apps', c.sessions, st.read_sessions === false ? 'Off' : 'When, where, model, tokens')}
            ${kv('Assistant conversations', c.conversations)}
            ${kv('Alerts', c.alerts)}
            ${kv('Activity entries', c.activity)}
            ${kv('Routing notes', c.routing, 'Which AI took a request, and why')}
            ${kv('Automations', c.automations)}
            ${kv('Days of usage totals', c.usage_days, 'Numbers only')}
          </div>
          <p class="fine">Your password is stored only as a salted hash. API keys are encrypted with a key kept in the same folder. Backups never include either.</p>
        </section>
        <section class="card"><div class="card-head">${ICON.external}<h3>Where data goes</h3></div>
          <ol class="pv-flows">${p.flows.map((f) => `<li><b>${esc(f.to)}</b><span>${esc(f.what)}</span><span class="faint small">${esc(f.when)} ${esc(f.terms)}</span></li>`).join('')}</ol>
        </section>
      </div>
      <section class="card"><div class="card-head">${ICON.gear}<h3>Controls</h3></div>
        <div class="switch"><span><span class="switch-label">Keep finished work for</span><span class="faint small">Finished tasks and their results, conversations, alerts, activity and routing notes older than this are deleted once a day. Running work, automations, tools and usage totals are kept. ${esc(pruned)}</span></span>
          <select class="input pv-select" data-privacy="retention_days" aria-label="Keep finished work for" ${dis}>${p.retention_choices.map((n) => `<option value="${n}" ${st.retention_days === n ? 'selected' : ''}>${esc(days(n))}</option>`).join('')}</select></div>
        ${sw('read_sessions', 'List sessions from AI apps on this computer', 'Read from each app’s own logs: when and where it ran, the model and tokens. Off removes them here; the apps’ own history isn’t touched.')}
        ${sw('session_titles', 'Name sessions after their first message', 'Off lists them as “Claude Code session” and so on, without what you typed.')}
        <p class="fine">Alerts, Windows notifications and the update check are in <a href="#settings">Settings</a>.</p>
      </section>
      <section class="card"><div class="card-head">${ICON.download}<h3>Your copy, and deleting everything</h3></div>
        <p class="muted small">Download everything in a readable file you can keep or move: tools, tasks and results, conversations, alerts, automations and settings. It never includes your password or keys.</p>
        <div class="form-actions"><button class="btn" data-action="backup-download" ${dis}>${ICON.download}Download a copy</button>
          ${S.eraseOpen ? '' : `<button class="btn danger" data-action="erase-open" ${dis}>${ICON.trash}Delete everything…</button>`}</div>
        ${S.eraseOpen ? `<form class="pv-erase" data-form="erase">
          <p><b>This permanently deletes everything Meridian keeps</b>: your account, tools and keys, usage, tasks and results, conversations, alerts, automations and settings. It can’t be undone. The AI apps you connected and their own history aren’t affected, and neither are copies in your Cloud Runner: delete those first in Settings → Cloud sync. The app then starts over as if newly installed.</p>
          <div class="form-row"><div class="field"><label for="er-pass">Your password</label><input class="input" id="er-pass" name="password" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="er-confirm">Type DELETE to confirm</label><input class="input" id="er-confirm" name="confirm" autocomplete="off" required pattern="DELETE" spellcheck="false"></div></div>
          <div class="form-actions"><button class="btn danger" type="submit">${ICON.trash}Delete everything</button><button class="btn ghost" type="button" data-action="erase-cancel">Keep my data</button></div>
          <div class="error-text" data-error></div></form>` : ''}
      </section>
      <section class="card pv-about"><div class="card-head">${ICON.info}<h3>About</h3><span class="aside">Version ${esc(d.update?.current ?? '')}</span></div>
        <p><b>AI-generated content.</b> Chat replies, task results, AI team work, merged answers and the daily summary are written by AI models from other companies, and each is labelled with the AI that wrote it. They can be wrong or out of date, so check anything important before relying on it.</p>
        <p><b>Your accounts.</b> Work you run here counts toward your plans and follows each provider’s terms and privacy policy. Only connect accounts you’re allowed to use, and only give an AI team folders you’re allowed to change.</p>
        <p><b>Not affiliated.</b> Meridian isn’t made, endorsed or sponsored by Anthropic, OpenAI, Google, GitHub, Microsoft, Anysphere or Perplexity. Their product names are trademarks of their owners and appear only to identify the tools you connect. The coloured initials aren’t their logos.</p>
        <details class="pv-licenses"><summary>Open-source software in this app</summary>
          <ul>${[['Electron', 'MIT'], ['Express', 'MIT'], ['Chart.js', 'MIT'], ['Anthropic SDK for TypeScript', 'MIT'], ['Inter typeface', 'SIL Open Font License 1.1'], ['Node.js', 'MIT and others']].map(([n, l]) => `<li>${esc(n)} <span class="faint">· ${esc(l)}</span></li>`).join('')}</ul>
          <p class="fine">Each package’s licence ships with it in the app’s files.</p></details>
      </section>`;
  },

  settings() {
    const d = S.data;
    const st = d.settings;
    const dis = d.demo ? 'disabled' : '';
    const theme = readStore('acc-theme') ?? 'system';
    // Where each AI app stands on this computer, so the box says which ones one click connects.
    if (S.local === null && !d.demo) loadLocal().then(() => S.page === 'settings' && renderPage());
    const onPc = (e) => (e.integration_id || e.ready ? null : S.local?.find((l) => l.id === e.id) ?? null);
    // The reasons say "in Settings"; here the key box is further down this page.
    const here = (r) => String(r ?? '').replace(/ in Settings\.$/, ' below.');
    const engineNote = (e) => {
      if (e.ready) return `Ready · ${e.via}`;
      const l = onPc(e);
      if (!l) return here(e.reason);
      if (l.installed && l.signed_in) return 'Signed in on this computer. One click connects it.';
      if (l.installed) return 'Installed, not signed in. Connect, then sign in.';
      return 'Not installed. Connect to see how to install it.';
    };
    return `<div class="page-head"><div><h2>Settings</h2><p>The assistant, alerts, appearance and your account.</p></div></div>
      <nav class="jump-links" aria-label="On this page"><span class="faint small">On this page</span>${SETTINGS_JUMPS.filter(([id]) => id !== 'set-desktop' || d.desktop_app).map(([id, label]) => `<button type="button" class="chip" data-action="jump-to" data-to="${id}">${label}</button>`).join('')}</nav>
      ${d.demo ? '<div class="callout warn">Settings are read-only while demo data is showing.</div>' : ''}
      <div class="grid-2">
        <section class="card span-2" id="set-assistant" tabindex="-1"><div class="card-head">${ICON.chat}<h3>Assistant</h3></div>
          <p class="muted small">The chat, background tasks and the daily summary run through one AI. Apps signed in with your own account need no API key; their usage counts toward your plan.</p>
          <div class="engine-list" role="radiogroup" aria-label="Which AI the assistant uses">
            <label class="engine-opt ${st.assistant_engine === 'auto' ? 'on' : ''}"><input type="radio" name="engine" value="auto" data-action-change="set-engine" ${st.assistant_engine === 'auto' ? 'checked' : ''} ${dis}>
              <span class="logo sm hue-brand">${ICON.spark}</span><span class="min0"><b>Automatic</b><span class="faint small block">Each request goes to the AI best suited to it, using your plans first. Details in Smart routing below.</span></span></label>
            ${d.engines.map((e) => `<label class="engine-opt ${st.assistant_engine === e.id ? 'on' : ''} ${e.ready ? '' : 'off'}"><input type="radio" name="engine" value="${e.id}" data-action-change="set-engine" ${st.assistant_engine === e.id ? 'checked' : ''} ${e.ready ? '' : 'disabled'} ${dis}>
              ${engineLogo(e, 'sm')}<span class="min0"><b>${esc(e.label)}</b><span class="faint small block">${esc(engineNote(e))}</span></span>
              ${!e.ready && e.kind === 'cli' && !d.demo ? (e.integration_id ? `<a class="btn small" href="#tool-${e.integration_id}">Set up</a>` : `<button class="btn small ${onPc(e)?.installed && onPc(e)?.signed_in ? 'primary' : ''}" type="button" data-action="connect-local" data-id="${e.id}">Connect</button>`) : ''}</label>`).join('')}
          </div>
          <label class="switch summary-switch"><span><span class="switch-label">Write the daily summary with AI</span><span class="faint small">One short request to the AI above every ${esc(st.summary_interval_hours)} hours. Off: the summary is built from your data by fixed rules, with no AI use.</span></span><input type="checkbox" data-summary-mode ${st.summary_mode !== 'rules' ? 'checked' : ''} ${dis}></label>
        </section>

        <section class="card span-2" id="set-routing" tabindex="-1"><div class="card-head">${ICON.pulse}<h3>Smart routing</h3></div>
          <p class="muted small">On Automatic, each request goes to the AI best suited to its kind of task, using your plans before any API key and passing over AIs at their limit or failing. Pick an AI here to always use it for that kind of task; Automatic still steps in if it’s at its limit or its last run failed.</p>
          <div class="role-grid">${Object.entries(d.task_kinds ?? {}).map(([kind, label]) => {
            const cur = st.route_prefs?.[kind] ?? 'auto';
            return `<label class="role-opt"><span class="min0"><b>${esc(label)}</b></span>
              <select class="input" data-route-pref="${kind}" ${dis} aria-label="Preferred AI for ${esc(label)}">
                <option value="auto" ${cur === 'auto' ? 'selected' : ''}>Automatic</option>
                ${d.engines.map((e) => `<option value="${e.id}" ${cur === e.id ? 'selected' : ''} ${e.ready || cur === e.id ? '' : 'disabled'}>${esc(e.label)}${e.ready ? '' : ` · ${esc(here(e.reason))}`}</option>`).join('')}
              </select></label>`;
          }).join('')}</div>
          <label class="switch summary-switch"><span><span class="switch-label">Let my ratings steer Automatic</span><span class="faint small">Your Good and Not good from the last 90 days lean each kind of work toward the AIs whose work you like, by up to 10%. Off keeps your ratings but stops using them. <a href="#stats">See what they changed</a> · <button type="button" class="link" data-action="ratings-csv" data-all="1" ${dis}>Download all my ratings (CSV)</button></span></span><input type="checkbox" data-setting="ratings_steer" ${st.ratings_steer !== false ? 'checked' : ''} ${dis}></label>
          <label class="switch summary-switch"><span><span class="switch-label">Ask me to rate recent work</span><span class="faint small">Overview says when finished work from the last two weeks is waiting for your rating, and Statistics lists up to three of those tasks with Good and Not good beside each.</span></span><input type="checkbox" data-setting="ratings_ask" ${st.ratings_ask !== false ? 'checked' : ''} ${dis}></label>
        </section>

        <section class="card span-2" id="set-team" tabindex="-1"><div class="card-head">${ICON.team}<h3>AI team</h3></div>
          <p class="muted small">For AI team tasks, your connected AIs split the work by role. Automatic gives each role to the best-suited AI that’s ready: Codex plans and reviews, Claude Code builds and fixes, and Gemini CLI debugs, with the others filling in. The reviewer is a different AI from the builder whenever one is available.</p>
          <div class="role-grid">${TEAM_ORDER.map(([role]) => {
            const r = d.team.roles[role];
            const now = d.team.lineup?.[role];
            const cur = st.team_roles?.[role] ?? 'auto';
            return `<label class="role-opt"><span class="min0"><b>${esc(r.title)}</b><span class="faint small block">${esc(r.does)}</span></span>
              <select class="input" data-team-role="${role}" ${dis} aria-label="${esc(r.title)}">
                <option value="auto" ${cur === 'auto' ? 'selected' : ''}>Automatic${now ? ` (${esc(now.label)})` : ''}</option>
                ${d.engines.map((e) => `<option value="${e.id}" ${cur === e.id ? 'selected' : ''} ${e.ready ? '' : 'disabled'}>${esc(e.label)}${e.ready ? '' : ` · ${esc(here(e.reason))}`}</option>`).join('')}
              </select></label>`;
          }).join('')}</div>
          <div class="lineup-label">Right now</div>${lineupStrip(d.team.lineup)}
        </section>

        <section class="card" id="set-key" tabindex="-1"><div class="card-head">${ICON.key}<h3>Claude API key (optional)</h3></div>
          <form class="form" data-form="summary">
            <p class="muted small">Only needed if you want the assistant to use the Claude API instead of an app signed in with your account. Use a regular API key, not the Admin key. Requests use Claude Opus 5.5 and are billed per token.</p>
            <div class="field"><label for="s-key">Claude API key</label><input class="input" id="s-key" name="summary_key" type="password" autocomplete="off" placeholder="${st.summary_key_set ? `Saved: ${esc(st.summary_key_hint)}` : 'sk-ant-…'}" ${dis}>
              <span class="help">${st.summary_key_set ? 'Leave empty to keep the saved key.' : 'Stored encrypted on this computer.'}</span></div>
            <div class="field"><label for="s-int">Regenerate the daily summary every (hours)</label><input class="input" id="s-int" name="summary_interval_hours" type="number" min="1" max="168" value="${esc(st.summary_interval_hours)}" ${dis}>
              <span class="help">Each AI summary is one short request.</span></div>
            <label class="switch"><span><span class="switch-label">Let Claude search the web</span><span class="faint small">With the Claude API key only. Searches are billed on top of tokens.</span></span><input type="checkbox" data-setting="assistant_web_search" ${st.assistant_web_search ? 'checked' : ''} ${dis}></label>
            <div class="form-actions"><button class="btn primary" type="submit" ${dis}>Save</button>
              ${st.summary_key_set ? `<button class="btn danger" type="button" data-action="remove-summary-key" ${dis}>Remove key</button>` : ''}
              <button class="btn" type="button" data-action="refresh-summary" ${dis}>Generate summary now</button></div>
            <div class="error-text" data-error></div>
          </form></section>

        <section class="card" id="set-budgets" tabindex="-1"><div class="card-head">${ICON.chart}<h3>Budgets and syncing</h3></div>
          <form class="form" data-form="alerts">
            <div class="form-row">
              <div class="field"><label for="s-ceil">Monthly ceiling, all tools ($)</label><input class="input" id="s-ceil" name="monthly_ceiling_usd" type="number" min="0" step="0.01" value="${esc(st.monthly_ceiling_usd ?? '')}" placeholder="None" ${dis}></div>
              <div class="field"><label for="s-warn">Warn at (% of a budget)</label><input class="input" id="s-warn" name="usage_warn_pct" type="number" min="1" max="99" value="${esc(st.usage_warn_pct)}" ${dis}></div>
            </div>
            <label class="switch"><span><span class="switch-label">Pause automations at the ceiling</span><span class="faint small">When reported spending passes the monthly ceiling, nothing runs on a schedule until you turn automations back on. Once a month: if you turn them back on, they keep running.</span></span><input type="checkbox" name="pause_at_ceiling" ${st.pause_at_ceiling ? 'checked' : ''} ${dis}></label>
            <div class="form-row">
              <div class="field"><label for="s-spike">Unusual spending at (× weekly average)</label><input class="input" id="s-spike" name="spike_multiplier" type="number" min="1.2" max="20" step="0.1" value="${esc(st.spike_multiplier)}" ${dis}></div>
              <div class="field"><label for="s-sync">Sync API tools every (minutes)</label><input class="input" id="s-sync" name="sync_minutes" type="number" min="5" max="1440" value="${esc(st.sync_minutes)}" ${dis}></div>
            </div>
            <div class="form-actions"><button class="btn primary" type="submit" ${dis}>Save</button></div>
            <div class="error-text" data-error></div>
          </form></section>

        <section class="card" id="set-alerts" tabindex="-1"><div class="card-head">${ICON.bell}<h3>Alerts</h3></div>
          ${Object.entries(NOTIFY_LABELS).map(([k, [label, help]]) => `<label class="switch"><span><span class="switch-label">${esc(label)}</span><span class="faint small">${esc(help)}</span></span><input type="checkbox" id="n-${k}" data-notify="${k}" ${st.notify[k] ? 'checked' : ''} ${dis}></label>`).join('')}
        </section>

        ${d.desktop_app ? `<section class="card" id="set-desktop" tabindex="-1"><div class="card-head">${ICON.grid}<h3>Desktop app</h3></div>
          ${[
            ['keep_running', 'Keep running when the window is closed', 'Tasks, the AI team, syncs and alerts keep going. Open it again from the icon in the system tray, and quit it there.'],
            ['open_at_login', 'Start when you sign in to Windows', 'Starts in the system tray, so syncs and alerts run from the moment you sign in.'],
            ['notifications', 'Windows notifications', 'Show new alerts, such as a finished AI team task, as Windows notifications while the app isn’t in front.'],
            ['check_updates', 'Check for updates', 'Looks for a new version every few hours and lets you know. Nothing installs until you choose to.'],
          ].map(([k, label, help]) => `<label class="switch"><span><span class="switch-label">${esc(label)}</span><span class="faint small">${esc(help)}</span></span><input type="checkbox" data-desktop="${k}" ${st.desktop?.[k] ? 'checked' : ''} ${dis}></label>`).join('')}
          ${(() => {
            const cur = st.desktop?.shortcut ?? 'off';
            const busy = cur !== 'off' && d.shortcut && !d.shortcut.registered;
            return `<div class="switch"><span><span class="switch-label">Shortcut from anywhere</span><span class="faint small">${busy ? `<span class="warn-text">Another program is using ${esc(cur)}. Choose other keys, or close that program: Meridian tries again every minute.</span>` : 'Brings Meridian forward with the chat ready to type in, from any program. Off unless you choose keys.'}</span></span>
              <select class="input pv-select" data-desktop-shortcut aria-label="Shortcut from anywhere" ${dis}>${['off', 'Ctrl+Alt+M', 'Ctrl+Alt+Space', 'Ctrl+Shift+Space'].map((k) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${k === 'off' ? 'Off' : esc(k)}</option>`).join('')}</select></div>`;
          })()}
          ${(() => {
            const q = st.desktop?.quiet ?? 'off';
            const label = (v) => (v === 'off' ? 'Off' : v.split('-').map((h) => hour12(Number(h))).join(' to '));
            return `<div class="switch"><span><span class="switch-label">Quiet hours</span><span class="faint small">No Windows notifications between these times. Alerts still wait on the Alerts page.</span></span>
              <select class="input pv-select" data-desktop-quiet aria-label="Quiet hours" ${dis}>${QUIET_HOURS.map((v) => `<option value="${v}" ${q === v ? 'selected' : ''}>${label(v)}</option>`).join('')}</select></div>`;
          })()}
        </section>` : ''}

        ${updateCard(d)}

        <section class="card" id="set-backup" tabindex="-1"><div class="card-head">${ICON.download}<h3>Backup</h3></div>
          <p class="muted small">Save your tools, tasks and their results, conversations, alerts and settings to a file. Backups never include your password, API keys or ingest tokens, so a backup file is safe to keep, and you add keys again after restoring.</p>
          <div class="form-actions"><button class="btn" data-action="backup-download" ${dis}>${ICON.download}Download a backup</button>
            <label class="btn ${d.demo ? 'disabled' : ''}">${ICON.folder}Restore from a backup…<input type="file" accept="application/json,.json" data-action-change="backup-file" hidden ${dis}></label></div>
          <div id="restore-confirm"></div>
        </section>

        ${cloudSyncCard(d)}

        <section class="card" id="set-account" tabindex="-1"><div class="card-head">${ICON.sun}<h3>Appearance, demo and account</h3></div>
          <div class="switch"><span><span class="switch-label">Theme</span><span class="faint small">Saved on this device</span></span>
            <div class="seg" role="group" aria-label="Theme">${['system', 'dark', 'light'].map((v) => `<button type="button" class="seg-btn" data-action="set-theme" data-theme="${v}" aria-pressed="${theme === v}">${cap1(v)}</button>`).join('')}</div></div>
          <label class="switch"><span><span class="switch-label">Show demo data</span><span class="faint small">Sample tools and tasks, labeled as demo. Your data is untouched.</span></span><input type="checkbox" id="s-demo" data-action-change="toggle-demo" ${S.demo ? 'checked' : ''}></label>
          <div class="switch static"><span>Signed in as <b>${esc(S.user.username)}</b></span><button class="btn small" data-action="logout">Sign out</button></div>
        </section>
      </div>`;
  },
};

// Quiet hours for Windows notifications (server/util.js keeps the same list), and an hour as "10 pm".
const QUIET_HOURS = ['off', '21-7', '22-7', '23-8', '22-9'];
const hour12 = (h) => (h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);

// Settings sections, in page order, for the "On this page" links.
const SETTINGS_JUMPS = [['set-assistant', 'Assistant'], ['set-routing', 'Smart routing'], ['set-team', 'AI team'], ['set-key', 'API key'], ['set-budgets', 'Budgets'], ['set-alerts', 'Alerts'], ['set-desktop', 'Desktop app'], ['set-backup', 'Backup'], ['set-account', 'Account']];

/** Scrolls Settings to one of its sections and moves focus there, opening Settings first if need be. */
async function jumpToSetting(id) {
  if (!SETTINGS_JUMPS.some(([j]) => j === id)) return;
  if (S.page !== 'settings') {
    location.hash = '#settings';
    for (let i = 0; i < 30 && !document.getElementById(id); i++) await new Promise((r) => setTimeout(r, 50));
  }
  const sec = document.getElementById(id);
  if (!sec) return;
  sec.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  sec.focus({ preventScroll: true });
}

function taskGroups(d) {
  const groups = {
    all: d.tasks,
    pinned: d.tasks.filter((t) => t.pinned),
    running: d.tasks.filter((t) => t.status === 'running'),
    upcoming: d.tasks.filter((t) => t.status === 'queued' || t.status === 'scheduled'),
    completed: d.tasks.filter((t) => t.status === 'completed' && t.kind !== 'session'),
    failed: d.tasks.filter((t) => t.status === 'failed'),
    team: d.tasks.filter((t) => t.kind === 'team'),
    sessions: d.tasks.filter((t) => t.kind === 'session'),
    // What you rate here stays in the list until you leave it, so you can change your mind or say why.
    torate: d.tasks.filter((t) => t.to_rate || (S.taskFilter === 'torate' && S.rateKept?.has(String(t.id)))),
    notgood: d.tasks.filter((t) => t.rated?.down > 0),
  };
  const labels = { all: 'All', pinned: 'Pinned', running: 'Running', upcoming: 'Upcoming', completed: 'Completed', failed: 'Failed', team: 'AI team', sessions: 'Sessions', torate: 'To rate', notgood: 'Rated Not good' };
  // Shown only when there's something in it, except the one you're looking at.
  for (const k of ['pinned', 'team', 'sessions', 'torate', 'notgood']) if (!groups[k].length && S.taskFilter !== k) delete groups[k];
  return { groups, labels };
}

// ── Projects (server/projects.js): folders your AI apps worked in, and resuming their sessions ──
function projectListHtml() {
  const all = S.projects?.projects ?? [];
  if (!all.length) return `<section class="card">${emptyBlock('No projects yet', 'When Claude Code, Codex, Gemini CLI or GitHub Copilot work in a folder on this computer, it shows up here with its sessions.')}</section>`;
  const q = (S.projectQuery ?? '').trim().toLowerCase();
  const has = (v) => v != null && String(v).toLowerCase().includes(q);
  const list = !q ? all : all.map((p) => {
    const hit = has(p.name) || has(p.folder);
    const items = hit ? p.items : p.items.filter((i) => has(i.name) || has(i.app.name) || has(i.model));
    return hit || items.length ? { ...p, items, more: hit ? p.more : 0 } : null;
  }).filter(Boolean);
  if (!list.length) return `<section class="card">${emptyBlock('No matches', `No project or session matches “${S.projectQuery.trim()}”.`)}</section>`;
  // Folders that are gone (deleted clones, test folders) wait in their own section at the bottom, closed at first.
  const gone = list.filter(isGoneProject);
  const count = q ? `<p class="faint small search-count">${list.length} of ${plural(all.length, 'project')}</p>` : '';
  const shown = count + list.filter((p) => !isGoneProject(p)).map((p) => projectCard(p, Boolean(q))).join('');
  if (!gone.length) return shown;
  const open = Boolean(q) || S.projectsGoneOpen;
  return `${shown}<div class="proj-gone${open ? ' open' : ''}">
    <button class="proj-gone-head" data-action="projects-gone-toggle" aria-expanded="${open}">${ICON.chevron}<span>${plural(gone.length, 'project')} whose folder no longer exists</span></button>
    ${open ? gone.map((p) => projectCard(p, Boolean(q))).join('') : ''}</div>`;
}

const isGoneProject = (p) => Boolean(p.folder) && !p.exists;
/** The project open at first: the most recently active one whose folder still exists. */
const firstProjectKey = () => (S.projects?.projects ?? []).find((p) => !isGoneProject(p))?.key ?? null;

function projectCard(p, searching) {
  const first = firstProjectKey();
  const open = searching || (S.projectOpen ? S.projectOpen.has(p.key) : p.key === first);
  const apps = p.apps.map((a) => `<span class="proj-app" title="${esc(a.name)}: ${esc(plural(a.sessions, a.id === 'team' || a.id === 'claude-api' ? 'task' : 'session'))}">${logo({ adapter: a.id, vendor: a.vendor, name: a.name }, 'xs')}<span class="num">${a.sessions}</span></span>`).join('');
  const facts = [plural(p.sessions, 'session'), p.tasks ? plural(p.tasks, 'Meridian task') : null, p.tokens != null ? `${fmtNum(p.tokens)} tokens` : null, p.last_at ? `active ${rel(p.last_at)}` : null, projectRatingsText(p.ratings)].filter(Boolean).join(' · ');
  const tags = `${p.running ? ' <span class="tag accent">Active now</span>' : ''}${p.folder && !p.exists ? ' <span class="tag">Folder gone</span>' : ''}`;
  return `<section class="card proj${open ? ' open' : ''}">
    <button class="proj-head" data-action="project-toggle" data-key="${esc(p.key)}" aria-expanded="${open}">
      <span class="proj-ico">${ICON.folder}</span>
      <span class="proj-main"><span class="proj-name">${esc(p.name)}${tags}</span>
        <span class="proj-path">${p.folder ? esc(p.folder) : 'These sessions didn’t record a folder.'}</span>
        <span class="proj-facts">${esc(facts)}</span></span>
      <span class="proj-apps">${apps}</span>
      <span class="proj-chev">${ICON.chevron}</span>
    </button>
    ${open ? `<div class="proj-body">
      <div class="rows">${p.items.map(projectItem).join('')}</div>
      ${p.more ? `<p class="faint small">${plural(p.more, 'older session')} not shown.</p>` : ''}
      ${p.open_task_id && S.data.desktop_app && !S.data.demo ? `<div class="form-actions"><button class="btn small" data-action="open-task-folder" data-id="${p.open_task_id}">${ICON.folder}Open folder</button></div>` : ''}
    </div>` : ''}
  </section>`;
}

/** Your ratings of a project's Meridian tasks, for its card: "2 rated Good · 1 to rate". */
function projectRatingsText(r) {
  if (!r) return null;
  return [r.good ? `${r.good} rated Good` : null, r.poor ? `${r.poor} rated Not good` : null, r.to_rate ? `${r.to_rate} to rate` : null].filter(Boolean).join(' · ') || null;
}

function projectItem(i) {
  const st = i.kind === 'session' ? SESSION_STATUS[i.status] ?? SESSION_STATUS.completed : TASK_STATUS[i.status] ?? TASK_STATUS.completed;
  const sub = [i.app.name, i.last_at ? rel(i.last_at) : null, i.tokens != null ? `${fmtNum(i.tokens)} tokens` : null, i.model].filter(Boolean).join(' · ');
  return `<div class="row proj-item">
    ${logo({ adapter: i.app.id, vendor: i.app.vendor, name: i.app.name }, 'xs')}
    <div class="row-main"><button class="link proj-item-title" data-action="open-task" data-id="${i.task_id}">${esc(i.name)}</button>${ratedMark(i.rated)}
      <div class="row-sub">${esc(sub)}${i.resume_why ? ` · <span class="faint" title="${esc(i.resume_why)}">can’t be resumed</span>` : ''}</div>
      ${i.rate && !S.data.demo && (!i.rated || S.ratedHere?.has(String(i.task_id))) ? rateRow(i.task_id, i.rate.part, i.rate.engine, i.rate.engine_label, i.rate.current) : ''}</div>
    <div class="row-end">${pill(st.pill, st.label)}${!i.resume ? '' : S.data.demo ? `<button class="btn small" disabled title="Demo data is read-only. With your own sessions this runs ${esc(i.resume.command)} in the project’s folder.">${ICON.play}Resume</button>`
      : `<button class="btn small" data-action="resume-session" data-id="${i.task_id}" title="Runs ${esc(i.resume.command)} in the project’s folder">${ICON.play}Resume</button>`}</div>
  </div>`;
}

/** The task list for the current filter and search, so typing in the search box only redraws the list. */
function taskListHtml(groups, labels) {
  const d = S.data;
  const q = (S.taskQuery ?? '').trim().toLowerCase();
  let list = groups[S.taskFilter] ?? groups.all;
  const total = list.length;
  // Searching also finds what you said was wrong ("too slow"), for tasks you rated Not good.
  // Pinned work comes first, in its usual order.
  list = [...list.filter((t) => t.pinned), ...list.filter((t) => !t.pinned)];
  if (S.taskTag) list = list.filter((t) => hasTag(t, S.taskTag));
  if (S.taskRemind) list = list.filter((t) => t.remind_at);
  if (q) list = list.filter((t) => [t.name, t.tool_name, t.description, t.step, t.error, t.runner_label, t.note, ...(t.tags ?? []), ...(t.rated?.why ?? []).map((x) => RATE_REASONS[x])].some((v) => v && String(v).toLowerCase().includes(q)));
  const count = q && list.length ? `<p class="faint small search-count">${list.length} of ${plural(total, 'task')}</p>` : '';
  // To rate: Good and Not good right in the list, so you can go down it without opening each task.
  const rateHere = S.taskFilter === 'torate' && !d.demo && !S.selecting;
  const sel = S.selecting && !d.demo;
  const row = (t) => {
    if (sel) return `<div class="sel-line ${S.selected?.has(t.id) ? 'on' : ''}"><label class="sel-box"><input type="checkbox" data-select-task="${t.id}" ${S.selected?.has(t.id) ? 'checked' : ''} aria-label="Select ${esc(t.name)}"></label>${taskRow(t)}</div>`;
    const r = rateHere ? t.rate ?? S.rateKept?.get(String(t.id)) : null;
    return r ? `<div class="notif-rated">${taskRow(t)}<div class="notif-rate">${rateRow(t.id, r.part, r.engine, r.engine_label, r.current)}</div></div>` : taskRow(t);
  };
  const top = `${sel ? selectBar(list) : ''}${S.taskFilter === 'failed' && !q ? failureInsights(list) : ''}`;
  if (list.length) return `${top}${count}<div class="rows">${list.map(row).join('')}</div>`;
  if (q) return emptyBlock('No matching tasks', `Nothing ${S.taskFilter === 'all' ? '' : `in ${labels[S.taskFilter]?.toLowerCase()} `}matches “${S.taskQuery.trim()}”.`);
  return d.tasks.length
    ? S.taskFilter === 'torate' ? emptyBlock('Nothing waiting for your rating', 'Every finished task here has your Good or Not good.')
      : S.taskFilter === 'notgood' ? emptyBlock('Nothing rated Not good', 'Tasks you rate Not good, in any part, are listed here with what was wrong.') : emptyBlock(`No ${labels[S.taskFilter]?.toLowerCase() ?? ''} tasks`, 'Try another filter.')
    : emptyBlock('No tasks yet', 'Connect Claude Code, Codex, Gemini or GitHub Copilot to see their sessions, have your scripts report tasks, or start an assistant or AI team task.');
}

/** Selects or unselects one task in Select mode, keeping focus where it was. */
function toggleSelected(id) {
  const onBox = document.activeElement?.dataset?.selectTask != null;
  S.selected.has(id) ? S.selected.delete(id) : S.selected.add(id);
  S.selDelete = false;
  refreshTaskList();
  $(onBox ? `[data-select-task="${id}"]` : `#task-list [data-action="open-task"][data-id="${id}"]`)?.focus();
}

/** What you asked a task to do, without the "Folder: …" line an AI team adds to it (the folder is its own field). */
const askedOf = (t) => String(t.description ?? '').replace(/\n\nFolder: [^\n]*$/, '');

/** Redraws the task list in place (search, selecting), keeping the rest of the page. */
function refreshTaskList() {
  const box = $('#task-list');
  if (!box || !S.data) return;
  const { groups, labels } = taskGroups(S.data);
  box.innerHTML = taskListHtml(groups, labels);
}

/**
 * Select mode on Tasks: what's selected and what you can do with it. Delete asks first and leaves out sessions and
 * work that's still going, which can't be deleted here.
 */
function selectBar(list) {
  const ids = new Set(S.data.tasks.map((t) => t.id));
  for (const id of S.selected) if (!ids.has(id)) S.selected.delete(id);
  const picked = S.data.tasks.filter((t) => S.selected.has(t.id));
  const n = picked.length;
  const deletable = picked.filter((t) => t.controls.includes('delete')).length;
  const allShown = list.length && list.every((t) => S.selected.has(t.id));
  if (S.selDelete && deletable) {
    return `<div class="sel-bar callout err inline" role="group" aria-label="Delete selected tasks"><span class="grow">Delete ${plural(deletable, 'task')} with ${deletable === 1 ? 'its' : 'their'} results? It can’t be undone.${deletable < n ? ` ${n - deletable} of those selected can’t be deleted (sessions and work still going) and stay.` : ''}</span>
      <button class="btn small danger" data-action="sel-delete">Delete</button><button class="btn small ghost" data-action="sel-delete-cancel">Keep</button></div>`;
  }
  return `<div class="sel-bar" role="group" aria-label="Selected tasks"><span class="grow small"><b class="num">${n}</b> selected</span>
    <button class="btn small ghost" data-action="sel-all">${allShown ? 'Select none' : `Select all ${list.length} shown`}</button>
    <button class="btn small" data-action="sel-pin" data-pin="1" ${n ? '' : 'disabled'}>${ICON.pin}Pin</button>
    <button class="btn small" data-action="sel-pin" data-pin="0" ${n ? '' : 'disabled'}>Unpin</button>
    <button class="btn small" data-action="sel-compare" ${n === 2 ? '' : 'disabled'} title="${n === 2 ? 'Their results side by side' : 'Select two tasks to compare'}">${ICON.columns}Compare</button>
    <form class="sel-tag" data-form="sel-tag"><input class="input" name="tag" maxlength="24" placeholder="Tag" aria-label="Tag for the selected tasks" required ${n ? '' : 'disabled'}><button class="btn small" type="submit" ${n ? '' : 'disabled'}>${ICON.tag}Add tag</button></form>
    <button class="btn small danger-ghost" data-action="sel-delete-ask" ${deletable ? '' : 'disabled'} title="${deletable ? '' : 'Sessions and work still going can’t be deleted'}">${ICON.trash}Delete</button></div>`;
}

/**
 * Above the Failed list: which AI or tool most of the failures came from and the errors that keep coming back, from
 * the failed tasks listed. Errors are matched on their first line with numbers left out, and shown as written.
 */
function failureInsights(list) {
  const failed = list.filter((t) => t.status === 'failed');
  if (failed.length < 2) return '';
  const top = (key) => {
    const m = new Map();
    for (const t of failed) {
      const k = key(t);
      if (!k) continue;
      const cur = m.get(k.id) ?? { n: 0, label: k.label };
      cur.n++;
      m.set(k.id, cur);
    }
    return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 3);
  };
  const who = top((t) => ({ id: t.runner_label ?? t.tool_name, label: t.runner_label ?? t.tool_name }));
  const why = top((t) => {
    const line = String(t.error ?? '').split('\n')[0].trim();
    return line ? { id: line.toLowerCase().replace(/\d+/g, '#').slice(0, 120), label: line.length > 140 ? `${line.slice(0, 139)}…` : line } : null;
  }).filter((x) => x.n > 1);
  const li = (x) => `<li><span class="num">${x.n}×</span><span class="min0">${esc(x.label)}</span></li>`;
  return `<div class="fail-insights"><div><h4>Where they failed</h4><ul>${who.map(li).join('')}</ul></div>
    <div><h4>Errors that came back</h4>${why.length ? `<ul>${why.map(li).join('')}</ul>` : '<p class="faint small">Each failure had a different error.</p>'}</div>
    <p class="fine">From the ${plural(failed.length, 'failed task')} listed.</p></div>`;
}

/**
 * The last 12 weeks of finished work, a day per square, darker for busier days (one hue, never a rainbow). Each square
 * says its day and counts; the line under it sums it up.
 */
/** Whether a task has a tag, case aside. */
const hasTag = (t, tag) => (t.tags ?? []).some((g) => g.toLowerCase() === tag.toLowerCase());

/** Statistics' By tag: how the work under each of your tags went. Counts only; picking a tag shows its tasks. */
function tagCard(tags) {
  if (!tags?.length) return '';
  const rows = tags.map((g) => `<tr><td><button class="link tag-chip sm" data-action="tag-go" data-tag="${esc(g.tag)}" title="Show its tasks">${ICON.tag}${esc(g.tag)}</button></td><td class="r num">${g.tasks}</td><td class="r num">${g.completed}</td><td class="r num ${g.failed ? 'err-text' : ''}">${g.failed}</td><td class="r faint">${g.last_at ? esc(rel(g.last_at)) : ''}</td></tr>`).join('');
  return `<section class="card"><div class="card-head"><h3>By tag</h3><span class="aside">Your tags on tasks</span></div>
    <div class="table-wrap"><table class="table-compact"><thead><tr><th>Tag</th><th class="r">Tasks</th><th class="r">Finished</th><th class="r">Failed</th><th class="r">Last</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function activityCard(days) {
  if (!days?.length) return '';
  const total = days.reduce((a, d) => a + d.completed + d.failed, 0);
  const max = Math.max(1, ...days.map((d) => d.completed + d.failed));
  const level = (n) => (n ? Math.max(1, Math.ceil((4 * n) / max)) : 0);
  const long = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const wd = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' });
  const weeks = Math.ceil(days.length / 7);
  const cells = days.map((d, i) => {
    const n = d.completed + d.failed;
    const label = `${long(d.day)}: ${n ? `${d.completed} finished${d.failed ? `, ${d.failed} failed` : ''}` : 'nothing'}`;
    return `<span class="heat-cell h${level(n)}" style="grid-column:${2 + Math.floor(i / 7)};grid-row:${2 + (i % 7)}" role="img" aria-label="${esc(label)}" title="${esc(label)}"></span>`;
  }).join('');
  // Month names over the week a month starts in; weekday names down the side (every other one, to keep it light).
  let month = '';
  const heads = Array.from({ length: weeks }, (_, w) => {
    const m = new Date(`${days[w * 7].day}T00:00:00Z`).toLocaleDateString([], { month: 'short', timeZone: 'UTC' });
    const show = m !== month;
    month = m;
    return show ? `<span class="heat-month" style="grid-column:${2 + w};grid-row:1">${esc(m)}</span>` : '';
  }).join('');
  const side = [0, 2, 4, 6].map((r) => `<span class="heat-day" style="grid-row:${2 + r}">${esc(wd(days[r].day))}</span>`).join('');
  const active = days.filter((d) => d.completed + d.failed).length;
  const busiest = days.reduce((a, b) => (b.completed + b.failed > a.completed + a.failed ? b : a));
  const sum = total
    ? `${plural(total, 'task')} finished or failed on ${plural(active, 'day')}. Busiest: ${long(busiest.day)}, with ${busiest.completed + busiest.failed}.`
    : 'Nothing finished here in the last 12 weeks yet.';
  return `<section class="card activity"><div class="card-head"><h3>Activity</h3><span class="aside">Last 12 weeks · work your AIs ran here</span>${total ? `<button type="button" class="btn small ghost" data-action="activity-csv">${ICON.download}CSV</button>` : ''}</div>
    <div class="heat-wrap"><div class="heat" style="grid-template-columns:auto repeat(${weeks}, var(--heat-size))">${heads}${side}${cells}</div>
      <div class="heat-legend" aria-hidden="true"><span class="faint small">Less</span>${[0, 1, 2, 3, 4].map((l) => `<span class="heat-cell h${l}"></span>`).join('')}<span class="faint small">More</span></div></div>
    <p class="fine">${esc(sum)} Days are in UTC, like the rest of Statistics.</p></section>`;
}

/** Retention deletes old work as soon as it's set, so say how much first. Resolves true to go ahead. */
function confirmRetention(days) {
  const cutoff = Date.now() - days * 86_400_000;
  const n = (S.data?.tasks ?? []).filter((t) => t.kind !== 'session' && ['completed', 'failed'].includes(t.status) && Date.parse(t.finished_at ?? t.updated_at) < cutoff).length;
  return new Promise((resolve) => {
    openPanel('Delete old finished work?', `<div class="form">
      <p>Finished tasks and their results, conversations, alerts, activity and routing notes older than ${days === 365 ? 'a year' : `${days} days`} will be deleted now, then once a day. ${n ? `That includes ${plural(n, 'task')} now.` : 'Nothing is that old yet.'} Deleted work can’t be brought back, unless you saved a copy first.</p>
      <div class="form-actions"><button class="btn danger" data-retention="yes">Delete old work</button><button class="btn ghost" data-retention="no">Cancel</button></div></div>`, { center: true });
    const root = $('#modal-root');
    const done = (v) => {
      root.removeEventListener('click', onPick, true);
      S.onModalClose = null;
      closeModal();
      resolve(v);
    };
    // Escape, or anything else that closes the dialog, counts as Cancel.
    S.onModalClose = () => {
      root.removeEventListener('click', onPick, true);
      resolve(false);
    };
    const onPick = (e) => {
      const b = e.target.closest('[data-retention], [data-action="close"], .overlay');
      if (!b) return;
      if (b.classList.contains('overlay') && e.target !== b) return;
      e.stopPropagation();
      done(b.dataset.retention === 'yes');
    };
    root.addEventListener('click', onPick, true);
  });
}

// ── Updates ──────────────────────────────────────────────────────────────
function updateCard(d) {
  const u = d.update ?? {};
  const dis = d.demo ? 'disabled' : '';
  const status = u.available
    ? `<b>Version ${esc(u.latest)} is available.</b> You have ${esc(u.current)}.`
    : u.latest && !u.error
      ? `You have the newest version, ${esc(u.current)}.`
      : `You have version ${esc(u.current ?? 'unknown')}.`;
  const action = u.can_install
    ? `<button class="btn primary" data-action="install-update" ${dis}>${ICON.download}Install ${esc(u.latest)} and restart</button>`
    : u.available
      ? `<a class="btn primary" href="${esc(u.url)}" target="_blank" rel="noopener">${ICON.external}Get ${esc(u.latest)} from GitHub</a>`
      : '';
  return `<section class="card" id="updates"><div class="card-head">${ICON.refresh}<h3>Updates</h3>${u.available ? '<span class="tag accent">New version</span>' : ''}</div>
    <p class="small update-status">${status}</p>
    ${u.error ? `<div class="callout warn small">Couldn’t check: ${esc(u.error)}</div>` : ''}
    ${u.available && u.notes ? `<details class="release-notes"><summary>What’s new in ${esc(u.latest)}</summary><div class="md">${md(u.notes)}</div></details>` : ''}
    <div class="form-actions">${action}<button class="btn" data-action="check-update" ${dis}>Check now</button>
      <span class="faint small">${u.checked_at ? `Checked ${esc(rel(u.checked_at))}` : 'Not checked yet'}</span></div>
    <p class="fine">Reads the public list of releases on GitHub; no account or data of yours is sent.${u.can_install ? ' Installing keeps your data and settings, and the app opens again by itself.' : d.desktop_app ? '' : ' Running as a server: download the new version and restart it yourself.'}</p>
  </section>`;
}

// ── Cloud sync (Settings): an encrypted copy of your data in your Cloud Runner (server/cloud-sync.js) ──
const fmtBytes = (n) => (n == null ? 'size unknown' : n < 1024 ? `${n} bytes` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const copies = (n) => `${n} ${n === 1 ? 'copy' : 'copies'}`;
const REFUSED_KEY = /refused the access key/;
/** "in 3m", or "in a moment" when it's due within the minute. */
const dueIn = (iso) => (iso && Date.parse(iso) - Date.now() >= 60_000 ? rel(iso) : 'in a moment');
/** The card says when Meridian tries again, so a message that already promises it loses that line. */
const plainError = (msg) => String(msg ?? '').replace(/\s*Meridian tries again shortly\.$/, '');

/**
 * Where cloud sync stands, in a few words: from the card's view, or from /api/state's brief for the status bar. The
 * tone is busy, ok, pending, retry (a failure that may pass by itself) or warn (one that needs you). Null when it's off.
 */
function syncStanding(c) {
  if (!c?.enabled) return null;
  const err = 'error' in c ? c.error : c.last_error ? { retrying: c.retrying, alerted: c.alerted, signin: REFUSED_KEY.test(c.last_error) } : null;
  if (c.busy) return { tone: 'busy', text: 'Backing up now…' };
  if (err?.signin) return { tone: 'warn', text: 'Cloud sync: sign in again' };
  if (err && (!err.retrying || err.alerted)) return { tone: 'warn', text: 'Cloud sync needs attention' };
  if (err) return { tone: 'retry', text: `Backup: trying again ${dueIn(c.next_at)}` };
  if (c.pending) return { tone: 'pending', text: `Changes back up ${dueIn(c.next_at)}` };
  if (c.last_upload_at) return { tone: 'ok', text: `Backed up ${rel(c.last_upload_at)}` };
  return { tone: 'pending', text: 'First backup soon' };
}

/** The card's status: the last copy and the next, or what went wrong and when Meridian tries again. */
function syncNow(c, st) {
  const last = c.last_upload_at ? `The last copy went up ${esc(rel(c.last_upload_at))}.` : 'No copy has gone up yet.';
  if (st.tone === 'retry') {
    return `<div class="callout info small">Couldn’t back up just now: ${esc(plainError(c.last_error))} Meridian tries again ${esc(dueIn(c.next_at))}. ${last}</div>`;
  }
  if (st.tone === 'warn') return `<div class="callout warn small">Couldn’t back up${c.last_upload_at ? ` (the last copy is from ${esc(rel(c.last_upload_at))})` : ''}: ${esc(c.last_error)}</div>`;
  const dev = `<b>${esc(c.device)}</b>`;
  const [icon, head, sub] = st.tone === 'busy'
    ? ['<span class="spin"></span>', 'Backing up now…', `Encrypting and uploading a copy from ${dev}.`]
    : st.tone === 'ok'
      ? [ICON.check, `Backed up ${esc(rel(c.last_upload_at))}`, `From ${dev}. Your next change goes up a couple of minutes after you make it.`]
      : c.pending
        ? [ICON.clock, `Your changes go up ${esc(dueIn(c.next_at))}`, `${c.last_upload_at ? `${last} ` : ''}Meridian waits a moment, so a burst of changes goes up as one copy.`]
        : [ICON.clock, `The first copy goes up ${esc(dueIn(c.next_at))}`, `From ${dev}.`];
  return `<div class="sync-now tone-${st.tone}" role="status">${icon}<div><b>${head}</b><span>${sub}</span></div></div>`;
}

/** Usage stats on the runner's Overview page (server/cloud-stats.js): on or off, and how the last send went. */
function cloudStatsBlock(c, d) {
  const s = c.stats;
  if (!s?.connected) return '';
  const addr = c.runner_address ? (/^https?:\/\//.test(c.runner_address) ? c.runner_address : `https://${c.runner_address}`) : null;
  const line = !s.enabled
    ? 'Off: nothing from this computer goes to your runner’s Overview page.'
    : s.busy
      ? 'Sending…'
      : s.state && s.state !== 'ok' && s.last_error
        ? esc(s.last_error)
        : `${s.last_sent_at ? `Updated ${esc(rel(s.last_sent_at))}. ` : 'Goes up within 10 minutes. '}Counts only: tokens, runs and how each AI app is doing, never prompts, answers, names or keys.`;
  return `<div class="cloud-stats">
    <div class="cloud-list-head"><b class="small">On your runner’s Overview page</b>${addr ? `<a class="small" href="${esc(addr)}" target="_blank" rel="noopener">Open your runner ${ICON.external}</a>` : ''}</div>
    <label class="switch"><span><span class="switch-label">Show this computer’s usage stats there</span><span class="faint small">${line}</span></span><input type="checkbox" data-action-change="cloud-stats" ${s.enabled ? 'checked' : ''} ${d.demo ? 'disabled' : ''}></label>
  </div>`;
}

function cloudSyncCard(d) {
  const c = S.cloudSync;
  const dis = d.demo ? 'disabled' : '';
  const st = syncStanding(c);
  const tag = st ? `<span class="tag ${st.tone === 'warn' ? 'warn-tag' : 'accent'}">${st.tone === 'warn' ? 'Needs attention' : 'On'}</span>` : '';
  const wrap = (body) => `<section class="card" id="cloud-sync"><div class="card-head">${ICON.repeat}<h3>Cloud sync</h3>${tag}</div>${body}</section>`;
  if (!c) return wrap('<p class="muted small">Loading…</p>');
  const intro = '<p class="muted small">Keeps an encrypted copy of your tools, tasks and their results, conversations, alerts and settings in your Cloud Runner, your own app in Google AI Studio, so another computer can pick up where this one left off. It’s encrypted here with your passphrase, which never leaves this computer, so neither the runner nor Google can read it. Like a backup file, it never includes your password or API keys.</p>';
  if (!c.connection) {
    return wrap(`${intro}<ol class="cloud-steps small"><li class="now">Sign in to your Cloud Runner with Google.</li><li>Choose a passphrase, or bring over the copy from your other computer.</li></ol>${runnerLinkBlock(c, d)}`);
  }
  let status = '';
  // A refused key (revoked in the runner, say) is fixed by signing in again, which makes a new one.
  const refused = [c.connection.error, c.enabled ? c.last_error : null].some((e) => e && REFUSED_KEY.test(e));
  if (refused) status = `<div class="callout warn small">Your runner no longer accepts this computer’s access key, so nothing can back up. Sign in again to connect.</div>${runnerLinkBlock(c, d, { again: true })}`;
  else if (c.enabled) status = syncNow(c, st);
  else if (S.cloudBackups?.length) {
    // Just connected on a new computer: say what's there, so the next step is plain.
    const from = [...new Set(S.cloudBackups.map((b) => b.device).filter(Boolean))].slice(0, 3);
    status = `<div class="callout info small">Your runner has ${copies(S.cloudBackups.length)}${from.length ? ` from <b>${from.map(esc).join('</b>, <b>')}</b>` : ''}. Restore one to bring that data here, or turn on cloud sync with the same passphrase to back up this computer as well.</div>`;
  }
  // In the desktop app, nothing runs once the window closes unless Meridian stays in the tray, so say so and offer it.
  const desk = d.settings?.desktop ?? {};
  if (c.enabled && d.desktop_app && !desk.keep_running) {
    status += `<div class="callout info small keep-running"><span>Backups pause whenever Meridian’s window is closed, and so does reading your AI apps’ sessions. Keep it running in the system tray so they carry on.</span>
      <div class="form-actions"><button class="btn small" data-action="keep-running" ${dis}>Keep running in the tray</button>${desk.open_at_login ? '' : `<button class="btn small ghost" data-action="keep-running" data-login="1" ${dis}>Keep running and start at sign-in</button>`}</div></div>`;
  }
  const actions = c.enabled
    ? `<button class="btn" data-action="cloud-upload" ${dis}>${ICON.refresh}Back up now</button>
      <button class="btn" data-action="cloud-list" ${dis}>${ICON.download}Copies in the cloud</button>
      <button class="btn ghost" data-action="cloud-off" ${dis}>Turn off</button>`
    : `<button class="btn primary" data-action="cloud-setup" ${dis}>${ICON.shield}Turn on cloud sync…</button>
      ${S.cloudBackups ? '' : `<button class="btn" data-action="cloud-list" ${dis}>${ICON.download}Restore from the cloud…</button>`}`;
  return wrap(`${intro}${status}
    ${S.cloudSetupOpen && !c.enabled ? cloudSetupForm(c) : `<div class="form-actions">${actions}</div>`}
    ${S.cloudBackups ? cloudBackupsList(d) : ''}
    ${cloudStatsBlock(c, d)}
    <p class="fine">Changes go up a couple of minutes after you make them, anything else once an hour, and a last copy when Meridian quits or updates. It uses your Cloud Runner connection (${esc(c.connection.name)}) and its access key, so there’s nothing else to paste. The runner keeps the newest five copies, and one a day for the week before.</p>`);
}

/** Signing in to your runner with Google instead of pasting a key (server/cloud-link.js), or the wait while you allow it. */
function runnerLinkBlock(c, d, { again = false } = {}) {
  const dis = d.demo ? 'disabled' : '';
  if (S.runnerLink) {
    return `<div class="callout info small runner-wait"><span class="spin"></span><span>Your browser opened your runner. Sign in with Google there and click <b>Allow</b>; Meridian connects by itself.</span></div>
      <div class="form-actions"><button class="btn small" data-action="runner-link-open">${ICON.external}Open the page again</button><button class="btn ghost small" data-action="runner-link-cancel">Cancel</button></div>`;
  }
  return `<form class="cloud-form" data-form="runner-link">
    <div class="field"><label for="rl-addr">Your runner’s address</label><input class="input" id="rl-addr" name="runner" value="${esc(c.runner_address ?? '')}" placeholder="your-runner.ai.studio" maxlength="300" required spellcheck="false" autocomplete="off"></div>
    <div class="form-actions"><button class="btn google-btn" type="submit" ${dis}>${GOOGLE_G}<span>${again ? 'Sign in with Google again' : 'Sign in with Google'}</span></button>${again ? '' : `<button class="btn ghost" type="button" data-action="add-tool" ${dis}>Use an access key instead</button>`}</div>
    <p class="fine">Your browser opens your runner. Sign in with Google there and allow Meridian on this computer, and Meridian connects by itself: there’s no key to copy. The address is the one your browser shows on the runner’s page.</p>
    ${S.runnerLinkError ? `<div class="error-text">${esc(S.runnerLinkError)}</div>` : ''}<div class="error-text" data-error></div>
  </form>`;
}

/** Opens your runner's sign-in page in the browser and waits until you allow Meridian there. */
async function runnerLink(runner) {
  const r = await api('/api/cloud-runner/link/start', { method: 'POST', body: { runner, device: S.cloudSync?.device } });
  stopRunnerLink(false);
  S.runnerLinkError = null;
  S.runnerLink = { flow: r.flow, url: r.url, started: Date.now() };
  window.open(r.url, '_blank', 'noopener');
  redrawCloudSync();
  const tick = async () => {
    const l = S.runnerLink;
    if (!l || l.flow !== r.flow) return;
    if (Date.now() - l.started > 10 * 60_000) {
      stopRunnerLink();
      S.runnerLinkError = 'Signing in took too long. Try again.';
      return redrawCloudSync();
    }
    let p;
    try {
      p = await api('/api/cloud-runner/link/poll', { method: 'POST', body: { flow: l.flow } });
    } catch {
      l.timer = setTimeout(tick, 3000);
      return;
    }
    if (p.status === 'pending') {
      l.timer = setTimeout(tick, 1500);
      return;
    }
    S.runnerLink = null;
    if (p.status !== 'done') {
      S.runnerLinkError = p.error ?? 'That sign-in expired. Try again.';
      toast(S.runnerLinkError, true);
      return redrawCloudSync();
    }
    toast(p.added ? 'Connected to your Cloud Runner' : 'Signed in to your Cloud Runner again');
    await loadCloudSync({ force: true });
    // The next step follows straight on: the copies from your other computer to restore if the runner has some,
    // or else choosing a passphrase.
    if (!S.cloudSync?.enabled) {
      try {
        S.cloudBackups = (await api('/api/cloud-sync/backups')).backups;
      } catch {
        /* the card still offers the list */
      }
      if (S.cloudBackups && !S.cloudBackups.length) S.cloudSetupOpen = S.cloudSetupLast = true;
    }
    redrawCloudSync();
    if (S.cloudSetupOpen) $('#cs-pass')?.focus();
    load({ force: true });
  };
  S.runnerLink.timer = setTimeout(tick, 1500);
}

function stopRunnerLink(tell = true) {
  const l = S.runnerLink;
  if (!l) return;
  clearTimeout(l.timer);
  S.runnerLink = null;
  if (tell) api('/api/cloud-runner/link/cancel', { method: 'POST', body: { flow: l.flow } }).catch(() => {});
}

function cloudSetupForm(c) {
  // With copies from another computer already there, it's that computer's passphrase you need.
  const from = S.cloudBackups?.find((b) => b.device)?.device;
  return `<form class="cloud-form" data-form="cloud-on">
    ${S.cloudSetupLast ? '<p class="small"><b>Last step: choose a passphrase.</b> It encrypts your copies on this computer before they go up.</p>' : ''}
    <div class="form-row">
      <div class="field"><label for="cs-pass">Passphrase</label><input class="input" id="cs-pass" name="passphrase" type="password" autocomplete="new-password" minlength="${c.min_passphrase}" maxlength="1024" required></div>
      <div class="field"><label for="cs-pass2">Passphrase again</label><input class="input" id="cs-pass2" name="confirm" type="password" autocomplete="new-password" required></div>
    </div>
    <div class="field"><label for="cs-device">Name for this computer</label><input class="input" id="cs-device" name="device" maxlength="80" value="${esc(c.device)}"></div>
    <p class="fine">${from ? `Use the passphrase you chose on <b>${esc(from)}</b>, so your computers share one set of copies.` : `At least ${c.min_passphrase} characters. Use the same passphrase on your other computers.`} Meridian can’t recover it, and without it the copies in the cloud can’t be opened, so keep it somewhere safe.</p>
    <label class="switch" data-mismatch hidden><span><span class="switch-label">Start over with this passphrase</span><span class="faint small">Only if you’ve lost the old one. Copies made with the old one stay in the runner but won’t open with this one, so use this one on your other computers from now on.</span></span><input type="checkbox" name="new_passphrase"></label>
    <div class="form-actions"><button class="btn primary" type="submit">${ICON.shield}Turn on and back up</button><button class="btn ghost" type="button" data-action="cloud-setup-cancel">Cancel</button></div>
    <div class="error-text" data-error></div>
  </form>`;
}

function cloudBackupsList(d) {
  const list = S.cloudBackups;
  const dis = d.demo ? 'disabled' : '';
  const rows = list.map((b) => {
    const open = S.cloudRestoreId === b.id;
    return `<div class="row"><div class="row-main"><div class="row-title">${esc(b.device ?? 'Unknown computer')}</div>
        <div class="row-sub">${b.created_at ? `Made ${esc(when(b.created_at))}` : 'Date unknown'} · ${esc(fmtBytes(b.size))}${b.app_version ? ` · Meridian ${esc(b.app_version)}` : ''}</div>
        ${open ? cloudRestoreForm(b) : ''}</div>
      ${open ? '' : `<button class="btn small" data-action="cloud-restore-open" data-id="${esc(b.id)}" ${dis}>Restore…</button>`}</div>`;
  }).join('');
  const del = S.cloudDeleteOpen
    ? `<div class="callout warn small">Delete all ${copies(list.length)} from the cloud? This can’t be undone. Your data on this computer stays as it is.${S.cloudSync?.enabled ? ' Cloud sync stays on and uploads a new copy within the hour; turn it off first to stop that.' : ''}
        <div class="field"><label for="cloud-delete-password">Your password</label><input class="input" id="cloud-delete-password" type="password" autocomplete="current-password"></div>
        <div class="form-actions"><button class="btn danger small" data-action="cloud-delete">${ICON.trash}Delete them</button><button class="btn ghost small" data-action="cloud-delete-cancel">Cancel</button></div></div>`
    : '';
  return `<div class="cloud-list"><div class="cloud-list-head"><b class="small">In the cloud</b>
      ${list.length && !S.cloudDeleteOpen ? `<button class="btn small ghost" data-action="cloud-delete-open" ${dis}>${ICON.trash}Delete all…</button>` : ''}</div>
    ${del}${list.length ? `<div class="rows">${rows}</div>` : '<p class="muted small">No copies in the cloud yet.</p>'}</div>`;
}

function cloudRestoreForm(b) {
  return `<form class="callout warn restore-box" data-form="cloud-restore" data-id="${esc(b.id)}">
    <b>Restore this copy?</b> It replaces everything in the app now: tools, tasks and their results, conversations, alerts, automations and settings. Your account, the Claude API key and the Cloud Runner connection stay as they are; other tools’ keys need adding again.
    <div class="form-row">
      <div class="field"><label for="cr-phrase">The copy’s passphrase</label><input class="input" id="cr-phrase" name="passphrase" type="password" autocomplete="off" maxlength="1024" required></div>
      <div class="field"><label for="cr-password">Your Meridian password</label><input class="input" id="cr-password" name="password" type="password" autocomplete="current-password" required></div>
    </div>
    <label class="switch"><span><span class="switch-label">Keep backing up this computer</span><span class="faint small">With the same passphrase, so your computers share one set of copies.</span></span><input type="checkbox" name="keep_syncing" checked></label>
    <div class="form-actions"><button class="btn danger" type="submit">Replace with this copy</button><button class="btn ghost" type="button" data-action="cloud-restore-cancel">Cancel</button></div>
    <div class="error-text" data-error></div>
  </form>`;
}

/** Redraws just the Cloud sync card, so the rest of Settings (and anything typed there) stays as it is. */
function redrawCloudSync() {
  const el = $('#cloud-sync');
  if (el && S.data) el.outerHTML = cloudSyncCard(S.data);
  // The status bar says the same as the card, without waiting for the next refresh.
  const c = S.cloudSync;
  if (S.data && c && !S.data.demo) {
    S.data.cloud_sync = !c.enabled ? { enabled: false } : {
      enabled: true, busy: c.busy, pending: c.pending, last_upload_at: c.last_upload_at, next_at: c.next_at,
      error: c.last_error ? { retrying: c.retrying, needs_you: !c.retrying, signin: REFUSED_KEY.test(c.last_error), alerted: c.alerted } : null,
    };
    updateStatus();
  }
}

async function loadCloudSync({ force = false } = {}) {
  if (S.cloudSyncLoading || (!force && S.cloudSync && Date.now() - S.cloudSyncAt < 30_000)) return;
  S.cloudSyncLoading = true;
  try {
    S.cloudSync = await api('/api/cloud-sync');
    S.cloudSyncAt = Date.now();
    // Something being typed in the card (a passphrase, the runner's address) isn't wiped by a refresh.
    const typing = document.activeElement?.matches?.('#cloud-sync input:not([type="checkbox"])') || [...document.querySelectorAll('#cloud-sync input[type="password"]')].some((i) => i.value);
    if (!typing) redrawCloudSync();
  } catch (err) {
    toast(err.message, true);
  } finally {
    S.cloudSyncLoading = false;
  }
}

// ── Command palette (Ctrl+P, Ctrl+Shift+P for commands) ──────────────────
function paletteItems() {
  const d = S.data;
  const items = [];
  const cmd = (label, run, { icon = ICON.chevron, hint = 'Command', keys = '' } = {}) => items.push({ kind: 'cmd', label, run, icon, hint, keys });
  for (const [k, pg] of Object.entries(PAGES)) if (k !== 'tool') items.push({ kind: 'page', label: pg.title, hint: 'Page', icon: ICON[pg.icon], run: () => (location.hash = `#${k}`) });
  for (const t of d?.tools ?? []) if (t.kind !== 'builtin') items.push({ kind: 'tool', label: t.name, hint: `${t.vendor} · ${toolStatus(t).label}`, icon: logo(t, 'xs'), run: () => (location.hash = `#tool-${t.id}`) });
  for (const t of (d?.tasks ?? []).filter((x) => x.kind !== 'session').sort((x, y) => Boolean(y.pinned) - Boolean(x.pinned)).slice(0, 40)) items.push({ kind: 'task', label: t.name, hint: `${t.pinned ? 'Pinned · ' : ''}Task · ${TASK_STATUS[t.status]?.label ?? t.status}`, icon: ICON.tasks, run: () => openTask(t.id) });
  const real = d && !d.demo;
  if (real && d.engine) {
    cmd('Open the chat panel', () => toggleDock(true), { icon: ICON.chat, keys: 'Ctrl L' });
    cmd('New assistant task', () => openNewTask(), { icon: ICON.spark });
    cmd('New AI team task', () => openTeamTask(), { icon: ICON.team });
    // Saved prompts and other automations run from here; conversations open from here.
    for (const a of d.automations ?? []) cmd(`Run: ${a.name}`, () => ACTIONS['run-automation']({ dataset: { id: a.id } }), { icon: ICON.repeat, hint: a.manual ? 'Saved prompt' : 'Automation' });
    // Conversations: the chat's list once it has loaded, else a copy fetched for the palette (the chat loads its own).
    if (!S.chat.loaded && !S.palThreads) {
      S.palThreads = [];
      api('/api/assistant/threads').then((list) => {
        S.palThreads = list;
        if (S.pal) {
          S.pal.items = paletteItems();
          renderPalette();
        }
      }).catch(() => {});
    }
    for (const th of (S.chat.loaded ? S.chat.threads : S.palThreads).slice(0, 30)) items.push({ kind: 'chat', label: th.title, hint: 'Conversation', icon: ICON.chat, run: () => openConversation(th.id) });
  }
  if (real) cmd('New automation', () => openAutomation({}), { icon: ICON.repeat });
  const toRate = real ? d.tasks.filter((t) => t.to_rate).length : 0;
  if (toRate) {
    cmd(`Rate finished work (${toRate})`, () => {
      openToRate();
    }, { icon: ICON.thumb, hint: 'Tasks you haven’t rated' });
  }
  const notGood = real ? d.tasks.filter((t) => t.rated?.down > 0).length : 0;
  if (notGood) cmd(`Show work rated Not good (${notGood})`, () => openTaskFilter('notgood'), { icon: ICON.thumb, hint: 'With what was wrong' });
  if (d.unread) cmd(`Show unread alerts (${d.unread})`, () => {
    S.alertFilter = 'unread';
    if (location.hash === '#notifications') renderPage();
    else location.hash = '#notifications';
  }, { icon: ICON.bell, hint: 'Alerts' });
  if (real && (d.automations ?? []).some((a) => !a.manual)) cmd(d.automations_paused ? 'Resume automations' : 'Pause all automations', () => ACTIONS['pause-automations']({}), { icon: d.automations_paused ? ICON.play : ICON.pause });
  if (real) cmd('Connect a tool', () => openAddTool(), { icon: ICON.plus });
  cmd('Refresh', () => load({ force: true }), { icon: ICON.refresh });
  cmd('Theme: dark', () => setTheme('dark'), { icon: ICON.sun });
  cmd('Theme: light', () => setTheme('light'), { icon: ICON.sun });
  cmd('Theme: match the system', () => setTheme('system'), { icon: ICON.sun });
  cmd(d?.demo ? 'Exit demo data' : 'Show demo data', () => toggleDemo(), { icon: ICON.grid });
  if (real) cmd('Check for updates', async () => {
    const u = await api('/api/update/check', { method: 'POST' });
    toast(u.error ? `Couldn’t check: ${u.error}` : u.available ? `Version ${u.latest} is available. Open Settings to install it.` : 'You have the newest version', Boolean(u.error));
    load({ force: true });
  }, { icon: ICON.download });
  if (real) cmd('Download a copy of my data', () => ACTIONS['backup-download']({ disabled: false, isConnected: false }), { icon: ICON.download });
  if (real) cmd('Download my ratings (CSV)', () => ACTIONS['ratings-csv']({ dataset: { all: '1' }, disabled: false }), { icon: ICON.download, hint: 'Spreadsheet file' });
  if (d?.usage?.days?.length) cmd('Download AI usage (CSV)', () => ACTIONS['usage-csv'](), { icon: ICON.download, hint: 'Last 30 days, by tool' });
  if (S.tabs.length > 1) cmd('Close other tabs', () => {
    S.tabs = [tabKey()];
    saveTabs();
    updateTabs();
  }, { icon: ICON.close, hint: 'Tabs' });
  if (S.closedTabs?.length) cmd('Open the last closed tab again', () => reopenTab(), { icon: ICON.refresh, hint: 'Tabs', keys: 'Ctrl Shift T' });
  cmd('Keyboard shortcuts', () => openShortcuts(), { icon: ICON.grid, keys: '?' });
  // Each Settings section, so "backup" or "budgets" finds it.
  for (const [id, label] of SETTINGS_JUMPS) {
    if (id === 'set-desktop' && !d?.desktop_app) continue;
    items.push({ kind: 'cmd', label: `Settings: ${label}`, hint: 'Settings', icon: ICON.gear, keys: '', run: () => jumpToSetting(id) });
  }
  if (real && d.unread) cmd('Mark all alerts as read', () => ACTIONS['read-all'](), { icon: ICON.bell, hint: 'Alerts' });
  if (real && d.notifications?.some((n) => n.read)) cmd('Clear read alerts…', () => {
    // Asks first, on the Alerts page, the same as its button.
    S.clearAlerts = true;
    if (location.hash === '#notifications') renderPage();
    else location.hash = '#notifications';
    setTimeout(() => $('[data-action="clear-read-cancel"]')?.focus(), 120);
  }, { icon: ICON.trash, hint: 'Alerts' });
  cmd('Sign out', () => ACTIONS.logout(), { icon: ICON.signin });
  return items;
}

/** Ranks how well `q` matches `text`: whole words first, then substrings, then letters in order. 0 means no match. */
function matchScore(text, q) {
  const t = text.toLowerCase();
  if (!q) return 1;
  const i = t.indexOf(q);
  if (i === 0) return 300 - t.length / 100;
  if (i > 0) return (/\W/.test(t[i - 1]) ? 250 : 200) - i;
  let pos = -1;
  let gaps = 0;
  for (const ch of q) {
    const n = t.indexOf(ch, pos + 1);
    if (n < 0) return 0;
    gaps += n - pos - 1;
    pos = n;
  }
  return Math.max(1, 100 - gaps);
}

function openPalette(prefix = '') {
  if (!S.user || !$('#palette-root')) return;
  closeModal();
  S.pal = { q: prefix, active: 0, back: document.activeElement, items: paletteItems() };
  $('#palette-root').innerHTML = `<div class="pal-overlay" data-pal="overlay">
    <div class="pal" role="dialog" aria-modal="true" aria-label="Search and commands">
      <div class="pal-input">${ICON.search}<input id="pal-q" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" placeholder="Search tasks, results, conversations and files, or type > for commands" value="${esc(prefix)}"></div>
      <ul class="pal-list" id="pal-list" role="listbox" aria-label="Results"></ul>
      <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span><span><kbd>&gt;</kbd> commands</span></div>
    </div></div>`;
  renderPalette();
  searchInside();
  const input = $('#pal-q');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

/** What the palette searches inside (results, AI team outputs, conversations, changed files), for a query of 3+ letters. */
const deepQuery = (raw) => (raw.startsWith('>') ? '' : raw.replace(/\s+/g, ' ').trim());
function paletteResults() {
  const raw = S.pal.q;
  const cmdOnly = raw.startsWith('>');
  const q = (cmdOnly ? raw.slice(1) : raw).trim().toLowerCase();
  let list = S.pal.items.filter((it) => (cmdOnly ? it.kind === 'cmd' : true));
  if (!q && !cmdOnly) list = [...list.filter((it) => it.kind === 'page'), ...list.filter((it) => it.kind === 'cmd')];
  // Only what matches, best first; on a tie, pages before tools before the rest.
  const named = list
    .map((it) => ({ it, match: matchScore(it.label, q) }))
    .filter((x) => x.match > 0)
    .map((x) => ({ ...x, score: x.match + (x.it.kind === 'page' ? 2 : x.it.kind === 'tool' ? 1 : 0) }))
    .sort((a, b) => (q ? b.score - a.score : 0))
    .slice(0, 40)
    .map((x) => x.it);
  // Then matches inside things, from the server's search, once it has answered for this query.
  const found = S.pal.found?.q === deepQuery(raw) ? S.pal.found.results : [];
  const seen = new Set(named.map((it) => it.label));
  const inside = found.filter((f) => !(f.where === 'Name' && seen.has(f.title))).map(foundItem);
  return [...named.slice(0, inside.length ? 12 : 40), ...inside];
}

/** One match from inside: what it is, where in it the text was found, and a piece of the text around it. */
function foundItem(f) {
  const icon = { task: ICON.tasks, session: ICON.terminal, conversation: ICON.chat, file: ICON.file, automation: ICON.repeat }[f.kind] ?? ICON.search;
  const run = () => {
    if (f.kind === 'conversation') return openConversation(f.id);
    if (f.kind === 'automation') {
      const a = S.data.automations?.find((x) => x.id === f.id);
      return a ? openAutomation(a) : toast('That automation no longer exists.', true);
    }
    if (!S.data.tasks.some((x) => x.id === f.id)) return toast('That task is older than the ones the Tasks page lists, so it can’t open from here.', true);
    return openTask(f.id);
  };
  return { kind: 'found', label: f.title, hint: [f.where, f.sub].filter(Boolean).join(' · '), sub: f.snippet, icon, run };
}

/** `text` with each place `q` appears marked, safe to put in the page. */
function markText(text, q) {
  const s = String(text ?? '');
  if (!q) return esc(s);
  const lower = s.toLowerCase();
  const needle = q.toLowerCase();
  let out = '';
  let at = 0;
  for (let i = lower.indexOf(needle); i >= 0 && needle; i = lower.indexOf(needle, at)) {
    out += `${esc(s.slice(at, i))}<mark>${esc(s.slice(i, i + needle.length))}</mark>`;
    at = i + needle.length;
  }
  return out + esc(s.slice(at));
}

let searchTimer = 0;
/** Asks the server to search inside everything, a moment after you stop typing. */
function searchInside() {
  clearTimeout(searchTimer);
  const q = deepQuery(S.pal?.q ?? '');
  if (!S.pal || S.data?.demo || q.length < 3 || S.pal.found?.q === q) return;
  searchTimer = setTimeout(async () => {
    try {
      const r = await api(`/api/search?q=${encodeURIComponent(q)}`);
      if (!S.pal || deepQuery(S.pal.q) !== q) return; // you've typed on since
      S.pal.found = { q, results: r.results ?? [] };
      renderPalette();
    } catch {
      /* the name matches stay */
    }
  }, 220);
}

function renderPalette() {
  const list = $('#pal-list');
  if (!list) return;
  S.pal.results = paletteResults();
  S.pal.active = Math.min(S.pal.active, Math.max(0, S.pal.results.length - 1));
  const q = deepQuery(S.pal.q);
  const firstFound = S.pal.results.findIndex((it) => it.kind === 'found');
  list.innerHTML = S.pal.results.length
    ? S.pal.results.map((it, i) => `${i === firstFound ? '<li class="pal-group" role="presentation">Found inside</li>' : ''}<li id="pal-${i}" role="option" aria-selected="${i === S.pal.active}" class="pal-item ${i === S.pal.active ? 'on' : ''}${it.kind === 'found' ? ' found' : ''}" data-pal="pick" data-i="${i}">
        <span class="pal-ico">${it.icon}</span>${it.kind === 'found'
          ? `<span class="pal-label min0"><span class="ellipsis block">${markText(it.label, q)}</span>${it.sub ? `<span class="pal-sub">${markText(it.sub, q)}</span>` : ''}</span>`
          : `<span class="pal-label">${esc(it.label)}</span>`}<span class="pal-hint">${esc(it.hint)}</span>${it.keys ? `<kbd>${esc(it.keys)}</kbd>` : ''}</li>`).join('')
    : `<li class="pal-none">${q.length >= 3 && !S.data?.demo && S.pal.found?.q !== q ? 'Searching…' : 'No matches. Type &gt; to see commands.'}</li>`;
  $('#pal-q')?.setAttribute('aria-activedescendant', S.pal.results.length ? `pal-${S.pal.active}` : '');
  $(`#pal-${S.pal.active}`)?.scrollIntoView({ block: 'nearest' });
}

function closePalette({ restore = true } = {}) {
  const back = S.pal?.back;
  S.pal = null;
  clearTimeout(searchTimer);
  S.palThreads = null; // fetched again next time, in case conversations changed
  const root = $('#palette-root');
  if (root) root.innerHTML = '';
  if (restore && back?.isConnected) back.focus?.({ preventScroll: true });
}

function runPalette(i) {
  const it = S.pal?.results?.[i];
  if (!it) return;
  closePalette({ restore: it.kind === 'cmd' });
  Promise.resolve(it.run()).catch((err) => toast(err.message, true));
}

// ── Chat, on its page or in the side panel ──────────────────────────────
/** The chat: which AI answers, the conversation picker, the messages and the composer. One copy is on screen at a time. */
function chatBody(d, { docked = false } = {}) {
  const c = S.chat;
  // On Automatic, each message can go to a different AI: name the one answering this conversation now.
  const auto = d.engine_choice === 'auto';
  const answering = auto && c.thread?.engine ? d.engines.find((x) => x.id === c.thread.engine) ?? null : null;
  const e = answering ?? d.engine;
  const options = c.threads.map((t) => `<option value="${t.id}" ${c.thread?.id === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
  return `<div class="chat-bar">
      <label class="engine-pick">${engineLogo(e, 'xs')}<select class="input" id="engine-pick" data-action-change="pick-engine" aria-label="Which AI answers" ${c.streaming ? 'disabled' : ''}>${engineOptions(d, answering)}</select></label>
      <select class="input" id="thread-pick" data-action-change="pick-thread" aria-label="Conversation" ${c.streaming ? 'disabled' : ''}>
        ${c.thread ? '' : '<option value="" selected>New conversation</option>'}${options}</select>
      <button class="btn ${docked ? 'icon-btn' : ''}" data-action="new-chat" title="New chat" aria-label="New chat" ${c.streaming ? 'disabled' : ''}>${ICON.plus}${docked ? '' : '<span class="hide-sm">New chat</span>'}</button>
      ${c.thread ? `<button class="btn icon-btn ghost" data-action="rename-chat" aria-label="Rename this conversation" title="Rename" ${c.streaming ? 'disabled' : ''}>${ICON.pencil}</button>
        <button class="btn icon-btn ghost" data-action="save-chat" aria-label="Save this conversation as a Markdown file" title="Save as a file" ${c.streaming || !c.thread.items?.length ? 'disabled' : ''}>${ICON.download}</button>
        <button class="btn icon-btn ghost" data-action="delete-chat" aria-label="Delete this conversation" title="Delete this conversation" ${c.streaming ? 'disabled' : ''}>${ICON.trash}</button>` : ''}
    </div>
    <section class="card chat">
      <div class="msgs" id="msgs" aria-live="polite"></div>
      <form class="composer" id="chat-form" data-form="chat">
        <textarea class="input" id="chat-input" name="text" rows="1" maxlength="8000" placeholder="${auto && !answering ? 'Message the assistant…' : `Message ${esc(e.label)}…`}" aria-label="Message the assistant">${esc(c.draft)}</textarea>
        <button class="btn primary icon-btn" type="submit" data-role="send" aria-label="Send">${ICON.send}</button>
        <button class="btn icon-btn" type="button" data-action="stop-chat" data-role="stop" aria-label="Stop" hidden>${ICON.stop}</button>
      </form>
    </section>
    <p class="chat-foot">${d.engine_choice === 'auto' && d.engines.filter((x) => x.ready).length > 1 ? 'Automatic: each request goes to the AI best suited to that kind of work, and quick follow-ups stay with the AI answering.' : `Answers come from ${esc(e.label)} with ${esc(e.via)}${e.kind === 'api' ? ', and each message uses tokens' : ''}.`} ${e.tools === false ? 'It reads a snapshot of your dashboard but can’t change anything here.' : `It changes budgets, syncs tools or starts tasks only when you ask${e.kind === 'api' && d.settings.assistant_web_search ? '. Web search is on' : ''}.`} Replies are AI-generated and can be wrong. <a href="#privacy">What’s shared</a></p>`;
}

/** A conversation as a Markdown file: who said what, each reply labelled with the AI that wrote it. */
function chatMarkdown(th) {
  const name = (id) => S.data?.engines.find((e) => e.id === id)?.label ?? 'The assistant';
  const out = [`# ${th.title}`, '', `Saved from Meridian on ${new Date().toLocaleString()}. Replies are AI-generated and can be wrong.`, ''];
  for (const it of th.items ?? []) {
    if (it.role === 'user') out.push(`**You:** ${it.text}`, '');
    else if (it.role === 'assistant') {
      if (it.text) out.push(`**${name(it.engine ?? th.route?.engine ?? th.engine)}:**`, '', it.text, '');
    } else if (it.role === 'action') out.push(`> ${it.ok === false ? 'Didn’t work' : 'Done'}: ${it.label}${it.error ? ` (${it.error})` : ''}`, '');
    else if (it.text) out.push(`> ${it.text}`, '');
  }
  return `${out.join('\n').trim()}\n`;
}

/** Opens a conversation from the palette: on the Assistant page, or in the side panel if it's open. */
async function openConversation(id) {
  if (S.page !== 'assistant' && !dockShown()) location.hash = '#assistant';
  await openThread(id);
}

/** Brought forward from another program (the shortcut from anywhere, electron/main.js): the chat, ready to type in. */
window.accQuickAsk = () => {
  if (!S.user || !S.data) return;
  if (S.pal) closePalette({ restore: false });
  closeModal();
  if (S.data.demo || !S.data.engine) return openPalette();
  if (S.page === 'assistant') return $('#chat-input')?.focus();
  if (S.dock) {
    S.dockFocusUntil = Date.now() + 4000;
    renderDock();
    return $('#dock #chat-input')?.focus();
  }
  toggleDock(true);
};

/** The folders you used last, under a folder box: one click fills it in. */
function recentChips(target) {
  const list = (S.data?.recent_folders ?? []).slice(0, 5);
  if (!list.length) return '';
  const base = (f) => f.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || f;
  return `<div class="recent-folders" role="group" aria-label="Recent folders"><span class="faint small">Recent</span>${list.map((f) => `<button type="button" class="chip" data-action="use-folder" data-target="${target}" data-folder="${esc(f)}" title="${esc(f)}">${ICON.folder}<span class="ellipsis">${esc(base(f))}</span></button>`).join('')}</div>`;
}

const chatOnScreen = () => S.page === 'assistant' || dockShown();
const dockShown = () => Boolean(S.dock) && S.page !== 'assistant' && Boolean(S.data) && !S.data.demo && Boolean(S.data.engine);

/** Draws the messages, loads conversations the first time, and sends a prompt that's waiting. */
function mountChat() {
  if (!S.data || S.data.demo || !S.data.engine || !$('#msgs')) return;
  renderMsgs();
  autosize($('#chat-input'));
  const ready = S.chat.loaded ? Promise.resolve() : loadThreads();
  if (S.chat.pending) {
    const prompt = S.chat.pending;
    S.chat.pending = null;
    ready.then(() => sendChat(prompt)).catch((err) => toast(err.message, true));
    return;
  }
  if (!S.chat.loaded) {
    ready
      .then(() => {
        if (!chatOnScreen()) return;
        if (!S.chat.thread && S.chat.threads[0] && !S.chat.streaming) return openThread(S.chat.threads[0].id);
        renderChat();
      })
      .catch((err) => toast(err.message, true));
  }
}

/** Redraws whichever chat is showing: the Assistant page, or the side panel. */
function renderChat() {
  if (S.page === 'assistant') renderPage();
  else renderDock();
}

/** The chat side panel (Ctrl+L), next to any page. */
function renderDock() {
  const el = $('#dock');
  if (!el) return;
  const show = dockShown();
  el.hidden = !show;
  document.body.classList.toggle('dock-open', show);
  $('[data-action="toggle-dock"]')?.setAttribute('aria-pressed', String(Boolean(S.dock)));
  if (!show) {
    el.innerHTML = '';
    return;
  }
  // Keep what you were typing, and where you were typing it, across a redraw.
  const ta = $('#dock #chat-input');
  if (ta?.value) S.chat.draft = ta.value;
  const refocus = document.activeElement === ta || (S.dockFocusUntil ?? 0) > Date.now();
  el.innerHTML = `<div class="dock-head"><span class="dock-title">${ICON.chat}Chat</span><span class="faint small">Ctrl+L</span>
      <a class="btn icon-btn ghost" href="#assistant" title="Open as a page" aria-label="Open the chat as a page">${ICON.external}</a>
      <button class="btn icon-btn ghost" data-action="toggle-dock" aria-label="Close the chat panel" title="Close (Ctrl+L)">${ICON.close}</button></div>
    <div class="dock-body">${chatBody(S.data, { docked: true })}</div>`;
  mountChat();
  if (refocus) {
    const input = $('#dock #chat-input');
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }
}

function toggleDock(force) {
  if (S.data?.demo) return toast('The chat works with your real data. Exit the demo to use it.');
  if (!S.data?.engine) {
    location.hash = '#assistant';
    return;
  }
  S.dock = force ?? !S.dock;
  writeStore('acc-dock', S.dock ? '1' : null);
  // The conversation loads a moment later and redraws the panel; keep the cursor in the message box through that.
  S.dockFocusUntil = S.dock ? Date.now() + 4000 : 0;
  if (S.dock && S.page === 'assistant') location.hash = '#dashboard';
  renderDock();
}

// ── Sign-in & security ───────────────────────────────────────────────────
async function loadSecurity({ render = true } = {}) {
  S.secLoading = true;
  try {
    S.sec = await api('/api/security');
    S.secAt = Date.now();
    if (render && S.page === 'security') renderPage();
  } catch (err) {
    toast(err.message, true);
  } finally {
    S.secLoading = false;
  }
}

// ── Map ──────────────────────────────────────────────────────────────────
const MAP_HELPERS = {
  esc,
  ICON,
  fmtNum,
  rel,
  logo,
  limitMeters,
  accountLine,
  toolStatus,
  hueOf: (vendor) => HUE[vendor] ?? 'slate',
  mono: (t) => (t.kind === 'builtin' ? 'An' : MONO[t.adapter] ?? monogram(t.adapter_name ?? t.name)),
  kindLabel: (t) => KIND_LABEL[t.kind] ?? '',
  remember: writeStore,
};
S.map = { view: null, sel: null, layers: null, legend: readStore('acc-map-legend') === '1' };
const mapStats = () => (S.stats && S.stats.demo === S.demo ? S.stats : null);

function mountTheMap() {
  const el = $('#map');
  if (!el) return;
  // A different data set (demo on or off) starts from a fresh view.
  if (S.map.demo !== S.demo) S.map = { view: null, sel: null, layers: S.map.layers, legend: S.map.legend, demo: S.demo };
  S.mapInst = mountMap(el, { data: S.data, stats: mapStats(), state: S.map, h: MAP_HELPERS });
  const list = $('#map-list');
  if (list) list.innerHTML = mapListHtml(S.mapInst.model(), MAP_HELPERS);
}

function refreshMap() {
  if (!S.mapInst || !$('#map')) return;
  S.mapInst.update(S.data, mapStats());
  const list = $('#map-list');
  if (list) list.innerHTML = mapListHtml(S.mapInst.model(), MAP_HELPERS);
}

// ── Automations ──────────────────────────────────────────────────────────
const MODE_LABEL = { task: 'Assistant task', team: 'AI team', compare: 'Ask all' };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const scheduleText = (s) => (s.every === 'manual' ? 'When you run it' : s.every === 'once' ? `Once, ${s.date} at ${s.at}` : s.every === 'hour' ? `Every hour at :${s.at.slice(3)}` : s.every === 'day' ? `Every day at ${s.at}` : s.every === 'weekday' ? `Every weekday at ${s.at}` : `Every ${WEEKDAYS[s.day]} at ${s.at}`);
/** A day in this computer's local time, as a date box wants it ("2026-11-28"). */
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const AUTO_TEMPLATES = [
  { name: 'Explain a project', mode: 'task', schedule: { every: 'manual' },
    prompt: 'Read the project in this folder and write a short guide to it: what it does, how it’s organized, how to run it, and anything that looks unfinished or risky.' },
  { name: 'Weekly usage report', mode: 'task', schedule: { every: 'week', at: '09:00', day: 1 },
    prompt: 'Summarize last week’s AI usage by tool: tokens, cost where reported, and plan limits. Flag anything close to a budget or limit, and suggest where to cut back.' },
  { name: 'Morning briefing', mode: 'task', schedule: { every: 'weekday', at: '08:30' },
    prompt: 'Give me a short briefing: what ran since yesterday, anything that failed and why, and what is scheduled next. Five bullets at most.' },
  { name: 'Second opinions', mode: 'compare', schedule: { every: 'week', at: '16:00', day: 5 },
    prompt: 'What are three practical ways I could get more out of the AI tools I use for coding? Be concrete and skip the obvious.' },
  { name: 'Project check-up', mode: 'team', schedule: { every: 'week', at: '17:00', day: 5 },
    prompt: 'Review this project for out-of-date docs, obvious bugs and leftover TODOs. Fix the small, safe things and list the rest.' },
];

/** The dashboard's Up next: queued and scheduled tasks, then the next automation runs. */
function upNext(d) {
  const scheduled = (d.automations ?? []).filter((a) => a.enabled && a.next_run_at).sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
  const autos = d.automations_paused ? [] : scheduled;
  const tasks = d.upcoming.slice(0, 6);
  const rows = [
    ...tasks.map((t) => taskRow(t, { compact: true })),
    ...autos.slice(0, Math.max(0, 6 - tasks.length)).map((a) => `<a class="row" href="#automations"><div class="status-ico s-scheduled">${ICON.repeat}</div>
      <div class="row-main"><div class="row-title">${esc(a.name)}</div><div class="row-sub">${esc(a.schedule_text)} · ${esc(a.mode_label)}</div></div>
      <div class="row-time" title="${esc(when(a.next_run_at))}">${esc(rel(a.next_run_at))}</div></a>`),
    ...(d.automations_paused && scheduled.length ? [`<a class="row" href="#automations"><div class="status-ico s-queued">${ICON.pause}</div>
      <div class="row-main"><div class="row-title">Automations are paused</div><div class="row-sub">${plural(scheduled.length, 'automation')} won’t run until you resume them</div></div></a>`] : []),
  ];
  return rows.length ? `<div class="rows">${rows.join('')}</div>` : emptyBlock('Nothing is scheduled', 'Queued tasks and your next automation runs appear here.', !d.demo ? '<button class="btn small" data-action="new-automation">New automation</button>' : '');
}

/** How you rated an automation's runs, for its card: "3 Good · 1 Not good · 2 to rate". Empty when there's nothing. */
function runRatingsText(r) {
  if (!r) return '';
  return [r.good ? `${r.good} Good` : null, r.poor ? `${r.poor} Not good` : null, r.to_rate ? `${r.to_rate} to rate` : null].filter(Boolean).join(' · ');
}

function autoCard(a) {
  const d = S.data;
  const dis = d.demo ? 'disabled' : '';
  const last = a.last_task;
  const lastStatus = last ? TASK_STATUS[last.status] : null;
  const confirm = S.confirmAuto === a.id;
  // A saved prompt runs only when you start it, and a one-time automation that ran is done: neither has an on/off switch.
  const state = a.manual ? '<span class="tag">Saved prompt</span>' : a.done ? '<span class="tag">Ran once</span>'
    : `<label class="switch mini" title="${a.enabled ? 'On' : 'Paused'}"><input type="checkbox" data-auto-toggle="${a.id}" ${a.enabled ? 'checked' : ''} ${dis} aria-label="${esc(a.name)} is ${a.enabled ? 'on' : 'paused'}"></label>`;
  const next = a.manual ? '<span class="faint">When you choose Run now</span>'
    : a.done ? '<span class="faint">None: it ran once. Edit it to give it a new time.</span>'
      : !a.enabled || !a.next_run_at ? '<span class="faint">Paused</span>'
        : d.automations_paused ? `<span class="faint" title="${esc(when(a.next_run_at))}">Paused with all automations</span>`
          : `<span title="${esc(when(a.next_run_at))}">${esc(when(a.next_run_at))}</span>${a.skipped ? ' <span class="tag">One run skipped</span>' : ''}`;
  // A repeating automation that's on can skip its next run (and take that back).
  const canSkip = !d.demo && !a.manual && !a.done && a.enabled && a.next_run_at && !d.automations_paused && a.schedule?.every !== 'once';
  const skip = !canSkip ? '' : a.skipped
    ? `<button class="btn small ghost" data-action="skip-run" data-id="${a.id}" data-undo="1" title="Run at its usual next time again">Don’t skip</button>`
    : `<button class="btn small ghost" data-action="skip-run" data-id="${a.id}" title="Leave out its next run; it runs the time after">${ICON.chevron}Skip next run</button>`;
  return `<section class="card auto ${a.enabled && !a.done && !(d.automations_paused && !a.manual) ? '' : 'off'}">
    <div class="auto-head">
      <span class="auto-ico">${ICON[a.mode === 'team' ? 'team' : a.mode === 'compare' ? 'chat' : 'repeat']}</span>
      <div class="min0"><div class="row-title">${esc(a.name)}</div><div class="row-sub">${esc(a.schedule_text)} · ${esc(a.mode_label)}</div></div>
      ${state}
    </div>
    <p class="auto-prompt">${esc(a.prompt)}</p>
    ${a.folder ? `<div class="faint small auto-folder">${ICON.folder}<code>${esc(a.folder)}</code></div>` : ''}
    <dl class="auto-meta">
      <div><dt>Next run</dt><dd>${next}</dd></div>
      <div><dt>Last run</dt><dd>${last ? `<button class="link" data-action="open-task" data-id="${last.id}">${esc(lastStatus?.label ?? last.status)} · ${esc(rel(a.last_run_at))}</button>` : a.last_run_at ? esc(rel(a.last_run_at)) : '<span class="faint">Not yet</span>'}</dd></div>
      ${a.run_record ? `<div class="wide"><dt>${a.run_record.of > 1 ? `Its last ${a.run_record.of} runs` : 'Its run'}</dt><dd><span class="${a.run_record.completed < a.run_record.of ? 'warn-text' : ''}">${a.run_record.completed} of ${a.run_record.of} completed</span>${a.run_record.typical_ms != null ? ` · usually ${esc(dur(a.run_record.typical_ms))}` : ''}</dd></div>` : ''}
      ${a.then ? `<div class="wide"><dt>When a run completes</dt><dd>${ICON.chevron}Then runs <b>${esc(a.then.name)}</b></dd></div>` : ''}
      ${runRatingsText(a.run_ratings) ? `<div class="wide"><dt>Your ratings of its runs</dt><dd id="auto-rr-${a.id}">${esc(runRatingsText(a.run_ratings))}</dd></div>` : ''}
    </dl>
    ${last?.rate && !d.demo ? `<div class="auto-rate">${rateRow(last.id, last.rate.part, last.rate.engine, last.rate.engine_label, last.rate.current)}</div>` : ''}
    ${a.last_error ? `<div class="callout warn small">${esc(a.last_error)}</div>` : ''}
    <div class="auto-actions">
      ${confirm
        ? `<span class="small err-text">Delete this automation? Tasks it already ran stay.</span><button class="btn small danger" data-action="confirm-delete-automation" data-id="${a.id}">Delete</button><button class="btn small ghost" data-action="cancel-delete-automation">Keep</button>`
        : `<button class="btn small" data-action="run-automation" data-id="${a.id}" ${dis || (d.engine ? '' : 'disabled')}>${ICON.play}Run now</button>
           ${skip}
           ${a.run_ids?.length ? `<button class="btn small ghost" data-action="automation-history" data-id="${a.id}">${ICON.clock}History <span class="num faint">${a.run_ids.length}</span></button>` : ''}
           <button class="btn small ghost" data-action="edit-automation" data-id="${a.id}" ${dis}>${ICON.pencil}Edit</button>
           <span class="auto-icons"><button class="btn small ghost icon-btn" data-action="duplicate-automation" data-id="${a.id}" aria-label="Duplicate ${esc(a.name)}" title="Duplicate: a copy to change" ${dis}>${ICON.copy}</button>
           <button class="btn small ghost icon-btn" data-action="delete-automation" data-id="${a.id}" aria-label="Delete ${esc(a.name)}" title="Delete" ${dis}>${ICON.trash}</button></span>`}
    </div>
  </section>`;
}

/**
 * An automation's runs, newest first: how each went, when, how long it took and how you rated it, with a line on how
 * they went overall. Only runs Meridian still has (deleting a task, or the clean-up, takes it out).
 */
function openAutomationHistory(id) {
  const a = S.data.automations?.find((x) => String(x.id) === String(id));
  if (!a) return;
  const byId = new Map(S.data.tasks.map((t) => [t.id, t]));
  const runs = (a.run_ids ?? []).map((i) => byId.get(i)).filter(Boolean);
  const done = runs.filter((t) => t.status === 'completed' || t.status === 'failed');
  const ok = done.filter((t) => t.status === 'completed').length;
  const took = done.filter((t) => t.status === 'completed' && t.started_at && t.finished_at).map((t) => Date.parse(t.finished_at) - Date.parse(t.started_at)).sort((x, y) => x - y);
  const median = took.length ? took[Math.floor(took.length / 2)] : null;
  const summary = done.length
    ? `${ok} of ${plural(done.length, 'finished run')} succeeded${median != null ? ` · usually takes ${dur(median)}` : ''}${runRatingsText(a.run_ratings) ? ` · ${runRatingsText(a.run_ratings)}` : ''}`
    : 'No run has finished yet.';
  const body = runs.length
    ? `<p class="muted small">${esc(summary)}</p><div class="rows">${runs.map((t) => taskRow(t)).join('')}</div>${a.run_ids.length > runs.length ? `<p class="faint small">${plural(a.run_ids.length - runs.length, 'older run')} not shown: the app lists your latest 500 tasks.</p>` : ''}`
    : emptyBlock('No runs to show', 'Its runs were deleted or cleaned up.');
  openPanel(`${a.name}: history`, body, { wide: true });
}

function openAutomation(a = {}) {
  const s = a.schedule ?? { every: 'day', at: '09:00', day: 1 };
  const mode = a.mode ?? 'task';
  const opt = (v, label, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
  openPanel(a.id ? 'Edit automation' : 'New automation', `
    <form class="form" data-form="automation" ${a.id ? `data-id="${a.id}"` : ''}>
      <div class="field"><label for="au-name">Name</label><input class="input" id="au-name" name="name" maxlength="80" required value="${esc(a.name ?? '')}" placeholder="Weekly usage report"></div>
      <div class="field"><label for="au-prompt">What should it do each time?</label><textarea class="input" id="au-prompt" name="prompt" rows="5" maxlength="4000" required placeholder="Summarize last week’s AI usage and flag anything close to a limit.">${esc(a.prompt ?? '')}</textarea>
        <span class="help">Write it as you would for a one-off task. The AI starts fresh each run. Each run sends this prompt, and any dashboard data the AI asks for, to the AI it goes to, while you’re away.</span></div>
      <div class="field"><label>How it runs</label>
        <div class="choice-row" role="radiogroup">${Object.entries(MODE_LABEL).map(([k, v]) => `<label class="choice"><input type="radio" name="mode" value="${k}" ${mode === k ? 'checked' : ''} data-auto-mode><span><b>${v}</b><span class="faint small block">${k === 'task' ? 'The best AI for it works alone' : k === 'team' ? 'Plan, build, review, fix' : 'Every AI answers, then a merge'}</span></span></label>`).join('')}</div></div>
      <div class="field" id="au-folder-field" ${mode === 'compare' ? 'hidden' : ''}><label for="au-folder">Folder to work in (optional)</label>
        <div class="folder-row"><input class="input" id="au-folder" name="folder" autocomplete="off" placeholder="Leave empty for a text result" value="${esc(a.folder ?? '')}"><button class="btn" type="button" data-action="pick-folder" data-target="au-folder">${ICON.folder}Choose…</button></div>
        ${recentChips('au-folder')}
        <span class="help">With a folder, the AI can change files in it on every run; for git work (commit, push, pull), it runs git there instead, through GitHub Copilot or Claude Code. Use a folder you have a copy of, such as a git project.</span></div>
      <div class="form-row">
        <div class="field"><label for="au-every">When it runs</label><select class="input" id="au-every" name="every" data-auto-every>
          ${opt('manual', 'Only when I run it', s.every)}${opt('once', 'Once, on a date', s.every)}${opt('hour', 'Every hour', s.every)}${opt('day', 'Every day', s.every)}${opt('weekday', 'Every weekday (Mon–Fri)', s.every)}${opt('week', 'Once a week', s.every)}</select></div>
        <div class="field" id="au-day-field" ${s.every === 'week' ? '' : 'hidden'}><label for="au-day">On</label><select class="input" id="au-day" name="day">${WEEKDAYS.map((w, i) => opt(i, w, s.day ?? 1)).join('')}</select></div>
        <div class="field" id="au-date-field" ${s.every === 'once' ? '' : 'hidden'}><label for="au-date">On</label><input class="input" id="au-date" name="date" type="date" min="${localDay()}" value="${esc(s.date ?? localDay())}"></div>
        <div class="field" id="au-at-field" ${s.every === 'manual' ? 'hidden' : ''}><label for="au-at" id="au-at-label">${s.every === 'hour' ? 'Minutes past the hour' : 'At'}</label><input class="input" id="au-at" name="at" type="time" value="${esc(s.at ?? '09:00')}"></div>
      </div>
      ${(() => {
        // Then run: another automation starts when a run of this one completes (not when it fails).
        const others = (S.data.automations ?? []).filter((x) => x.id !== a.id);
        if (!others.length) return '';
        return `<div class="field"><label for="au-then">When a run completes, then run</label><select class="input" id="au-then" name="then_id">
          <option value="">Nothing</option>${others.map((x) => `<option value="${x.id}" ${a.then?.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          <span class="help">Only after a run that completes, and only while automations aren’t paused. Up to 5 in a row; a chain can’t come back round to itself.</span></div>`;
      })()}
      <div class="form-actions"><button class="btn primary" type="submit">${a.id ? 'Save changes' : `${ICON.repeat}Save automation`}</button>${a.id ? '' : '<span class="faint small">It starts at the next scheduled time. Use Run now to try it first.</span>'}</div>
      <div class="error-text" data-error></div>
    </form>`, { center: true });
  $('#au-name')?.focus();
}

function welcome() {
  const local = S.local;
  const item = (l) => {
    const state = !l.installed ? 'Not installed' : l.signed_in ? 'Installed and signed in' : 'Installed, not signed in';
    return `<div class="welcome-app">${logo({ vendor: l.vendor, name: l.name, adapter: l.id }, 'sm')}<div class="min0"><b>${esc(l.name)}</b><span class="faint small block">${esc(state)} · ${esc(l.account_kind)}</span></div>
      ${l.connected_id ? `<a class="btn small" href="#tool-${l.connected_id}">Open</a>` : `<button class="btn small ${l.installed ? 'primary' : ''}" data-action="connect-local" data-id="${esc(l.id)}">Connect</button>`}</div>`;
  };
  return `<section class="hero welcome">
    <div class="eyebrow">Welcome, ${esc(S.user.username)}</div>
    <h2>Bring your AI tools together</h2>
    <p>Connect the AI apps you already use with your own account. No API keys needed. Their usage, sessions and limits show up here, and you can ask them to do things from this app.</p>
    <div class="welcome-apps">${local === null ? '<div class="faint small"><span class="spin"></span> Looking for AI apps on this computer…</div>' : local.map(item).join('')}</div>
    <div class="form-actions"><button class="btn" data-action="add-tool">${ICON.key}Connect with an API key or track a tool</button><button class="btn ghost" data-action="toggle-demo">Explore with demo data</button></div>
    <p class="small welcome-restore">Used Meridian on another computer? <button class="link" data-action="go-cloud-sync">Bring it here from your Cloud Runner</button></p>
  </section>`;
}

function assistantSetup(d) {
  return `<section class="hero welcome">
    <div class="eyebrow">Assistant</div>
    <h2>Choose an AI for the assistant</h2>
    <p>The assistant can answer questions about your tools and tasks, change budgets, and run tasks in the background with live progress. Connect an app signed in with your own account, or add a Claude API key.</p>
    <div class="welcome-apps">${d.engines.map((e) => `<div class="welcome-app">${engineLogo(e, 'sm')}<div class="min0"><b>${esc(e.label)}</b><span class="faint small block">${esc(e.ready ? e.via : e.reason)}</span></div>
      ${e.kind === 'api' ? '<a class="btn small" href="#settings">Add key</a>' : e.integration_id ? `<a class="btn small primary" href="#tool-${e.integration_id}">Set up</a>` : `<button class="btn small primary" data-action="connect-local" data-id="${e.id}">Connect</button>`}</div>`).join('')}</div>
  </section>`;
}

function manageSection(t) {
  const confirm = S.confirmRemove === t.id;
  return `<section class="card manage">
    <div class="card-head">${ICON.gear}<h3>Manage</h3></div>
    <div class="manage-grid">
      ${t.engine ? `<form class="form" data-form="engine-model" data-adapter="${esc(t.adapter)}">
        <div class="field"><label for="t-model">Model for runs from this app</label><input class="input" id="t-model" name="model" maxlength="80" autocomplete="off" value="${esc(t.engine.model ?? '')}" placeholder="${esc(t.adapter_name)}’s default">
          <span class="help">Used for the chat, background tasks, the AI team and the summary. For example: ${esc(t.engine.model_hint ?? 'a model name')}. A lighter model uses less of your plan.</span></div>
        <div class="form-actions"><button class="btn" type="submit">Save model</button></div><div class="error-text" data-error></div></form>` : ''}
      ${t.kind === 'builtin' ? '' : `<form class="form" data-form="budget" data-id="${t.id}">
        <div class="field"><label for="t-budget">Monthly budget ($)</label><input class="input" id="t-budget" name="budget_usd" type="number" min="0" step="0.01" value="${esc(t.budget_usd ?? '')}" placeholder="None"><span class="help">${t.kind === 'local' ? 'Plan usage has no per-token price, so a budget only applies if you log costs.' : 'Drives the limit bar and budget alerts.'}</span></div>
        <div class="form-actions"><button class="btn" type="submit">Save budget</button></div><div class="error-text" data-error></div></form>`}
      ${t.kind === 'api' ? `<form class="form" data-form="secret" data-id="${t.id}">
        <div class="field"><label for="t-secret">Replace key</label><input class="input" id="t-secret" name="secret" type="password" autocomplete="off" required><span class="help">It is tested before it replaces the saved key.</span></div>
        <div class="form-actions"><button class="btn" type="submit">Test and save</button></div><div class="error-text" data-error></div></form>` : ''}
      ${t.capabilities.usage === 'manual' ? `<form class="form" data-form="manual-usage" data-id="${t.id}">
        <div class="form-row"><div class="field"><label for="m-day">Day (UTC)</label><input class="input" id="m-day" name="day" type="date" value="${utcToday()}" required></div>
          <div class="field"><label for="m-cost">Cost ($)</label><input class="input" id="m-cost" name="cost_usd" type="number" min="0" step="0.01"></div></div>
        <div class="form-row"><div class="field"><label for="m-req">Requests</label><input class="input" id="m-req" name="requests" type="number" min="0"></div>
          <div class="field"><label for="m-in">Input tokens</label><input class="input" id="m-in" name="input_tokens" type="number" min="0"></div>
          <div class="field"><label for="m-out">Output tokens</label><input class="input" id="m-out" name="output_tokens" type="number" min="0"></div></div>
        <span class="help">Saving the same day again replaces that day’s figures. For a subscription, log the plan price on the day it renews.</span>
        <div class="form-actions"><button class="btn" type="submit">Save usage</button></div><div class="error-text" data-error></div></form>` : ''}
      ${t.kind === 'builtin' || t.kind === 'local' ? '' : `<div class="form" id="ingest-section"><label class="field-label">Report tasks from your scripts</label>${ingestHelp(t)}
        <div class="form-actions"><button class="btn" data-action="rotate-token" data-id="${t.id}">Create new ingest token</button></div></div>`}
    </div>
    <div class="form-actions manage-actions">
      <button class="btn" data-action="toggle-tool" data-id="${t.id}" data-enabled="${t.enabled ? 0 : 1}">${t.enabled ? 'Turn off' : 'Turn on'}</button>
      ${confirm ? `<span class="callout err inline">Remove ${esc(t.name)}? Its usage history${t.kind === 'local' ? ' and sessions' : ', tasks and ingest token'} are deleted here. ${t.kind === 'local' ? `${esc(t.adapter_name)} itself stays installed and signed in.` : 'This can’t be undone.'}</span>
        <button class="btn danger" data-action="confirm-remove" data-id="${t.id}">Remove</button><button class="btn ghost" data-action="cancel-remove">Cancel</button>`
        : `<button class="btn danger" data-action="remove-tool" data-id="${t.id}">Remove</button>`}
    </div>
  </section>`;
}

// ── Charts ───────────────────────────────────────────────────────────────
function palette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { series: ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'].map(v), text: v('--text-3'), line: v('--text-2'), other: v('--text-3'), surface: v('--surface'), grid: v('--border') };
}

/**
 * Chart colors follow the tool, never its rank: a tool keeps the color of its place on Usage & Costs, so it looks the
 * same on every chart. Returns id → color slot (0–5). There are six colors; ids past that get none and are shown as
 * one gray "other" part instead of a repeated color.
 */
function toolColors(ids) {
  const order = (S.data?.usage?.series ?? []).map((s) => s.id);
  const out = new Map();
  const used = new Set();
  for (const id of ids) {
    const i = order.indexOf(id);
    if (i >= 0 && i < 6 && !used.has(i)) {
      out.set(id, i);
      used.add(i);
    }
  }
  for (const id of ids) {
    if (out.has(id)) continue;
    const free = [0, 1, 2, 3, 4, 5].find((i) => !used.has(i));
    if (free == null) break;
    out.set(id, free);
    used.add(free);
  }
  return out;
}

/** Up to six tools as their own series; with more, the five biggest stay and the rest become one gray series. */
function foldSeries(sets, field) {
  if (sets.length <= 6) return sets.map((s, i) => ({ id: s.id, name: s.name, data: s[field], slot: i }));
  const total = (s) => s[field].reduce((a, v) => a + (v ?? 0), 0);
  const keep = new Set([...sets].sort((a, b) => total(b) - total(a)).slice(0, 5).map((s) => s.id));
  const slots = toolColors([...keep]);
  const rest = sets.filter((s) => !keep.has(s.id));
  return [
    ...sets.filter((s) => keep.has(s.id)).map((s) => ({ id: s.id, name: s.name, data: s[field], slot: slots.get(s.id) })),
    { id: null, name: plural(rest.length, 'other tool'), data: sets[0][field].map((_, d) => sumOrNull(rest.map((s) => s[field][d]))), slot: null },
  ];
}

function autosize(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight + 2, 200)}px`;
  el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden';
}

function chartBase(text, grid) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: false } },
    scales: {
      x: { stacked: true, grid: { display: false }, ticks: { color: text, maxTicksLimit: 8, maxRotation: 0 } },
      y: { stacked: true, beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: text } },
    },
  };
}

const AFTER = {
  settings() {
    loadCloudSync();
  },
  projects() {
    const demo = Boolean(S.data?.demo);
    if (S.projectsLoading || (S.projects && S.projects.demo === demo && Date.now() - S.projectsAt < 30_000)) return;
    S.projectsLoading = true;
    api(demo ? '/api/demo/projects' : '/api/projects')
      .then((r) => {
        S.projects = { ...r, demo };
        S.projectsAt = Date.now();
        // Typing in the search box isn't interrupted; the list catches up on the next refresh.
        if (S.page === 'projects' && document.activeElement?.id !== 'project-search') renderPage();
      })
      .catch((err) => toast(err.message, true))
      .finally(() => (S.projectsLoading = false));
  },
  security() {
    if (S.data?.demo || S.secLoading || (S.sec && Date.now() - S.secAt < 20_000)) return;
    loadSecurity();
  },
  map() {
    mountTheMap();
    const fresh = S.stats && S.stats.demo === S.demo && Date.now() - S.statsAt < 60_000;
    if (fresh || S.statsLoading) return;
    S.statsLoading = true;
    api(S.demo ? '/api/demo/stats' : '/api/stats')
      .then((r) => {
        S.stats = { ...r, demo: S.demo };
        S.statsAt = Date.now();
        if (S.page === 'map') refreshMap();
      })
      .catch(() => {
        /* the map still works without routing counts */
      })
      .finally(() => (S.statsLoading = false));
  },
  privacy() {
    const fresh = S.privacyInfo && Date.now() - S.privacyAt < 30_000;
    if (fresh || S.privacyLoading) return;
    S.privacyLoading = true;
    api('/api/privacy')
      .then((r) => {
        S.privacyInfo = r;
        S.privacyAt = Date.now();
        if (S.page === 'privacy' && !$('#er-pass')) renderPage();
      })
      .catch((err) => toast(err.message, true))
      .finally(() => (S.privacyLoading = false));
  },
  stats() {
    const fresh = S.stats && S.stats.demo === S.demo && Date.now() - S.statsAt < 60_000;
    if (!fresh) {
      if (S.statsLoading) return;
      S.statsLoading = true;
      api(S.demo ? '/api/demo/stats' : '/api/stats')
        .then((r) => {
          S.stats = { ...r, demo: S.demo };
          S.statsAt = Date.now();
          if (S.page === 'stats') renderPage();
        })
        .catch((err) => toast(err.message, true))
        .finally(() => (S.statsLoading = false));
      if (!S.stats || S.stats.demo !== S.demo) return;
    }
    if (!window.Chart) return;
    const { series: colors, text, line, grid } = palette();
    const st = S.stats;
    if ($('#ch-daily')) {
      const vals = st.daily.map((x) => x.tokens);
      const avg = vals.map((_, i) => {
        const win = vals.slice(Math.max(0, i - 6), i + 1).filter((v) => v != null);
        return win.length ? win.reduce((a, b) => a + b, 0) / win.length : null;
      });
      const base = chartBase(text, grid);
      S.charts.push(new window.Chart($('#ch-daily'), {
        type: 'bar',
        data: { labels: st.daily.map((x) => shortDay(x.day)), datasets: [
          { type: 'line', label: '7-day average', data: avg, borderColor: line, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: line, tension: 0.35, spanGaps: true, order: 0 },
          { label: 'Tokens', data: vals, backgroundColor: colors[0], borderRadius: 4, borderSkipped: 'start', maxBarThickness: 12, categoryPercentage: 0.82, barPercentage: 0.9, order: 1 },
        ] },
        options: { ...base, plugins: { ...base.plugins, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? 'not reported' : fmtNum(c.raw)}` } } },
          scales: { x: { ...base.scales.x, stacked: false, ticks: { ...base.scales.x.ticks, maxTicksLimit: 6 } }, y: { ...base.scales.y, stacked: false, ticks: { color: text, maxTicksLimit: 4, callback: (v) => fmtNum(v) } } } },
      }));
    }
  },
  dashboard() {
    const tools = S.data.tools.filter((t) => t.kind !== 'builtin');
    if ((!tools.length || !S.data.engine) && !S.demo && S.local === null) loadLocal().then(() => S.page === 'dashboard' && renderPage());
  },
  assistant() {
    mountChat();
  },
  tool() {
    const engine = S.data.engines.find((e) => e.integration_id === S.toolId);
    const tr = S.toolRatings;
    if (engine && !S.data.demo && !S.toolRatingsLoading && (tr?.engine !== engine.id || Date.now() - tr.at > 30_000)) {
      S.toolRatingsLoading = true;
      api(`/api/ratings?engine=${encodeURIComponent(engine.id)}&limit=5`)
        .then((data) => {
          S.toolRatings = { engine: engine.id, at: Date.now(), data };
          if (S.page === 'tool' && S.toolId === engine.integration_id) renderPage();
        })
        .catch((err) => toast(err.message, true))
        .finally(() => (S.toolRatingsLoading = false));
    }
    const series = S.data.usage.series.find((x) => x.id === S.toolId);
    if (!window.Chart || !series || !$('#ch-tool')) return;
    const { series: colors, text, grid } = palette();
    const base = chartBase(text, grid);
    S.charts.push(new window.Chart($('#ch-tool'), {
      type: 'bar',
      data: { labels: S.data.usage.days.map(shortDay), datasets: [{ label: 'Tokens', data: series.tokens, backgroundColor: colors[0], borderRadius: 3, maxBarThickness: 16 }] },
      options: { ...base, plugins: { ...base.plugins, tooltip: { callbacks: { label: (c) => `Tokens: ${c.raw == null ? 'not reported' : fmtNum(c.raw)}` } } },
        scales: { ...base.scales, y: { ...base.scales.y, ticks: { color: text, callback: (v) => fmtNum(v) } } } },
    }));
  },
  usage() {
    if (!window.Chart || !S.data.usage.series.length) return;
    const { series, other, surface, text, grid } = palette();
    const labels = S.data.usage.days.map(shortDay);
    const base = chartBase(text, grid);
    const sets = S.data.usage.series;
    const color = (f) => (f.slot == null ? other : series[f.slot]);
    // Stacked parts are kept apart by a 2px gap in the card's own color, not by outlines.
    const bars = (list) => list.map((f) => ({ label: f.name, data: f.data, backgroundColor: color(f), borderColor: surface, borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderRadius: 2, maxBarThickness: 18 }));
    const legend = (list) => list.map((f) => `<span><i style="background:${color(f)}"></i>${esc(f.name)}</span>`).join('');
    const tokens = foldSeries(sets, 'tokens');
    if ($('#ch-tokens')) {
      S.charts.push(new window.Chart($('#ch-tokens'), {
        type: 'bar',
        data: { labels, datasets: bars(tokens) },
        options: { ...base, plugins: { ...base.plugins, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? 'not reported' : fmtNum(c.raw)}` } } },
          scales: { ...base.scales, y: { ...base.scales.y, ticks: { color: text, callback: (v) => fmtNum(v) } } } },
      }));
      $('#lg-tokens').innerHTML = legend(tokens);
    }
    if ($('#ch-cost')) {
      // The same tools and colors as the tokens chart: a tool keeps its color even when others report no cost.
      const slotOf = new Map(tokens.filter((f) => f.id != null).map((f) => [f.id, f.slot]));
      const priced = sets.filter((s) => s.cost.some((v) => v != null));
      const rest = priced.filter((s) => !slotOf.has(s.id));
      const cost = [
        ...priced.filter((s) => slotOf.has(s.id)).map((s) => ({ name: s.name, data: s.cost, slot: slotOf.get(s.id) })),
        ...(rest.length ? [{ name: plural(rest.length, 'other tool'), data: rest[0].cost.map((_, d) => sumOrNull(rest.map((s) => s.cost[d]))), slot: null }] : []),
      ];
      S.charts.push(new window.Chart($('#ch-cost'), {
        type: 'bar',
        data: { labels, datasets: bars(cost) },
        options: { ...base, plugins: { ...base.plugins, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? 'not reported' : fmtUsd(c.raw)}` } } },
          scales: { ...base.scales, y: { ...base.scales.y, ticks: { color: text, callback: (v) => `$${v}` } } } },
      }));
      $('#lg-cost').innerHTML = legend(cost);
    }
  },
};

// ── Modals ───────────────────────────────────────────────────────────────
function openPanel(title, body, { center = false, wide = false, focus = true } = {}) {
  if (!$('#modal-root .panel')) S.returnFocus = document.activeElement;
  $('#modal-root').innerHTML = `<div class="overlay ${center ? 'center' : ''}" data-action="overlay">
    <div class="panel ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="panel-head"><h2>${esc(title)}</h2><button class="btn icon-btn ghost" data-action="close" aria-label="Close">${ICON.close}</button></div>
      <div class="panel-body">${body}</div></div></div>`;
  if (focus) $('#modal-root .panel-body input, #modal-root .panel-body button')?.focus();
}
function closeModal() {
  const onClose = S.onModalClose;
  S.onModalClose = null;
  onClose?.();
  const hadPanel = Boolean($('#modal-root .panel'));
  $('#modal-root').innerHTML = '';
  const back = S.returnFocus;
  S.returnFocus = null;
  if (hadPanel && back?.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true });
  S.add = null;
  S.openTask = null;
  S.openChanges = null;
  S.confirmTaskDelete = null;
  S.confirmPutBack = null;
  S.putBackReport = null;
  // A rating changed in the panel: the list behind it shows it (To rate, the thumb in the row), focus back on the row.
  if (S.tasksStale) {
    S.tasksStale = false;
    const id = back?.dataset?.id;
    renderPage();
    if (hadPanel && id) ($(`.row[data-action="open-task"][data-id="${id}"]`) ?? $('[data-action="task-filter"][aria-pressed="true"]'))?.focus({ preventScroll: true });
  }
}

/** Keeps an open task panel current while the task changes, such as an AI team moving to its next stage. */
function refreshOpenTask() {
  const o = S.openTask;
  if (!o || !$('#modal-root .panel')) return;
  const t = S.data?.tasks.find((x) => x.id === o.id);
  if (!t) return;
  const sig = `${t.status}|${t.updated_at}|${t.progress}|${t.changes?.files ?? ''}`;
  if (sig !== o.sig) openTask(t.id, { refresh: true });
}

function ingestHelp(t, token) {
  const url = `${location.origin}/api/ingest/${t.id}`;
  const example = `curl -X POST ${url} \\
  -H "Authorization: Bearer ${token ?? 'YOUR_INGEST_TOKEN'}" \\
  -H "Content-Type: application/json" \\
  -d '{"task": {"id": "run-42", "name": "Nightly report", "status": "running", "progress": 40}}'`;
  return `${token ? `<div class="field"><label>Ingest token (shown once)</label><div class="secret-box"><code id="ingest-token">${esc(token)}</code><button class="btn" data-action="copy" data-target="ingest-token">Copy</button></div><span class="help">Store it in your script’s environment. Creating a new token stops the old one working.</span></div>` : ''}
    <p class="muted small">Send task updates to <code>${esc(url)}</code>. Status is one of running, queued, scheduled, completed or failed. Send <code>progress</code> with running tasks so the app can estimate when they’ll finish. You can also send <code>usage</code> rows; each row sets that day’s totals.</p>
    <pre class="code" id="ingest-example">${esc(example)}</pre>`;
}

function taskPrompt(t) {
  const what = t.kind === 'session' ? 'what it was about and how much it used'
    : t.status === 'failed' ? 'why it failed and what I can do about it'
      : t.status === 'running' ? 'how it is going and when it should finish'
        : t.status === 'completed' ? 'what it did and anything I should follow up on'
          : 'when it will run and whether anything is blocking it';
  return `Look at task #${t.id} (“${t.name}” on ${t.tool_name}) and tell me ${what}.`;
}

async function openTask(id, { refresh = false } = {}) {
  const t = S.data.tasks.find((x) => x.id === Number(id));
  if (!t) return;
  const scroll = refresh ? $('#modal-root .panel-body')?.scrollTop ?? 0 : 0;
  const open = [...document.querySelectorAll('#modal-root .tl-out details[open]')].map((el) => el.closest('.tl-out').id);
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  const at = (iso) => iso && `${esc(when(iso))} <span class="faint">(${esc(rel(iso))})</span>`;
  const e = etaInfo(t);
  const session = t.kind === 'session';
  const mine = Boolean(t.runner);
  const canAsk = !S.data.demo && S.data.engine;
  const st = session ? SESSION_STATUS[t.status] ?? SESSION_STATUS.completed : TASK_STATUS[t.status];
  // Run again: an assistant task can go to an AI you pick this time, to compare; an AI team or Ask all runs the same way.
  // An AI team that stopped partway picks up where it stopped, keeping the steps it finished; or starts over.
  const pick = t.resume_from && !S.data.demo
    ? `<button class="btn primary" data-action="task-resume" data-id="${t.id}" title="${esc(`Keeps ${t.resume_from.kept.join(' and ')} from this attempt`)}">${ICON.play}Pick up from ${esc(t.resume_from.from)}</button>` : '';
  const again = !t.controls.includes('retry') ? ''
    : t.team ? `${pick}<button class="btn" data-action="task-retry" data-id="${t.id}">${pick ? 'Start over' : 'Run again'}</button>`
      : `<span class="retry-with"><button class="btn" data-action="task-retry" data-id="${t.id}">Run again</button>
          <select class="input" id="retry-engine" aria-label="Which AI runs it again"><option value="">${esc(S.data.engine_choice === 'auto' ? 'Automatic picks the AI' : 'With the same AI')}</option>
          ${S.data.engines.filter((x) => x.ready && (!t.folder || x.kind === 'cli')).map((x) => `<option value="${x.id}">With ${esc(x.label)}${x.id === t.runner ? ' (this time too)' : ''}</option>`).join('')}</select></span>`;
  // Reuse what you asked: change it before running it again, or keep it as a saved prompt (an automation you run).
  const reuse = !t.controls.includes('retry') || !t.description ? ''
    : `${t.team?.mode === 'compare' ? '' : `<button class="btn ghost" data-action="task-edit-again" data-id="${t.id}">${ICON.pencil}Edit and run again</button>`}
      <button class="btn ghost" data-action="task-to-automation" data-id="${t.id}">${ICON.repeat}Save as automation</button>`;
  const removing = S.confirmTaskDelete === t.id;
  const gone =['this task', t.has_result && 'its result', t.changes && 'its list of changed files'].filter(Boolean);
  const del = !t.controls.includes('delete') || S.data.demo ? ''
    : removing ? `<div class="callout err inline del-confirm"><span class="grow">Delete ${gone.length > 1 ? `${gone.slice(0, -1).join(', ')} and ${gone.at(-1)}` : gone[0]}? It can’t be undone.${t.folder ? ' The files in its folder stay as they are.' : ''}</span>
        <button class="btn small danger" data-action="confirm-task-delete" data-id="${t.id}">Delete</button><button class="btn small ghost" data-action="cancel-task-delete">Keep</button></div>`
      : `<button class="btn ghost" data-action="task-delete" data-id="${t.id}">${ICON.trash}Delete task</button>`;
  const controls = session
    ? t.resume && !S.data.demo
      ? `<p class="muted small">This is a ${esc(t.tool_name)} session on this computer, read from its logs. Resume opens it again in a new window, in its folder, continuing the conversation.</p>
        <div class="form-actions"><button class="btn" data-action="resume-session" data-id="${t.id}">${ICON.play}Resume in ${esc(t.tool_name)}</button><code class="resume-cmd">${esc(t.resume.command)}</code></div>`
      : `<p class="muted small">This is a ${esc(t.tool_name)} session on this computer, read from its logs. ${t.resume_why ? `${esc(t.resume_why)} ` : ''}Open ${esc(t.tool_name)} to continue it.</p>`
    : mine && !S.data.demo
      ? `<div class="form-actions">${t.controls.includes('cancel') ? `<button class="btn danger" data-action="task-cancel" data-id="${t.id}">Cancel task</button>` : ''}
        ${again}${reuse}${removing ? '' : del}</div>${removing ? del : ''}`
      : `<div class="form-actions"><button class="btn" disabled>Pause</button><button class="btn" disabled>Cancel</button><button class="btn" disabled>Restart</button>${removing ? '' : del}</div>${removing ? del : ''}
       <p class="faint small">${esc(t.tool_name)} doesn’t offer task controls through this app. Stop or restart the task where it runs.</p>`;
  openPanel(t.name, `
    <div class="pill-row">${pill(st.pill, st.label)}${session ? '<span class="tag">Session</span>' : ''}${mine ? `<span class="tag accent">Run by ${esc(t.runner_label)}</span>` : ''}
      ${S.data.demo ? '' : `<button type="button" class="btn small ghost pin-btn" data-action="task-pin" data-id="${t.id}" aria-pressed="${Boolean(t.pinned)}" title="${t.pinned ? 'Pinned: listed first on Tasks and kept by the clean-up in Privacy & data' : 'Pin: list it first on Tasks and keep it'}">${ICON.pin}${t.pinned ? 'Pinned' : 'Pin'}</button><button type="button" class="btn small ghost" data-action="task-report" data-id="${t.id}" title="Save everything about this task as a Markdown file">${ICON.download}Save report</button>`}
      ${t.follows ? `<span class="faint small">Follows up on ${S.data.tasks.some((x) => x.id === t.follows.id) ? `<button class="link" data-action="open-task" data-id="${t.follows.id}">${esc(t.follows.name)}</button>` : `“${esc(t.follows.name)}”`}</span>` : ''}</div>
    ${t.error ? `<div class="callout err">${esc(t.error)}</div>` : ''}
    ${t.step && t.status === 'running' ? `<p class="now-step"><span class="faint">Now:</span> ${esc(t.step)}</p>` : ''}
    ${t.step && t.status === 'queued' ? `<p class="now-step faint">${esc(t.step)}</p>` : ''}
    ${t.progress != null ? `<div class="meter flat"><div class="meter-top"><span class="muted">Progress</span><b>${Math.round(t.progress)}%</b></div>${bar(t.progress, t.stalled ? 'err' : 'info')}</div>` : ''}
    ${e ? `<div class="callout ${e.cls === 'err' ? 'err' : e.cls === 'warn' ? 'warn' : 'info'}"><b>${esc(e.text)}</b>${e.basis ? `, ${esc(e.basis)}` : ''}.</div>` : ''}
    <dl class="detail-grid">
      ${row('Tool', esc(t.tool_name))}
      ${row('Folder', t.folder && `<code>${esc(t.folder)}</code>${S.data.desktop_app && !S.data.demo ? ` <button class="link" data-action="open-task-folder" data-id="${t.id}">${ICON.folder}Open</button>` : ''}${session ? '' : `<div class="faint small">${t.team ? 'The builder may change files; the others only read them' : t.access === 'git' ? 'May read files and run git commands only' : 'May read and change files, no commands'}</div>`}`)}
      ${row('Why this AI', t.route_why && esc(t.route_why))}
      ${row('Handed over', t.handoff && esc(t.handoff))}
      ${row('Started', at(t.started_at))}
      ${row('Expected finish', t.status === 'running' && t.eta_at && `${at(t.eta_at)}<div class="faint small">${esc(ETA_BASIS[t.eta_source] ?? '')}</div>`)}
      ${row('Usually takes', t.typical_ms && esc(dur(t.typical_ms)))}
      ${row('Scheduled for', t.scheduled_for && esc(when(t.scheduled_for)))}
      ${row(session ? 'Last active' : 'Finished', (session ? t.updated_at : t.finished_at) && esc(when(session ? t.updated_at : t.finished_at)))}
      ${row(session ? 'Length' : 'Took', (session ? t.started_at : t.finished_at && t.started_at) && esc(dur(Date.parse(session ? t.updated_at : t.finished_at) - Date.parse(t.started_at))))}
      ${session ? '' : row('Last update', esc(when(t.updated_at)))}
    </dl>
    ${noteSection(t)}
    ${tagSection(t)}
    ${t.team ? teamTimeline(t) : ''}
    <div class="section" id="task-detail">${t.description ? `<h4>${t.team ? 'Goal' : mine ? 'Instructions' : session ? 'Details' : 'Description'}</h4><p class="pre">${esc(t.description)}</p>` : ''}</div>
    ${canAsk ? `<div class="form-actions"><button class="btn" data-action="ask-task" data-id="${t.id}">${ICON.chat}Ask the assistant about this</button></div>` : ''}
    ${mine && !S.data.demo && t.controls.includes('follow_up') ? followUpForm(t) : ''}
    <div class="section"><h4>Controls</h4>${controls}</div>`, { focus: !refresh });
  S.openTask = { id: t.id, sig: `${t.status}|${t.updated_at}|${t.progress}|${t.changes?.files ?? ''}` };
  const restore = () => {
    for (const id of open) document.querySelector(`#${id} details`)?.setAttribute('open', '');
    const body = $('#modal-root .panel-body');
    if (body && refresh) body.scrollTop = scroll;
  };
  // The demo can't read a folder, so its sample task brings its changes with it.
  if (S.data.demo && t.demo_changes) $('#task-detail')?.insertAdjacentHTML('beforebegin', changesSection(t.demo_changes, t));
  if (S.data.demo || (!t.has_result && !t.team && !t.changes)) return restore();
  try {
    const detail = await api(`/api/tasks/${t.id}`);
    if (S.openTask?.id !== t.id) return;
    // Each AI's part can be rated on its own: each answer in Ask all, and in an AI team each AI's plan, work, review
    // and diagnosis, at the first step where it did that part (a builder's fixes are part of its work).
    const rateable = detail.rateable ?? [];
    const offered = new Set();
    for (const s of detail.detail?.stages ?? []) {
      const box = document.getElementById(`tl-out-${s.key}`);
      const part = t.team?.mode === 'compare' ? (String(s.key).startsWith('answer-') ? 'answer' : null) : s.role;
      const key = `${part}:${s.engine}`;
      const can = part && s.status === 'done' && !s.kept && !offered.has(key) && rateable.some((x) => x.part === part && x.engine === s.engine);
      if (can) offered.add(key);
      const rateHere = can ? rateRow(t.id, part, s.engine, s.engine_label, detail.ratings?.[key]) : '';
      // A check step's output is what the command printed, shown as it is; an AI's is Markdown.
      if (box && s.output) {
        box.innerHTML = s.role === 'check'
          ? `<details><summary>What the check printed</summary><pre class="code check-out">${esc(s.output)}</pre></details>`
          : `<details><summary>What ${esc(s.engine_label)} wrote</summary><div class="md tl-md">${md(s.output)}</div></details>${rateHere}`;
      } else if (box && rateHere) box.innerHTML = rateHere;
    }
    const box = $('#task-detail');
    if (box && detail.result) {
      box.insertAdjacentHTML('beforebegin', `<div class="section"><h4>Result${t.runner ? ` <span class="tag ai-tag" title="Written by an AI model. Check anything important before relying on it.">AI-generated · ${esc(t.runner_label)}</span>` : ''}</h4>
        <div class="result md" id="task-result">${md(detail.result)}</div>
        <pre id="task-result-raw" hidden>${esc(detail.result)}</pre>
        <div class="form-actions"><button class="btn small" data-action="copy" data-target="task-result-raw">Copy result</button>
          <button class="btn small" data-action="save-result" data-name="${esc(t.name)}">${ICON.download}Save as file</button></div>
        ${(() => {
          // Rate the AI that did an assistant task, or that combined Ask all's answers; an AI team's parts are rated above.
          const part = !t.team ? 'result' : t.team.mode === 'compare' ? 'combined' : null;
          const who = part ? rateable.find((x) => x.part === part)?.engine : null;
          return who ? rateRow(t.id, part, who, S.data.engines.find((e) => e.id === who)?.label ?? t.runner_label ?? who, detail.ratings?.[`${part}:${who}`]) : '';
        })()}${nextToRateBtn(t.id)}</div>`);
    }
    if (box && detail.changes) box.insertAdjacentHTML('beforebegin', changesSection(detail.changes, t));
    restore();
  } catch (err) {
    if (!refresh) toast(err.message, true);
  }
}

/** Continue a finished task: the new one runs the same way and sees this one's request and result. */
function followUpForm(t) {
  const how = t.team?.mode === 'compare' ? 'an Ask all task' : t.team ? `an AI team task${t.team.folder ? ' in the same folder' : ''}` : 'a task';
  const hint = t.status === 'failed'
    ? 'Say what to change, for example a simpler approach or more detail on the goal.'
    : t.team?.folder ? 'For example: “Now add tests for the new code.”' : 'For example: “Make it shorter” or “Turn this into a checklist.”';
  // After Ask all you can go on with one of the AIs that answered, building on its own answer.
  const answered = t.team?.mode === 'compare' ? t.team.stages.filter((s) => s.key.startsWith('answer-') && s.status === 'done' && S.data.engines.some((e) => e.id === s.engine && e.ready)) : [];
  const withWho = answered.length ? `<label class="follow-with"><span class="faint small">Go on with</span>
      <select class="input" name="engine" id="fu-engine" aria-label="Who goes on with it"><option value="">All of them again (Ask all)</option>
      ${answered.map((s) => `<option value="${esc(s.engine)}">${esc(s.engine_label)}, from its own answer</option>`).join('')}</select></label>` : '';
  return `<form class="section follow-form" data-form="follow-up" data-id="${t.id}">
    <h4>${t.status === 'failed' ? 'Try again differently' : 'Continue from here'}</h4>
    ${withWho}
    <div class="follow-row"><textarea class="input" id="fu-text" name="text" rows="2" maxlength="2000" required placeholder="${esc(hint)}" aria-label="What should happen next"></textarea>
      <button class="btn primary" type="submit">${ICON.send}<span>Continue</span></button></div>
    <span class="help">Starts ${answered.length ? 'an Ask all task, or a task with the AI you pick,' : how} that builds on this ${t.status === 'failed' ? 'attempt' : 'result'}.</span>
    <div class="error-text" data-error></div>
  </form>`;
}

const CHANGE_LABEL = { added: 'Added', changed: 'Changed', deleted: 'Deleted' };
const lineCounts = (added, removed) => `<span class="chg-add">+${fmtNum(added)}</span> <span class="chg-del">−${fmtNum(removed)}</span>`;

/**
 * What a task changed in its folder: each file with its lines added and removed. A file's diff is drawn when you open
 * it, so a long list stays quick.
 */
function changesSection(c, t) {
  S.openChanges = c.list ?? [];
  const files = S.openChanges;
  const demo = S.data.demo;
  const head = c.files ? `${plural(c.files, 'file')} changed · ${lineCounts(c.added, c.removed)}` : 'No files changed';
  // Put back: one button for the whole task, after a plain-words confirmation; each file has its own inside its row.
  const asking = S.confirmPutBack === t?.id;
  const back = files.filter((f) => f.restored_at).length;
  const button = !t || !files.length || asking ? ''
    : demo ? `<button class="btn small" disabled title="Demo data is read-only">${ICON.undo}Put back</button>`
      : c.put_back_ready ? `<button class="btn small" data-action="put-back" data-id="${t.id}" title="Undo this task’s changes in the folder">${ICON.undo}Put back</button>` : '';
  const confirm = asking ? `<div class="callout warn inline pb-confirm"><span class="grow"><b>Put back what this task changed?</b> Changed files get their earlier contents, files it added are deleted, and files it deleted come back. Any file that has changed since the task ended is left as it is.</span>
      <button class="btn small primary" data-action="confirm-put-back" data-id="${t.id}">${ICON.undo}Put back</button><button class="btn small ghost" data-action="cancel-put-back">Cancel</button></div>` : '';
  const report = S.putBackReport?.id === t?.id && S.putBackReport.skipped.length
    ? `<div class="callout warn pb-report"><b>Left as ${S.putBackReport.skipped.length === 1 ? 'it is' : 'they are'}:</b><ul>${S.putBackReport.skipped.map((s) => `<li><code>${esc(s.path)}</code> · ${esc(s.why)}</li>`).join('')}</ul></div>` : '';
  return `<div class="section changes"><div class="chg-head"><h4>What changed</h4>${back ? `<span class="tag">${plural(back, 'file')} put back</span>` : ''}${button}</div>
    <p class="chg-sum"><b>${head}</b> <span class="faint small">in <code>${esc(c.folder)}</code>, ${esc(when(c.from))} to ${esc(when(c.to))}</span></p>
    ${confirm}${report}
    ${files.length ? `<ul class="chg-list">${files.map((f, i) => `<li><details class="chg ${f.restored_at ? 'restored' : ''}" data-chg="${i}"><summary>
        <span class="chg-kind k-${esc(f.change)}">${esc(CHANGE_LABEL[f.change] ?? f.change)}</span>
        <code class="chg-path" title="${esc(f.path)}">${esc(f.path)}</code>
        <span class="chg-n">${f.restored_at ? '<span class="faint">Put back</span>' : f.added != null ? lineCounts(f.added, f.removed) : `<span class="faint">${f.binary ? 'Binary' : 'Not compared'}</span>`}</span></summary>
        <div class="chg-body"></div></details></li>`).join('')}</ul>` : ''}
    ${!demo && c.put_back_blocked && files.some((f) => f.can_put_back) ? `<p class="fine">${esc(c.put_back_blocked)}</p>` : ''}
    ${c.more ? `<p class="fine">${plural(c.more, 'more file')} changed too; the first ${files.length} are listed.</p>` : ''}
    ${c.partial ? '<p class="fine">This folder has more files than the app reads, so some changes may not be listed.</p>' : ''}
    <p class="fine">${t?.status === 'running' ? 'Listed when the task ends. ' : ''}Meridian read the folder when the task started and again when it ended, without running anything in it. Changes you or other programs made there in that time are included. Earlier copies for putting files back are kept for 30 days.</p></div>`;
}

/** After putting files back: says how it went, keeps what was left alone (and why) in the panel, and redraws it. */
async function putBackDone(id, r) {
  const n = r.put_back?.length ?? 0;
  const left = r.skipped?.length ?? 0;
  S.putBackReport = { id, skipped: r.skipped ?? [] };
  toast(n ? `Put back ${plural(n, 'file')}${left ? `; ${left} left as ${left === 1 ? 'it is' : 'they are'}` : ''}` : 'Nothing was put back. The panel says why.', !n);
  await load({ force: true });
  openTask(id, { refresh: true });
}

/** A changed file's own Put back, or why it can't be put back, above its diff. */
function fileTools(f, i) {
  if (f.restored_at) return `<p class="faint small chg-note">Put back ${esc(rel(f.restored_at))}. ${f.diff ? 'The diff shows what the task had changed.' : ''}</p>`;
  if (S.data.demo) return '';
  if (!f.can_put_back) return f.put_back_note ? `<p class="faint small chg-note">Can’t be put back: ${esc(f.put_back_note)}.</p>` : '';
  const verb = f.change === 'added' ? 'Delete this file' : f.change === 'deleted' ? 'Bring this file back' : 'Put back this file';
  return `<div class="chg-tools"><button class="btn small ghost" data-action="put-back-file" data-i="${i}">${ICON.undo}${verb}</button></div>`;
}

/** One file's diff: hunk headers, then lines kept, removed and added. */
function diffHtml(f) {
  if (!f.diff) return `<p class="faint small chg-note">${esc(f.note ?? (f.binary ? 'Binary file: no line-by-line view.' : 'No line changes to show.'))}</p>`;
  const cls = (l) => (l.startsWith('@@') ? 'dh' : l.startsWith('… ') ? 'dm' : l[0] === '+' ? 'da' : l[0] === '-' ? 'dd' : '');
  // The lines sit in one box as wide as the longest line, so every line's tint reaches across when scrolled sideways.
  return `${f.note ? `<p class="faint small chg-note">${esc(f.note)}</p>` : ''}<pre class="diff" tabindex="0" aria-label="${esc(`Changes to ${f.path}`)}"><code>${f.diff.split('\n').map((l) => `<span class="${cls(l)}">${esc(l) || ' '}</span>`).join('')}</code></pre>`;
}

// Why a piece of work wasn't good: the same list as server/ratings.js. Optional, and one at most.
const RATE_REASONS = { wrong: 'Wrong or made up', incomplete: 'Incomplete', instructions: 'Didn’t do what I asked', slow: 'Too slow', long: 'Too long' };
// What each part you can rate is called ("How was Codex’s plan?"), and what a rating of it counts for.
const RATE_PART = { result: 'work', answer: 'answer', combined: 'combined answer', planner: 'plan', builder: 'work', reviewer: 'review', debugger: 'diagnosis', reply: 'reply' };
const RATE_FOR = { planner: 'planning', reviewer: 'reviews', debugger: 'finding the cause of problems' };

/** After Not good: what was wrong, if you want to say. Pressing the chosen reason again takes it back. */
function reasonChips(chosen, attrs) {
  return `<span class="rate-why" role="group" aria-label="What was wrong? (optional)"><span class="faint small">Why?</span>${Object.entries(RATE_REASONS)
    .map(([k, text]) => `<button type="button" class="chip rate-reason" ${attrs} data-reason="${k}" aria-pressed="${chosen === k}">${esc(text)}</button>`).join('')}</span>`;
}

/**
 * Good / Not good for one AI's part of a task: an assistant task's result, an Ask all answer, or in an AI team its plan,
 * work, review or diagnosis. Automatic leans a little toward the AIs you rate well for that kind of work (ratings.js).
 */
// ── Ratings as Statistics and each AI's page show them ──
const signPct = (n) => (n > 0 ? `+${n}%` : n < 0 ? `−${-n}%` : '0%');
/** A thin bar from the middle: right for Good, left for Not good, full length at the most ratings can move an AI. */
const leanBar = (n, max) => `<span class="lean" aria-hidden="true"><i class="${n < 0 ? 'neg' : 'pos'}" style="width:${Math.min(50, (50 * Math.abs(n)) / (max || 10))}%"></i></span>`;

/** What a rating was of: a link to the task or conversation, when it still exists. */
function ratingWhere(x) {
  if (x.task_id) return `<button class="link" data-action="open-task" data-id="${x.task_id}"><span class="ellipsis">${esc(x.title ?? 'a task')}</span></button>`;
  if (x.thread_id) return `<button class="link" data-action="open-conversation" data-id="${x.thread_id}"><span class="ellipsis">${esc(x.title ?? 'a conversation')}</span></button>`;
  return x.title ? `<span class="faint ellipsis">${esc(x.title)}</span>` : '';
}

/** One rating in a list. With `remove`, a button that takes it back. */
function ratingItem(x, remove = false) {
  const where = ratingWhere(x);
  const what = `${x.engine_label}’s ${x.part_label}`;
  if (x.removed) {
    return `<div class="route-row rating-row rating-gone"><span class="faint small min0 ellipsis">Removed your rating of ${esc(what)}${x.title ? ` · ${esc(x.title)}` : ''}</span>${x.undo ? `<button class="btn small ghost" data-action="rating-undo" data-id="${x.id}" data-token="${esc(x.undo)}" aria-label="${esc(`Undo: put back your rating of ${what}`)}">Undo</button>` : ''}</div>`;
  }
  return `<div class="route-row rating-row"><span class="rated-mark ${x.value > 0 ? 'good' : 'poor'}" role="img" aria-label="${x.value > 0 ? 'Good' : 'Not good'}">${ICON.thumb}</span>
    <div class="min0"><div class="route-title rated-title"><span class="rated-what">${esc(what)}</span>${where ? `<span aria-hidden="true">·</span>${where}` : ''}</div><div class="route-why ellipsis">${esc(x.kind)}${x.reason_label ? ` · ${esc(x.reason_label)}` : ''}</div></div>
    <span class="route-time">${esc(rel(x.at))}</span>${remove && x.id ? `<button class="btn icon-btn ghost rating-remove" data-action="rating-remove" data-id="${x.id}"${x.thread_id ? ` data-thread="${x.thread_id}"` : ''} aria-label="${esc(`Remove your rating of ${what}${x.title ? ` (${x.title})` : ''}`)}" title="Remove this rating">${ICON.x}</button>` : ''}</div>`;
}

/** Statistics: your latest ratings, or every one of them with Remove (a page at a time). */
function allRatings(rt, demo) {
  const all = S.allRatings;
  if (!all || demo) {
    const more = !demo && rt.all_time ? `<button class="link" data-action="ratings-all">${rt.all_time > rt.recent.length ? `See all ${rt.all_time}` : 'See them all'} and remove any</button>` : '';
    return `<div class="lineup-label rate-list-head"><span>Your latest ratings</span>${more}</div><div class="route-list">${rt.recent.map((x) => ratingItem(x)).join('')}</div>`;
  }
  const f = all.filter;
  const filtered = Boolean(f.engine || f.value || f.kind);
  const left = all.total - all.rows.filter((x) => !x.removed).length;
  const engines = all.engines ?? [];
  const pick = engines.length > 1 || f.engine
    ? `<select class="input rate-filter-ai" data-action-change="ratings-filter-engine" aria-label="Which AI’s ratings"><option value="">Every AI</option>${engines.map((e) => `<option value="${esc(e.id)}"${f.engine === e.id ? ' selected' : ''}>${esc(e.label)} (${e.n})</option>`).join('')}</select>`
    : '';
  const kinds = all.kinds_rated ?? [];
  const kindPick = kinds.length > 1 || f.kind
    ? `<select class="input rate-filter-ai" data-action-change="ratings-filter-kind" aria-label="Which kind of work"><option value="">Every kind of work</option>${kinds.map((k) => `<option value="${esc(k.kind)}"${f.kind === k.kind ? ' selected' : ''}>${esc(k.label)} (${k.n})</option>`).join('')}</select>`
    : '';
  const csv = all.total ? `<button type="button" class="btn small ghost rate-csv" data-action="ratings-csv" title="${esc(filtered ? 'Download the ratings shown, as a spreadsheet file' : 'Download all your ratings, as a spreadsheet file')}">${ICON.download}Download CSV</button>` : '';
  const seg = `<div class="seg" role="group" aria-label="Which ratings">${[['', 'All'], ['good', 'Good'], ['poor', 'Not good']].map(([v, t]) => `<button type="button" class="seg-btn" data-action="ratings-filter-value" data-value="${v}" aria-pressed="${(f.value ?? '') === v}">${t}</button>`).join('')}</div>`;
  return `<div class="lineup-label rate-list-head"><span id="all-ratings-title" tabindex="-1">${filtered ? 'Matching ratings' : 'All your ratings'} · ${all.total}</span><button class="link" data-action="ratings-all-close">Done</button></div>
    <div class="rate-filter">${pick}${kindPick}${seg}${csv}</div>
    ${all.rows.length ? `<div class="route-list rate-all">${all.rows.map((x) => ratingItem(x, true)).join('')}</div>` : `<p class="muted small">${filtered ? 'None of your ratings match.' : 'No ratings left.'}</p>`}
    ${left > 0 ? `<div class="form-actions"><button class="btn small ghost" data-action="ratings-more">Show ${Math.min(50, left)} more</button></div>` : ''}`;
}

/** Loads the full list (from the start, or the next page), keeping the filter. */
async function loadAllRatings(more = false) {
  const f = S.allRatings?.filter ?? { engine: null, value: null, kind: null };
  const kept = more ? S.allRatings?.rows ?? [] : [];
  const q = new URLSearchParams({ offset: String(kept.filter((x) => !x.removed).length), limit: '50' });
  if (f.engine) q.set('engine', f.engine);
  if (f.value) q.set('value', f.value);
  if (f.kind) q.set('kind', f.kind);
  const r = await api(`/api/ratings?${q}`);
  S.allRatings = { rows: [...kept, ...r.rows], total: r.total, engines: r.engines, kinds_rated: r.kinds_rated, filter: f };
}

/**
 * Good above the line and Not good below it, for each of the last six months. Months with none show only the line.
 * Hovering a month gives its counts; a table reads the same to a screen reader.
 */
function ratingMonths(months) {
  if (!months?.some((m) => m.up || m.down)) return '';
  const max = Math.max(1, ...months.flatMap((m) => [m.up, m.down]));
  const name = (m, style = 'short') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: style, year: style === 'long' ? 'numeric' : undefined, timeZone: 'UTC' });
  const cols = months.map((m) => `<div class="rm-col" title="${esc(`${name(m.month, 'long')}: ${m.up} Good, ${m.down} Not good`)}">
      <div class="rm-up">${m.up ? `<i style="height:${(100 * m.up) / max}%"></i>` : ''}</div>
      <div class="rm-down">${m.down ? `<i style="height:${(100 * m.down) / max}%"></i>` : ''}</div>
      <span class="rm-label">${esc(name(m.month))}</span></div>`).join('');
  return `<div class="rate-months"><div class="lineup-label rate-list-head"><span>By month</span><span class="rm-legend" aria-hidden="true"><span><i class="good"></i>Good</span><span><i class="poor"></i>Not good</span></span></div>
    <div class="rm-chart${months.some((m) => m.down) ? '' : ' no-down'}" aria-hidden="true">${cols}</div>
    <table class="sr-only"><caption>Your ratings by month</caption><thead><tr><th>Month</th><th>Good</th><th>Not good</th></tr></thead><tbody>${months.map((m) => `<tr><td>${esc(name(m.month, 'long'))}</td><td>${m.up}</td><td>${m.down}</td></tr>`).join('')}</tbody></table></div>`;
}

/** An AI's page: how you've rated its work, and how that leans Automatic for it. */
function toolRatingsCard(engine) {
  const tr = S.toolRatings;
  if (!engine || S.data.demo) return '';
  const head = (aside = '') => `<div class="card-head">${ICON.thumb}<h3>Your ratings of ${esc(engine.label)}</h3>${aside}</div>`;
  if (!tr || tr.engine !== engine.id) return `<section class="card">${head()}<p class="muted small">Loading…</p></section>`;
  const d = tr.data;
  if (!d.total) {
    return `<section class="card">${head()}<p class="muted small">You haven’t rated ${esc(engine.label)}’s work yet. Rate it with Good or Not good on a finished task, a step it did in an AI team, an Ask all answer or a chat reply, and Automatic leans toward it, or away from it, for that kind of work.</p></section>`;
  }
  const kinds = d.kinds.length
    ? `<div class="lean-kind">${d.kinds.map((k) => `<div class="lean-row" title="${esc(`${k.label}: ${k.up} Good, ${k.down} Not good`)}"><span class="ellipsis">${esc(k.label)}</span>${leanBar(k.lean_pct)}<b class="num">${esc(signPct(k.lean_pct))}</b><span class="sr-only">${esc(`${k.up} good, ${k.down} not good`)}</span></div>`).join('')}</div>`
    : `<p class="muted small">None of these ratings are from the last ${d.window_days} days, so they don’t lean Automatic now.</p>`;
  const reasons = d.reasons.length ? `<p class="small rate-reasons"><span class="faint">What you said was wrong:</span> ${d.reasons.map((r) => `<b>${esc(r.label)}</b>${r.n > 1 ? ` <span class="faint">(${r.n})</span>` : ''}`).join(' · ')}</p>` : '';
  return `<section class="card">${head(`<span class="aside">${d.up} Good · ${d.down} Not good</span>`)}
    ${ratingMonths(d.months)}
    ${d.steer ? '' : '<div class="callout inline rate-off">Your ratings aren’t steering Automatic right now. <a href="#settings">Turn it back on in Settings → Smart routing.</a></div>'}
    <div class="rate-card">
      <div class="min0"><div class="lineup-label">How they lean Automatic · last ${d.window_days} days</div>${kinds}${reasons}</div>
      <div class="min0"><div class="lineup-label rate-list-head"><span>Latest</span><a href="#stats">All your ratings on Statistics</a></div><div class="route-list">${d.rows.map((x) => ratingItem(x)).join('')}</div></div>
    </div></section>`;
}

/** One alert. A "finished" alert for work that completed asks how it was, under the alert itself (not inside its button). */
function notifRow(n, demo) {
  const row = `<button class="row ${n.read ? 'read' : ''}" data-action="read-notif" data-id="${n.id}">
        <div class="status-ico s-${esc(n.severity)}">${ICON[SEVERITY_ICON[n.severity] ?? 'info']}</div>
        <div class="row-main"><div class="row-title">${n.read ? '' : '<span class="new-dot" aria-label="Unread"></span>'}${esc(n.title)}</div><div class="row-sub">${esc(n.body)}</div></div>
        <div class="row-time">${esc(rel(n.created_at))}</div></button>`;
  return demo ? notifTask(n, row, demo) : `<div class="notif-line">${notifTask(n, row, demo)}<details class="snooze"><summary class="btn small ghost icon-btn" aria-label="Snooze ${esc(n.title)}" title="Snooze">${ICON.clock}</summary>
    <div class="snooze-menu" role="group" aria-label="Snooze until"><button class="btn small ghost" data-action="snooze-alert" data-id="${n.id}" data-until="hour">For an hour</button><button class="btn small ghost" data-action="snooze-alert" data-id="${n.id}" data-until="tomorrow">Until 8 am tomorrow</button></div></details></div>`;
}

function notifTask(n, row, demo) {
  // The task an alert is about, if it's still here: a link to it, and for finished work, how it was.
  if (!n.task_id || demo) return row;
  const r = n.rate;
  const open = `<button class="link small" data-action="open-task" data-id="${n.task_id}">Open task</button>`;
  return `<div class="notif-rated">${row}<div class="notif-rate">${r ? rateRow(n.task_id, r.part, r.engine, r.engine_label, r.current) : ''}<div class="notif-open">${open}</div></div></div>`;
}

// ── A task as a Markdown report ──
const REPORT_PART = { result: 'Result', answer: 'Answer', combined: 'Combined answer', planner: 'Plan', builder: 'Work', reviewer: 'Review', debugger: 'Diagnosis' };
/**
 * One task as a Markdown file: what it was, who ran it and when, why that AI, your note, each step of an AI team, the
 * result, the files it changed and how you rated it. Text from the AI is kept as written, inside the report.
 */
function taskReport(t, detail) {
  const st = (t.kind === 'session' ? SESSION_STATUS[t.status] : TASK_STATUS[t.status])?.label ?? t.status;
  const lines = [`# ${t.name}`, ''];
  const fact = (k, v) => v && lines.push(`- **${k}:** ${v}`);
  fact('Status', st);
  fact('Run by', t.runner_label ?? t.tool_name);
  fact('Folder', t.folder && `\`${t.folder}\``);
  fact('Started', t.started_at && when(t.started_at));
  fact('Finished', t.finished_at && when(t.finished_at));
  fact('Took', t.finished_at && t.started_at && dur(Date.parse(t.finished_at) - Date.parse(t.started_at)));
  fact('Why this AI', t.route_why);
  fact('Handed over', t.handoff);
  if (t.error) lines.push('', `**Error:** ${t.error}`);
  if (t.note) lines.push('', '## My note', '', t.note);
  const ask = detail?.description ?? t.description;
  if (ask) lines.push('', `## ${t.team ? 'Goal' : 'Instructions'}`, '', ask);
  if (t.team?.stages?.length) {
    lines.push('', '## Steps', '');
    for (const s of t.team.stages) lines.push(`- **${s.label ?? s.role}** (${s.engine_label ?? s.engine}): ${s.status}${s.verdict ? `, ${s.verdict}` : ''}${s.note ? `. ${s.note}` : ''}${s.error ? `. ${s.error}` : ''}`);
  }
  if (detail?.result) lines.push('', '## Result', '', detail.result);
  const files = detail?.changes?.list ?? [];
  if (files.length) {
    lines.push('', '## Files changed', '');
    for (const f of files) lines.push(`- \`${f.path}\` (${f.change}${f.binary ? '' : `, +${f.added ?? 0} −${f.removed ?? 0}`})${f.restored_at ? ', put back' : ''}`);
  }
  const rated = Object.entries(detail?.ratings ?? {});
  if (rated.length) {
    lines.push('', '## How I rated it', '');
    for (const [key, r] of rated) {
      const [part, engine] = key.split(':');
      const who = S.data.engines.find((e) => e.id === engine)?.label ?? engine;
      lines.push(`- ${REPORT_PART[part] ?? part} by ${who}: ${r.value > 0 ? 'Good' : 'Not good'}${r.reason ? ` (${RATE_REASONS[r.reason] ?? r.reason})` : ''}`);
    }
  }
  lines.push('', `_Saved from Meridian${S.data.update?.current ? ` ${S.data.update.current}` : ''} on ${new Date().toLocaleString()}._`);
  return `${lines.join('\n')}\n`;
}

// ── Command bar history: Up and Down bring back what you asked before ──
const PROMPTS_MAX = 30;
/** What you sent from the command bar, newest last, on this computer only; forgotten when you sign out. */
function prompts() {
  if (!S.prompts) {
    try {
      const p = JSON.parse(readStore('acc-prompts') ?? '[]');
      S.prompts = Array.isArray(p) ? p.filter((x) => typeof x === 'string' && x.length <= 8000).slice(-PROMPTS_MAX) : [];
    } catch {
      S.prompts = [];
    }
  }
  return S.prompts;
}
function rememberPrompt(text) {
  const t = String(text ?? '').trim();
  if (!t || S.demo) return;
  const list = prompts().filter((x) => x !== t);
  list.push(t);
  S.prompts = list.slice(-PROMPTS_MAX);
  writeStore('acc-prompts', JSON.stringify(S.prompts));
  S.promptAt = null;
}
/** Up: the one before (when the box is empty or showing one from history); Down: the next, then what you'd typed. */
function stepPrompt(input, dir) {
  const list = prompts();
  if (!list.length) return false;
  const at = S.promptAt?.input === input ? S.promptAt.i : list.length;
  if (at === list.length && dir < 0 && input.value.trim() && input.value !== list.at(-1)) return false; // don't replace your typing
  const i = Math.min(list.length, Math.max(0, at + dir));
  if (i === at) return false;
  if (at === list.length) S.promptDraft = input.value;
  S.promptAt = { input, i };
  input.value = i === list.length ? S.promptDraft ?? '' : list[i];
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

// ── Spend at this month's pace (Usage & Costs) ──
/**
 * Where this month's reported spend would end if every remaining day cost what the days so far did on average (UTC
 * days, today included). null before the 3rd of the month or without cost data: too little to go on. A guide, not a
 * bill: providers report late, and plan usage has no per-token cost.
 */
function paceOf(costMtd, now = new Date()) {
  if (costMtd == null) return null;
  const day = now.getUTCDate();
  if (day < 3) return { projected: null };
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daily = costMtd / day;
  return { daily, projected: daily * days, month_end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), days)) };
}
function paceText(s, tools) {
  const p = paceOf(s.cost_mtd);
  if (!p) return 'Needs a tool that reports cost';
  if (p.projected == null) return 'From the 3rd of the month';
  const end = p.month_end.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const over = tools.filter((t) => t.enabled && t.budget_usd > 0 && paceOf(t.cost_mtd)?.projected > t.budget_usd);
  const ceil = s.ceiling_usd ? (p.projected > s.ceiling_usd ? `over your ${fmtUsd(s.ceiling_usd)} ceiling` : `within your ${fmtUsd(s.ceiling_usd)} ceiling`) : null;
  return [`By ${end}, about ${fmtUsd(p.daily)} a day`, ceil, over.length ? `${over.map((t) => t.name).join(', ')} over budget` : null].filter(Boolean).join(' · ');
}
function paceCls(s, warnAt) {
  const p = paceOf(s.cost_mtd);
  if (!p?.projected || !s.ceiling_usd) return '';
  return barCls((p.projected / s.ceiling_usd) * 100, warnAt);
}

// ── Your week (server/review.js) ──
/** The week's figures, each with the week before: [label, this week, the week before, how to show a number]. */
function weekFigures(w) {
  const p = w.previous ?? {};
  const n = (v) => (v == null ? null : v.toLocaleString());
  return [
    ['Work finished', w.completed, p.completed, n, w.failed ? `${w.failed} failed` : 'none failed'],
    ['Sessions in your AI apps', w.sessions, p.sessions, n, null],
    ['Automation runs', w.automation_runs, p.automation_runs, n, null],
    ['Your ratings', w.good + w.poor, p.good + p.poor, n, w.good + w.poor ? `${w.good} Good · ${w.poor} Not good` : null],
    ['Tokens', w.tokens, p.tokens, fmtNum, w.busiest_day ? `Busiest: ${shortDay(w.busiest_day.day)}` : null],
    ['Spend reported', w.cost_usd, p.cost_usd, fmtUsd, null],
  ];
}
/** "up from 17", "down from $15.90", "same as the week before", or nothing when either week has no figure. */
function weekChange(cur, prev, fmt) {
  if (cur == null || prev == null) return '';
  if (cur === prev) return 'same as the week before';
  return `${cur > prev ? 'up' : 'down'} from ${fmt(prev)}`;
}
function weekCard(w) {
  const range = `${shortDay(w.from)} to ${shortDay(w.to)}`;
  const figs = weekFigures(w).map(([label, cur, prev, fmt, sub]) => `<div class="week-fig"><span class="faint small">${esc(label)}</span>
      <b class="num">${cur == null ? '<span class="faint">Not reported</span>' : esc(fmt(cur))}</b>
      <span class="faint small">${esc([sub, weekChange(cur, prev, fmt)].filter(Boolean).join(' · ') || ' ')}</span></div>`).join('');
  const max = Math.max(1, ...w.by_ai.map((a) => a.completed + a.failed));
  const byAi = w.by_ai.length
    ? `<div class="week-ai"><div class="lineup-label">Who did the work</div>${w.by_ai.map((a) => `<div class="hbar"><span class="min0 ellipsis">${esc(a.label)}</span><div class="bar thin"><i style="width:${(100 * (a.completed + a.failed)) / max}%"></i></div><b class="num">${a.completed}${a.failed ? ` <span class="faint">+ ${a.failed} failed</span>` : ''}</b></div>`).join('')}</div>`
    : '';
  const reason = w.top_reason ? `<p class="small muted">What you said was wrong most: <b>${esc(w.top_reason.label)}</b> (${w.top_reason.n})</p>` : '';
  return `<section class="card week" aria-labelledby="week-title"><div class="card-head"><h3 id="week-title">Your week</h3><span class="aside">${esc(range)}, next to the 7 days before</span>
      <button type="button" class="btn small ghost" data-action="copy-week">Copy as Markdown</button></div>
    <div class="week-figs">${figs}</div>${byAi}${reason}</section>`;
}
/** The week as Markdown, to paste into notes or a message. Only the figures, no task names or results. */
function weekMarkdown(w) {
  const lines = [`## My AI week: ${shortDay(w.from)} to ${shortDay(w.to)}`, ''];
  for (const [label, cur, prev, fmt, sub] of weekFigures(w)) {
    const extra = [sub, weekChange(cur, prev, fmt)].filter(Boolean).join(', ');
    lines.push(`- **${label}:** ${cur == null ? 'not reported' : fmt(cur)}${extra ? ` (${extra})` : ''}`);
  }
  if (w.by_ai.length) {
    lines.push('', '**Who did the work**', '');
    for (const a of w.by_ai) lines.push(`- ${a.label}: ${a.completed} finished${a.failed ? `, ${a.failed} failed` : ''}`);
  }
  if (w.top_reason) lines.push('', `What I said was wrong most: ${w.top_reason.label} (${w.top_reason.n})`);
  return `${lines.join('\n')}\n`;
}

/** The longest note on a task (server/util.js NOTE_MAX). */
const NOTE_MAX = 4000;
/**
 * Your own note on a task, in its panel. What you're typing survives the panel redrawing (a running task's panel
 * refreshes as it reports progress) until you save it or open another task.
 */
function noteSection(t) {
  if (S.data.demo) return t.note ? `<div class="section task-note"><h4>Your note</h4><p class="pre">${esc(t.note)}</p></div>` : '';
  const draft = S.noteDraft?.id === t.id ? S.noteDraft.text : null;
  const text = draft ?? t.note ?? '';
  return `<div class="section task-note"><h4><label for="task-note">Your note</label></h4>
    <textarea class="input" id="task-note" data-id="${t.id}" rows="${Math.min(8, Math.max(2, text.split('\n').length))}" maxlength="${NOTE_MAX}" placeholder="Anything to remember about this. Only you see it, and it’s never sent to an AI." aria-describedby="note-state">${esc(text)}</textarea>
    <div class="form-actions"><button type="button" class="btn small" data-action="save-note" data-id="${t.id}">Save note</button><span class="faint small" id="note-state" aria-live="polite">${draft != null && draft !== (t.note ?? '') ? 'Not saved yet' : 'Ctrl+Enter saves'}</span></div></div>`;
}

/**
 * Your tags and a reminder, in a task's panel. Tags (up to 5) group tasks on Tasks; a reminder is an alert at the time
 * you pick. Both stay on this computer and are never sent to an AI.
 */
function tagSection(t) {
  const tags = t.tags ?? [];
  const chips = tags.map((g) => `<span class="tag-chip">${ICON.tag}${esc(g)}${S.data.demo ? '' : `<button type="button" class="tag-x" data-action="tag-remove" data-id="${t.id}" data-tag="${esc(g)}" aria-label="Remove the tag ${esc(g)}">×</button>`}</span>`).join('');
  if (S.data.demo) return tags.length ? `<div class="section"><h4>Tags</h4><div class="tag-list">${chips}</div></div>` : '';
  const known = [...new Set(S.data.tasks.flatMap((x) => x.tags ?? []))].filter((g) => !tags.includes(g)).slice(0, 30);
  const add = tags.length >= 5 ? '<span class="faint small">Up to 5 tags.</span>'
    : `<form class="tag-add" data-form="task-tag" data-id="${t.id}"><input class="input" name="tag" maxlength="24" placeholder="Add a tag" aria-label="Add a tag" list="tag-known" autocomplete="off" required><datalist id="tag-known">${known.map((g) => `<option value="${esc(g)}">`).join('')}</datalist><button class="btn small" type="submit">Add</button></form>`;
  const remind = t.remind_at
    ? `<span class="small">${ICON.bell}Reminder ${esc(when(t.remind_at))}</span><button type="button" class="btn small ghost" data-action="task-remind" data-id="${t.id}" data-when="none">Remove</button>`
    : `<label class="faint small" for="remind-pick">${ICON.bell}Remind me</label><select class="input remind-pick" id="remind-pick" data-remind="${t.id}">
        <option value="">Choose a time…</option><option value="1h">In an hour</option><option value="3h">In 3 hours</option><option value="tomorrow">Tomorrow at 9 am</option><option value="monday">Next Monday at 9 am</option></select>`;
  return `<div class="section task-tags"><h4>Tags and reminder</h4><div class="tag-list">${chips}${add}</div><div class="remind-row">${remind}</div></div>`;
}

/** Two tasks' results side by side (Select on Tasks, then Compare): who ran each, when, how long, and the result. */
async function openCompare(a, b) {
  const [da, db] = await Promise.all([a, b].map((t) => api(`/api/tasks/${t.id}`).catch(() => null)));
  const took = (t) => (t.started_at && t.finished_at ? dur(Date.parse(t.finished_at) - Date.parse(t.started_at)) : null);
  const col = (t, d) => {
    const st = (t.kind === 'session' ? SESSION_STATUS[t.status] : TASK_STATUS[t.status]) ?? { pill: 's-queued', label: t.status };
    const facts = [t.runner_label ?? t.tool_name, t.finished_at ? rel(t.finished_at) : null, took(t)].filter(Boolean).join(' · ');
    return `<section class="cmp-col min0"><div class="cmp-head"><button class="link" data-action="open-task" data-id="${t.id}"><b>${esc(t.name)}</b></button>${pill(st.pill, st.label)}</div>
      <p class="faint small">${esc(facts)}</p>
      ${t.error ? `<div class="callout err small">${esc(t.error)}</div>` : ''}
      ${d?.result ? `<div class="result md cmp-body">${md(d.result)}</div>` : `<p class="faint small">${t.kind === 'session' ? 'A session has no saved result; open it in its app.' : 'No result saved on this task.'}</p>`}</section>`;
  };
  S.compareSaved = { a, b, da, db };
  openPanel('Compare results', `<div class="cmp">${col(a, da)}${col(b, db)}</div><div class="form-actions cmp-actions"><button type="button" class="btn small ghost" data-action="compare-save">${ICON.download}Save as Markdown</button></div>`, { wide: true });
}

/** A reminder choice as a time:in an hour or three, or 9 am tomorrow or next Monday (this computer's time). */
function remindTime(choice, now = new Date()) {
  const d = new Date(now);
  if (choice === '1h' || choice === '3h') return new Date(d.getTime() + (choice === '1h' ? 1 : 3) * 3600_000);
  d.setHours(9, 0, 0, 0);
  if (choice === 'tomorrow') d.setDate(d.getDate() + 1);
  else if (choice === 'monday') d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  else return null;
  return d;
}

/** The newest finished task still waiting for your rating, other than this one. */
function nextToRate(fromId) {
  if (S.data?.demo) return null;
  const at = (t) => Date.parse(t.finished_at ?? t.updated_at) || 0;
  return (S.data?.tasks ?? []).filter((t) => t.to_rate && String(t.id) !== String(fromId)).sort((a, b) => at(b) - at(a))[0] ?? null;
}
function nextToRateBtn(fromId) {
  const n = nextToRate(fromId);
  return n ? `<div class="next-rate"><button type="button" class="btn small ghost" data-action="next-to-rate" data-from="${esc(String(fromId))}" title="${esc(`Next: ${n.name}`)}">Next to rate${ICON.chevron}</button></div>` : '';
}

function rateRow(taskId, part, engine, label, current) {
  const v = current?.value ?? 0;
  const data = `data-id="${esc(String(taskId))}" data-part="${esc(part)}" data-engine="${esc(engine)}"`;
  const kind = RATE_FOR[part] ?? 'work like this';
  const btn = (value, text) => `<button type="button" class="btn small ghost rate-btn${value < 0 ? ' down' : ''}" data-action="rate" ${data} data-value="${value}" aria-pressed="${v === value}"
    title="${esc(v === value ? 'Press again to clear your rating' : value > 0 ? `Good: Automatic leans toward ${label} for ${kind}` : `Not good: Automatic leans away from ${label} for ${kind}`)}">${ICON.thumb}${text}</button>`;
  return `<div class="rate-row" data-rate="${esc(`${taskId}:${part}:${engine}`)}" data-label="${esc(label)}"><span class="faint small">How was ${esc(label)}’s ${RATE_PART[part] ?? 'work'}?</span>${btn(1, 'Good')}${btn(-1, 'Not good')}${v === -1 ? reasonChips(current.reason, `data-action="rate-reason" ${data}`) : ''}</div>`;
}

/** Keeps a task's row in Tasks in step with its ratings (the To rate filter and the thumb in its row). */
function noteTaskRated(id, ratings) {
  // An automation's count of rated runs moves with its last run's rating (the others are counted when it reloads).
  const bucket = (r) => (r.down ? 'poor' : r.up ? 'good' : 'to_rate');
  const after = Object.values(ratings ?? {});
  const now = bucket({ up: after.some((v) => v.value > 0), down: after.some((v) => v.value < 0) });
  for (const a of S.data?.automations ?? []) {
    const r = a.last_task?.rate;
    if (String(a.last_task?.id) !== String(id) || !r || !a.run_ratings) continue;
    // Before this rating: how the whole task was rated (any part), as Tasks has it, or else its main part.
    const was = S.data.tasks?.find((x) => String(x.id) === String(id));
    const before = a.last_task.bucket ?? (was ? bucket(was.rated ?? {}) : bucket({ up: r.current?.value > 0, down: r.current?.value < 0 }));
    if (before === now) continue;
    a.run_ratings[before] = Math.max(0, a.run_ratings[before] - 1);
    a.run_ratings[now]++;
    a.last_task.bucket = now;
    const dd = $(`#auto-rr-${a.id}`);
    if (dd) dd.textContent = runRatingsText(a.run_ratings) || 'None yet';
  }
  // An automation whose last run this was, and the task's "finished" alerts, show the same rating.
  const same = (r) => { if (r) r.current = ratings?.[`${r.part}:${r.engine}`] ?? null; };
  for (const a of S.data?.automations ?? []) if (String(a.last_task?.id) === String(id)) same(a.last_task.rate);
  for (const n of S.data?.notifications ?? []) if (String(n.task_id) === String(id)) same(n.rate);
  // Projects asks only about work you haven't rated, but keeps asking about what you just rated, so you can still
  // change your mind or say why; its counts catch up when it next reloads (every 30 seconds while open).
  (S.ratedHere ??= new Set()).add(String(id));
  for (const p of S.projects?.projects ?? []) for (const i of p.items) if (String(i.task_id) === String(id)) same(i.rate);
  const t = S.data?.tasks?.find((x) => String(x.id) === String(id));
  if (!t) return;
  // Tasks → To rate keeps the row and its rating after you rate it (the server stops sending it once rated).
  const kept = t.rate ?? S.rateKept?.get(String(id));
  if (kept) (S.rateKept ??= new Map()).set(String(id), kept);
  same(kept);
  const vals = Object.values(ratings ?? {});
  const up = vals.filter((v) => v.value > 0).length;
  const down = vals.filter((v) => v.value < 0).length;
  const why = [...new Set(vals.filter((v) => v.value < 0 && v.reason).map((v) => v.reason))];
  t.rated = up || down ? (why.length ? { up, down, why } : { up, down }) : null;
  t.to_rate = !t.rated && t.status === 'completed';
  S.tasksStale = true;
}

/** Redraws a Good / Not good row after a change, with focus back on the same button. Returns the rating now. */
function redrawRateRow(el, ratings) {
  const { id, part, engine } = el.dataset;
  const now = ratings?.[`${part}:${engine}`] ?? null;
  const row = el.closest('.rate-row');
  if (row) {
    const key = row.dataset.rate;
    const same = el.dataset.reason ? `[data-reason="${el.dataset.reason}"]` : `[data-value="${el.dataset.value}"]`;
    row.outerHTML = rateRow(id, part, engine, row.dataset.label, now);
    const again = [...document.querySelectorAll('.rate-row')].find((x) => x.dataset.rate === key);
    (again?.querySelector(`[data-action]${same}`) ?? again?.querySelector('.rate-btn'))?.focus();
  }
  S.statsAt = 0; // Statistics shows it next time
  return now?.value ?? 0;
}

const STAGE_STATE = {
  waiting: { icon: 'warn', text: 'Waiting for you' },
  pending: { icon: 'clock', text: 'Waiting' },
  running: { icon: null, text: 'Working…' },
  done: { icon: 'check', text: 'Done' },
  failed: { icon: 'x', text: 'Failed' },
  skipped: { icon: 'chevron', text: 'Skipped' },
};

/** The stages of an AI team task: who did each one, and how it went. */
function teamTimeline(t) {
  // A check that waits for your OK, because the AI changed what its command runs.
  const waiting = !S.data.demo && t.team.stages.find((s) => s.status === 'waiting');
  const ask = waiting ? `<div class="callout warn check-ask"><span class="grow"><b>The check is waiting for you.</b> ${esc(waiting.note ?? '')}</span>
      <button class="btn small primary" data-action="check-answer" data-id="${t.id}" data-run="1">${ICON.play}Run the check</button>
      <button class="btn small ghost" data-action="check-answer" data-id="${t.id}" data-run="0">Skip it</button></div>` : '';
  return `<div class="section"><h4>${ICON.team} ${t.team.mode === 'compare' ? 'Every AI’s answer' : 'The team'}${t.team.check ? ` <span class="faint small">· check <code>${esc(t.team.check)}</code></span>` : ''}</h4>
    ${ask}
    <ol class="timeline">${t.team.stages.map((s) => {
      const st = STAGE_STATE[s.status] ?? STAGE_STATE.pending;
      const took = s.started_at && s.finished_at ? ` · ${dur(Date.parse(s.finished_at) - Date.parse(s.started_at))}` : '';
      const verdict = s.status === 'done' && s.verdict
        ? (s.verdict === 'approve' ? 'Approved' : s.verdict === 'pass' ? 'Passed' : s.verdict === 'fail' ? 'Failed' : 'Asked for changes') : st.text;
      // A step that's working shows how long it has been at it, kept up to date while the panel is open.
      const since = s.status === 'running' && s.started_at ? ` · <span data-since="${esc(s.started_at)}">${esc(dur(Date.now() - Date.parse(s.started_at)))}</span>` : '';
      return `<li class="tl ${s.status}">
        <span class="tl-dot">${st.icon ? ICON[st.icon] : '<span class="spin"></span>'}</span>
        <div class="min0">
          <div class="tl-head">${s.role === 'check' ? `<span class="logo xs hue-brand">${ICON.check}</span>` : engineById(s.engine, s.engine_label)}<b>${esc(s.label)}</b><span class="faint">${esc(s.role === 'check' ? 'Meridian runs your command' : s.engine_label)}</span><span class="tl-meta ${s.verdict === 'changes' || s.verdict === 'fail' || s.status === 'waiting' ? 'warn-text' : ''}">${esc(verdict)}${esc(took)}${since}</span></div>
          ${s.note ? `<div class="faint small">${esc(s.note)}</div>` : ''}${s.error ? `<div class="err-text small">${esc(s.error)}</div>` : ''}
          <div class="tl-out" id="tl-out-${esc(s.key)}"></div>
        </div></li>`;
    }).join('')}</ol></div>`;
}

function openTeamTask(preset = {}) {
  const lineup = S.data.team?.lineup;
  openPanel('New AI team task', `
    <form class="form" data-form="team-task">
      <p class="muted small">Your connected AIs split the work: one plans, one builds, another reviews, and if the review finds problems one debugs and the builder fixes them. It runs in the background with live progress on the Tasks page, and the result is saved on the task.</p>
      <div class="field"><label for="tt-goal">What should the team make?</label><textarea class="input" id="tt-goal" name="goal" rows="5" maxlength="4000" required placeholder="A one-page landing page for a dog-walking business: headline, three services with prices, and a contact section.">${esc(preset.goal ?? '')}</textarea></div>
      <div class="field"><label for="tt-folder">Folder to work in (optional)</label>
        <div class="folder-row"><input class="input" id="tt-folder" name="folder" autocomplete="off" placeholder="Leave empty for a text result, or paste a folder path" value="${esc(preset.folder ?? '')}"><button class="btn" type="button" data-action="pick-folder">${ICON.folder}Choose…</button></div>
        ${recentChips('tt-folder')}
        <span class="help">With a folder, the builder can create and change files in it, and the planner, reviewer and debugger can read them. None of them run shell commands, except Codex inside its own sandbox. Use a folder you have a copy of, such as a git project.</span></div>
      <div class="field" id="tt-check-field"${preset.folder ? '' : ' hidden'}><label for="tt-check">Check command (optional)</label>
        <input class="input mono" id="tt-check" name="check" autocomplete="off" spellcheck="false" maxlength="300" placeholder="e.g. npm test">
        <span class="help">Meridian runs it after the build and after the fixes, and the team fixes what fails. It runs your project’s code, including what the AI wrote, so use it only for a folder you trust. One program and its arguments, without <code>&amp;&amp;</code> or <code>|</code>. If the AI changes what it runs, such as <code>package.json</code>, you’re asked first. Remembered for this folder.</span></div>
      <div><div class="lineup-label">Who does what</div><div id="tt-lineup">${lineupStrip(lineup)}</div></div>
      <div class="form-actions"><button class="btn primary" type="submit">${ICON.play}Start team task</button><a class="btn ghost" href="#settings" data-action="close">Change roles</a></div>
      <div class="error-text" data-error></div>
    </form>`, { center: true });
  (preset.goal ? $('#tt-folder') : $('#tt-goal'))?.focus();
  if (preset.folder) refreshLineup();
}

let lineupTimer = 0;
/** With a folder, only apps on this computer can take part, so the lineup can change; and the check field shows. */
function refreshLineup() {
  clearTimeout(lineupTimer);
  lineupTimer = setTimeout(async () => {
    const box = $('#tt-lineup');
    if (!box) return;
    const folder = $('#tt-folder')?.value.trim();
    const field = $('#tt-check-field');
    const input = $('#tt-check');
    if (field) field.hidden = !folder;
    // Fill in the check remembered for this folder, unless you've typed one yourself.
    if (input && folder && !input.dataset.typed && !S.demo) {
      api(`/api/check?folder=${encodeURIComponent(folder)}`)
        .then((r) => {
          if (input.dataset.typed || $('#tt-folder')?.value.trim() !== folder) return;
          input.value = r.command ?? '';
          input.dataset.loaded = folder;
        })
        .catch(() => {});
    }
    try {
      const r = await api(`/api/team${folder ? '?folder=1' : ''}`);
      box.innerHTML = r.lineup ? lineupStrip(r.lineup) : '<p class="fine err-text">Working in a folder needs an AI app on this computer: Claude Code, Codex, Gemini CLI, GitHub Copilot or Cursor.</p>';
    } catch {
      /* keep the last lineup */
    }
  }, 250);
}

async function startedTeam(r) {
  const l = r.lineup ?? {};
  const name = (id) => S.data.engines.find((e) => e.id === id)?.label ?? id;
  toast(r.mode === 'compare'
    ? `Asking ${l.answering?.length ?? 0} AIs: ${(l.answering ?? []).map(name).join(', ')}`
    : `Team started: ${name(l.planner)} plans, ${name(l.builder)} builds, ${name(l.reviewer)} reviews`);
  setTaskFilter('all');
  await load({ force: true });
  openTask(r.id);
}

function openNewTask(preset = {}) {
  const e = S.data.engine;
  openPanel('New assistant task', `
    <form class="form" data-form="claude-task">
      <p class="muted small">${esc(e.label)} works on this in the background and reports its progress, so you can see how far along it is and when it should finish. The result is saved on the task. It can read your dashboard data.</p>
      <div class="field"><label for="ct-name">Name</label><input class="input" id="ct-name" name="name" maxlength="80" required value="${esc(preset.name ?? '')}" placeholder="Monthly usage report"></div>
      <div class="field"><label for="ct-ins">What should it do?</label><textarea class="input" id="ct-ins" name="instructions" rows="6" maxlength="2000" required placeholder="Summarize this month’s usage by tool, flag anything close to a budget or limit, and suggest where to cut back.">${esc(preset.instructions ?? '')}</textarea>
        <span class="help">Be specific about what you want back. ${S.data.engine_choice === 'auto' ? 'On Automatic it goes to the best AI for it: building to Claude Code, debugging to Codex or Gemini, git to GitHub Copilot.' : `Runs with ${esc(e.via)}.`}</span></div>
      <div class="field"><label for="ct-folder">Folder to work in (optional)</label>
        <div class="folder-row"><input class="input" id="ct-folder" name="folder" autocomplete="off" placeholder="Leave empty for a text result" value="${esc(preset.folder ?? '')}"><button class="btn" type="button" data-action="pick-folder" data-target="ct-folder">${ICON.folder}Choose…</button></div>
        ${recentChips('ct-folder')}
        <span class="help">With a folder, the AI can change files in it. For git work (commit, push, pull, branches), give the repository’s folder: it then runs through GitHub Copilot or Claude Code and may only run git commands there. Force-pushes and hard resets are always blocked.</span></div>
      <div class="form-actions"><button class="btn primary" type="submit">Start task</button></div>
      <div class="error-text" data-error></div>
    </form>`, { center: true });
  $('#ct-name')?.focus();
}

/** Finds Claude Code, Codex, Gemini CLI, GitHub Copilot CLI and the Cursor CLI on this computer. */
function loadLocal({ fresh = false } = {}) {
  if (S.demo) return Promise.resolve(null);
  if (!S.localLoading || fresh) {
    S.localLoading = api(`/api/local${fresh ? '?fresh=1' : ''}`, { timeout: 120_000 })
      .then((r) => (S.local = r))
      .catch(() => (S.local = []))
      .finally(() => (S.localLoading = null));
  }
  return S.localLoading;
}

async function openAddTool() {
  if (S.data?.demo) return toast('Demo data is read-only. Exit demo to add a tool.', true);
  S.add = { step: 'pick' };
  renderAdd();
  try {
    S.catalog ??= await api('/api/catalog');
    if (S.add?.step === 'pick') renderAdd();
    await loadLocal({ fresh: true });
    if (S.add?.step === 'pick') renderAdd();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderAdd() {
  const a = S.add;
  if (!a) return;
  if (a.step === 'pick') {
    const caps = (c) => `<div class="caps">${Object.entries(c.capabilities).filter(([, v]) => v !== 'none').map(([k, v]) => `<span class="cap">${CAP_NAME[k]}: <b>${esc(capShort(k, v))}</b></span>`).join('')}</div>`;
    const item = (c) => `<button class="cat-item" data-action="pick-adapter" data-id="${esc(c.id)}">${logo({ ...c, adapter: c.id })}<div class="min0">
      <b>${esc(c.name)}</b> <span class="faint small">${esc(c.vendor)}</span><p>${esc(c.description)}</p>${caps(c)}</div></button>`;
    const localItem = (c) => {
      const l = S.local?.find((x) => x.id === c.id);
      const state = !l ? '<span class="faint small"><span class="spin"></span> Checking this computer…</span>'
        : l.connected_id ? '<span class="state ok">Already connected</span>'
          : !l.installed ? '<span class="state warn">Not installed yet</span>'
            : l.signed_in ? `<span class="state ok">Installed and signed in${l.account?.email ? ` as ${esc(l.account.email)}` : ''}</span>` : '<span class="state warn">Installed, not signed in yet</span>';
      const action = l?.connected_id ? `<a class="btn small" href="#tool-${l.connected_id}" data-action="close">Open</a>` : `<button class="btn small ${l?.installed ? 'primary' : ''}" data-action="connect-local" data-id="${esc(c.id)}" ${l ? '' : 'disabled'}>Connect</button>`;
      return `<div class="cat-item local">${logo({ ...c, adapter: c.id })}<div class="min0"><b>${esc(c.name)}</b> <span class="faint small">${esc(c.account)}</span><p>${esc(c.description)}</p>${state}</div>${action}</div>`;
    };
    openPanel('Connect a tool', `
      <div class="section"><h4>${ICON.signin} Sign in with your account · no API key</h4><div class="catalog">${S.catalog ? S.catalog.filter((c) => c.kind === 'local').map(localItem).join('') : '<div class="faint small"><span class="spin"></span> Loading…</div>'}</div>
        <p class="fine">These use the app on this computer and the account it’s signed in with. If one isn’t installed or signed in yet, connect it anyway and its page walks you through it.</p></div>
      ${S.catalog ? `<div class="section"><h4>${ICON.key} Connect with an API key</h4><div class="catalog">${S.catalog.filter((c) => c.kind === 'api').map(item).join('')}</div></div>
      <div class="section"><h4>${ICON.pencil} Track without a connection</h4><div class="catalog">${S.catalog.filter((c) => c.kind === 'manual').map(item).join('')}</div></div>` : ''}`, { center: true, wide: true });
    return;
  }
  const c = a.adapter;
  if (a.step === 'form') {
    openPanel(`Add ${c.name}`, `
      <form class="form" data-form="add-tool">
        <div class="field"><label for="a-name">Name</label><input class="input" id="a-name" name="name" value="${esc(c.name)}" maxlength="80" required><span class="help">Use a different name if you connect more than one account.</span></div>
        ${c.credential ? `<div class="field"><label for="a-secret">${esc(c.credential.label)}</label><input class="input" id="a-secret" name="secret" type="password" autocomplete="off" placeholder="${esc(c.credential.placeholder)}" required><span class="help">${esc(c.credential.help)} It is stored encrypted and never shown again.</span></div>` : ''}
        <div class="field"><label for="a-budget">Monthly budget ($, optional)</label><input class="input" id="a-budget" name="budget_usd" type="number" min="0" step="0.01"></div>
        <div class="callout info"><ul class="notes">${c.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>
        <div class="form-actions"><button class="btn primary" type="submit">${c.credential ? 'Test and connect' : 'Add tool'}</button><button class="btn ghost" type="button" data-action="add-back">Back</button></div>
        <div class="error-text" data-error></div>
      </form>`, { center: true });
    $('#a-secret')?.focus();
    return;
  }
  openPanel(`${c.name} added`, `
    ${a.result.test?.detail ? `<div class="callout info">${esc(a.result.test.detail)}</div>` : ''}
    <p class="muted small">${esc(c.name)} is now in the sidebar.</p>
    ${a.result.ingest_token ? `<div class="form">${ingestHelp({ id: a.result.id }, a.result.ingest_token)}</div>` : ''}
    <div class="form-actions"><a class="btn primary" href="#tool-${a.result.id}" data-action="close">Open ${esc(c.name)}</a></div>`, { center: true });
}

/** After the app opens a sign-in or install window, checks back until it's done (or gives up quietly). */
async function waitForLocal(adapterId, kind) {
  const done = (v) => (kind === 'install' ? v.installed : v.signed_in);
  S.waiting[adapterId] = kind;
  if (S.page === 'tool') renderPage();
  const end = Date.now() + (kind === 'install' ? 10 : 4) * 60_000;
  try {
    while (Date.now() < end && S.user && S.waiting[adapterId] === kind) {
      await sleep(kind === 'install' ? 8000 : 5000);
      const v = await api(`/api/local/${adapterId}/check`, { method: 'POST' }).catch(() => null);
      if (v && done(v)) {
        toast(kind === 'install' ? `${v.name} is installed. Next, sign in.` : `${v.name} is signed in and ready`);
        return v;
      }
    }
    return null;
  } finally {
    delete S.waiting[adapterId];
    await load({ force: true });
  }
}

// ── Events ───────────────────────────────────────────────────────────────
const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

/** Hands a file to the browser (or the desktop app's save dialog). */
function saveFile(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const FORMS = {
  async setup(fd) {
    if (fd.password !== fd.confirm) throw new Error('The two passwords don’t match.');
    await api('/api/auth/setup', { method: 'POST', body: { username: fd.username, password: fd.password, setupCode: fd.setupCode, remember: fd.remember === '1' } });
    await boot();
  },
  async login(fd) {
    const r = await api('/api/auth/login', { method: 'POST', body: { username: fd.username, password: fd.password, remember: fd.remember === '1' } });
    if (r.twoFactor) {
      S.auth = { ...S.auth, view: 'verify', challenge: r.challenge, message: '' };
      return renderAuth();
    }
    await boot();
  },
  async verify(fd) {
    try {
      const r = await api('/api/auth/login/verify', { method: 'POST', body: { challenge: S.auth.challenge, code: fd.code } });
      await boot();
      if (r.recovery) toast('You signed in with a recovery code. It can’t be used again; make new ones in Sign-in & security if you’re running low.');
    } catch (err) {
      if (/Sign in again/.test(err.message)) return showAuth('login', err.message);
      throw err;
    }
  },
  async alerts(fd) {
    await api('/api/settings', { method: 'PUT', body: { ...fd, monthly_ceiling_usd: numOrNull(fd.monthly_ceiling_usd), pause_at_ceiling: fd.pause_at_ceiling === 'on' } });
    toast('Settings saved');
    await load({ force: true });
  },
  async summary(fd) {
    const body = { summary_interval_hours: fd.summary_interval_hours };
    if (fd.summary_key) body.summary_key = fd.summary_key;
    await api('/api/settings', { method: 'PUT', body });
    toast(fd.summary_key ? 'Claude API key saved' : 'Saved');
    await load({ force: true });
  },
  async budget(fd, form) {
    await api(`/api/integrations/${form.dataset.id}`, { method: 'PATCH', body: { budget_usd: numOrNull(fd.budget_usd) } });
    toast('Budget saved');
    await load({ force: true });
  },
  async secret(fd, form) {
    await api(`/api/integrations/${form.dataset.id}`, { method: 'PATCH', body: { secret: fd.secret } });
    toast('Key replaced');
    await load({ force: true });
  },
  async 'manual-usage'(fd, form) {
    const body = { day: fd.day };
    for (const k of ['cost_usd', 'requests', 'input_tokens', 'output_tokens']) body[k] = numOrNull(fd[k]);
    await api(`/api/integrations/${form.dataset.id}/manual-usage`, { method: 'POST', body });
    toast('Usage saved');
    await load({ force: true });
  },
  async 'engine-model'(fd, form) {
    await api('/api/settings', { method: 'PUT', body: { engine_models: { [form.dataset.adapter]: fd.model ?? '' } } });
    toast(fd.model?.trim() ? `Runs from this app now use ${fd.model.trim()}` : 'Runs from this app use the default model');
    await load({ force: true });
  },
  async 'team-task'(fd) {
    const folder = fd.folder?.trim() || null;
    // With a folder, the check command goes too (an empty one forgets the folder's saved command). Until the field
    // has been filled in for this folder or typed in, it's left out, and the server uses the folder's saved one.
    const box = $('#tt-check');
    const known = box && (box.dataset.typed || box.dataset.loaded === folder);
    const r = await api('/api/team-tasks', { method: 'POST', body: { goal: fd.goal, folder, ...(folder && known ? { check: (fd.check ?? '').trim() } : {}) } });
    closeModal();
    await startedTeam(r);
  },
  async 'change-password'(fd) {
    if (fd.next !== fd.confirm) throw new Error('The new passwords don’t match.');
    const r = await api('/api/security/password', { method: 'POST', body: { current: fd.current ?? '', next: fd.next } });
    toast(r.signed_out ? `Password changed. ${plural(r.signed_out, 'other session')} signed out.` : 'Password changed');
    await loadSecurity();
  },
  async '2fa-on'(fd) {
    const r = await api('/api/security/2fa/confirm', { method: 'POST', body: { code: fd.code, password: fd.password } });
    S.secSetup = null;
    S.secCodes = r.recovery_codes;
    await loadSecurity();
  },
  async '2fa-off'(fd) {
    await api('/api/security/2fa/disable', { method: 'POST', body: { code: fd.code, password: fd.password } });
    S.secForm = null;
    toast('Two-step verification is off');
    await loadSecurity();
  },
  async '2fa-recovery'(fd) {
    const r = await api('/api/security/2fa/recovery', { method: 'POST', body: { password: fd.password } });
    S.secForm = null;
    S.secCodes = r.recovery_codes;
    await loadSecurity();
  },
  async 'google-client'(fd) {
    await api('/api/security/google-client', { method: 'PUT', body: { client_id: fd.client_id, client_secret: fd.client_secret, password: fd.password } });
    toast('Google client saved. Now link your Google account.');
    await loadSecurity();
  },
  // Wrong password: the form comes back and the reason shows as a toast. Right: Google's page opens.
  async 'google-link'(fd) {
    await ACTIONS['sec-link'](fd.password);
  },
  async 'google-remove-client'(fd) {
    await api('/api/security/google-client', { method: 'DELETE', body: { password: fd.password } });
    S.secForm = null;
    toast('Google client removed');
    await loadSecurity();
  },
  async 'backup-download'(fd) {
    const res = await fetch('/api/backup', { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: fd.password }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Backup failed (${res.status}).`);
    const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'meridian-backup.json';
    saveFile(name, await res.blob());
    closeModal();
    toast('Backup saved');
  },
  async 'google-unlink'(fd) {
    await api('/api/security/google/unlink', { method: 'POST', body: { password: fd.password } });
    S.secForm = null;
    toast('Google account unlinked');
    await loadSecurity();
  },
  async 'runner-link'(fd) {
    await runnerLink(fd.runner);
  },
  async 'cloud-on'(fd, form) {
    if (fd.passphrase !== fd.confirm) throw new Error('The two passphrases don’t match.');
    let r;
    try {
      r = await api('/api/cloud-sync/enable', { method: 'POST', body: { passphrase: fd.passphrase, device: fd.device, new_passphrase: fd.new_passphrase === 'on' } });
    } catch (err) {
      // The copies already there use another passphrase: offer to start over, rather than quietly splitting your computers.
      const over = form.querySelector('[data-mismatch]');
      if (over && /^This passphrase doesn’t open/.test(err.message)) over.hidden = false;
      throw err;
    }
    S.cloudSync = r;
    S.cloudSyncAt = Date.now();
    S.cloudSetupOpen = S.cloudSetupLast = false;
    if (S.cloudBackups) S.cloudBackups = null; // the list is out of date now
    toast(r.last_error ? 'Cloud sync is on, but the first copy didn’t upload. The card says why.' : 'Cloud sync is on, and the first copy is in your Cloud Runner', Boolean(r.last_error));
    redrawCloudSync();
  },
  async 'cloud-restore'(fd, form) {
    const r = await api('/api/cloud-sync/restore', { method: 'POST', body: { id: form.dataset.id, passphrase: fd.passphrase, password: fd.password, keep_syncing: fd.keep_syncing === 'on' } });
    S.cloudSync = r.cloud_sync;
    S.cloudSyncAt = Date.now();
    S.cloudRestoreId = null;
    S.cloudBackups = null;
    S.local = null;
    S.chat = { loaded: false, threads: [], thread: null, streaming: false, pending: null, draft: '' };
    toast(`Restored ${plural(r.tools, 'tool')}, ${plural(r.tasks, 'task')} and ${plural(r.conversations, 'conversation')}${r.from ? ` from ${r.from}` : ''}`);
    await load({ force: true });
    renderPage();
  },
  async erase(fd) {
    if (fd.confirm !== 'DELETE') throw new Error('Type DELETE, in capitals, to confirm.');
    const r = await api('/api/privacy/erase', { method: 'POST', body: { password: fd.password, confirm: fd.confirm } });
    clearTimeout(S.timer);
    S.user = null;
    S.data = null;
    writeStore(LAST_USER, null); // the account is gone, so the sign-in page doesn't greet it
    location.replace(r.setup_code ? `/?setup=${encodeURIComponent(r.setup_code)}` : '/');
  },
  async 'follow-up'(fd, form) {
    // After Ask all, "Go on with" picks one of the AIs that answered; empty asks them all again.
    const r = await api(`/api/tasks/${form.dataset.id}/follow-up`, { method: 'POST', body: { text: fd.text, ...(fd.engine ? { engine: fd.engine } : {}) } });
    const who = r.runner && S.data.engines.find((x) => x.id === r.runner)?.label;
    toast(r.status === 'queued' ? 'Follow-up queued. It starts when it’s next in line.' : `Follow-up started${who ? ` with ${who}` : ''}`);
    setTaskFilter('all');
    await load({ force: true });
    openTask(r.task_id);
  },
  async automation(fd, form) {
    // An assistant task or an AI team can work in a folder; Ask all gives a text result.
    const schedule = fd.every === 'manual' ? { every: 'manual' } : fd.every === 'once' ? { every: 'once', date: fd.date, at: fd.at } : { every: fd.every, at: fd.at, day: Number(fd.day) };
    const body = { name: fd.name, prompt: fd.prompt, mode: fd.mode, folder: fd.mode !== 'compare' ? fd.folder?.trim() || null : null, schedule };
    if ('then_id' in fd) body.then_id = fd.then_id ? Number(fd.then_id) : null;
    const id = form.dataset.id;
    const a = await api(id ? `/api/automations/${id}` : '/api/automations', { method: id ? 'PATCH' : 'POST', body });
    closeModal();
    toast(a.manual ? 'Saved. Run it from here or with Ctrl+P whenever you need it.' : a.enabled && a.next_run_at ? `Saved. ${S.data.automations_paused ? 'Automations are paused; once resumed, it' : 'It'} runs ${when(a.next_run_at)}` : 'Saved');
    if (S.page !== 'automations') location.hash = '#automations';
    await load({ force: true });
  },
  async 'rename-thread'(fd, form) {
    const r = await api(`/api/assistant/threads/${form.dataset.id}`, { method: 'PATCH', body: { title: fd.title } });
    if (S.chat.thread?.id === r.id) S.chat.thread.title = r.title;
    const entry = S.chat.threads.find((x) => x.id === r.id);
    if (entry) entry.title = r.title;
    closeModal();
    toast('Conversation renamed');
    renderChat();
  },
  async 'task-tag'(fd, form) {
    const t = S.data.tasks.find((x) => String(x.id) === form.dataset.id);
    if (!t) return;
    const r = await api(`/api/tasks/${t.id}/tags`, { method: 'PUT', body: { tags: [...(t.tags ?? []), fd.tag] } });
    t.tags = r.tags;
    S.tasksStale = true;
    await openTask(t.id, { refresh: true });
    $('#modal-root .tag-add input')?.focus();
  },
  async 'tag-rename'(fd, form) {
    const r = await api('/api/tags/rename', { method: 'POST', body: { from: form.dataset.tag, to: fd.to } });
    S.taskTag = r.tag;
    S.tagEdit = null;
    toast(`Renamed on ${plural(r.changed, 'task')}.`);
    await load({ force: true });
    $(`[data-action="task-tag-filter"][aria-pressed="true"]`)?.focus();
  },
  async 'sel-tag'(fd) {
    // Adds a tag to every selected task (one that already has 5 keeps its tags and is counted).
    const picked = S.data.tasks.filter((t) => S.selected.has(t.id));
    let done = 0;
    let full = 0;
    for (const t of picked) {
      if ((t.tags ?? []).some((g) => g.toLowerCase() === fd.tag.trim().toLowerCase())) { done++; continue; }
      try {
        await api(`/api/tasks/${t.id}/tags`, { method: 'PUT', body: { tags: [...(t.tags ?? []), fd.tag] } });
        done++;
      } catch (err) {
        if (!/Up to 5/.test(err.message)) throw err; // a tag the server won't take: say why, once
        full++;
      }
    }
    toast(`Tagged ${plural(done, 'task')}${full ? `; ${full} couldn’t take another tag (up to 5)` : ''}`);
    await load({ force: true });
  },
  async 'claude-task'(fd) {
    const r = await api('/api/claude-tasks', { method: 'POST', body: { name: fd.name, instructions: fd.instructions, folder: fd.folder?.trim() || null } });
    closeModal();
    toast(r.status === 'queued' ? 'Task queued. It starts when a running assistant task finishes.' : 'Task started');
    setTaskFilter('all');
    await load({ force: true });
  },
  async 'add-tool'(fd) {
    const result = await api('/api/integrations', { method: 'POST', body: { adapter: S.add.adapter.id, ...fd, budget_usd: numOrNull(fd.budget_usd) } });
    S.add = { ...S.add, step: 'done', result };
    flash(result.id);
    renderAdd();
    load({ force: true });
  },
};

function flash(id) {
  S.flashTool = id;
  setTimeout(() => {
    if (S.flashTool === id) {
      S.flashTool = null;
      navTools();
    }
  }, 2600);
}

async function onSubmit(e) {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  if (['ask', 'team-quick', 'ask-tool'].includes(kind)) rememberPrompt(form.querySelector('.command-input')?.value);
  if (kind === 'team-quick') {
    const goal = String(new FormData(form).get('goal') ?? '').trim();
    if (!goal) return;
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const r = await api('/api/team-tasks', { method: 'POST', body: { goal, mode: form.dataset.mode === 'compare' ? 'compare' : 'team' } });
      form.reset();
      await startedTeam(r);
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
    return;
  }
  if (kind === 'ask' || kind === 'chat' || kind === 'ask-tool') {
    const text = String(new FormData(form).get('text') ?? '').trim();
    if (!text) return;
    if (kind === 'ask') return askAssistant(text);
    if (kind === 'ask-tool') {
      try {
        await useEngine(form.dataset.engine, { quiet: true });
      } catch (err) {
        return toast(err.message, true);
      }
      return askAssistant(text);
    }
    if (S.chat.streaming) return;
    form.reset();
    autosize($('#chat-input'));
    return sendChat(text).catch((err) => toast(err.message, true));
  }
  const btn = form.querySelector('button[type="submit"]');
  const errEl = form.querySelector('[data-error]');
  const label = btn?.innerHTML;
  if (errEl) errEl.textContent = '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = kind === 'add-tool' || kind === 'secret' ? 'Testing connection…' : kind === 'login' ? 'Signing in…' : kind === 'setup' ? 'Creating account…' : kind === 'verify' ? 'Verifying…'
      : kind === 'cloud-on' ? 'Encrypting and uploading…' : kind === 'cloud-restore' ? 'Restoring…' : kind === 'runner-link' ? 'Opening your browser…' : 'Saving…';
  }
  try {
    await FORMS[kind](Object.fromEntries(new FormData(form)), form);
  } catch (err) {
    if (errEl?.isConnected) errEl.textContent = err.message;
    else toast(err.message, true);
  } finally {
    if (btn?.isConnected) {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }
}

async function toggleDemo() {
  S.demo = !S.demo;
  writeStore('acc-demo', S.demo ? '1' : '0');
  closeModal();
  S.data = null;
  renderPage();
  await load({ force: true });
}

function setTheme(v) {
  if (v === 'system') {
    writeStore('acc-theme', null);
    delete document.documentElement.dataset.theme;
  } else {
    writeStore('acc-theme', v);
    document.documentElement.dataset.theme = v;
  }
  syncTitleBar();
  renderPage();
}

/** In the desktop app, the window's own buttons follow the theme the page shows. */
let titleBarTheme = null;
function syncTitleBar() {
  if (!document.documentElement.classList.contains('wco')) return;
  const set = document.documentElement.dataset.theme;
  const theme = set === 'light' || set === 'dark' ? set : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  if (theme === titleBarTheme) return;
  titleBarTheme = theme;
  fetch('/api/desktop/titlebar', { method: 'POST', headers: { 'x-acc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ theme }) }).catch(() => {});
}

const ACTIONS = {
  close: closeModal,
  overlay: (el, e) => e.target === el && closeModal(),
  reload: () => load({ force: true }),
  'add-tool': openAddTool,
  'pick-adapter': (el) => {
    S.add = { step: 'form', adapter: S.catalog.find((c) => c.id === el.dataset.id) };
    renderAdd();
  },
  'add-back': () => {
    S.add = { step: 'pick' };
    renderAdd();
  },
  async 'connect-local'(el) {
    if (S.demo) return toast('Demo data is read-only. Exit demo to connect a tool.', true);
    el.disabled = true;
    const label = el.innerHTML;
    el.textContent = 'Connecting…';
    try {
      const r = await api('/api/integrations', { method: 'POST', body: { adapter: el.dataset.id } });
      closeModal();
      S.local = null;
      flash(r.id);
      await load({ force: true });
      location.hash = `#tool-${r.id}`;
      const t = S.data.tools.find((x) => x.id === r.id);
      toast(r.status === 'ok' ? `${t?.name ?? 'It'} is connected and ready` : `${t?.name ?? 'It'} is in the sidebar. Finish setting it up there.`);
    } finally {
      if (el.isConnected) {
        el.disabled = false;
        el.innerHTML = label;
      }
    }
  },
  async 'local-login'(el) {
    el.disabled = true;
    const r = await api(`/api/local/${el.dataset.id}/login`, { method: 'POST' });
    if (r.opened) {
      toast('A sign-in window opened. Follow it to sign in with your account.');
      waitForLocal(el.dataset.id, 'signin');
    } else {
      el.disabled = false;
      openPanel('Sign in', `<p class="muted">Run this in a terminal, then come back and choose Check again:</p><div class="secret-box"><code id="cmd-login">${esc(r.command)}</code><button class="btn" data-action="copy" data-target="cmd-login">Copy</button></div><p class="faint small">${esc(r.help ?? '')}</p>`, { center: true });
    }
  },
  async 'local-install'(el) {
    el.disabled = true;
    const r = await api(`/api/local/${el.dataset.id}/install`, { method: 'POST' });
    if (r.opened) {
      toast('An install window opened. It closes its work when done; you can then sign in.');
      waitForLocal(el.dataset.id, 'install');
    } else {
      el.disabled = false;
      openPanel('Install', `<p class="muted">Run this in a terminal, then come back and choose Check again:</p><div class="secret-box"><code id="cmd-install">${esc(r.command)}</code><button class="btn" data-action="copy" data-target="cmd-install">Copy</button></div>`, { center: true });
    }
  },
  async 'local-check'(el) {
    el.disabled = true;
    el.textContent = 'Checking…';
    const v = await api(`/api/local/${el.dataset.id}/check`, { method: 'POST' });
    await load({ force: true });
    toast(!v.installed ? `${v.name} isn’t installed yet` : v.signed_in ? `${v.name} is signed in` : `${v.name} isn’t signed in yet`, !v.signed_in);
  },
  async 'chat-with'(el) {
    await useEngine(el.dataset.engine);
    S.chat.thread = null;
    location.hash = '#assistant';
  },
  async 'ask-tool'(el) {
    await useEngine(el.dataset.engine, { quiet: true });
    askAssistant(el.dataset.prompt);
  },
  'task-filter': (el) => {
    setTaskFilter(el.dataset.filter);
    renderPage();
  },
  'toggle-demo': toggleDemo,
  'set-theme': (el) => setTheme(el.dataset.theme),
  ask: (el) => askAssistant(el.dataset.prompt),
  'ask-here': (el) => sendChat(el.dataset.prompt),
  'open-task': (el) => {
    // In Select mode a row on Tasks selects rather than opens.
    if (S.selecting && S.page === 'tasks' && el.closest('#task-list')) return toggleSelected(Number(el.dataset.id));
    openTask(el.dataset.id);
  },
  'task-remind-filter'() {
    S.taskRemind = !S.taskRemind;
    renderPage();
    $('[data-action="task-remind-filter"]')?.focus();
  },
  'tag-manage'(el) {
    S.tagEdit = el.dataset.do || null;
    renderPage();
    (S.tagEdit === 'rename' ? $('[data-form="tag-rename"] input') : S.tagEdit === 'remove' ? $('[data-action="tag-remove-all"]') : $(`[data-action="task-tag-filter"][aria-pressed="true"]`))?.focus();
  },
  async 'tag-remove-all'(el) {
    const tag = S.taskTag;
    el.disabled = true;
    try {
      const r = await api('/api/tags/rename', { method: 'POST', body: { from: tag, to: null } });
      S.taskTag = null;
      S.tagEdit = null;
      toast(`Took “${tag}” off ${plural(r.changed, 'task')}.`);
      await load({ force: true });
    } catch (err) {
      el.disabled = false;
      toast(err.message, true);
    }
  },
  'task-tag-filter'(el) {
    S.taskTag = S.taskTag === el.dataset.tag ? null : el.dataset.tag;
    S.tagEdit = null;
    renderPage();
    $(`[data-action="task-tag-filter"][data-tag="${CSS.escape(el.dataset.tag)}"]`)?.focus();
  },
  'duplicate-automation'(el) {
    const a = S.data.automations?.find((x) => x.id === Number(el.dataset.id));
    if (!a) return;
    const { id, ...rest } = a;
    openAutomation({ ...rest, name: `${a.name} (copy)`.slice(0, 80), schedule: { ...a.schedule } });
  },
  async 'sel-compare'() {
    const [a, b] = S.data.tasks.filter((t) => S.selected.has(t.id));
    if (a && b) await openCompare(a, b);
  },
  'alerts-csv'() {
    const list = [...(S.data?.notifications ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const rows = [['When', 'Severity', 'Title', 'Details', 'Read'], ...list.map((n) => [new Date(n.created_at).toLocaleString(), n.severity, n.title, n.body ?? '', n.read ? 'yes' : 'no'])];
    saveFile(`meridian-alerts-${localDay()}.csv`, rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
    toast(`Saved ${plural(list.length, 'alert')} as a CSV file`);
  },
  'compare-save'() {
    const c = S.compareSaved;
    if (!c) return;
    const took = (t) => (t.started_at && t.finished_at ? dur(Date.parse(t.finished_at) - Date.parse(t.started_at)) : null);
    const part = (t, d) => [`## ${t.name}`, '', ...[['Status', t.status], ['By', t.runner_label ?? t.tool_name], ['Finished', t.finished_at ? new Date(t.finished_at).toLocaleString() : null], ['Took', took(t)]]
      .filter(([, v]) => v).map(([k, v]) => `- **${k}:** ${v}`), '', t.error ? `> Error: ${t.error}\n` : '', '### Result', '', d?.result ?? '_No result saved._', ''].join('\n');
    const text = [`# Compare: ${c.a.name} / ${c.b.name}`, '', part(c.a, c.da), part(c.b, c.db), `_Saved from Meridian on ${new Date().toLocaleString()}._`, ''].join('\n');
    saveFile('meridian-compare.md', text, 'text/markdown');
    toast('Saved the comparison as a Markdown file');
  },
  'tag-go'(el) {
    S.taskTag = el.dataset.tag;
    S.taskFilter = 'all';
    S.tagEdit = null;
    location.hash = '#tasks';
  },
  'activity-csv'() {
    const rows = [['Day (UTC)', 'Finished', 'Failed'], ...(S.stats?.activity ?? []).map((d) => [d.day, d.completed, d.failed])];
    saveFile(`meridian-activity-${localDay()}.csv`, rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
    toast('Saved the last 12 weeks as a CSV file');
  },
  'task-select'() {
    S.selecting = !S.selecting;
    S.selected = new Set();
    S.selDelete = false;
    renderPage();
    $('[data-action="task-select"]')?.focus();
  },
  'sel-all'() {
    const { groups } = taskGroups(S.data);
    const list = groups[S.taskFilter] ?? groups.all;
    const q = (S.taskQuery ?? '').trim();
    // Only what's shown: with a search, the rows that match it.
    const shown = q ? [...document.querySelectorAll('#task-list [data-select-task]')].map((x) => Number(x.dataset.selectTask)) : list.map((t) => t.id);
    const all = shown.length && shown.every((id) => S.selected.has(id));
    for (const id of shown) all ? S.selected.delete(id) : S.selected.add(id);
    refreshTaskList();
    $('[data-action="sel-all"]')?.focus();
  },
  async 'sel-pin'(el) {
    const pinned = el.dataset.pin === '1';
    const ids = [...S.selected];
    el.disabled = true;
    let failed = 0;
    for (const id of ids) await api(`/api/tasks/${id}/pin`, { method: 'PUT', body: { pinned } }).catch(() => failed++);
    toast(`${pinned ? 'Pinned' : 'Unpinned'} ${plural(ids.length - failed, 'task')}${failed ? `; ${failed} couldn’t be changed` : ''}`);
    await load({ force: true });
  },
  'sel-delete-ask'() {
    S.selDelete = true;
    refreshTaskList();
    $('[data-action="sel-delete-cancel"]')?.focus();
  },
  'sel-delete-cancel'() {
    S.selDelete = false;
    refreshTaskList();
    $('[data-action="sel-delete-ask"]')?.focus();
  },
  async 'sel-delete'(el) {
    const picked = S.data.tasks.filter((t) => S.selected.has(t.id) && t.controls.includes('delete'));
    el.disabled = true;
    let done = 0;
    for (const t of picked) {
      try {
        await api(`/api/tasks/${t.id}`, { method: 'DELETE' });
        done++;
        S.selected.delete(t.id);
      } catch { /* counted below */ }
    }
    S.selDelete = false;
    toast(`Deleted ${plural(done, 'task')}${done < picked.length ? `; ${picked.length - done} couldn’t be deleted` : ''}`);
    await load({ force: true });
  },
  async 'snooze-alert'(el) {
    await api(`/api/notifications/${el.dataset.id}/snooze`, { method: 'POST', body: { until: el.dataset.until } });
    toast(el.dataset.until === 'hour' ? 'Snoozed for an hour. It comes back unread.' : 'Snoozed until 8 am tomorrow. It comes back unread.');
    await load({ force: true });
  },
  async 'wake-alerts'() {
    const r = await api('/api/notifications/wake', { method: 'POST' });
    toast(`Brought back ${plural(r.woken, 'alert')}`);
    await load({ force: true });
  },
  async 'skip-run'(el) {
    el.disabled = true;
    const undo = el.dataset.undo === '1';
    const a = await api(`/api/automations/${el.dataset.id}/skip`, { method: 'POST', body: { undo } });
    toast(undo ? `It runs at its usual time again: ${when(a.next_run_at)}` : `Skipped. It next runs ${when(a.next_run_at)}`);
    await load({ force: true });
    $(`[data-action="skip-run"][data-id="${a.id}"]`)?.focus();
  },
  'task-edit-again'(el) {
    const t = S.data.tasks.find((x) => x.id === Number(el.dataset.id));
    if (!t) return;
    if (t.team) openTeamTask({ goal: askedOf(t), folder: t.folder ?? '' });
    else openNewTask({ name: t.name, instructions: askedOf(t), folder: t.folder ?? '' });
  },
  'task-to-automation'(el) {
    const t = S.data.tasks.find((x) => x.id === Number(el.dataset.id));
    if (!t) return;
    openAutomation({ name: t.name.slice(0, 80), prompt: askedOf(t), mode: t.team ? (t.team.mode === 'compare' ? 'compare' : 'team') : 'task', folder: t.folder ?? null, schedule: { every: 'manual' } });
  },
  'ask-task'(el) {
    const t = S.data.tasks.find((x) => x.id === Number(el.dataset.id));
    closeModal();
    if (t) askAssistant(taskPrompt(t));
  },
  'new-chat'() {
    S.chat.thread = null;
    S.chat.draft = '';
    renderChat();
    $('#chat-input')?.focus();
  },
  'delete-chat'(el) {
    el.closest('.chat-bar').innerHTML = `<span class="muted small grow">Delete “${esc(S.chat.thread.title)}”? This can’t be undone.</span>
      <button class="btn danger" data-action="confirm-delete-chat">Delete</button><button class="btn ghost" data-action="cancel-delete-chat">Cancel</button>`;
  },
  'cancel-delete-chat': () => renderChat(),
  async 'confirm-delete-chat'() {
    const id = S.chat.thread.id;
    await api(`/api/assistant/threads/${id}`, { method: 'DELETE' });
    S.chat.threads = S.chat.threads.filter((t) => t.id !== id);
    S.chat.thread = null;
    toast('Conversation deleted');
    renderChat();
  },
  async 'stop-chat'() {
    if (S.chat.thread) await api(`/api/assistant/threads/${S.chat.thread.id}/stop`, { method: 'POST' });
  },
  'usage-csv'() {
    // One row per tool per day for the last 30 days. Empty cells mean the tool didn't report that figure.
    const d = S.data;
    const cell = csvCell;
    const lines = [['day_utc', 'tool', 'tokens', 'cost_usd'].join(',')];
    d.usage.days.forEach((day, i) => {
      for (const s of d.usage.series) {
        if (s.tokens[i] == null && s.cost[i] == null) continue;
        lines.push([day, s.name, s.tokens[i], s.cost[i] == null ? null : s.cost[i].toFixed(4)].map(cell).join(','));
      }
    });
    saveFile(`ai-usage-${utcToday()}${d.demo ? '-demo' : ''}.csv`, `${lines.join('\r\n')}\r\n`, 'text/csv');
  },
  'save-result'(el) {
    const text = $('#task-result-raw')?.textContent ?? '';
    const slug = el.dataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'result';
    saveFile(`${slug}.md`, text, 'text/markdown');
  },
  async 'copy-reply'(el) {
    const it = S.chat.thread?.items?.[Number(el.dataset.index)];
    if (!it?.text) return;
    try {
      await navigator.clipboard.writeText(it.text);
      el.classList.add('done');
      setTimeout(() => el.isConnected && el.classList.remove('done'), 1500);
    } catch {
      toast('Couldn’t copy. Select the text and press Ctrl+C.', true);
    }
  },
  // A copy of everything you have, so like restoring and erasing it asks for your password (a session alone isn't enough).
  'backup-download'() {
    openPanel('Download a copy of your data', `<form class="form" data-form="backup-download">
      <p class="muted small">The file has your tools, tasks and results, conversations, alerts, automations and settings, but never your password or keys. Enter your password to download it.</p>
      <div class="field"><label for="bk-pass">Your password</label><input class="input" id="bk-pass" name="password" type="password" autocomplete="current-password" required maxlength="200"></div>
      <div class="form-actions"><button class="btn primary" type="submit">${ICON.download}Download</button><button class="btn ghost" type="button" data-action="close">Cancel</button></div>
      <div class="error-text" data-error></div></form>`, { center: true });
  },
  async 'confirm-restore'(el) {
    el.disabled = true;
    const password = $('#restore-password')?.value ?? '';
    if (!password) {
      el.disabled = false;
      $('#restore-password')?.focus();
      return toast('Enter your password to restore.', true);
    }
    let r;
    try {
      r = await api('/api/restore', { method: 'POST', body: { password, backup: S.pendingRestore } });
    } catch (err) {
      el.disabled = false;
      throw err;
    }
    S.pendingRestore = null;
    S.local = null;
    S.chat = { loaded: false, threads: [], thread: null, streaming: false, pending: null, draft: '' };
    toast(`Restored ${plural(r.tools, 'tool')}, ${plural(r.tasks, 'task')} and ${plural(r.conversations, 'conversation')}`);
    await load({ force: true });
    renderPage();
  },
  'cancel-restore'() {
    S.pendingRestore = null;
    $('#restore-confirm').innerHTML = '';
  },
  'runner-link-open'() {
    if (S.runnerLink?.url) window.open(S.runnerLink.url, '_blank', 'noopener');
  },
  'runner-link-cancel'() {
    stopRunnerLink();
    redrawCloudSync();
  },
  'projects-gone-toggle'() {
    S.projectsGoneOpen = !S.projectsGoneOpen;
    $('#project-list').innerHTML = projectListHtml();
  },
  'project-toggle'(el) {
    const key = el.dataset.key;
    S.projectOpen ??= new Set(firstProjectKey() ? [firstProjectKey()] : []);
    if (S.projectOpen.has(key)) S.projectOpen.delete(key);
    else S.projectOpen.add(key);
    writeStore('acc-proj-open', JSON.stringify([...S.projectOpen].slice(-50)));
    $('#project-list').innerHTML = projectListHtml();
  },
  async 'resume-session'(el) {
    el.disabled = true;
    try {
      const r = await api(`/api/sessions/${el.dataset.id}/resume`, { method: 'POST' });
      toast(r.opened ? `${r.app} opened in a new window, continuing that session` : `Run this in ${r.folder}: ${r.command}`);
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  },
  /** Cloud sync's nudge: keep Meridian in the tray (and start it at sign-in) so backups keep going. */
  async 'keep-running'(el) {
    el.disabled = true;
    const login = el.dataset.login === '1';
    await api('/api/settings', { method: 'PUT', body: { desktop: { keep_running: true, ...(login ? { open_at_login: true } : {}) } } });
    toast(login ? 'Meridian keeps running in the tray and starts when you sign in' : 'Meridian keeps running in the tray when you close its window');
    await load({ force: true });
  },
  'go-cloud-sync'() {
    location.hash = '#settings';
    setTimeout(() => $('#cloud-sync')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
  },
  'cloud-setup'() {
    S.cloudSetupOpen = true;
    redrawCloudSync();
    $('#cs-pass')?.focus();
  },
  'cloud-setup-cancel'() {
    S.cloudSetupOpen = S.cloudSetupLast = false;
    redrawCloudSync();
  },
  async 'cloud-upload'(el) {
    el.disabled = true;
    try {
      S.cloudSync = await api('/api/cloud-sync/upload', { method: 'POST' });
      S.cloudSyncAt = Date.now();
      if (S.cloudBackups) S.cloudBackups = (await api('/api/cloud-sync/backups')).backups;
      toast('Copy uploaded to your Cloud Runner');
      redrawCloudSync();
    } catch (err) {
      await loadCloudSync({ force: true }); // the card shows why, too
      throw err;
    }
  },
  async 'cloud-list'(el) {
    el.disabled = true;
    try {
      const [view, list] = await Promise.all([api('/api/cloud-sync'), api('/api/cloud-sync/backups')]);
      S.cloudSync = view;
      S.cloudSyncAt = Date.now();
      S.cloudBackups = list.backups;
      S.cloudRestoreId = null;
      S.cloudDeleteOpen = false;
      redrawCloudSync();
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  },
  async 'cloud-off'(el) {
    el.disabled = true;
    S.cloudSync = await api('/api/cloud-sync/disable', { method: 'POST' });
    S.cloudSyncAt = Date.now();
    toast('Cloud sync is off. Copies already in the cloud stay until you delete them.');
    redrawCloudSync();
  },
  'cloud-restore-open'(el) {
    S.cloudRestoreId = el.dataset.id;
    S.cloudDeleteOpen = false;
    redrawCloudSync();
    $('#cr-phrase')?.focus();
  },
  'cloud-restore-cancel'() {
    S.cloudRestoreId = null;
    redrawCloudSync();
  },
  'cloud-delete-open'() {
    S.cloudDeleteOpen = true;
    S.cloudRestoreId = null;
    redrawCloudSync();
  },
  'cloud-delete-cancel'() {
    S.cloudDeleteOpen = false;
    redrawCloudSync();
  },
  async 'cloud-delete'(el) {
    const password = $('#cloud-delete-password')?.value ?? '';
    if (!password) {
      $('#cloud-delete-password')?.focus();
      return toast('Enter your password to delete them.', true);
    }
    el.disabled = true;
    let r;
    try {
      r = await api('/api/cloud-sync/delete', { method: 'POST', body: { password } });
    } finally {
      el.disabled = false;
    }
    S.cloudSync = r;
    S.cloudSyncAt = Date.now();
    S.cloudBackups = [];
    S.cloudDeleteOpen = false;
    toast(r.deleted == null ? 'Deleted the copies in the cloud' : `Deleted ${copies(r.deleted)} from the cloud`);
    redrawCloudSync();
  },
  'new-claude-task': () => openNewTask(),
  'new-team-task': () => openTeamTask(),
  'hero-mode'(el) {
    S.heroMode = ['team', 'compare'].includes(el.dataset.mode) ? el.dataset.mode : 'ask';
    writeStore('acc-hero-mode', S.heroMode);
    renderPage();
    $('.command-input')?.focus();
  },
  'team-folder'() {
    const goal = $('.command-input')?.value.trim() ?? '';
    openTeamTask({ goal });
  },
  async 'pick-folder'(el) {
    el.disabled = true;
    try {
      const r = await api('/api/pick-folder', { method: 'POST' });
      const input = document.getElementById(el.dataset.target || 'tt-folder');
      if (r.path && input) {
        input.value = r.path;
        if (input.id === 'tt-folder') refreshLineup();
      }
    } catch (err) {
      toast(err.message, true);
      document.getElementById(el.dataset.target || 'tt-folder')?.focus();
    } finally {
      el.disabled = false;
    }
  },
  'erase-open'() {
    S.eraseOpen = true;
    renderPage();
    $('#er-pass')?.focus();
  },
  'erase-cancel'() {
    S.eraseOpen = false;
    renderPage();
  },
  async 'open-data-folder'() {
    await api('/api/privacy/open-folder', { method: 'POST' });
  },
  async 'map-chat'(el) {
    await useEngine(el.dataset.engine);
    location.hash = '#assistant';
  },
  skip() {
    const main = $('#content');
    main?.focus();
    main?.scrollTo(0, 0);
  },
  async 'sec-2fa-start'(el) {
    el.disabled = true;
    S.secSetup = await api('/api/security/2fa/start', { method: 'POST' });
    renderPage();
    $('#tf-code')?.focus();
  },
  'sec-2fa-cancel'() {
    S.secSetup = null;
    renderPage();
  },
  'sec-form'(el) {
    S.secForm = el.dataset.formName || null;
    renderPage();
    $('.sec-inline input')?.focus();
  },
  'codes-done'() {
    S.secCodes = null;
    renderPage();
    toast('Two-step verification is on');
  },
  'save-codes'() {
    saveFile('meridian-recovery-codes.txt', new Blob([$('#sec-codes-raw').textContent], { type: 'text/plain' }));
  },
  async 'sec-end'(el) {
    el.disabled = true;
    await api(`/api/security/sessions/${el.dataset.id}/end`, { method: 'POST' });
    toast('That session is signed out');
    await loadSecurity();
  },
  async 'sec-end-others'(el) {
    el.disabled = true;
    const r = await api('/api/security/sessions/end-others', { method: 'POST' });
    toast(`${plural(r.ended, 'session')} signed out`);
    await loadSecurity();
  },
  async 'sec-link'(password) {
    S.secLinking = true;
    renderPage();
    try {
      await googleFlow('/api/security/google/link', { password }, async (p) => {
        S.secLinking = false;
        S.secForm = null;
        if (p.status === 'linked') toast(`Linked ${p.email ?? 'your Google account'}`);
        else toast(p.status === 'expired' ? 'Linking took too long. Try again.' : p.error ?? 'Linking didn’t finish.', true);
        await loadSecurity();
      });
    } catch (err) {
      S.secLinking = false;
      renderPage();
      throw err;
    }
  },
  'sec-link-cancel'() {
    stopGoogleFlow();
    S.secLinking = false;
    S.secForm = null;
    renderPage();
  },
  'open-palette'() {
    openPalette();
  },
  'toggle-dock'() {
    toggleDock();
  },
  'close-tab'(el) {
    closeTab(el.dataset.key);
  },
  'toggle-pass'(el) {
    const input = document.getElementById(el.dataset.target);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.setAttribute('aria-pressed', String(show));
    el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    input.focus();
  },
  'auth-back'() {
    showAuth('login');
  },
  'auth-other-user'() {
    writeStore(LAST_USER, null);
    S.auth = { ...S.auth, message: '' };
    renderAuth();
  },
  async 'google-signin'() {
    const remember = Boolean($('#f-remember')?.checked);
    S.auth = { ...S.auth, view: 'google-wait', message: '' };
    renderAuth();
    try {
      await googleFlow('/api/auth/google/start', { remember }, (p) => {
        if (p.status === 'done') return boot();
        if (p.status === 'two_factor') {
          S.auth = { ...S.auth, view: 'verify', challenge: p.challenge, message: '' };
          return renderAuth();
        }
        S.auth = { ...S.auth, view: 'login', message: p.status === 'expired' ? 'Google sign-in took too long. Try again.' : p.error ?? 'Google sign-in didn’t finish.' };
        renderAuth();
      });
    } catch (err) {
      S.auth = { ...S.auth, view: 'login', message: err.message };
      renderAuth();
    }
  },
  'google-reopen'() {
    if (S.googleFlow?.url) window.open(S.googleFlow.url, '_blank', 'noopener');
  },
  'google-cancel'() {
    stopGoogleFlow();
    S.auth = { ...S.auth, view: 'login', message: '' };
    renderAuth();
  },
  'go-update'() {
    if (S.page !== 'settings') location.hash = '#settings';
    setTimeout(() => document.getElementById('updates')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  },
  async 'check-update'(el) {
    el.disabled = true;
    el.textContent = 'Checking…';
    try {
      const u = await api('/api/update/check', { method: 'POST' });
      toast(u.error ? `Couldn’t check: ${u.error}` : u.available ? `Version ${u.latest} is available` : 'You have the newest version', Boolean(u.error));
      await load({ force: true });
    } finally {
      if (el.isConnected) {
        el.disabled = false;
        el.textContent = 'Check now';
      }
    }
  },
  async 'install-update'(el) {
    el.disabled = true;
    el.textContent = 'Downloading…';
    try {
      const r = await api('/api/update/install', { method: 'POST' });
      clearTimeout(S.timer);
      openPanel('Updating', `<div class="updating"><span class="spin"></span><div><b>Installing version ${esc(r.version)}</b><p class="muted small">Meridian closes now and opens again by itself in a minute. Your data and settings stay as they are.</p></div></div>`, { center: true, focus: false });
    } catch (err) {
      if (el.isConnected) {
        el.disabled = false;
        el.innerHTML = `${ICON.download}Try the update again`;
      }
      throw err;
    }
  },
  'new-automation'(el) {
    const t = AUTO_TEMPLATES[Number(el.dataset.template)];
    openAutomation(t ? { ...t, schedule: { ...t.schedule } } : {});
  },
  'automation-history'(el) {
    openAutomationHistory(el.dataset.id);
  },
  'edit-automation'(el) {
    const a = S.data.automations?.find((x) => x.id === Number(el.dataset.id));
    if (a) openAutomation(a);
  },
  async 'run-automation'(el) {
    el.disabled = true;
    const r = await api(`/api/automations/${el.dataset.id}/run`, { method: 'POST' });
    toast(r.status === 'queued' ? 'Queued. It starts when a running task finishes.' : 'Started. Follow it in Tasks.');
    await load({ force: true });
    if (r.task_id) openTask(r.task_id);
  },
  'delete-automation'(el) {
    S.confirmAuto = Number(el.dataset.id);
    renderPage();
  },
  'cancel-delete-automation'() {
    S.confirmAuto = null;
    renderPage();
  },
  async 'confirm-delete-automation'(el) {
    await api(`/api/automations/${el.dataset.id}`, { method: 'DELETE' });
    S.confirmAuto = null;
    toast('Automation deleted');
    await load({ force: true });
  },
  async 'task-cancel'(el) {
    el.disabled = true;
    await api(`/api/tasks/${el.dataset.id}/cancel`, { method: 'POST' });
    toast('Cancelling the task');
    closeModal();
    setTimeout(() => load({ force: true }), 800);
  },
  async 'task-retry'(el) {
    el.disabled = true;
    const engine = $('#retry-engine')?.value || null;
    const r = await api(`/api/tasks/${el.dataset.id}/retry`, { method: 'POST', body: engine ? { engine } : {} });
    const who = r.runner && S.data.engines.find((x) => x.id === r.runner)?.label;
    toast(r.status === 'queued' ? 'Queued to run again. It starts when a running task finishes.' : `Started again${who ? ` with ${who}` : ''}`);
    closeModal();
    await load({ force: true });
    if (r.task_id) openTask(r.task_id);
  },
  /** Your answer when a team's check waits for your OK: run it, or skip it. */
  async 'check-answer'(el) {
    el.disabled = true;
    try {
      await api(`/api/tasks/${el.dataset.id}/check`, { method: 'POST', body: { run: el.dataset.run === '1' } });
      toast(el.dataset.run === '1' ? 'Running the check' : 'Check skipped; the team carries on without it');
    } finally {
      // Redrawn either way: if the question was already answered or timed out, the panel shows what happened.
      await load({ force: true });
      openTask(el.dataset.id, { refresh: true });
    }
  },
  /** Good or Not good for an AI's part of a task; pressing the one already chosen clears it. */
  async rate(el) {
    const value = el.getAttribute('aria-pressed') === 'true' ? 0 : Number(el.dataset.value);
    // What it was, so clearing it can be undone (with the reason you gave).
    const { id, part, engine } = el.dataset;
    const row = el.closest('.rate-row');
    const was = value === 0 ? { value: Number(el.dataset.value), reason: row?.querySelector('[data-action="rate-reason"][aria-pressed="true"]')?.dataset.reason ?? null } : null;
    const r = await api(`/api/tasks/${id}/rate`, { method: 'POST', body: { part, engine, value } });
    noteTaskRated(id, r.ratings);
    const now = redrawRateRow(el, r.ratings);
    if (now === 0 && was) {
      const key = `${id}:${part}:${engine}`;
      const label = row?.dataset.label ?? '';
      return toast('Rating cleared', false, { label: 'Undo', run: async () => {
        try {
          const back = await api(`/api/tasks/${id}/rate`, { method: 'POST', body: { part, engine, value: was.value, reason: was.value < 0 ? was.reason : null } });
          noteTaskRated(id, back.ratings);
          const again = [...document.querySelectorAll('.rate-row')].find((x) => x.dataset.rate === key);
          if (again) again.outerHTML = rateRow(id, part, engine, label, back.ratings?.[`${part}:${engine}`] ?? null);
          [...document.querySelectorAll('.rate-row')].find((x) => x.dataset.rate === key)?.querySelector('.rate-btn[aria-pressed="true"]')?.focus();
          S.statsAt = 0;
          toast('Rating put back');
        } catch (err) {
          toast(err.message, true);
        }
      } });
    }
    toast(now === 1 ? 'Thanks. Automatic takes your rating into account for this kind of work.' : now === -1 ? 'Noted. You can say why, if you like.' : 'Rating cleared');
  },
  /** Why an AI's part wasn't good (optional); pressing the chosen reason again takes it back. */
  async 'rate-reason'(el) {
    const reason = el.getAttribute('aria-pressed') === 'true' ? null : el.dataset.reason;
    const r = await api(`/api/tasks/${el.dataset.id}/rate`, { method: 'POST', body: { part: el.dataset.part, engine: el.dataset.engine, value: -1, reason } });
    noteTaskRated(el.dataset.id, r.ratings); // Tasks shows what was wrong
    redrawRateRow(el, r.ratings);
    toast(reason ? `Noted: ${RATE_REASONS[reason]}` : 'Reason taken back');
  },
  /** Good or Not good on a chat reply; pressing the one already chosen clears it. Not good then asks why (optional). */
  async 'rate-reply'(el) {
    const th = S.chat.thread;
    if (!th) return;
    const turn = Number(el.dataset.turn);
    const value = el.getAttribute('aria-pressed') === 'true' ? 0 : Number(el.dataset.value);
    const r = await api(`/api/assistant/threads/${th.id}/rate`, { method: 'POST', body: { turn, value } });
    if (S.chat.thread?.id !== th.id) return;
    S.chat.thread.ratings = r.ratings;
    S.chat.why = value === -1 ? turn : null;
    S.statsAt = 0;
    renderMsgs();
    $(`#msgs [data-action="rate-reply"][data-turn="${turn}"][data-value="${el.dataset.value}"]`)?.focus();
    toast(value === 1 ? 'Thanks. Automatic takes your rating into account for this kind of request.' : value === -1 ? 'Noted. You can say why, if you like.' : 'Rating cleared');
  },
  async 'reply-reason'(el) {
    const th = S.chat.thread;
    if (!th) return;
    const turn = Number(el.dataset.turn);
    const reason = el.getAttribute('aria-pressed') === 'true' ? null : el.dataset.reason;
    const r = await api(`/api/assistant/threads/${th.id}/rate`, { method: 'POST', body: { turn, value: -1, reason } });
    if (S.chat.thread?.id !== th.id) return;
    S.chat.thread.ratings = r.ratings;
    S.statsAt = 0;
    renderMsgs();
    $(`#msgs [data-action="reply-reason"][data-turn="${turn}"][data-reason="${el.dataset.reason}"]`)?.focus();
    toast(reason ? `Noted: ${RATE_REASONS[reason]}` : 'Reason taken back');
  },
  /** Statistics: clear every rating, after a plain-words confirmation. */
  'ratings-clear-ask'() {
    S.confirmClearRatings = true;
    renderPage();
    $('[data-action="ratings-clear"]')?.focus();
  },
  'ratings-clear-cancel'() {
    S.confirmClearRatings = false;
    renderPage();
    $('[data-action="ratings-clear-ask"]')?.focus();
  },
  async 'ratings-clear'(el) {
    el.disabled = true;
    try {
      const r = await api('/api/ratings', { method: 'DELETE' });
      toast(r.cleared ? `Cleared ${plural(r.cleared, 'rating')}. Automatic chooses without them now.` : 'There were no ratings to clear');
    } finally {
      S.confirmClearRatings = false;
      S.allRatings = null;
      S.toolRatings = null;
      S.statsAt = 0;
      if (S.chat.thread) S.chat.thread.ratings = {};
      renderPage();
      $('#ratings-title')?.focus(); // the buttons are gone; focus stays on the card
    }
  },
  'open-conversation': (el) => openConversation(el.dataset.id),
  async 'ratings-all'() {
    await loadAllRatings();
    renderPage();
    $('#all-ratings-title')?.focus();
  },
  async 'ratings-more'(el) {
    el.disabled = true;
    const at = S.allRatings?.rows.length ?? 0;
    await loadAllRatings(true);
    renderPage();
    [...document.querySelectorAll('[data-action="rating-remove"]')][at]?.focus();
  },
  'ratings-all-close'() {
    S.allRatings = null;
    renderPage();
    $('[data-action="ratings-all"]')?.focus();
  },
  /** Takes back one rating, from the full list on Statistics. Focus moves to the next one. */
  async 'rating-remove'(el) {
    const buttons = [...document.querySelectorAll('[data-action="rating-remove"]')];
    const at = buttons.indexOf(el);
    el.disabled = true;
    let r;
    try {
      r = await api(`/api/ratings/${el.dataset.id}`, { method: 'DELETE' });
      toast('Rating removed. Undo puts it back.');
    } catch (err) {
      el.disabled = false;
      return toast(err.message, true);
    }
    const row = S.allRatings?.rows.find((x) => String(x.id) === el.dataset.id);
    if (row) {
      row.removed = true;
      row.undo = r.undo ?? null;
      S.allRatings.total = Math.max(0, S.allRatings.total - 1);
    }
    S.statsAt = 0;
    S.toolRatings = null;
    // A conversation that's open shows the rating gone too.
    if (el.dataset.thread && String(S.chat.thread?.id) === el.dataset.thread) S.chat.thread.ratings = (await api(`/api/assistant/threads/${el.dataset.thread}`)).ratings ?? {};
    renderPage();
    const left = [...document.querySelectorAll('[data-action="rating-remove"]')];
    ($(`[data-action="rating-undo"][data-id="${el.dataset.id}"]`) ?? left[Math.min(at, left.length - 1)] ?? $('#all-ratings-title'))?.focus();
  },
  /** Puts back a rating just removed, where it was in the list. */
  async 'rating-undo'(el) {
    el.disabled = true;
    const rows = S.allRatings?.rows ?? [];
    const i = rows.findIndex((x) => String(x.id) === el.dataset.id);
    let r;
    try {
      r = await api('/api/ratings/undo', { method: 'POST', body: { token: el.dataset.token } });
    } catch (err) {
      if (i >= 0) rows[i].undo = null;
      renderPage();
      $('#all-ratings-title')?.focus();
      return toast(err.message, true);
    }
    if (i >= 0 && r.rating) {
      rows[i] = r.rating;
      S.allRatings.total += 1;
    }
    S.statsAt = 0;
    S.toolRatings = null;
    const th = r.rating?.thread_id;
    if (th && String(S.chat.thread?.id) === String(th)) S.chat.thread.ratings = (await api(`/api/assistant/threads/${th}`)).ratings ?? {};
    renderPage();
    ($(`[data-action="rating-remove"][data-id="${r.rating?.id}"]`) ?? $('#all-ratings-title'))?.focus();
    toast('Rating put back');
  },
  /** Downloads the ratings the list shows (all of them, or the filtered ones) as a CSV file. */
  async 'ratings-csv'(el) {
    // From Settings it's always every rating; on Statistics, the ones the list shows.
    const f = el.dataset.all ? {} : S.allRatings?.filter ?? {};
    const q = new URLSearchParams();
    for (const k of ['engine', 'value', 'kind']) if (f[k]) q.set(k, f[k]);
    el.disabled = true;
    try {
      const res = await fetch(`/api/ratings/export?${q}`, { headers: { 'x-acc-request': '1' } });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Couldn’t make the file. Try again.');
      const name = /filename="([\w.-]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'meridian-ratings.csv';
      saveFile(name, await res.blob());
      toast('Saved your ratings as a CSV file');
    } catch (err) {
      toast(err.message, true);
    } finally {
      el.disabled = false;
    }
  },
  /** Filters the full list to Good or Not good. */
  async 'ratings-filter-value'(el) {
    if (!S.allRatings) return;
    S.allRatings.filter = { ...S.allRatings.filter, value: el.dataset.value || null };
    await loadAllRatings();
    renderPage();
    $(`[data-action="ratings-filter-value"][data-value="${el.dataset.value}"]`)?.focus();
  },
  /** Settings "On this page": scrolls to the section and moves focus there, so the keyboard follows. */
  'jump-to'(el) {
    jumpToSetting(el.dataset.to);
  },
  /** Task panel: saves the whole task as a Markdown report. */
  async 'task-report'(el) {
    const t = S.data.tasks.find((x) => String(x.id) === el.dataset.id);
    if (!t) return;
    el.disabled = true;
    try {
      const detail = await api(`/api/tasks/${t.id}`);
      const slug = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'task';
      saveFile(`${slug}-report.md`, taskReport(t, detail), 'text/markdown');
    } catch (err) {
      toast(err.message, true);
    } finally {
      el.disabled = false;
    }
  },
  /** Task panel: pins or unpins the task. */
  async 'tag-remove'(el) {
    const t = S.data.tasks.find((x) => String(x.id) === el.dataset.id);
    if (!t) return;
    const r = await api(`/api/tasks/${t.id}/tags`, { method: 'PUT', body: { tags: (t.tags ?? []).filter((g) => g !== el.dataset.tag) } });
    t.tags = r.tags;
    S.tasksStale = true;
    await openTask(t.id, { refresh: true });
    ($('#modal-root .tag-x') ?? $('#modal-root .tag-add input'))?.focus();
  },
  async 'task-remind'(el) {
    const t = S.data.tasks.find((x) => String(x.id) === el.dataset.id);
    if (!t) return;
    const at = el.dataset.when === 'none' ? null : remindTime(el.dataset.when);
    const r = await api(`/api/tasks/${t.id}/remind`, { method: 'PUT', body: { at: at ? at.toISOString() : null } });
    t.remind_at = r.remind_at;
    S.tasksStale = true;
    await openTask(t.id, { refresh: true });
    toast(r.remind_at ? `Reminder set for ${when(r.remind_at)}. It comes as an alert${S.data.desktop_app ? ' and a Windows notification' : ''}.` : 'Reminder removed');
    $('#modal-root #remind-pick, #modal-root [data-action="task-remind"]')?.focus();
  },
  async 'task-pin'(el) {
    const t = S.data.tasks.find((x) => String(x.id) === el.dataset.id);
    if (!t) return;
    el.disabled = true;
    try {
      const r = await api(`/api/tasks/${t.id}/pin`, { method: 'PUT', body: { pinned: !t.pinned } });
      t.pinned = r.pinned;
      S.tasksStale = true;
      await openTask(t.id, { refresh: true });
      $('#modal-root [data-action="task-pin"]')?.focus();
      toast(r.pinned ? 'Pinned. It’s listed first on Tasks and kept by the clean-up.' : 'Unpinned');
    } catch (err) {
      el.disabled = false;
      toast(err.message, true);
    }
  },
  /** Task panel: saves your note (empty removes it). */
  async 'save-note'(el) {
    const box = $('#task-note');
    const t = S.data.tasks.find((x) => String(x.id) === el.dataset.id);
    if (!box || !t) return;
    el.disabled = true;
    try {
      const r = await api(`/api/tasks/${t.id}/note`, { method: 'PUT', body: { note: box.value } });
      t.note = r.note;
      S.noteDraft = null;
      S.tasksStale = true;
      const state = $('#note-state');
      if (state) state.textContent = r.note ? 'Saved' : 'Note removed';
    } catch (err) {
      toast(err.message, true);
    } finally {
      el.disabled = false;
    }
  },
  /** Task panel: opens the next finished task waiting for a rating, with focus on its Good button. */
  async 'next-to-rate'(el) {
    const n = nextToRate(el.dataset.from);
    if (!n) return toast('Nothing else is waiting for your rating');
    await openTask(n.id);
    // The result and its rating row arrive once the task's details load.
    for (let i = 0; i < 40 && !$('#modal-root .rate-btn'); i++) await new Promise((r) => setTimeout(r, 100));
    $('#modal-root .rate-btn')?.focus();
  },
  'open-torate'() {
    openToRate();
  },
  /** Statistics and Overview stop asking about recent work; Settings → Smart routing turns it back on. */
  async 'ratings-ask-off'(el) {
    el.disabled = true;
    try {
      await api('/api/settings', { method: 'PUT', body: { ratings_ask: false } });
    } catch (err) {
      el.disabled = false;
      return toast(err.message, true);
    }
    if (S.stats?.ratings) S.stats.ratings.waiting = [];
    if (S.data?.settings) S.data.settings.ratings_ask = false;
    renderPage();
    ($('#ratings-title') ?? $('#content'))?.focus();
    toast('Meridian won’t ask about recent work again. Turn it back on in Settings → Smart routing.');
  },
  /** An AI team that stopped partway: a new attempt that keeps the steps it finished and starts where it stopped. */
  async 'task-resume'(el) {
    el.disabled = true;
    const r = await api(`/api/tasks/${el.dataset.id}/retry`, { method: 'POST', body: { resume: true } });
    toast(r.kept?.length ? `Picking up where it stopped, keeping ${r.kept.join(' and ')}` : 'Started again from the beginning');
    closeModal();
    await load({ force: true });
    if (r.task_id) openTask(r.task_id);
  },
  'task-delete'(el) {
    S.confirmTaskDelete = Number(el.dataset.id);
    openTask(el.dataset.id, { refresh: true });
    $('#modal-root .del-confirm .btn.danger')?.focus();
  },
  'cancel-task-delete'() {
    const id = S.confirmTaskDelete;
    S.confirmTaskDelete = null;
    if (id) openTask(id, { refresh: true });
  },
  async 'confirm-task-delete'(el) {
    el.disabled = true;
    await api(`/api/tasks/${el.dataset.id}`, { method: 'DELETE' });
    S.confirmTaskDelete = null;
    closeModal();
    toast('Task deleted');
    await load({ force: true });
  },
  async 'open-task-folder'(el) {
    await api(`/api/tasks/${el.dataset.id}/open-folder`, { method: 'POST' });
  },
  // Put back a task's changes: all of them after a confirmation in the panel, or one file from its row.
  'put-back'(el) {
    S.confirmPutBack = Number(el.dataset.id);
    S.putBackReport = null;
    openTask(el.dataset.id, { refresh: true });
  },
  'cancel-put-back'() {
    const id = S.confirmPutBack;
    S.confirmPutBack = null;
    if (id) openTask(id, { refresh: true });
  },
  async 'confirm-put-back'(el) {
    el.disabled = true;
    const id = Number(el.dataset.id);
    S.confirmPutBack = null;
    try {
      await putBackDone(id, await api(`/api/tasks/${id}/put-back`, { method: 'POST', body: {} }));
    } catch (err) {
      openTask(id, { refresh: true });
      throw err;
    }
  },
  'put-back-file'(el) {
    const f = S.openChanges?.[Number(el.dataset.i)];
    if (!f) return;
    const q = f.change === 'added' ? `Delete ${f.path}, which the task added?` : f.change === 'deleted' ? `Bring back ${f.path}, which the task deleted?` : `Put back ${f.path} as it was before the task?`;
    el.closest('.chg-tools').innerHTML = `<span class="small grow">${esc(q)}</span>
      <button class="btn small primary" data-action="confirm-put-back-file" data-i="${el.dataset.i}">${f.change === 'added' ? 'Delete' : 'Put back'}</button><button class="btn small ghost" data-action="cancel-put-back-file" data-i="${el.dataset.i}">Cancel</button>`;
    el.closest('.chg-tools')?.querySelector('.btn.primary')?.focus();
  },
  'cancel-put-back-file'(el) {
    const i = Number(el.dataset.i);
    el.closest('.chg-tools').outerHTML = fileTools(S.openChanges[i], i);
  },
  async 'confirm-put-back-file'(el) {
    const f = S.openChanges?.[Number(el.dataset.i)];
    const id = S.openTask?.id;
    if (!f || !id) return;
    el.disabled = true;
    await putBackDone(id, await api(`/api/tasks/${id}/put-back`, { method: 'POST', body: { paths: [f.path] } }));
  },
  /** A recent folder under a folder box: fills it in. */
  'use-folder'(el) {
    const input = document.getElementById(el.dataset.target);
    if (!input) return;
    input.value = el.dataset.folder;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  },
  async 'pause-automations'(el) {
    const pause = !S.data.automations_paused;
    el.disabled = true;
    await api('/api/settings', { method: 'PUT', body: { automations_paused: pause } });
    toast(pause ? 'Automations paused. Nothing runs on a schedule until you resume them.' : 'Automations resumed. Each runs at its next time from now.');
    await load({ force: true });
  },
  'rename-chat'() {
    const th = S.chat.thread;
    if (!th) return;
    openPanel('Rename conversation', `<form class="form" data-form="rename-thread" data-id="${th.id}">
      <div class="field"><label for="rn-title">Name</label><input class="input" id="rn-title" name="title" maxlength="80" required value="${esc(th.title)}" autocomplete="off"></div>
      <div class="form-actions"><button class="btn primary" type="submit">Save name</button><button class="btn ghost" type="button" data-action="close">Cancel</button></div>
      <div class="error-text" data-error></div></form>`, { center: true });
    $('#rn-title')?.select();
  },
  'save-chat'() {
    const th = S.chat.thread;
    if (!th?.items?.length) return;
    const slug = th.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'conversation';
    saveFile(`${slug}.md`, chatMarkdown(th), 'text/markdown');
  },
  async logout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    S.user = null;
    S.data = null;
    // Which projects were open names your folders: the next person to sign in here starts fresh.
    writeStore('acc-proj-open', null);
    writeStore('acc-prompts', null); // and what you typed in the command bar
    S.prompts = null;
    S.projectOpen = null;
    S.projects = null;
    await showAuth();
  },
  async 'refresh-summary'(el) {
    const label = el.textContent;
    el.disabled = true;
    el.textContent = 'Generating…';
    try {
      const r = await api('/api/summary/refresh', { method: 'POST' });
      await load({ force: true });
      toast(r.error ? r.error : 'Summary updated', Boolean(r.error));
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (el.isConnected) {
        el.disabled = false;
        el.textContent = label;
      }
    }
  },
  async 'remove-summary-key'() {
    await api('/api/settings', { method: 'PUT', body: { summary_key: null } });
    toast('Claude API key removed');
    await load({ force: true });
  },
  async 'read-notif'(el) {
    if (S.data.demo) return;
    await api(`/api/notifications/${el.dataset.id}/read`, { method: 'POST' });
    await load({ force: true });
  },
  'alert-filter'(el) {
    S.alertFilter = el.dataset.filter === 'unread' ? 'unread' : 'all';
    renderPage();
    $(`[data-action="alert-filter"][data-filter="${S.alertFilter}"]`)?.focus();
  },
  'clear-read-ask'() {
    S.clearAlerts = true;
    renderPage();
    $('[data-action="clear-read-cancel"]')?.focus();
  },
  'clear-read-cancel'() {
    S.clearAlerts = false;
    renderPage();
    $('[data-action="clear-read-ask"]')?.focus();
  },
  async 'clear-read-alerts'(el) {
    el.disabled = true;
    try {
      const r = await api('/api/notifications/read', { method: 'DELETE' });
      S.clearAlerts = false;
      toast(r.removed ? `Cleared ${plural(r.removed, 'read alert')}` : 'Nothing to clear');
      await load({ force: true });
      $('#content')?.focus();
    } catch (err) {
      el.disabled = false;
      toast(err.message, true);
    }
  },
  async 'read-all'() {
    await api('/api/notifications/read-all', { method: 'POST' });
    await load({ force: true });
  },
  async sync(el) {
    el.disabled = true;
    el.textContent = 'Syncing…';
    const r = await api(`/api/integrations/${el.dataset.id}/sync`, { method: 'POST' });
    toast(r.ok ? 'Sync finished' : r.error, !r.ok);
    await load({ force: true });
  },
  async 'toggle-tool'(el) {
    await api(`/api/integrations/${el.dataset.id}`, { method: 'PATCH', body: { enabled: el.dataset.enabled === '1' } });
    await load({ force: true });
  },
  'remove-tool'(el) {
    S.confirmRemove = Number(el.dataset.id);
    renderPage();
  },
  'cancel-remove'() {
    S.confirmRemove = null;
    renderPage();
  },
  async 'confirm-remove'(el) {
    await api(`/api/integrations/${el.dataset.id}`, { method: 'DELETE' });
    S.confirmRemove = null;
    S.local = null;
    toast('Tool removed');
    location.hash = '#tools';
    await load({ force: true });
  },
  async 'rotate-token'(el) {
    const { ingest_token } = await api(`/api/integrations/${el.dataset.id}/ingest-token`, { method: 'POST' });
    $('#ingest-section').innerHTML = `<label class="field-label">Report tasks from your scripts</label>${ingestHelp({ id: Number(el.dataset.id) }, ingest_token)}`;
    toast('New ingest token created. The old one no longer works.');
  },
  /** Statistics: copies Your week as Markdown (or saves it as a file if copying isn't allowed). */
  async 'copy-week'(el) {
    const w = S.stats?.week;
    if (!w) return;
    const text = weekMarkdown(w);
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied your week as Markdown');
    } catch {
      saveFile(`my-ai-week-${w.to}.md`, text, 'text/markdown');
      toast('Couldn’t copy, so it’s saved as a file instead');
    }
    el.focus();
  },
  async copy(el) {
    const target = document.getElementById(el.dataset.target);
    try {
      await navigator.clipboard.writeText(target.textContent);
      el.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(target);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      toast('Press Ctrl+C or ⌘C to copy the selected text.');
    }
  },
};

async function onClick(e) {
  const pal = e.target.closest('[data-pal]');
  if (pal) {
    if (pal.dataset.pal === 'pick') return runPalette(Number(pal.dataset.i));
    if (pal.dataset.pal === 'overlay' && e.target === pal) return closePalette();
  }
  if (e.button === 1) return;
  const el = e.target.closest('[data-action]');
  if (!el || !ACTIONS[el.dataset.action]) return;
  // Links that also close a dialog keep their navigation.
  if (el.tagName === 'A' && el.dataset.action !== 'close') e.preventDefault();
  try {
    await ACTIONS[el.dataset.action](el, e);
  } catch (err) {
    toast(err.message, true);
    if (el.isConnected && el.disabled) el.disabled = false;
  }
}

async function onChange(e) {
  const el = e.target;
  const act = el.dataset.actionChange;
  if (el.dataset.selectTask != null) return toggleSelected(Number(el.dataset.selectTask));
  if (el.dataset.remind && el.value) return ACTIONS['task-remind']({ dataset: { id: el.dataset.remind, when: el.value } });
  if (act === 'toggle-demo') return toggleDemo();
  if (act === 'cloud-stats') {
    el.disabled = true;
    try {
      const r = await api('/api/cloud-stats', { method: 'POST', body: { enabled: el.checked } });
      S.cloudSync = r;
      S.cloudSyncAt = Date.now();
      const s = r.stats ?? {};
      toast(!s.enabled
        ? r.removed === false ? 'Usage stats are off. Your runner couldn’t remove what it already shows; remove it on its Overview page.'
          : r.removed ? 'Usage stats are off, and your runner no longer shows this computer’s' : 'Usage stats are off'
        : s.state === 'ok' ? 'Your runner’s Overview page shows this computer’s usage stats' : s.last_error ?? 'Usage stats are on', Boolean(s.enabled && s.state && s.state !== 'ok'));
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
    redrawCloudSync();
    return;
  }
  if (act === 'ratings-filter-engine' || act === 'ratings-filter-kind') {
    if (!S.allRatings) return;
    S.allRatings.filter = { ...S.allRatings.filter, [act === 'ratings-filter-kind' ? 'kind' : 'engine']: el.value || null };
    try {
      await loadAllRatings();
    } catch (err) {
      return toast(err.message, true);
    }
    renderPage();
    $(`[data-action-change="${act}"]`)?.focus();
    return;
  }
  if (act === 'pick-thread') {
    if (el.value) openThread(el.value).catch((err) => toast(err.message, true));
    return;
  }
  if (act === 'pick-engine' || act === 'set-engine') {
    try {
      await useEngine(el.value);
    } catch (err) {
      toast(err.message, true);
    }
    renderPage();
    if (S.page !== 'assistant') renderDock();
    return;
  }
  if (act === 'backup-file') {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    try {
      const b = JSON.parse(await file.text());
      if (b?.format !== 'ai-command-center-backup') throw new Error('That file isn’t a Meridian backup.');
      S.pendingRestore = b;
      $('#restore-confirm').innerHTML = `<div class="callout warn restore-box">
        <b>Restore the backup from ${esc(String(b.exported_at ?? '').slice(0, 10) || 'an unknown date')}?</b>
        It has ${plural(b.integrations?.length ?? 0, 'tool')}, ${plural(b.tasks?.length ?? 0, 'task')} and ${plural(b.assistant_threads?.length ?? 0, 'conversation')}.
        They replace everything in the app now. Your account and Claude API key stay as they are; other tools’ keys need adding again. Automations come back switched off, so you can look them over and turn on the ones you want.
        <div class="field"><label for="restore-password">Your password</label><input class="input" id="restore-password" type="password" autocomplete="current-password"></div>
        <div class="form-actions"><button class="btn danger" data-action="confirm-restore">Replace with the backup</button><button class="btn ghost" data-action="cancel-restore">Cancel</button></div></div>`;
    } catch (err) {
      toast(err instanceof SyntaxError ? 'That file isn’t valid JSON.' : err.message, true);
    }
    return;
  }
  if (el.dataset.privacy) {
    const k = el.dataset.privacy;
    const value = k === 'retention_days' ? Number(el.value) : el.checked;
    if (k === 'retention_days' && value && !(await confirmRetention(value))) {
      el.value = String(S.privacyInfo?.settings?.retention_days ?? 0);
      return;
    }
    try {
      await api('/api/settings', { method: 'PUT', body: { privacy: { [k]: value } } });
      toast(k === 'retention_days' ? (value ? `Finished work older than ${value === 365 ? 'a year' : `${value} days`} is now deleted daily` : 'Finished work is kept until you delete it')
        : k === 'read_sessions' ? (value ? 'Sessions from AI apps are listed again after the next sync' : 'Sessions from AI apps are no longer listed')
          : value ? 'Sessions are named after their first message from the next sync' : 'Sessions no longer show what you typed');
      S.privacyInfo = null;
      await load({ force: true });
    } catch (err) {
      if (k !== 'retention_days') el.checked = !el.checked;
      toast(err.message, true);
    }
    return;
  }
  if (el.dataset.autoToggle) {
    try {
      const a = await api(`/api/automations/${el.dataset.autoToggle}`, { method: 'PATCH', body: { enabled: el.checked } });
      toast(a.enabled ? `On. Next run ${when(a.next_run_at)}` : 'Paused');
      await load({ force: true });
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
    return;
  }
  if ('autoEvery' in el.dataset) {
    $('#au-day-field').hidden = el.value !== 'week';
    $('#au-date-field').hidden = el.value !== 'once';
    $('#au-at-field').hidden = el.value === 'manual';
    $('#au-at-label').textContent = el.value === 'hour' ? 'Minutes past the hour' : 'At';
    return;
  }
  if ('desktopQuiet' in el.dataset) {
    try {
      await api('/api/settings', { method: 'PUT', body: { desktop: { quiet: el.value } } });
      toast(el.value === 'off' ? 'Quiet hours turned off' : `No Windows notifications from ${el.selectedOptions[0].textContent}`);
      await load({ force: true });
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  if ('desktopShortcut' in el.dataset) {
    try {
      await api('/api/settings', { method: 'PUT', body: { desktop: { shortcut: el.value } } });
      await load({ force: true });
      const sc = S.data.shortcut;
      const busy = el.value !== 'off' && sc && !sc.registered;
      toast(el.value === 'off' ? 'Shortcut turned off' : busy ? `Another program is using ${el.value}. Choose other keys.` : `Press ${el.value} in any program to bring Meridian forward`, busy);
    } catch (err) {
      toast(err.message, true);
    }
    if (S.page === 'settings') renderPage();
    return;
  }
  if ('autoMode' in el.dataset) {
    $('#au-folder-field').hidden = el.value === 'compare';
    return;
  }
  if ('summaryMode' in el.dataset) {
    try {
      await api('/api/settings', { method: 'PUT', body: { summary_mode: el.checked ? 'ai' : 'rules' } });
      toast(el.checked ? 'The summary is written by AI' : 'The summary is built from rules, without AI');
      await load({ force: true });
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
    return;
  }
  if (el.dataset.desktop) {
    try {
      await api('/api/settings', { method: 'PUT', body: { desktop: { [el.dataset.desktop]: el.checked } } });
      toast('Setting saved');
      await load({ force: true });
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
    return;
  }
  if (el.dataset.routePref) {
    try {
      await api('/api/settings', { method: 'PUT', body: { route_prefs: { [el.dataset.routePref]: el.value } } });
      toast(el.value === 'auto' ? 'Automatic picks the AI for this kind of task' : `${el.selectedOptions[0].textContent.split(' · ')[0]} is now your choice for this kind of task`);
      await load({ force: true });
    } catch (err) {
      toast(err.message, true);
      renderPage();
    }
    return;
  }
  if (el.dataset.teamRole) {
    try {
      await api('/api/settings', { method: 'PUT', body: { team_roles: { [el.dataset.teamRole]: el.value } } });
      toast('Team role saved');
      await load({ force: true });
      renderPage();
    } catch (err) {
      toast(err.message, true);
      renderPage();
    }
    return;
  }
  if (el.dataset.setting) {
    try {
      await api('/api/settings', { method: 'PUT', body: { [el.dataset.setting]: el.checked } });
      if (el.dataset.setting === 'ratings_steer' || el.dataset.setting === 'ratings_ask') S.statsAt = 0;
      toast('Setting saved');
      await load({ force: true });
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
    return;
  }
  if (el.dataset.notify) {
    try {
      await api('/api/settings', { method: 'PUT', body: { notify: { [el.dataset.notify]: el.checked } } });
      toast('Alert setting saved');
    } catch (err) {
      el.checked = !el.checked;
      toast(err.message, true);
    }
  }
}

// ── Boot ─────────────────────────────────────────────────────────────────
let wired = false;
async function boot() {
  syncTitleBar();
  if (!wired) {
    wired = true;
    window.addEventListener('hashchange', () => {
      Object.assign(S, routeFromHash());
      S.confirmRemove = null;
      S.confirmAuto = null;
      S.eraseOpen = false;
      S.secForm = null;
      S.secSetup = null;
      S.secCodes = null;
      // A "Clear read alerts?" question doesn't wait on Alerts for your next visit (the palette's one goes straight there).
      if (S.page !== 'notifications') S.clearAlerts = false;
      if (S.pal) closePalette({ restore: false });
      closeModal();
      updateChrome();
      renderPage();
      $('#content')?.scrollTo(0, 0);
    });
    document.addEventListener('click', onClick);
    // The tab strip has no scrollbar; the mouse wheel scrolls it sideways, like an editor's tabs.
    document.addEventListener('wheel', (e) => {
      const tabs = e.target.closest?.('.wb-tabs');
      if (!tabs || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      tabs.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    document.addEventListener('auxclick', (e) => {
      const tab = e.button === 1 && e.target.closest('.wb-tab');
      if (!tab) return;
      e.preventDefault();
      closeTab(tab.querySelector('[data-action="close-tab"]').dataset.key);
    });
    document.addEventListener('submit', onSubmit);
    document.addEventListener('change', onChange);
    // An open Snooze menu closes when you click elsewhere or press Escape.
    const closeSnooze = (keep) => document.querySelectorAll('details.snooze[open]').forEach((x) => x !== keep && x.removeAttribute('open'));
    document.addEventListener('click', (e) => closeSnooze(e.target.closest?.('details.snooze')), true);
    document.addEventListener('keydown', (e) => {
      const open = e.key === 'Escape' && document.querySelector('details.snooze[open]');
      if (!open) return;
      e.stopPropagation();
      open.removeAttribute('open');
      open.querySelector('summary')?.focus();
    }, true);
    // How long a working step has been at it, in an open task panel, kept current between refreshes.
    setInterval(() => {
      for (const el of document.querySelectorAll('[data-since]')) {
        const ms = Date.now() - Date.parse(el.dataset.since);
        if (Number.isFinite(ms)) el.textContent = dur(ms);
      }
    }, 5_000);
    // A changed file's diff is drawn when its row is opened (toggle doesn't bubble, so this listens while capturing).
    document.addEventListener('toggle', (e) => {
      const box = e.target;
      if (!box.matches?.('details.chg') || !box.open) return;
      const body = box.querySelector('.chg-body');
      const f = S.openChanges?.[Number(box.dataset.chg)];
      if (body && f && !body.childElementCount) body.innerHTML = fileTools(f, Number(box.dataset.chg)) + diffHtml(f);
    }, true);
    document.addEventListener('input', (e) => {
      if (e.target.closest?.('form[data-form="setup"], form[data-form="change-password"]') && ['f-pass', 'f-user', 'cp-next'].includes(e.target.id)) updatePasswordRules(e.target.form);
      if (e.target.id === 'pal-q' && S.pal) {
        S.pal.q = e.target.value;
        S.pal.active = 0;
        renderPalette();
        return searchInside();
      }
      if (e.target.id === 'chat-input') autosize(e.target);
      else if (e.target.id === 'tt-folder') refreshLineup();
      else if (e.target.id === 'tt-check') e.target.dataset.typed = '1';
      else if (e.target.dataset?.route) previewRoute(e.target);
      else if (e.target.id === 'task-search') {
        S.taskQuery = e.target.value;
        const { groups, labels } = taskGroups(S.data);
        $('#task-list').innerHTML = taskListHtml(groups, labels);
      } else if (e.target.id === 'project-search') {
        S.projectQuery = e.target.value;
        $('#project-list').innerHTML = projectListHtml();
      } else if (e.target.id === 'task-note') {
        // Kept while the panel redraws; "Not saved yet" until you save.
        S.noteDraft = { id: Number(e.target.dataset.id), text: e.target.value };
        const state = $('#note-state');
        if (state) state.textContent = 'Not saved yet';
      }
    });
    document.addEventListener('keyup', (e) => {
      const caps = $('#caps');
      if (caps && e.getModifierState) caps.hidden = !e.getModifierState('CapsLock');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && $('#modal-root .panel')) {
        const items = [...$('#modal-root .panel').querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null);
        if (items.length) {
          const first = items[0];
          const last = items[items.length - 1];
          const inside = $('#modal-root .panel').contains(document.activeElement);
          if (e.shiftKey && (document.activeElement === first || !inside)) {
            e.preventDefault();
            last.focus();
            return;
          }
          if (!e.shiftKey && (document.activeElement === last || !inside)) {
            e.preventDefault();
            first.focus();
            return;
          }
        }
      }
      if (e.target.id === 'chat-input' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        e.target.form.requestSubmit();
        return;
      }
      if (e.target.id === 'task-note' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        $('#modal-root [data-action="save-note"]')?.click();
        return;
      }
      if (e.target.id === 'fu-text' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.target.form.requestSubmit();
        return;
      }
      if (S.pal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          return closePalette();
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const n = S.pal.results?.length ?? 0;
          if (n) S.pal.active = (S.pal.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
          return renderPalette();
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          return runPalette(S.pal.active);
        }
        if (e.key === 'Tab') e.preventDefault();
      }
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (S.user && S.data && mod && !e.altKey && (k === 'p' || k === 'k')) {
        e.preventDefault();
        return S.pal ? closePalette() : openPalette(e.shiftKey && k === 'p' ? '>' : '');
      }
      if (S.user && S.data && mod && !e.altKey && !e.shiftKey && k === 'l') {
        e.preventDefault();
        return toggleDock();
      }
      if (e.key === 'Escape') closeModal();
      // Ctrl+Tab / Ctrl+Shift+Tab: the next or previous open tab, like an editor.
      if (e.key === 'Tab' && e.ctrlKey && !e.altKey && !e.metaKey && S.user && S.tabs.length > 1) {
        e.preventDefault();
        const i = S.tabs.indexOf(tabKey());
        const next = S.tabs[(i + (e.shiftKey ? -1 : 1) + S.tabs.length) % S.tabs.length];
        if (next) {
          closeModal();
          location.hash = `#${next}`;
        }
        return;
      }
      // Up and Down in the command bar: what you asked before.
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !mod && !e.altKey && !e.shiftKey && e.target.classList?.contains('command-input')) {
        if (stepPrompt(e.target, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
        return;
      }
      // Left and Right move between the buttons of a filter row (Tasks, Alerts, Statistics, Settings links); Enter or
      // Space picks one, as before.
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mod && !e.altKey && !e.shiftKey && e.target.dataset?.action
        && e.target.matches?.('.seg-btn, .jump-links .chip, [data-action="task-filter"]')) {
        const row = [...e.target.parentElement.querySelectorAll(`[data-action="${CSS.escape(e.target.dataset.action)}"]`)].filter((b) => !b.disabled);
        const i = row.indexOf(e.target);
        const to = row[i + (e.key === 'ArrowRight' ? 1 : -1)];
        if (to) {
          e.preventDefault();
          to.focus();
        }
        return;
      }
      // Ctrl+W closes this tab (not the last one); Ctrl+Shift+T opens the last closed one again.
      if (S.user && S.data && mod && !e.altKey && k === 'w') {
        e.preventDefault();
        if (!e.shiftKey && S.tabs.length > 1) closeTab(tabKey());
        return;
      }
      if (S.user && S.data && mod && e.shiftKey && !e.altKey && k === 't') {
        e.preventDefault();
        return reopenTab();
      }
      // Alt+1 to Alt+9: that tab.
      if (S.user && S.data && e.altKey && !mod && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        const to = S.tabs[Number(e.key) - 1];
        if (to) {
          e.preventDefault();
          closeModal();
          location.hash = `#${to}`;
        }
        return;
      }
      // / outside a text box jumps to the command bar on the overview.
      const typingNow = /INPUT|SELECT|TEXTAREA/.test(e.target.tagName ?? '') || e.target.isContentEditable;
      // ? outside a text box lists the shortcuts.
      if (e.key === '?' && !typingNow && !mod && !e.altKey && S.user && S.data && !S.pal) {
        e.preventDefault();
        return openShortcuts();
      }
      if (e.key === '/' && !typingNow && !e.ctrlKey && !e.metaKey) {
        if (!S.user || !S.data) return;
        e.preventDefault();
        closeModal();
        // On a page with its own search box (Tasks, Projects), it goes there instead.
        const own = { tasks: '#task-search', projects: '#project-search' }[S.page];
        if (own && $(own)) return $(own).focus();
        const focusBar = () => $('.command-input')?.focus();
        if (S.page === 'dashboard') focusBar();
        else {
          location.hash = '#dashboard';
          setTimeout(focusBar, 60);
        }
      }
    });
    document.addEventListener('visibilitychange', () => !document.hidden && S.user && load());
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      syncTitleBar();
      if (S.data) renderPage();
    });
  }
  let st;
  try {
    st = await api('/api/auth/status');
  } catch (err) {
    $('#root').innerHTML = `<div class="auth"><div class="auth-card"><div class="callout err">Can’t reach the server: ${esc(err.message)}</div></div></div>`;
    return;
  }
  if (!st.user) return showAuth();
  S.user = st.user;
  writeStore(LAST_USER, st.user.username ?? null); // the next sign-in only asks for the password
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);
  renderShell();
  updateChrome();
  renderPage();
  await load({ force: true });
  schedulePoll();
}

boot();
