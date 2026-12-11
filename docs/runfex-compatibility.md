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
| `/api/meridian/*`, `ai-command-center-backup`, `meridian-backup`, `meridian-stats` | Exported and encrypted backups, the Cloud Runner feeds and cross-device stats use these route or format names. Export filenames use RunFex. |
| Old prompt prefixes, stored provider/source labels, the MCP protocol identifier, and the `meridian:` key-derivation domain | Keep historical session recognition, protocol compatibility and stable identifiers. |
| `ACC_*` environment variables, the `MERIDIAN_HANDED_OFF` launch guard, historical release references and the `meridian-update` temp folder | Preserve existing integration or cleanup conventions. |
| Meridian authenticator entries already enrolled | New QR codes say RunFex; old entries remain valid with the same stored secret and algorithm. |

## Published cutover

GitHub renamed the repository to `Ayaan-M-Khan/RunFex` before the v1.33.1
release. Both historical API slugs redirect to the same repository. The
latest-release response now contains canonical RunFex asset URLs, which the
Meridian v1.33.0 updater rejects. Run the published RunFex installer over a
Meridian installation once to move to the RunFex update feed.

The [rebrand PR](https://github.com/Ayaan-M-Khan/RunFex/pull/1) records the
release asset and updater verification. The
[Windows release check](runfex-windows-release-check.md) covers repeatable
installer and updater checks for future changes. Keep the historic GitHub
slugs available for redirects and retain the EXE, blockmap and `latest.yml`
release assets.
