import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'runfex-published-update-'));
process.env.ACC_DATA_DIR = root;
process.env.ACC_DB_PATH = ':memory:';

let db;
try {
  ({ db } = await import('../server/db.js'));
  const { checkForUpdate, downloadInstaller, DOWNLOAD_PREFIX } = await import('../server/updates.js');
  const { asset, error, latest, via } = await checkForUpdate({ force: true });
  assert.equal(error, null, error ?? undefined);
  assert.equal(via, 'web', 'The public release should be discoverable without a GitHub sign-in.');
  assert.ok(asset, 'The latest release needs a Windows installer.');
  assert.equal(asset.name, `RunFex-Setup-${latest}.exe`);
  assert.equal(asset.url, `${DOWNLOAD_PREFIX}${asset.tag}/${asset.name}`);
  assert.ok(Number.isSafeInteger(asset.size) && asset.size > 0, 'The installer needs a published size.');
  assert.match(asset.sha256 ?? '', /^[a-f0-9]{64}$/, 'The installer needs a published SHA-256 digest.');

  // Use the same download and integrity checks as Settings → Updates, with a disposable download directory.
  await downloadInstaller(asset, { dir: path.join(root, 'download') });
  console.log(`RunFex updater discovered ${asset.tag} and verified the published installer (${asset.size} bytes, SHA-256 ${asset.sha256}).`);
} finally {
  db?.close();
  await fs.rm(root, { recursive: true, force: true });
}
