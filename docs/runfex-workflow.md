# RunFex: Windows workflow and compatibility

This is a development checklist, not a compatibility claim. The [reference
project](https://github.com/rynfar/meridian) documents a local client API bridge;
RunFex starts from Ayaan's Windows app, which runs provider tools and tracks
the work. No reference code or assets were used in this patch.

| Capability | RunFex baseline | Acceptance target |
| --- | --- | --- |
| Connect providers | Signed-in CLI adapters for Claude Code, Codex, Gemini, Antigravity, Copilot and Cursor exist; exact versions need verification. | Show installed and signed-in separately. Offer the next step without exposing secrets. |
| Connect external clients | Existing app routes are not proof of Anthropic/OpenAI protocol compatibility. Pi and OpenCode are unverified. | Test each client independently with supported provider auth, loopback-only access and scoped credentials; do not label an untested combination supported. |
| Select work and track usage | Projects, tasks, routing history and statistics already exist. | Show selected project, provider, why it was picked, and what usage information is unavailable, before starting. |
| Diagnose and stop a run | Task progress and task/result history exist. Cross-client streaming and cancellation are unverified. | Show failure and the next step on the same screen, and distinguish a cancellation request from a confirmed stop. |
| Continue work | The Projects page offers to open an existing session in its original app. Cross-client resume/replay is unverified. | Reopen only an identified session; don't promise recovery or automatically replay edits after a failure. |
| Review what changed | Existing project snapshots expose file diffs and a guarded undo. | Link results directly to changed files; never overwrite intervening edits without confirmation. |
| Upgrade Windows builds | The candidate renames installer presentation but retains the app ID, existing executable, update feed and data folder. | Verify in-place upgrade from the existing signed-in build and clean installation in a disposable Windows environment before publishing. |
