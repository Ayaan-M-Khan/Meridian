# RunFex Windows upgrade release check

Use a disposable Windows VM or Sandbox, a throwaway local profile, and no real
backups, accounts, secrets or cloud jobs. A cross-build does not count as a
Windows upgrade test.

1. Install the current Meridian release. Create a throwaway account and add a
   sample task and setting; record the installed path and open it from the Start
   menu, desktop and a taskbar pin. Close the app normally.
2. Build the RunFex candidate with `npm ci` and `npm run dist -- --publish never`.
   Record the setup filename, SHA-256, and signing status; never publish a
   test build or use a production profile. The staged candidate is 1.33.1;
   the shipped 1.33.0 updater ignores a candidate with an equal version.
3. Run the candidate installer over Meridian. Check there is a single entry in
   **Installed apps**, that its name and shortcuts show RunFex, and that old
   shortcuts or pins don't lead to another copy. Check the plum-and-apricot mark
   in the installer, app, tray and shortcuts.
4. Sign in with the same test account and confirm the sample task and setting
   survived. Close and reopen once from each existing shortcut. The files stay
   at `%APPDATA%\Meridian` deliberately. The installed binary stays
   `Meridian.exe` for existing pins; the visible installer is
   `RunFex-Setup-<version>.exe`. Keep the app ID and update feed stable.
5. Test the old updater separately from a manual installer run. In the isolated
   harness, supply a mocked release response for the unchanged repository,
   including the candidate filename and its exact checksum. Do not point a
   real installation at a test build or publish a test release.
6. With a mock Cloud Runner and throwaway records, confirm the existing desktop
   connection still reads the feed and can retrieve a test backup. Test a
   fresh connection separately; don't use production keys or data.
7. Repeat a fresh RunFex install on a second disposable Windows profile.
   Verify that launch and account setup work. Report installer filename and
   hash, Windows and app versions, and a pass/fail for each check.

Do not release if it opens an empty profile, changes the install identity,
leaves a broken pin, or fails to restore a usable sign-in on restart.
