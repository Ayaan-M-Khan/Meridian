// The in-app updater quits RunFex only after Windows has started the installer (electron/launch.js), and only
// installs a download that matches the SHA-256 digest GitHub publishes for it (server/updates.js).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { UPDATE_ARGS, startInstaller } from '../electron/launch.js';

/** A stand-in for child_process.spawn: `then(child)` decides what the "process" does next. */
function fakeSpawn(then, calls = []) {
  return (file, args, opts) => {
    calls.push({ file, args, opts });
    const child = new EventEmitter();
    child.unref = () => { child.unrefed = true; };
    setImmediate(() => then(child));
    return child;
  };
}

test('the installer is started with the updater’s flags, detached, and confirmed before the app may quit', async () => {
  const calls = [];
  const pid = await startInstaller('C:\\tmp\\meridian-update\\RunFex-Setup-9.0.0.exe', {
    spawnImpl: fakeSpawn((c) => { c.pid = 4242; c.emit('spawn'); }, calls),
    settleMs: 15,
  });
  assert.equal(pid, 4242);
  assert.deepEqual(UPDATE_ARGS, ['/S', '--updated', '--force-run']);
  assert.deepEqual(calls[0].args, ['/S', '--updated', '--force-run']);
  assert.equal(calls[0].opts.detached, true);
  assert.equal(calls[0].opts.windowsHide, true);
});

test('an installer that can’t start keeps the app open with a reason, and a retry can then succeed', async () => {
  const blocked = Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
  await assert.rejects(startInstaller('x.exe', { spawnImpl: fakeSpawn((c) => c.emit('error', blocked)) }), /could not start \(EPERM\)/);
  await assert.rejects(startInstaller('x.exe', { spawnImpl: () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } }), /could not start \(ENOENT\)/);
  await assert.rejects(startInstaller('x.exe', { spawnImpl: fakeSpawn((c) => c.emit('exit', 2)) }), /exit code 2/);
  await assert.rejects(startInstaller('x.exe', { spawnImpl: fakeSpawn(() => {}), timeoutMs: 30 }), /did not start in time/);
  // An interrupted first attempt doesn't stop the next one.
  assert.equal(await startInstaller('x.exe', { spawnImpl: fakeSpawn((c) => { c.pid = 7; c.emit('spawn'); }), settleMs: 15 }), 7);
});

test('the updater reports an installer that starts and then aborts during handoff', async () => {
  await assert.rejects(startInstaller(process.execPath, {
    spawnImpl: spawn,
    args: ['-e', 'process.exit(2)'],
    settleMs: 2000,
  }), /closed before it could take over \(exit code 2\)/);
});

test('a download without a published digest is refused before anything runs', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { downloadInstaller, DOWNLOAD_PREFIX } = await import('../server/updates.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runfex-dl-'));
  try {
    const asset = { name: 'RunFex-Setup-9.0.0.exe', url: `${DOWNLOAD_PREFIX}v9.0.0/RunFex-Setup-9.0.0.exe`, tag: 'v9.0.0', via: 'web', size: 3, sha256: null };
    await assert.rejects(downloadInstaller(asset, { dir, fetchImpl: async () => new Response('abc') }), /lists no checksum/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
