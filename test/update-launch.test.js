import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { launchUpdateInstaller } from '../electron/install-update.js';

test('RunFex waits for Windows to confirm Setup started', async () => {
  const child = new EventEmitter();
  let detached = false;
  child.unref = () => { detached = true; };
  const launch = launchUpdateInstaller('RunFex-Setup.exe', (file, args, options) => {
    assert.equal(file, 'RunFex-Setup.exe');
    assert.deepEqual(args, ['/S', '--updated', '--force-run']);
    assert.deepEqual(options, { detached: true, stdio: 'ignore', windowsHide: true });
    return child;
  });
  assert.equal(detached, false);
  child.emit('spawn');
  await launch;
  assert.equal(detached, true);
});

test('a Setup launch failure returns a retryable error before RunFex can quit', async () => {
  const child = new EventEmitter();
  child.unref = () => assert.fail('An installer that failed to launch should not detach');
  const launch = launchUpdateInstaller('RunFex-Setup.exe', () => child);
  child.emit('error', new Error('Access denied'));
  await assert.rejects(launch, /could not start RunFex Setup/);
});
