import { spawn } from 'node:child_process';

/** Wait for Windows to create the Setup process before allowing RunFex to quit. */
export async function launchUpdateInstaller(file, spawnImpl = spawn) {
  try {
    await new Promise((resolve, reject) => {
      const installer = spawnImpl(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
      installer.once('error', reject);
      installer.once('spawn', () => {
        installer.unref();
        resolve();
      });
    });
  } catch (err) {
    throw new Error('Windows could not start RunFex Setup. Try the update again or open the installer from the release page.', { cause: err });
  }
}
