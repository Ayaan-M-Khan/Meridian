import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRoutes, requireAuth, issueSetupCode, securityRoutes } from './auth.js';
import { apiRoutes } from './routes.js';
import { ingestHandler } from './ingest.js';
import { startScheduler } from './sync.js';
import { recoverRuns } from './runner.js';
import { bridgeHandler, setBridgeBase } from './engines.js';
import { runnerLinkCallback } from './cloud-link.js';
import { noteChange } from './cloud-sync.js';
import { HttpError } from './util.js';

/** Requests that change nothing a backup holds: signing in, cloud sync itself, and waiting on a sign-in. */
const NOT_A_CHANGE = /^\/(auth|cloud-sync|cloud-stats|cloud-runner|desktop)(\/|$)|\/(poll|cancel)$/;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Host names a server bound to this computer only answers to (any port). */
const LOOPBACK_HOSTS = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const isLoopback = (host) => /^(127\.0\.0\.1|localhost|::1)$/i.test(String(host));

function createApp({ loopbackOnly = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Bound to this computer only, requests must be addressed to it by name too. A web page that points its own
  // domain at 127.0.0.1 (DNS rebinding) sends its domain in Host, and is turned away before anything else runs.
  if (loopbackOnly) {
    app.use((req, res, next) => {
      if (LOOPBACK_HOSTS.test(req.get('host') ?? '')) return next();
      res.status(421).type('text/plain').send('This server only answers requests addressed to this computer.');
    });
  }
  if (process.env.ACC_TRUST_PROXY === '1') app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    // No camera, microphone, location or similar for this page, and no sharing a browsing context with other sites.
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    next();
  });

  app.use('/api/restore', express.json({ limit: '64mb' })); // backups can be large; everything else stays small
  app.use('/api', express.json({ limit: '256kb' }));

  // Browsers can't send a custom header cross-site without CORS preflight, which this server never grants.
  // Ingest and the MCP bridge authenticate with their own bearer tokens instead of the session cookie.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.path.startsWith('/ingest/') || req.path.startsWith('/bridge/')) return next();
    if (req.get('x-acc-request') !== '1') return next(new HttpError(403, 'Request blocked: missing app header.'));
    next();
  });

  authRoutes(app);
  // Desktop app only: recolor the window buttons to the theme the page shows (also before signing in).
  app.post('/api/desktop/titlebar', (req, res) => {
    const theme = req.body?.theme;
    if (theme !== 'dark' && theme !== 'light') throw new HttpError(400, 'Theme is dark or light.');
    if (typeof globalThis.accSetTitleBar === 'function') globalThis.accSetTitleBar(theme);
    res.json({ ok: true });
  });
  app.post('/api/ingest/:id', ingestHandler);
  app.post('/api/bridge/:run', bridgeHandler);
  // Your runner sends the browser back here after you allow Meridian (cloud-link.js); the one-time state is the check.
  app.get('/api/cloud-runner/link/callback', runnerLinkCallback);
  app.use('/api', requireAuth);
  // Something you changed here goes to the cloud a couple of minutes later, with cloud sync on (cloud-sync.js).
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !NOT_A_CHANGE.test(req.path)) {
      res.on('finish', () => {
        if (res.statusCode < 400) noteChange();
      });
    }
    next();
  });
  securityRoutes(app);
  apiRoutes(app);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use('/vendor/chart.js', express.static(path.join(root, 'node_modules/chart.js/dist'), { maxAge: '7d' }));
  // Fonts ship with the app, so opening it never contacts a font service (or tells one your IP address).
  app.use('/vendor/fonts/inter', express.static(path.join(root, 'node_modules/@fontsource-variable/inter/files'), { maxAge: '30d' }));
  app.use(express.static(path.join(root, 'public'), { index: 'index.html' }));

  app.use((err, req, res, _next) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) console.error('[acc]', err);
    const message =
      err.type === 'entity.parse.failed'
        ? 'The request body is not valid JSON.'
        : status >= 500
          ? 'Something went wrong on the server. Check its console for details.'
          : err.message;
    res.status(status).json({ error: message });
  });
  return app;
}

let schedulerStarted = false;

/** Starts the HTTP server. Resolves with the bound port and, on first run, the one-time setup code. */
export function startServer({ host = '127.0.0.1', port = 4317 } = {}) {
  return new Promise((resolve, reject) => {
    if (!isLoopback(host) && process.env.ACC_SECURE_COOKIE !== '1' && process.env.ACC_TRUST_PROXY !== '1') {
      console.warn(`[acc] Listening on ${host}, beyond this computer, over plain HTTP: anyone on the network can read the sign-in cookie. Put it behind HTTPS and set ACC_TRUST_PROXY=1 (or ACC_SECURE_COOKIE=1).`);
    }
    const server = createApp({ loopbackOnly: isLoopback(host) }).listen(port, host);
    server.once('error', reject);
    server.once('listening', () => {
      setBridgeBase(`http://127.0.0.1:${server.address().port}`);
      if (!schedulerStarted) {
        schedulerStarted = true;
        recoverRuns();
        startScheduler();
      }
      resolve({ port: server.address().port, setupCode: issueSetupCode(), close: () => server.close() });
    });
  });
}
