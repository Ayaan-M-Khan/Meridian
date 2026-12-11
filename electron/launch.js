/**
 * Wait briefly after spawning Setup so an immediate abort is reported while RunFex is still open.
 * The Windows updater's NSIS template gives the running app time to exit before it tries to stop it.
 */

export const UPDATE_ARGS = Object.freeze(['/S', '--updated', '--force-run']);
const SETUP_SETTLE_MS = 500;

/** Resolve with Setup's process ID after it starts and remains running through the handoff window. */
export function startInstaller(file, { spawnImpl, args = UPDATE_ARGS, timeoutMs = 15_000, settleMs = SETUP_SETTLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    let child;
    try {
      child = spawnImpl(file, [...args], { detached: true, stdio: 'ignore', windowsHide: true });
    } catch (err) {
      done(reject, new Error(`The installer could not start (${err.code ?? err.message}). Try again.`));
      return;
    }
    timer = setTimeout(() => done(reject, new Error('The installer did not start in time. Try again.')), timeoutMs);
    child.once('error', (err) => done(reject, new Error(`The installer could not start (${err.code ?? err.message}). Try again.`)));
    child.once('exit', (code, signal) => {
      const reason = code == null ? (signal ?? 'unknown reason') : `exit code ${code}`;
      done(reject, new Error(`The installer closed before it could take over (${reason}). Try again.`));
    });
    child.once('spawn', () => {
      if (settled) return;
      if (!child.pid) {
        done(reject, new Error('The installer could not start. Try again.'));
        return;
      }
      clearTimeout(timer);
      // Keep this window short enough for RunFex to quit before NSIS tries to close it.
      timer = setTimeout(() => {
        child.unref?.();
        done(resolve, child.pid);
      }, settleMs);
    });
  });
}
