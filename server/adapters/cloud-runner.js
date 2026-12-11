/**
 * RunFex Cloud Runner: your own app in Google AI Studio that runs Gemini jobs on its server, so they keep going
 * while this computer is off. The runner offers a read-only feed of your jobs and daily tokens; RunFex reads it with
 * an access key you create in the runner's desktop connection panel, and lists the jobs on Tasks with the rest of your
 * work. RunFex sends the runner nothing but that key.
 *
 * Feed: GET <feed URL> with "Authorization: Bearer mcr_…" →
 *   { app: { name, version }, tasks: [{ id, name, status, progress, started_at, finished_at, error, result, model }],
 *     usage: [{ day, model, input_tokens, output_tokens, requests }] }
 */
import { AdapterError, nowIso } from '../util.js';

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The connection you paste in: the feed URL and the access key, with a space between them (either order). The key
 * always goes in a header, never in the URL, so anything after "?" or "#" in a pasted URL is dropped.
 */
export function parseConnection(secret) {
  const parts = String(secret ?? '').trim().split(/\s+/);
  const key = parts.find((p) => /^mcr_[A-Za-z0-9_-]{20,200}$/.test(p));
  const raw = parts.find((p) => /^https?:\/\//i.test(p));
  if (!raw || !key) throw new AdapterError('Paste the feed URL and the access key from the runner’s desktop connection panel, with a space between them.');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new AdapterError('The feed URL isn’t a valid web address.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) throw new AdapterError('The feed URL must start with https://.');
  if (url.username || url.password) throw new AdapterError('The feed URL can’t contain a user name or password.');
  url.search = '';
  url.hash = '';
  return { url: url.toString(), key };
}

/** Reads the feed. Errors say what to do in plain words; the key never appears in them. */
export async function readFeed(secret, { fetchImpl = fetch } = {}) {
  const { url, key } = parseConnection(secret);
  const host = new URL(url).host;
  let res;
  try {
    // No redirects: the key is only ever sent to the address you gave.
    res = await fetchImpl(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new AdapterError(`Couldn’t reach the runner at ${host}. Check that it’s published and the feed URL is right.`);
  }
  if (res.status === 401 || res.status === 403) throw new AdapterError('The runner refused the access key. Sign in to it again in Settings → Cloud sync, or create a new key in its desktop connection panel and paste it here.');
  if (res.status === 404) throw new AdapterError(`The runner at ${host} has no feed at that address. Copy the feed URL again from its desktop connection panel.`);
  if (res.status === 429) throw new AdapterError('The runner is limiting requests right now. RunFex tries again at the next sync.');
  if (!res.ok) throw new AdapterError(`The runner returned an error (${res.status}). RunFex tries again at the next sync.`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new AdapterError('The runner’s feed is too large to read.');
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new AdapterError('The runner’s feed is too large to read.');
  let feed;
  try {
    feed = JSON.parse(text);
  } catch {
    throw new AdapterError('That address didn’t reply with the runner’s feed. Copy the feed URL again from its desktop connection panel.');
  }
  if (!feed || typeof feed !== 'object' || !Array.isArray(feed.tasks) || !Array.isArray(feed.usage)) {
    throw new AdapterError('That address didn’t reply with the runner’s feed. Copy the feed URL again from its desktop connection panel.');
  }
  return feed;
}

/** Daily tokens per model, from `since` on. A row the runner reports malformed is left out, not guessed. */
export function usageRows(feed, since) {
  const from = since ? new Date(since).toISOString().slice(0, 10) : '0000-00-00';
  const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : null);
  const rows = new Map();
  for (const u of feed.usage.slice(0, 2000)) {
    if (!u || typeof u !== 'object' || typeof u.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(u.day) || u.day < from) continue;
    const model = typeof u.model === 'string' ? u.model.slice(0, 120) : '';
    const k = `${u.day}|${model}`;
    if (rows.has(k)) continue; // a day and model is reported once; a repeat is ignored rather than added up
    rows.set(k, { day: u.day, model, input_tokens: count(u.input_tokens), output_tokens: count(u.output_tokens), requests: count(u.requests) });
  }
  return [...rows.values()];
}

export default {
  id: 'cloud-runner',
  name: 'Cloud Runner (AI Studio)',
  vendor: 'Google',
  kind: 'api',
  description: 'Your own app in Google AI Studio that runs Gemini jobs on its server, even while this computer is off. Its jobs show up on Tasks with their results.',
  credential: {
    label: 'Feed URL and access key',
    placeholder: 'https://…/api/meridian/feed mcr_…',
    help: 'In the runner, open the desktop connection tab and create an access key. Paste the feed URL, a space, then the key. Or skip the key: Settings → Cloud sync → Sign in with Google.',
  },
  capabilities: { usage: 'api', cost: 'none', limits: 'manual', tasks: 'api', control: 'none' },
  notes: [
    'Jobs you start in the runner are listed here with their status, result and errors, read from the runner every time RunFex syncs API tools (Settings → Budgets and syncing).',
    'Tokens are the counts Gemini reported for each job. Cost isn’t shown: the runner doesn’t report a price.',
    'RunFex only reads the feed. It sends the runner nothing but the access key, and can’t start, stop or change jobs there.',
    'Revoke the key in the runner to cut RunFex off at any time.',
  ],
  async test({ secret }) {
    const feed = await readFeed(secret);
    const name = typeof feed.app?.name === 'string' ? feed.app.name.slice(0, 80) : 'the runner';
    return { ok: true, detail: `Connected to ${name}: ${feed.tasks.length} job${feed.tasks.length === 1 ? '' : 's'} so far.` };
  },
  async sync({ secret, since }) {
    const feed = await readFeed(secret);
    return { rows: usageRows(feed, since), tasks: feed.tasks.slice(0, 200), dataRefreshedAt: nowIso() };
  },
};
