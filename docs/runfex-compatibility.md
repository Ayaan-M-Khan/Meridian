# RunFex naming and release cutover

RunFex is the display name. The first build is a bridge release: it keeps the
old GitHub slug until an in-place upgrade and the new download names are verified.

| Retained name | Reason |
| --- | --- |
| `Meridian.exe`, `com.aicommandcenter.desktop`, and the existing NSIS GUID and registry keys | Preserve existing shortcuts, taskbar identity, installation discovery and installer handoff. The executable's Product Name, installer and new shortcut labels are RunFex. |
| `%APPDATA%\Meridian` (including Electron session storage and the data subdirectory) | Preserve the existing profile, settings, sessions and data. Older `AI Command Center` profiles still use the existing migration/fallback. An explicit test profile stays separate. |
| `Meridian.lnk` and `AI Command Center.lnk` | Find legacy shortcut targets or clean up obsolete links only for the normally launched installed app. No real shell mutation from a disposable profile. |
| `Ayaan-M-Khan/Meridian`, `Ayaan-M-Khan/ai-command-center`, and old release filenames | The updater bridge trusts downloads from the old and future slugs and continues querying the current slug. Prior release names remain valid. |
| `/api/meridian/*`, `meridian-backup`, `meridian-stats` | Existing Cloud Runners, encrypted backups and feeds use these route or format names. User-facing export filenames are RunFex; the wire formats are unchanged. |
| Old prompt prefixes, stored provider/source labels, the MCP protocol identifier, and the `meridian:` key-derivation domain | Keep historical session recognition, protocol compatibility and stable identifiers. |
| Old environment-variable names, historical release references and the `meridian-update` temp folder | Preserve existing integration or cleanup conventions. |
| Meridian authenticator entries already enrolled | New QR codes say RunFex; old entries remain valid with the same stored secret and algorithm. |

## Release and repository rename order

1. In the PR, run unit tests and build a Windows installer. Run fresh and seeded
   upgrade smoke checks on disposable Windows workers. Check manually in an
   interactive disposable VM that the taskbar pin still groups and launches
   correctly, and test the exact update download/relaunch path. Do not treat an
   unsigned CI artifact or a static check as a release.
2. Verify the old production installer, blockmap and metadata still download
   and match their GitHub digests. Ship RunFex as an update **under the existing
   Meridian repository slug** after review and installation gates pass. Retain
   the EXE, blockmap and metadata release pattern and watch update uptake.
3. Only then rename the repository to **RunFex**. Do not reuse the old slugs.
   Check old and new GitHub release and documentation URLs, latest-release API
   metadata, actual downloads by hash, current-client update discovery, and
   existing remotes. Update GitHub's description and homepage afterward.
4. Users still on v1.33.0 at cutover may need one manual install: that updater
   follows the API redirect but does not accept a canonical RunFex installer URL.
   Publish the manual path in release notes. A passing redirect by itself is not
   evidence that an old app can download an update.
