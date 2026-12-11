/**
 * Starts the downloaded installer and resolves only once Windows has actually started it. The app quits right after
 * an update starts, so a launch that failed (the file was blocked by antivirus or SmartScreen, removed, or the
 * process could not be created) must keep the app open and say so, instead of closing with nothing to replace it.
 * Pure apart from the spawn function it is given, so tests can drive it with a stand-in.
 */

/** The arguments the in-app updater gives the installer: silent, as an update, and open RunFex when it's done. */
export const UPDATE_ARGS = Object.freeze(['/S', '--updated', '--force-run']);

/**
 * Resolves with the installer's process id once it has started; rejects if it cannot start, exits with an error
 * before it is confirmed, or nothing is heard within `timeoutMs`.
 */
export function startInstaller(file, { spawnImpl, args = UPDATE_ARGS, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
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
    child.once('exit', (code) => {
      if (code) done(reject, new Error(`The installer stopped before it began (exit code ${code}). Try again.`));
    });
    child.once('spawn', () => {
      if (!child.pid) {
        done(reject, new Error('The installer could not start. Try again.'));
        return;
      }
      child.unref?.();
      done(resolve, child.pid);
    });
  });
}
