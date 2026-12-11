# RunFex naming and release cutover

RunFex is the display name and the GitHub repository's current name. The repository
was renamed before the first RunFex release. Users on Meridian v1.33.0 need a
one-time manual in-place upgrade using the published
[RunFex 1.33.1 installer](https://github.com/Ayaan-M-Khan/RunFex/releases/tag/v1.33.1).

| Retained name | Reason |
| --- | --- |
| `Meridian.exe`, `com.aicommandcenter.desktop`, and the existing NSIS GUID and registry keys | Preserve existing shortcuts, taskbar identity, installation discovery and installer handoff. The executable's Product Name, installer and new shortcut labels are RunFex. |
| `%APPDATA%\Meridian` (including Electron session storage and the data subdirectory) | Preserve the existing profile, settings, sessions and data. Older `AI Command Center` profiles still use the existing migration/fallback. An explicit test profile stays separate. |
| `Meridian.lnk` and `AI Command Center.lnk` | Find legacy shortcut targets or clean up obsolete links only for the normally launched installed app. No real shell mutation from a disposable profile. |
| `Ayaan-M-Khan/Meridian`, `Ayaan-M-Khan/ai-command-center`, and old release filenames | The updater queries RunFex and accepts both historic aliases. Previous release names and direct links remain valid. |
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
2. Verify both historical aliases and the canonical release URLs and digests.
   The old release and PR links redirect to RunFex, but the latest-release API
   now returns canonical RunFex asset URLs. Meridian v1.33.0 rejects those
   URLs for automatic installation even when the asset name itself is valid.
3. After review and Windows verification, publish the RunFex installer under
   the current **RunFex** slug. In the release notes, direct old clients to
   download the EXE manually and run it over their existing installation.
   Retain the EXE, blockmap and metadata asset pattern. Do not reuse old slugs.
4. Verify the published file by hash, both old and new direct release links,
   and automatic discovery and download from a RunFex client. Update local
   Git remotes and check GitHub's public description and homepage independently.
