# RunFex Windows release check

Use a disposable GitHub-hosted Windows runner for the automated checks and an
interactive disposable Windows VM for taskbar and notification checks. Use a
throwaway account and sample data.

## Automated checks

The [Windows verification workflow](../.github/workflows/windows.yml) runs on
pull requests and on pushes to `main`.

1. Run `npm ci`, `npm test` and `npm run dist -- --publish never`. Verify the
   installer name, blockmap and the installer digest in `latest.yml`. The
   installer and metadata are available in the workflow artifact.
2. Install the candidate at the default per-user location. Check the product
   metadata and confirm that the Start menu and desktop shortcuts both open
   the first-run account setup.
3. Upgrade [Meridian v1.33.0](https://github.com/Ayaan-M-Khan/RunFex/releases/tag/v1.33.0)
   at the default and a custom legacy location. Seed a sign-in session, a
   setting and a saved conversation. Confirm the installer relaunches RunFex,
   the data stays in `%APPDATA%\Meridian`, and each RunFex shortcut opens the
   same signed-in installation.
4. In the `upgrade-interrupted` scenario, start the update the way the app
   does, with the old version still running, and stop that installer part-way.
   Confirm the profile database and browser session data are still in
   `%APPDATA%\Meridian`, then retry with the same `/S --updated --force-run`
   flags and run the step 3 checks.
5. Run `node scripts/verify-published-update.mjs` to exercise the RunFex updater
   against the latest public release. It verifies the canonical download URL,
   installer name, size and SHA-256 using an isolated database and download
   directory. This check does not start the downloaded installer.

6. The `public-update` scenario builds a lower-version RunFex fixture from the
   candidate code and keeps it on its disposable worker. It uses the same
   update endpoints as Settings to install the latest public release. The check
   waits for automatic relaunch and verifies sign-in, settings, a saved
   conversation, and both Windows shortcuts.

7. The `runfex-upgrade` scenario installs the published RunFex v1.33.1 build
   and starts it in the tray before running the candidate installer. It checks
   automatic relaunch and confirms the existing install location, sign-in,
   setting, conversation, and shortcuts carry over.

## Interactive check

1. In the disposable VM, pin Meridian v1.33.0 to the taskbar. Run the fresh
   install on a clean snapshot and the in-place upgrade on the pinned snapshot
   using the [published RunFex installer](https://github.com/Ayaan-M-Khan/RunFex/releases/latest).
2. Open RunFex from the existing pin and check that its window groups under
   that pin. Confirm the displayed name and icon and verify a Windows
   notification from RunFex. Record the Windows version and any legacy label.
3. On a RunFex version older than the latest published version, use
   **Settings → Updates** to download and install the release. Check that the
   app restarts in place and the test sign-in, setting and conversation survive.

See the [compatibility and cutover notes](runfex-compatibility.md) for the
one-time manual upgrade from Meridian and the identifiers that remain in use.
