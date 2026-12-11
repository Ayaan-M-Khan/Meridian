<p align="center">
  <img src="public/icon-512.png" width="112" height="112" alt="RunFex">
</p>

<h1 align="center">RunFex</h1>

<p align="center"><b>Run the right AI. See what it changed.</b><br>A Windows workbench for routing AI jobs, tracking usage, and reviewing or undoing file changes.</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Download the latest release" src="https://img.shields.io/badge/download-latest%20release-2ea44f"></a>
  <img alt="For Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center">
  <a href="../../releases/latest"><b>Download for Windows</b></a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#connect-your-ai-tools-no-api-key">Connect your AI tools</a> ·
  <a href="#what-a-task-changed">See and undo AI changes</a> ·
  <a href="#privacy--data">Privacy &amp; data</a>
</p>

---

One dashboard for your AI tools: what's running, what's next, what you've spent, and what needs attention. It shows only data a tool actually reports. Anything a provider doesn't expose is marked as unavailable, never filled in.

**Highlights**

- **Your accounts, no API keys:** connect Claude Code, Codex, Gemini, GitHub Copilot and Cursor with the accounts you already use.
- **Smart routing and teams:** each request goes to the AI best suited to it, and your **Good** / **Not good** ratings (of results, chat replies, Ask all answers and each AI's part in a team) steer it toward the AIs whose work you like. An **AI team** splits work into plan, build, review and fix, can run your tests after the build and fix what fails, and **Ask all** compares every AI's answer.
- **Search inside everything:** Ctrl+P finds words inside results, what each AI in a team wrote, conversations, your notes and tags, and the files tasks changed.
- **Keep track of your work:** pin, note and tag tasks, set a reminder, select several at once, and compare two results side by side. A **Your week** summary arrives on Monday mornings.
- **See what changed, and put it back:** a task that works in a folder lists every file it added, changed or deleted, with a line-by-line diff of each. One click undoes it, leaving alone anything you've changed since.
- **Projects:** every folder your AI apps worked in, with their sessions. **Resume** opens one again in its own app, right where it left off.
- **Automations and saved prompts:** prompts that run on a schedule, once at a time you pick, or whenever you start them. Chain one after another, skip a run, and see how each one's recent runs went. One that keeps failing turns itself off. Background tasks show live progress and an estimated finish.
- **The map:** your command center in the middle, your AI tools around it, and the routes your work takes.
- **Cloud Runner and cloud sync:** follow Gemini jobs that run in your own Google AI Studio app while your computer is off, and keep an encrypted copy of your data there for your other computers, backed up a couple of minutes after you change something. Sign in to the runner from anywhere to see an Overview of each computer's usage.
- **A workbench that feels like a code editor:** tabs, an explorer, a status bar, a command palette (Ctrl+P) and a chat side panel (Ctrl+L).
- **Private by design:** everything stays on your computer, with no tracking. You get two-step verification, Sign in with Google, retention controls and one-click export or erase.
- **Watches your spending and connections:** alerts before you pass your monthly ceiling, and each tool shows how its recent syncs went, so a flaky connection shows early.
- **Updates itself:** it checks for new versions and installs them in place, keeping your data.

**Contents:** [Install](#desktop-app-windows) · [Connect your AI tools](#connect-your-ai-tools-no-api-key) · [The assistant](#the-assistant) · [Smart routing](#smart-routing) · [AI team and Ask all](#several-ais-at-once) · [What a task changed](#what-a-task-changed) · [Automations](#automations) · [Projects](#projects) · [The map](#the-map) · [Statistics](#statistics) · [Cloud Runner and cloud sync](#cloud-runner-your-app-in-google-ai-studio) · [Sign-in & security](#sign-in--security) · [Privacy & data](#privacy--data) · [Security notes](#security-notes) · [For developers](#run-it-as-a-server)

> RunFex is the new name for Meridian. The GitHub repository is now **Ayaan-M-Khan/RunFex**. Existing installs keep the same installer identity and data folder. See [upgrading from Meridian](#upgrading-from-meridian).

## Screenshots

| Overview | The map |
| --- | --- |
| ![RunFex's overview: running work, usage tiles and the daily summary](docs/screenshots/dashboard.png) | ![The map: the command center in the middle, AI tools grouped by company, and the routes requests take](docs/screenshots/map.png) |
| **Tasks** | **Statistics** |
| ![Tasks with live progress and estimated finish times](docs/screenshots/tasks.png) | ![Statistics: this month's totals, tokens per day, each tool's share, and how each AI performs](docs/screenshots/stats.png) |
| **AI Tools** | **Projects** |
| ![AI Tools: each connection with its usage, status and how its recent syncs went](docs/screenshots/tools.png) | ![Projects: the folders your AI apps worked in, with their sessions and Resume](docs/screenshots/projects.png) |

<p align="center"><img src="docs/screenshots/map-light.png" width="720" alt="The map in the light theme"><br><sub>The light theme. All screenshots use the built-in demo data, not real accounts.</sub></p>

## Desktop app (Windows)

The candidate builds as `RunFex-Setup-<version>.exe` and creates RunFex Start menu and desktop shortcuts. Existing production downloads are still named `Meridian-Setup-<version>.exe`. Open it like any other app. On first launch, choose a username and password.

The app isn't code-signed yet, so Windows SmartScreen may warn you the first time. Choose **More info → Run anyway**.

### Upgrading from Meridian

Meridian v1.33.0 can still locate the release page, but its built-in updater
does not accept the download URL under the new GitHub repository name. Once
a RunFex release is published, close Meridian, download the
`RunFex-Setup-*.exe` from [GitHub Releases](../../releases/latest), and run it
over the existing install. Do not uninstall first; the in-place installer is
designed to keep the existing profile, settings and sessions. Review the
release notes for the specific file and checksum. Until a RunFex installer is
listed on Releases, the draft PR and CI artifacts are not production updates.

The desktop app keeps its data in `%APPDATA%\Meridian\data`. It syncs, raises alerts, runs tasks and accepts task reports only while it's running. Its local server listens on port 4317, or a free port if 4317 is taken.

- **The window** has no Windows title bar: the top row (tabs and explorer header) is the bar. Drag it to move the window, double-click to maximize; minimize, maximize and close are Windows' own buttons in the app's colors.
- **Closing the window** quits the app, unless tasks are running: then it asks whether to keep them going in the background. **Settings → Desktop app** can keep it running in the system tray every time, and start it in the tray when you sign in to Windows.
- **Windows notifications** show new alerts while the app isn't in front, including "AI team finished" and "Task failed" for tasks you started. Click one to open it. **Quiet hours** in Settings → Desktop app (for example 10 pm to 7 am) hold them back overnight; the alerts still wait on the Alerts page.
- **Backups:** **Settings → Backup** saves your tools, tasks and results, conversations, alerts and settings to a JSON file, and restores from one. Backups never include your password, API keys or ingest tokens, so the file is safe to keep; you add keys again after restoring. The code is on GitHub; your data stays on your computer and in the backups you save.
- **Updates:** the app checks this project's GitHub releases every few hours and lets you know when there's a new version. Only the newest version's alert is kept, and it clears itself once that version is installed. **Settings → Updates** shows what's new and installs it: the app downloads the installer, checks it against the release (size and GitHub's SHA-256 checksum), closes, updates in place and opens again, with your data kept. It won't install while tasks are running. Public releases are read directly; while the repository is private, the check and download use your GitHub CLI sign-in (`gh auth login`), and the app never handles the token. Turn the automatic check off under **Settings → Desktop app**.
- **Shortcuts stay on the installed app:** Electron writes a Start menu shortcut named after the program, pointing at whichever copy of `Meridian.exe` first asks whether it can show Windows notifications. So on Windows only the installed copy shows notifications (or asks); test and development copies don't, and never take over Meridian's shortcut. If a shortcut still points at another copy, that copy hands off to the installed RunFex app when opened and closes, and the installed app points its Start menu, desktop and taskbar shortcuts back at itself (`electron/identity.js`). Copies started with their own folders (`--user-data-dir`, `ACC_DATA_DIR`) are left alone.
- **Exports:** **Usage & Costs** downloads the last 30 days as CSV. A task's result, a whole task (**Save report**) and a whole conversation each save as a Markdown file.
- **At this pace** on Usage & Costs says where this month's reported spend would end if the rest of the month cost what the days so far did, and whether that's within your ceiling and each tool's budget. It's a guide from the 3rd of the month on, not a bill: providers report late, and plan usage has no per-token cost.
- **On pace to pass your ceiling:** from the 5th, if this month's daily average would take total spending past your monthly ceiling before the month ends, an alert says around which day, once a month. **Your week** comes as an alert on Monday mornings too (figures only); both can be turned off in Settings → Alerts.
- **The layout** works like a code editor:
  - An icon bar on the left for each section.
  - An **Explorer** with your connected tools, what's running and what's up next.
  - **Tabs** for the pages you've opened (middle-click, × or Ctrl+W closes one; Ctrl+Shift+T opens it again), a breadcrumb bar, and a status bar along the bottom. The status bar shows which AI answers, your connections, live work, the next automation and the version.
  - In narrower windows the explorer folds away. On phones, the bottom tab bar takes over.
- **Shortcuts:**
  - **Ctrl+P** or **Ctrl+K** opens the search and command palette: jump to any page, tool, task or conversation, or type **>** for commands (new task, run a saved prompt, pause automations, switch theme, check for updates and more). From three letters it also searches inside things, under **Found inside**: task results and instructions, what each AI in a team or Ask all wrote, your conversations, the names of files tasks changed, and automation prompts, with the words around each match. The search runs in the app's own database on this computer.
  - **From any program:** choose keys under **Settings → Desktop app → Shortcut from anywhere** (Ctrl+Alt+M, Ctrl+Alt+Space or Ctrl+Shift+Space; off until you choose). They bring RunFex forward with the chat ready to type in. If another program already uses them, Settings says so and RunFex tries again every minute.
  - **Ctrl+Shift+P** opens it straight on commands.
  - **Ctrl+L** opens the chat as a side panel next to whatever page you're on.
  - **/** jumps to the page's own search on Tasks and Projects (each says how many match, "3 of 12 tasks"), and to the overview's command bar anywhere else.
  - **Ctrl+Tab** and **Ctrl+Shift+Tab** go to the next and previous tab, **Alt+1** to **Alt+9** to a tab by its place, and **Left** and **Right** move between the buttons of a filter row.
  - **?** lists every shortcut. In the palette, **>** also finds each Settings section ("Settings: Backup"), **Close other tabs**, **Mark all alerts as read**, **Clear read alerts…** and downloads of your ratings or AI usage as CSV.
- **Settings** starts with **On this page** links to each section.
- **Alerts** are grouped by day, with **All** and **Unread**, **Mark all as read**, and **Clear read** (it asks first; unread alerts stay, and a cleared alert isn't raised again as new). A task's finished alert has **Open task**. **Snooze** (the clock on an alert) hides one for an hour or until 8 am tomorrow; it comes back unread, and **Bring back now** returns every snoozed alert at once. The window's title counts unread alerts.
- **Downloads as CSV** (usage, ratings) put a ' before any cell that starts like a spreadsheet formula, so a tool or task name can't run as one.

Build the installer:

```bash
npm install
npm run dist
```

The installer is written to `dist/`. Use `npm run app` to open the desktop app without packaging it, and `npm run icons` to regenerate the icons from `assets/icon.svg`.

## Connect your AI tools (no API key)

These connect through the provider's own command-line app on your computer and the account it's signed in with, so you don't need an API key. Once one is installed and signed in, it shows under **Connected** in the sidebar with a **Connect** button; one click connects it. Entries tracked by hand from early versions are labelled **manual** there.

| Connection | Account | Command-line app | What the app reads from its logs |
| --- | --- | --- | --- |
| Claude Code | Claude (Pro or Max) | `claude` | Tokens by day and model, sessions (including the Claude desktop app's) |
| Codex | ChatGPT (Plus, Pro or Team) | `codex` | Tokens by day and model, sessions, and your plan's usage limits |
| Gemini (Antigravity) | Google (personal and Google One) | `agy` | Nothing: Antigravity doesn't save usage on disk |
| Gemini CLI | Google (Workspace and paid) | `gemini` | Tokens by day and model, sessions |
| GitHub Copilot | GitHub (Copilot plan) | `copilot` | Sessions, and tokens where its logs record them |
| Cursor | Cursor | `agent` | Nothing: the Cursor CLI doesn't save usage on disk |

Choose **Connect a tool** (the **+** at the top of the Explorer, or Ctrl+P → Connect a tool). The app looks for each one on this computer and shows whether it's installed and signed in. Once you connect one, it appears in the Explorer with a status dot, and its own page opens. If it still needs installing or signing in, that page walks you through it: **Install** and **Sign in with your account** open a console window that runs the provider's own installer or sign-in (`npm install -g …`, the official install script, `claude auth login`, `codex login`, `copilot login`, `agent login`, or a first run of `gemini` or `agy`). Signing in happens in your browser, on the provider's own page. The app never sees your password.

Usage figures come from each app's own session logs, so token counts are exact. Cost isn't shown because plan usage isn't priced per token. Local apps are re-read every 2 minutes. Sessions active in the last 3 minutes show as running tasks. Codex's plan limits are as of its last session.

Notes:

- **Gemini:** since June 2026, Google serves free and Google One accounts through Antigravity CLI, not Gemini CLI. Gemini CLI now refuses those accounts with a message saying to move to Antigravity, and the app passes that on. Workspace and paid accounts can still use Gemini CLI.
- **GitHub Copilot:** VS Code's `copilot` command installs Copilot CLI when it first runs, so the app skips it and only uses a real install (from npm or WinGet). It treats you as signed in if Copilot CLI has a stored sign-in, a GitHub token is set, or the GitHub CLI (`gh`) is signed in, which Copilot CLI also uses.
- **Antigravity** changes MCP permissions only in your global settings, which the app leaves alone. So in the chat it gets a read-only snapshot of your dashboard instead of the app's functions: it answers questions but can't change anything. It takes part in the AI team fully.
- **Perplexity** has no sign-in other apps can use and no command-line app, so it stays tracked by hand. The old "track by hand" entries for Claude, ChatGPT, Gemini, Cursor and Copilot still work for tools you added before; their pages offer the sign-in version.

Each connected tool's card on **AI Tools** shows how its recent syncs went (for example "19 of the last 20 syncs worked · usually 1.4 s"), from its last 20. It turns amber when any of them failed, so a flaky connection shows before it stops working.

Signing in to claude.ai, chatgpt.com or gemini.google.com directly from this app isn't possible: none of them offers sign-in for other apps. Going through their own command-line apps is the supported way to use your account here. These run on your computer with your own account, for your own use.

## The assistant

The **Assistant** page, the command bar on the overview, and **Ask** on each tool's page all go to one assistant. It runs through the first one ready of Claude Code, a Claude API key, Codex, Gemini CLI, Gemini (Antigravity), GitHub Copilot and Cursor, or the one you pick in **Settings → Assistant** or in the chat. The same choice runs:

- **The chat.** It reads your tools, tasks, spending and alerts through the app's own functions and answers from what they return. It can also set budgets and the monthly ceiling, mark alerts read, sync tools, and start, cancel or rerun background tasks, but only when you ask. It can't add or remove tools, change keys, or control tasks or sessions that other tools run.
- **Background tasks.** Choose **New assistant task** on the Tasks page, or ask for one in the chat. It works through the task on its own and reports its progress, so the Tasks page shows a live progress bar, the current step and an expected finish. The result is saved on the task. Two run at a time; others wait in the queue. They stop if you close the app.
- **The daily summary** on the overview.

**Follow-ups.** A finished or failed assistant task, AI team task or Ask all has **Continue from here** on its panel: write what to do next (“make it shorter”, “now add tests”) and a new task starts that runs the same way, in the same folder for an AI team, and gets the earlier request and result to build on. The earlier result is passed as material, not as instructions. The new task links back to the one it continues.

**Run again** repeats a finished task. For an assistant task you can pick which AI runs it this time, to compare how two AIs handle the same request. **Delete task** removes a finished task with its result and its list of changed files, after asking. Sessions read from AI apps' logs aren't deleted here; turn them off in Privacy & data instead.

**Folders.** Wherever you give a task a folder, the folders you used last are offered underneath, so one click fills it in.

**Conversations** can be renamed (the pencil above the chat) and saved as a Markdown file, with each reply labelled with the AI that wrote it. Ctrl+P finds them by name.

**How it runs.** When it runs through a command-line app, the app's functions are offered to it as an MCP server (`server/local/mcp-bridge.cjs`). That server only relays calls back to this app, with a token that works for that one run. The CLI's own tools are switched off or limited: no shell commands except git in a git task's folder, and no file changes outside tasks given a folder. It runs in its own folder inside the app's data folder, so its sessions stay apart from yours (a task given one of your folders runs there instead, and the app notes when and where so that run isn't listed again among your sessions), and its usage is counted under that tool from its logs. Runs the app starts also turn off the CLI's auto-update for that run, so a run never stops to update.

**Models.** Each AI app's page has **Model for runs from this app** (for example `sonnet` in Claude Code), used for everything the app runs through it; a lighter model uses less of your plan. **Settings → Assistant** can also build the daily summary from fixed rules only, so it never uses an AI.

**With a Claude API key** instead (**Settings → Claude API key**, a regular key, not the Admin key), it uses Claude Opus 5.5 and each response's tokens are recorded under the built-in **Assistant** tool. If you also connect the Claude API (Admin key) integration, your real spend appears there, and the assistant's tokens are left out of the totals so they aren't counted twice. Web search is available with an API key only, is off by default, and is billed on top of tokens.

## Smart routing

With the assistant on **Automatic** (Settings → Assistant), every request goes to the AI best suited to it, decided without asking an AI, so routing costs nothing:

1. **What kind of task it is:** building and coding, debugging, git, writing, research, analysis, planning or a quick question, from the words in the request.
2. **Who is strongest at it** (starting points in `server/router.js`):

   | Kind of work | Goes to first |
   | --- | --- |
   | Building and coding (“build me a landing page”, “add a dark mode feature”) | Claude Code |
   | Debugging (“fix this TypeError”, “why are my tests failing”) | Codex or Gemini, shared between them |
   | Git (commit, push, pull, branches, pull requests) | GitHub Copilot, else Claude Code |
   | Planning | Codex |
   | Research | Gemini |
   | Writing | Claude |
   | Quick questions | Copilot |

   Only connected, signed-in AIs count: with Codex not connected, debugging goes to Gemini.
3. **Credits:**
   - Plans you already pay for come before a pay-per-use API key.
   - An AI near its plan limit is used less, and one at its limit is skipped. Codex reports its limits; the others don't.
   - Among equally good AIs, the one used least today goes first, so no plan sits idle.
4. **Reliability:** an AI whose recent runs here failed (signed out, blocked, timing out) is tried after the others.
5. **Your ratings:** rate an AI's work **Good** or **Not good** and Automatic leans toward or away from that AI for that kind of work, from your ratings of the last 90 days.
   - **What you can rate:** a task's result, each answer in Ask all and the combined answer, each AI's part in an AI team (its plan, work, review or diagnosis, at the step where it did it), and each chat reply (point at a reply to see the thumbs).
   - **Which work it counts for:** a review counts toward picking the next reviewer, a plan toward planners and a diagnosis toward debugging; everything else counts for the kind of request it was.
   - **Saying why:** **Not good** asks, optionally, what was wrong: wrong or made up, incomplete, not what you asked, too slow or too long.
   - **How much:** the lean is at most 10% either way: enough to settle a close call between AIs that are about as strong, never enough on its own to outweigh a step of strength, a plan limit or a run that just failed. Once a few ratings have changed a choice, the reason says so.
   - **Being asked:** in **Tasks**, each task you rated shows a thumb (green Good, red Not good, amber when you rated its parts differently), and the **To rate** filter lists finished work you haven't rated yet, with **Good** and **Not good** on each row (**Rate finished work** in the command palette opens it). A task's panel has **Next to rate** to go straight to the next one. Tasks remembers the filter you last chose. **Rated Not good** lists the tasks you rated Not good in any part, with what you said was wrong, and searching Tasks finds those reasons too. Each automation's card asks how its last finished run was and counts how you rated its runs (runs from 1.27 on, plus the last one before), and so does the **Alerts** notice for a task that finished. In **Projects**, each project's card counts the tasks you rated Good or Not good and the ones still to rate, and asks about those right in the list. **Overview** says when finished work from the last two weeks is waiting for your rating, with **Rate them** to open To rate. Statistics also lists up to three tasks from the last two weeks you haven't rated, with Good and Not good beside each, and **See all** when more are waiting. **Don't ask me** there, or **Ask me to rate recent work** in Settings, turns that off.
   - **Your control:** press a rating again to clear it; **Undo** in the message puts it back, with the reason you gave. **Statistics → What your ratings taught Automatic** shows each AI's lean for each kind of work, what you said was wrong most, and your latest ratings; **See all** lists every rating, filtered by AI, by kind of work or by Good and Not good, with a button to remove any one, **Undo** to put it back, and **Download CSV** for the ratings shown. Each AI's own page shows your ratings of it: Good and Not good by month for the last six months, how they lean Automatic for each kind of work, what you said was wrong and the latest. **Let my ratings steer Automatic** in Settings turns the lean off without deleting your ratings, and **Clear all ratings** on Statistics deletes them.
6. **Hand-over:** if the AI it picked can't take the work at all (not installed, or its account can't use it), the next best AI gets it, and the task (**Handed over**) or the chat says so. Gemini CLI signed in with a personal Google account is one: Google now sends those accounts to Antigravity, so RunFex marks Gemini CLI not ready with that reason until you sign in there with a Workspace or paid account, or press **Check again** on its page. Connect **Gemini (Antigravity)** to use Gemini with a personal account.

<p align="center"><img src="docs/screenshots/ratings.png" width="760" alt="Statistics: how your ratings lean Automatic for each kind of work, what you said was wrong most, and your latest ratings"><br><sub>What your ratings taught Automatic, on Statistics (demo data).</sub></p>

The command bar shows where a request will go as you type. Background tasks and the AI team's roles are routed the same way. A task's panel says, under **Why this AI**, which kind of work it was taken for and why that AI was picked. Pick a specific AI in Settings or the chat to turn routing off.

**In the chat**, each new piece of work goes to the AI best suited to it: ask for a component and Claude Code answers; ask next to debug it and the conversation moves to Codex or Gemini, with a note under your message saying where it went and why. Quick follow-ups (“thanks”, “make it shorter”) stay with the AI already answering, and so does anything that AI is about as good at, so a conversation doesn't hop around. Each reply shows which AI wrote it. If the AI a message went to isn't installed or its account can't use it, the next best AI answers instead and the note says why. If it fails another way (signed out, timed out), the conversation stays with the AI that was answering and your message comes back to send again.

**Git work.** Give a background task a folder (**New assistant task → Folder to work in**, or ask in the chat with the folder's full path). A git request there (commit, push, pull, branches) goes to GitHub Copilot, or Claude Code if Copilot isn't connected, and that AI may then read the files and run git commands in that folder only: no other commands and no file edits. `git reset`, `git clean`, `git filter-branch` and `git filter-repo` are refused outright (to unstage, the AI uses `git restore --staged`). Every push in a git task also goes through a check RunFex adds for that run only: it refuses any push that would overwrite or delete history on the remote, so a force-push is stopped whatever flags it uses (`--force`, `-f`, `--force-with-lease`, `+branch`), and so is deleting a remote branch. Your repository's own hooks still run. A push uses your own git setup and sign-in; if git asks for credentials or hits a merge conflict, the task stops and says so. Other tasks with a folder may read and change files there but run no commands. The AI team doesn't run git: its builder changes files, and you can follow up with an assistant task to commit.

To steer it without turning it off, choose an AI for a kind of task under **Settings → Smart routing**, for example Codex for planning or Gemini for research. Your choice goes first unless it isn't ready or is at its plan limit; then Automatic picks the next best and says why.

## Several AIs at once

The overview's command bar has three modes: **Ask** (the assistant), **AI team** (split the work) and **Ask all** (compare answers).

**Ask all** sends one request to every connected AI (up to six) at the same time. Each answers on its own, then the builder (Claude Code first) combines the answers into one, saying where they disagreed. The task keeps every AI's answer, so you can compare them. If combining fails, the separate answers are still saved.

- **One slow AI doesn't hold it up.** Once two AIs have answered, the rest get as long again as that took (at least a minute). Any still answering then are left out, the answers in hand are combined, and the task says who was left out.
- **Go on with one AI.** **Continue from here** on an Ask all task can ask them all again, or **Go on with** one of the AIs that answered: it continues from its own answer, as an assistant task with that AI.

### The AI team

Give one goal to several AIs that split the work. Switch the command bar to **AI team**, or choose **New AI team task** on the Tasks page. Your connected AIs split the work, each doing the part it's best suited to:

| Stage | Role | First choice, then |
| --- | --- | --- |
| Plan | Planner | Codex, Claude Code, Gemini, Copilot, Cursor |
| Build | Builder | Claude Code, Claude API, Cursor, Copilot, Codex |
| Review | Reviewer | Codex, Claude Code, Gemini, Copilot (a different AI from the builder when one is ready) |
| Debug | Debugger | Gemini CLI, Gemini (Antigravity), Claude Code, Codex, Copilot |
| Fix | Builder | The builder applies the reviewer's and debugger's fixes |
| Final check | Reviewer | One more look |

If the review approves the work, the debug and fix stages are skipped. If an AI can't do its part (signed out, blocked, timed out), the next one suited to that role takes over, and the task shows who did. Change who does what in **Settings → AI team**.

Without a folder, the result is text (a draft, a plan, code to copy), saved on the task. With a folder (**Choose…** opens a folder picker), the builder creates and changes files in it, while the planner, reviewer and debugger can only read them. None of them run commands that change anything; Codex reads files by listing and printing them, inside its own sandbox (on Windows, Codex's unelevated Windows sandbox, which needs no admin rights, unless you chose another in Codex's `config.toml`). Use a folder you have a copy of, such as a git project. Working in a folder needs AI apps on this computer; the Claude API can't read or change files.

Each team task shows on the Tasks page with live progress, an expected finish, and a timeline of the stages, including what each AI wrote and how long the one working now has been at it. The assistant can also start one when you ask it to have the team do something.

- **Side by side.** Up to three AI team and Ask all tasks run at once, so a quick Ask all doesn't wait behind a long build. Two tasks never work in the same folder (or one inside it) at the same time, and that includes assistant tasks: one that needs a busy folder waits, and its row says which task it's waiting for.
- **Picking up where it stopped.** When a team task stops partway (the review timed out, say), **Pick up from Review** starts a new attempt that keeps the steps it finished, with what they wrote, and runs from the step that stopped, each step with the AI now best suited to it. **Start over** runs every step again. In a folder, the kept steps' file changes are listed on the earlier attempt.

### Checking the work with your tests

With a folder, you can give the team a **check command**, such as `npm test`, `pytest -q` or `cargo test`. RunFex itself runs it in the folder after the build (**Run check**) and again after the fixes (**Check again**), and the reviewer, debugger and fixer see what it printed. A failing check sends the team on to fix it even when the review approved the work, and the result says if it still fails at the end.

- **Remembered for the folder.** Later team tasks there, follow-ups, new attempts and automations run it too. Clear the field to stop.
- **Only what you typed.** One program and its arguments, run without a shell (so `&&`, `|` and `>` are refused), in the folder, for up to 10 minutes, and without RunFex's own settings in its environment. No AI can set or change the command. A program can be one on your PATH or one inside the folder; on Windows, put `cmd /c` before a `.cmd` or `.bat` script.
- **It runs your project's code, including what the AI just wrote.** That's what makes it useful, and why it's off until you choose a command. Use it only for a folder you trust.
- **It asks first when the AI changed what the command runs.** If the AI changed `package.json`, a Makefile, `pyproject.toml`, a test runner's config, or a script the command names (including in the attempt a task picks up from), the team stops with **Run the check** and **Skip it**, and you get an alert. With no answer in 30 minutes, the check is skipped and the team carries on.
- If the program isn't installed, the step is skipped and the team carries on without it.

## Pins, notes and reports

- **Pin** a task in its panel to list it first on Tasks (with a **Pinned** filter, and first in the palette) and keep it when the clean-up in Privacy & data removes old work.
- **Your note** in a task's panel is for anything you want to remember about it (up to 4,000 characters; Ctrl+Enter saves). The row shows its first line and the Tasks search finds it. Notes stay on this computer and in your backups, and are never sent to an AI: the assistant's view of your tasks leaves them out.
- **Save report** saves the whole task as a Markdown file: what it was, who ran it and when, why that AI, your note, each step of an AI team, the result, the files it changed and how you rated it.
- **Tags** in a task's panel (up to 5, like "client-a" or "release") show on its row, and a **Tags** row on Tasks shows just the tasks with one. **Remind me** in the same place sends an alert (and a Windows notification in the desktop app) in an hour, in 3 hours, tomorrow at 9 am or next Monday at 9 am. Tags and reminders stay on this computer and are never sent to an AI.
- With a tag picked on Tasks, **Rename** changes it on every task that has it, and **Remove from all** takes it off them. Tags that differ only in case count as one. **Reminders** on the same row shows the tasks with a reminder set, and the next ones are listed under **Up next** in the Explorer. Ctrl+P finds tasks by their tags too.
- **Select** on Tasks ticks several tasks at once (click rows or their boxes, or **Select all shown**) to pin, unpin or delete them together. Delete asks first and leaves out sessions and work still going.
- With tasks selected, **Add tag** tags them all, and **Compare** (with two selected) shows their results side by side, with who ran each and how long it took.
- **Edit and run again** opens a new task with this one's request filled in, to change before you start it. **Save as automation** keeps the request as a saved prompt you run from Automations or Ctrl+P, or give it a schedule.
- **What's failing:** the **Failed** filter opens with where the failures came from and the errors that came back more than once.
- **Ctrl+P finds your notes** too, marked "Your note". The palette's search stays on this computer and isn't sent to an AI.
- **The command bar remembers:** press **Up** in it to bring back what you asked before (the last 30, on this computer, forgotten when you sign out). It never replaces something you've started typing.

## What a task changed

When an assistant task or an AI team works in a folder, its panel lists **What changed**: every file it added, changed or deleted, with the lines added and removed, and a line-by-line diff of each text file when you open it. **Open** next to the folder shows it in File Explorer.

<p align="center"><img src="docs/screenshots/changes.png" width="720" alt="A finished AI team task's panel: What changed, with a Put back button, lists three files with lines added and removed, and two of them are open to show their diffs"></p>

- RunFex reads the folder when the task starts and again when it ends, and compares the two. It only reads files: it runs no programs in the folder (not even git), and never follows links that lead out of it.
- Files that often hold passwords or keys (`.env`, private keys, credential files) are listed when they change, but their contents are never kept, so they don't end up in the app's data or in a backup.
- Generated and downloaded folders (`.git`, `node_modules`, `dist`, `.venv` and the like) aren't read. Binary files are listed without a diff, and so are very large ones. A very large folder is read up to 20,000 files, and the panel says when some changes may be missing.
- Changes you or other programs made in the folder while the task ran are included too, since the app can't tell them apart.
- The list is kept with the task: deleting the task, or the retention clean-up in Privacy & data, removes it. Backups and your downloaded copy include it.

### Putting it back

**Put back** in **What changed** undoes the task's changes in the folder: changed files get their earlier contents, files it added are deleted (with any folders it created, once they're empty), and files it deleted come back. Each file's row can also be put back on its own. It asks first, in plain words.

- A file is touched only if it's still exactly as the task left it, checked by its contents. Anything you or another program changed since is left as it is, and the panel says which files, and why, before and after you choose Put back.
- Changed files come back byte for byte, line endings and all. To make that possible, RunFex keeps a copy of each text file the task changed or deleted, as it was before the run, for 30 days (up to 8 MB per task). Files that often hold passwords or keys, binary files and very large files aren't kept, so they're listed as not put back.
- It writes only inside the task's folder: never through a link or junction, never into `.git` or the other folders it doesn't read, and never while another task is working in the same folder.
- Git tasks can't be put back here, since their work may already be committed or pushed: undo those with git.
- Backups and your downloaded copy leave out the earlier copies, so a task restored from a backup shows its changes but can't put them back.

## Automations

The **Automations** page keeps prompts that run:

- **On a schedule:** every hour, every day, every weekday or once a week, at a time you choose (this computer's local time).
- **Once:** on a date and at a time you pick, for example a long AI team task tonight while you're away. After its run it's kept, marked as run once, until you delete it or give it a new time.
- **Only when you run it:** a saved prompt you start with **Run now**, or from Ctrl+P (type its name). Useful for requests you repeat, like explaining a project or a release checklist.

Each one runs as an assistant task or an AI team task (either optionally in a project folder) or Ask all. An assistant task with a git repository's folder can, for example, commit and push your notes every evening; it runs as a git task (see **Git work**).

- Every run goes through smart routing, shows up in Tasks with live progress, and alerts you when it finishes, like a task you start yourself.
- **Run now** tries one straight away; its switch pauses one without deleting it. **Skip next run** leaves out just the next one (it runs the time after, and the card says a run is skipped); **Don't skip** takes that back.
- **When a run completes, then run** (in an automation's form) chains another automation after it, for example a report and then a check of the report. Only completed runs set it off, never while automations are paused, at most 5 in a row, and a chain can't loop back round. **Duplicate** (the copy button on a card) opens a copy to change.
- Each card shows how its last 10 runs went and how long one usually takes. A repeating automation whose last 3 runs all failed is turned off, with an alert, so it doesn't keep running and failing; turn it back on once you've looked at why. One you run yourself is never turned off.
- **Pause all** stops every scheduled run until you resume, for example while you're travelling or saving your plans' usage. Runs that come due in between are skipped, not caught up, and a one-time run whose time passed is turned off with a note. Saved prompts and Run now still work.
- **Pause automations at the ceiling** (Settings → Budgets) does the same by itself when reported spending passes your monthly ceiling, with an alert saying so. It does it once a month: turn automations back on and they keep running.
- **History** on its card lists its runs, newest first (the latest 50 the app still has), with how each went, how long it took and how you rated it, and a line on how they went overall ("9 of 10 finished runs succeeded · usually takes 3 min").
- Runs happen while the app is open or in the tray. A run that was due while the app was closed is skipped and noted, instead of starting late or several times at once.
- The overview's **Up next** lists the next runs. Start from one of the ideas on the page or write your own.

## Projects

**Projects** in the icon bar shows the folders your AI apps worked in recently, newest first:

- **Where they come from:** the sessions listed on Tasks, which Claude Code, Codex, Gemini CLI and GitHub Copilot CLI record on this computer (this month's, and always at least the last 8 days, up to 60 per app; each session's folder is in its app's own logs, and Gemini CLI writes its project's folder to a `.project_root` file), and the tasks RunFex ran in a folder. Sessions whose app didn't record a folder are grouped last, and projects whose folder has since been deleted wait in a closed section at the bottom.
- **Moved sessions:** a Claude Code session can start in one folder and move to another (the Claude desktop app does this). Claude Code files it under the folder it moved to and only finds it again from there, so that's its project and where Resume runs it.
- **For each project:** which apps worked there and how many sessions each, the tokens they recorded (left out, not counted as zero, where an app doesn't record them), when it was last active, and whether a session is active now. Open one to see its sessions, or **Open folder** in File Explorer.
- **Search** finds projects by name or folder, and sessions by what you first typed in them, their app or model.
- **Open ones stay open:** the projects you open are remembered on this computer until you sign out.
- **Resume** opens a session again in its own app, in a new window in its folder, continuing that conversation. It runs each app's own command: `claude --resume <id>`, `codex resume <id>`, `gemini --resume <id>` or `copilot --resume=<id>`. A session's panel on Tasks has the same button and shows the command. Resume isn't offered when the app didn't record the session's ID or folder, the folder no longer exists, or Claude Code filed the session under a folder it never ran in, and the row says why.

<p align="center"><img src="docs/screenshots/projects.png" width="720" alt="Projects: three project folders, newest first. billing-service is open and active now, with its Claude Code and Codex sessions, their tokens and models, and a Resume button on each"></p>

In the demo, Projects shows sample folders and sessions; Resume and Open folder are off there.

## The map

**Map** in the icon bar on the left shows your setup as a map you can explore:

- **The command center** sits in the middle ("You are here"). Your AI tools are places around it, grouped into regions by company: Anthropic, OpenAI, Google, GitHub and so on.
- **Distance means usage.** The closer a place is to the center, the more you used it this month. A tool with no usage reported sits out at the edge, so nothing is guessed.
- **Routes** run from the center to each place, in its company's color, wider the more requests smart routing sent there in the last 30 days. Dotted routes haven't been used.
- **Layers** you can switch on and off (each switch shows the mark it draws):
  - **Live work:** moving dashes along a route while something runs there, and "N running" under the place's name.
  - **Team hand-offs:** dashed arcs between AIs that passed work to each other in AI team tasks.
  - **Plan limits:** a ring around a place showing how much of its plan limit is used.
  - **Companies:** the regions.
- **Moving around:**
  - The map fills the window. Drag to move, and scroll or pinch to zoom. Names stay readable when it's zoomed out to show everything.
  - **+**, **−** and the compass (which shows the whole map again) sit at the bottom right. A minimap shows where you are; click it to jump.
  - **Search the map** finds a place and flies there.
- **Place cards:** click a place to open its card: status, tokens today and this month, requests routed there, how often its runs finished well, plan limits, and buttons to open it or chat with it.
- **Without a mouse:** with the map focused, the arrow keys move it, **+** and **−** zoom, **0** shows everything, Tab moves between places, Enter opens one and Escape closes its card. **Every place as a list** under the map has the same facts as a table.

## Statistics

The **Statistics** page fits on about one screen:

- A strip of this month's totals: tokens, requests, AI runs, AI team tasks and the busiest day.
- **Your week:** the last 7 days next to the 7 before: work your AIs finished (and how much failed), sessions in your AI apps, automation runs, your ratings, tokens and reported spend, which AI did the work, and what you said was wrong most. **Copy as Markdown** puts it on the clipboard for notes or a message, with figures only, no task names or results.
- **Activity:** the last 12 weeks of work your AIs ran here, a square per day, darker for busier days (one color, lighter to darker). Each square says its day and how many finished and failed.
- **CSV** on Activity saves those 84 days as a spreadsheet file.
- **By tag** shows each of your tags with how many tasks have it, how many finished and failed, and when one was last updated. Pick a tag to see its tasks.
- **CSV** on Alerts saves every alert in the list as a spreadsheet file, and **Save as Markdown** in Compare saves the two results side by side.
- Tokens per day for 30 days with a 7-day average, and each tool's share of this month's tokens.
- How each AI did on the work it ran here: success rate, typical time, how often its work passed the first review, approvals it gave, and how you rated its work.
- What your ratings taught Automatic: for each kind of work, how far your ratings lean it toward or away from each AI, what you said was wrong most, and your latest ratings, each a link to what you rated. See all lists every rating, newest first, filtered by AI, kind of work or Good and Not good, removes any one (with Undo), and downloads them as CSV. Above them, recent work waiting for your rating.
- What kinds of requests you send, where Automatic sent them, and how much input each tool reused from its cache.
- The latest routing decisions with their reasons (the rest are one click away).

Every figure comes from reported usage, runs here and routing decisions; nothing is estimated. A tool keeps the same chart color on Statistics and Usage & Costs, the colors are checked to stay distinguishable for color-blind readers, and every chart has its figures beside it or in a table. With more than six tools, the smallest are grouped as one gray "other tools" part instead of repeating a color.

## Task ETAs and the watcher

For every running task, the app works out an expected finish and says what it's based on:

1. **Reported:** the task sent an `eta`.
2. **From its progress:** a line fitted through its recent `progress` reports, extended to 100%.
3. **From earlier runs:** the usual length of finished runs with the same name on the same tool.

If none of these is available, the app shows "No finish estimate yet" rather than a guess. Every minute it also checks for two kinds of problems and raises an alert for each one (both can be switched off in Settings):

- **Stalled:** a task that reports progress regularly has gone quiet for much longer than usual.
- **Overdue:** a task is well past its expected finish.

## Cloud Runner (your app in Google AI Studio)

Automations and background tasks run while RunFex is open. For work that should keep going while your computer is off, build **RunFex Cloud Runner** in your own Google AI Studio and connect it here:

- **The runner** is a small web app in your AI Studio. You sign in with Google and give it Gemini jobs; each runs on its server and keeps its result, any error and its token counts. The first Google account to sign in becomes its owner, and only the owner and the people they add can run jobs, so publishing it doesn't let anyone else spend your Gemini quota.
- **Connecting it, by signing in:** in RunFex, **Settings → Cloud sync**, enter your runner's address (as your browser shows it, like `your-runner.ai.studio`) and choose **Sign in with Google**. Your browser opens the runner; sign in there with Google and click **Allow**. The runner sends the browser back to RunFex's own address (127.0.0.1) with a one-time code, and RunFex swaps the code for an access key directly with the runner, proving with a secret only it holds (PKCE) that it started the sign-in. You never see or copy the key, and the runner lists it under the desktop connection tab, labelled with the computer's name, where you can revoke it. The runner only sends codes to this computer's own address, and a code works once, within five minutes. Signing in again (when a key was revoked, say) gives the same connection a new key.
- **Connecting it with an access key:** in the runner, open the desktop connection tab and create an access key (shown once; the runner keeps only a scrambled copy). In RunFex, **Connect a tool → Cloud Runner (AI Studio)** and paste the feed URL, a space, then the key.
- **What you see here:** its jobs on Tasks (status, result and errors), with an alert when one fails, the map and Usage & Costs (Gemini's token counts per day and model), at each sync of API tools. The first sync brings in earlier jobs quietly, without an alert for each.
- **Its Overview page:** signing in to the runner opens on an Overview of RunFex on each of your computers: tokens, requests and AI runs this month, tokens per day for 30 days, how each AI is doing, what you ask for, your AI apps' connection status, whether backups are working, and the runner's own cloud jobs. See [Usage stats on the runner](#usage-stats-on-the-runner).
- **What's shared:** RunFex sends the runner only the access key over HTTPS (and, when you sign in, the one-time code and this computer's name), and only reads. It can't start, stop or change jobs there. Revoke the key in the runner to cut RunFex off. With cloud sync on (below), it also sends encrypted copies of your data, and with usage stats on, a summary of counts for the Overview page.

### Cloud sync

**Settings → Cloud sync** keeps an encrypted copy of your data in the runner, so another computer can pick up where this one left off:

- **What's in a copy:** what a backup file holds: tools, tasks and their results, conversations, alerts, automations and settings. Never your password, API keys or ingest tokens.
- **Encrypted here:** each copy is compressed and encrypted on this computer with AES-256-GCM, using a key made from your passphrase with scrypt. The passphrase never leaves this computer and isn't stored; RunFex keeps the key made from it, encrypted like your API keys. The runner stores data it can't read, in your own Google Cloud project, and keeps the newest five copies plus one a day for the week before.
- **While RunFex is closed:** nothing runs once its window closes, so backups wait. With cloud sync on, the card offers **Keep running in the tray** (and starting at sign-in), so copies keep going up.
- **Turning it on:** connect the Cloud Runner first (signing in is enough, see above), then choose a passphrase (at least 10 characters). It uses the connection's access key, so there's nothing else to paste. The first copy goes up straight away. **Back up now** uploads one at any time.
- **When copies go up:** a couple of minutes after you change something (once you stop, so a burst of changes goes up as one copy, and never more often than every five minutes), once an hour if anything else changed, and a last copy when RunFex quits or installs an update, if something changed since the last one. Nothing goes up when nothing changed.
- **Where it stands:** the status bar says when the last copy went up, or when your changes will; click it to open the card.
- **When the runner can't be reached** or is busy, RunFex tries again after 5, 15, 30 and 60 minutes, and the card says when. It only raises an alert once that has lasted an hour. A problem that needs you, such as a revoked key, alerts at once; **Sign in with Google again** on the card fixes that one.
- **One passphrase for all your computers:** turning cloud sync on checks your passphrase against the newest copy already in the runner and tells you if it doesn't open it, so your computers don't end up with copies that need different passphrases.
- **On another computer:** install RunFex and create its account; the welcome screen links to **Bring it here from your Cloud Runner**. In **Settings → Cloud sync**, enter your runner's address, choose **Sign in with Google** and click **Allow** in the browser. RunFex connects and lists the copies (or, if there are none yet, asks for a passphrase straight away); pick one, and enter its passphrase and your RunFex password. The restore keeps that computer's Cloud Runner connection, and turns on cloud sync with the same passphrase unless you untick it.
- **Forgot the passphrase?** It can't be recovered, and nobody can open the copies without it. Turn cloud sync on with a new passphrase and tick **Start over with this passphrase**; new copies use it, so use it on your other computers too.
- **Deleting copies:** **Copies in the cloud → Delete all** in RunFex, or the backups card in the runner. Turning cloud sync off stops uploads and forgets the key; copies already in the cloud stay until you delete them. A file restore keeps the Cloud Runner connection while cloud sync is on, so syncing carries on.
- **Cost:** the runner stores copies in Firestore in your own Google Cloud project. With billing off there, Google can't charge for it; if storage ever ran past the free quota, uploads would fail with a message rather than cost anything.

### Usage stats on the runner

With a Cloud Runner connected, RunFex sends a small summary for the runner's **Overview** page, so you can see how RunFex on each computer is doing from any browser:

- **What's in it:** counts and dates only: tokens and requests this month by AI app, tokens per day for 30 days, AI runs and how they went, how each AI is doing (runs, success rate, typical time, your ratings), the kinds of things you asked for and which AI answered, each AI app's connection status, and whether cloud sync is backing up, under this computer's name.
- **What's never in it:** prompts, answers, task, project or folder names, files or keys. An AI app is named by the app itself, not by what you called the connection. The runner checks every field against a fixed list and drops anything else.
- **When:** it's checked every 10 minutes and goes up when something changed, and every 20 minutes otherwise while RunFex runs, so the Overview shows when each computer last checked in.
- **Turning it off:** **Settings → Cloud sync → Show this computer's usage stats there**. Turning it off also asks the runner to remove this computer's stats; you can remove any computer's stats on the Overview page too.

## Sign-in & security

The sign-in page asks for your username and password, or offers **Continue with Google** once you've linked a Google account. After the first time it greets you by name, so you only type your password (**Not you?** shows the username box again). **Sign-in & security** in the icon bar has the rest:

- **Password.** Change it there (everyone else signed in is signed out). New passwords need 12+ characters, can't be a common password, and can't contain your username. A strength bar and rule ticks show as you type. Passwords are stored as scrypt hashes (N = 2^17); one saved by an older version is redone at that cost the next time you sign in.
- **Two-step verification.**
  - Scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and others), or type in the key.
  - Signing in with your password then also needs the 6-digit code. Each code works once.
  - You get ten recovery codes (like `7KQ4-M2XP-R9TB`), each working once, for when you don't have your phone. They're shown once, and only salted scrypt hashes of them are kept.
  - The authenticator secret is encrypted on this computer.
- **Sign in with Google.** Google needs to know which app is asking, so you register the app once in your own Google Cloud account (free):
  1. Open [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials) and pick or create a project.
  2. If asked, set up the consent screen: app name "RunFex", audience **External**, your email as the contact. Add the Google account you'll use under **Audience → Test users**.
  3. **Create credentials → OAuth client ID**, type **Desktop app**.
  4. Paste the client ID and secret into **Sign-in & security**, then **Link a Google account**. Saving or removing the client and linking an account each ask for your RunFex password.
- **How Google sign-in works:**
  - Google's page opens in your normal browser, because Google doesn't allow sign-in inside app windows. You pick your account there, and the app window signs you in.
  - It uses the authorization code flow with PKCE, a one-time state and nonce, and a direct code exchange with Google. It checks the ID token's RS256 signature against Google's published keys, and the issuer, audience, expiry and verified email.
  - A Google account signs in only once it's linked to your account here; it never creates one. The browser tab that finishes sign-in never holds a session.
  - When two-step verification is on, signing in with Google asks for its code too.
  - **Forgot your password?** Right after signing in with Google (and its code, when two-step is on), you can set a new one without the old one.
- **Signed-in sessions.** Every session is listed, with its device, how you signed in, when it started and when it was last active. Sign out any of them, or everywhere else.
  - "Keep me signed in" lasts 30 days.
  - Without it, a session ends when the app closes, or after 12 hours without use.
- **Limits and alerts.**
  - Sign-in is limited to 10 tries per address per 15 minutes, and 20 wrong passwords lock the account for 15 minutes.
  - A wrong username takes as long to reject as a wrong password, and made-up usernames lock out the same way, so usernames can't be probed.
  - Wrong webhook (ingest) tokens are limited per address too.
  - Downloading your data, restoring a backup and deleting everything each ask for your password again.
  - Running the server for other computers (`HOST=0.0.0.0`) over plain HTTP prints a warning: put it behind HTTPS and set `ACC_TRUST_PROXY=1` or `ACC_SECURE_COOKIE=1`, so the sign-in cookie is only sent over HTTPS.
  - Each new sign-in, password change and two-step change raises a **Sign-in and security** alert.

## Privacy & data

RunFex keeps everything in one folder on your computer. There's no analytics, tracking or advertising, and nothing goes to the makers of this app. **Privacy & data** in the icon bar shows:

- **What's kept here:** counts of everything stored, the folder, and the database size. Only counts are shown, never the content.
- **Where data goes:**
  - To the AI you use, under your own account with that company, only when you chat, run a task or an automation, or the AI writes the summary. Ask all sends the same request to every connected AI.
  - To the usage APIs you connected with a key.
  - To your Cloud Runner, if you connect it: its access key; with cloud sync on, encrypted copies of your data that only your passphrase opens; and with usage stats on, a summary of counts for its Overview page, never prompts, answers, names or keys.
  - To GitHub for the update check.
  - Nowhere else.
- **Controls:**
  - **Keep finished work for** deletes finished tasks and their results, conversations, alerts, activity and routing notes older than 30, 90 or 180 days or a year, once a day. It asks first, saying how much goes now. Running work, tasks you pinned, automations, tools and the daily usage numbers stay.
  - **Sessions from AI apps** can be hidden, or listed without what you first typed in them.
  - **Ratings** are deleted with the task or conversation they rate. **Remove** on a rating in Statistics → See all deletes that one (**Undo** puts it back for 10 minutes, from memory only), **Clear all ratings** deletes them all, and **Let my ratings steer Automatic** in Settings turns off their effect.
- **Your copy:** download everything as a readable JSON file, without your password or keys. It asks for your password first.
- **Restoring a backup** asks for your password, and treats the file as untrusted: every setting goes through the same checks as the Settings page (a value that fails keeps your current one), and automations come back switched off, with any folder checked, for you to look over and turn on.
- **Delete everything:** after your password and typing DELETE, erases your account, tools and keys, usage, tasks and results, conversations, alerts, automations, settings and the app's working folders, and compacts the database so nothing lingers in it. The app then starts over with a new setup code. The AI apps you connected keep their own history; manage that in each app.
- **About:**
  - AI-written content is labelled with the AI that wrote it (chat replies, task results, team work, merged answers, the summary), and can be wrong.
  - The app isn't affiliated with Anthropic, OpenAI, Google, GitHub, Microsoft, Anysphere or Perplexity. Their names identify the tools you connect, and the colored initials aren't their logos.
  - The open-source software it includes is listed with its licences.

The interface loads nothing from other sites. Its typeface (Inter, SIL Open Font License) ships with the app, so opening it never contacts a font service, and the Content Security Policy allows only the app's own origin.

**Accessibility:**
- **Keyboard:** a "Skip to content" link appears first when you press Tab, and every control works with the keyboard. Dialogs keep focus inside them and return it to where you were when they close, and a page that refreshes itself keeps focus on the control you were on.
- **Screen readers:** errors are announced right away, other messages politely, and the map has a table alternative.
- **Readability:** secondary text meets WCAG AA contrast in both themes.
- **Motion:** "Reduce motion" in Windows turns off the animations.

## Security notes

- Changes require the session cookie plus an `x-acc-request` header, which blocks cross-site requests.
- The ingest endpoint takes only its own bearer token, compared by hash. The MCP bridge endpoint takes only the random token of a run in progress, and stops working when the run ends.
- Content Security Policy allows scripts only from the app itself. All reported text is escaped before display.
- The server listens on localhost by default. Before exposing it beyond your machine, put it behind HTTPS. Listening on this computer only, it also answers only requests addressed to `127.0.0.1` or `localhost`, so a web page that points its own domain at your computer (DNS rebinding) is turned away.
- Passwords are stored as salted scrypt hashes; sign-in is rate-limited per address and per account; session cookies are HttpOnly and SameSite=Strict (and Secure over HTTPS). Changing the password, turning off two-step verification, unlinking Google and erasing all data each ask for the password again.
- Responses carry `Permissions-Policy` (no camera, microphone or location), `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`, and API responses aren't cached.
- The interface makes no requests to other sites: fonts and the chart library ship with the app.
- Git tasks: the AI apps' own permission rules allow git and nothing else, and refuse `git reset`, `git clean` and history rewrites; they match command names, not flags. The push check is a git hook set through the environment of that one run (`GIT_CONFIG_COUNT` → `core.hooksPath`, `server/local/git-guard.js`), so nothing in your repository or git settings changes. These limits stop mistakes, not a determined program: `git push --no-verify` skips hooks, so the task's instructions forbid it and Claude Code refuses it up front, but GitHub Copilot's rules can't tell it apart from a normal push.
- Prompt injection: text from other programs (task results, session titles, files) can try to steer an AI. Beyond telling the AIs to treat it as data, the riskiest action is blocked in code: the chat can start a task in a folder (which can change files or run git) only for a folder path you typed in that conversation yourself. Tested live with a planted "force-push this repository" instruction: nothing started.
- AI apps are started without a shell (prompts can't become commands) and without RunFex's own settings in their environment (`ACC_*`, such as `ACC_MASTER_KEY`). The app's functions reach them through a per-run bridge with a random token that stops working when the run ends.
- AI apps run as your Windows user, so whatever their own rules allow them to read, they can read; RunFex limits each run to the access the task needs (none, read, edit, or git) in the folder you chose. Keep API keys in RunFex (encrypted at rest) rather than in plain files in folders you give to AI tasks.
- Restoring a backup replaces everything, so it asks for your password again, like erasing.
- **The AI team's check** is the one place RunFex runs a program in your folder, and only the command you typed for that folder: no AI can set or change it, an AI team the chat starts has no folder (so no check), and the command runs without a shell. It does run the project's code, including the AI's changes, so it's off until you choose a command, and when the AI changed a file that decides what the command runs, the team waits for your OK. The check's output goes to the AIs as data, with instructions to treat it that way.
- **What a task changed** is worked out by reading files, never by running git or anything else in the folder, so a repository's own settings (hooks, filters, `fsmonitor`) can't make RunFex run a program. Links and junctions are never followed out of the folder, and only the files' differences are kept, on this computer.
- **Put back** writes only files it recorded for that task, only inside the task's folder, and only when each file is still exactly as the task left it. Recorded paths that could lead out of the folder (`..`, links, junctions, drive or stream names) or into `.git` are refused, and a backup can't supply what Put back writes.
- **Ratings** are only ever set by you, in the interface: no AI, assistant tool or automation can rate work, so an AI can't vote for itself. A rating can only be given to work that AI really did on that task (or a reply it really wrote), and restoring a backup checks every rating again the same way. Downloaded ratings put an apostrophe before any title that starts like a spreadsheet formula, since titles can come from what an AI wrote.
- Task names, errors and results that come from other tools are passed to Claude as data, and its instructions say to treat them that way. Background tasks get only read access plus progress reporting, so text inside a reported task can't make one change your settings.

## Run it as a server

Requires Node.js 22.13 or later (it uses the built-in `node:sqlite`).

```bash
npm install
npm start
```

Open http://127.0.0.1:4317. On first run the server console prints a one-time **setup code**; enter it in the browser to create the single account. Server mode keeps its own data in `./data`, separate from the desktop app.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4317` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` to open it from your phone on the same network, ideally behind HTTPS. |
| `ACC_MASTER_KEY` | generated into `data/master.key` | 32-byte key (64 hex chars or base64) that encrypts stored API keys. Back it up. |
| `ACC_DATA_DIR` | `./data` | Where the SQLite database lives |
| `ACC_TRUST_PROXY` | off | Set to `1` behind a reverse proxy so secure cookies work |

Run the tests with `npm test`. They are offline; provider APIs are mocked.

## What each integration can see

| Tool | Usage | Cost | Limits | Tasks |
| --- | --- | --- | --- | --- |
| Claude Code (your Claude account) | Its logs, by model | Not shown (plan) | Not available | Its sessions |
| Codex (your ChatGPT account) | Its logs, by model | Not shown (plan) | Plan limits from its logs | Its sessions |
| Gemini CLI (your Google account) | Its logs, by model | Not shown (plan) | Not available | Its sessions |
| Gemini (Antigravity) (your Google account) | Not available | Not shown (plan) | Not available | Not available |
| GitHub Copilot (your GitHub account) | Its logs, where recorded | Not shown (plan) | Not available | Its sessions |
| Cursor (your Cursor account) | Not available | Not shown (plan) | Not available | Not available |
| Claude API (Admin key) | API, by model | API, by model | Your budget | Your scripts |
| OpenAI API (Admin key) | API, by model | API, daily total | Your budget | Your scripts |
| Cloud Runner (your AI Studio app) | Its feed, by model | Not reported | Your budget | Its jobs |
| Custom agent / automation | Your scripts | Your scripts | Your budget | Your scripts |
| Perplexity, and tools added by hand in earlier versions | You log it | You log it | Your budget | Your scripts |

- **Plan limits** (ChatGPT, Claude.ai, Cursor, Copilot) are not available through these providers' APIs, so they are not shown. The exception is Codex, which writes your ChatGPT plan's usage limits to its own logs.
- **Anthropic** data comes from the Usage and Cost Analytics API. It usually arrives within 4 hours and can take up to 24, so today's figures often look low. The app shows how recent the data is.
- **Tasks** are not exposed by any provider's usage API. They come from your own agents through the ingest endpoint below.
- **Task controls** (pause, resume, cancel, restart) are not supported by any integration yet. The UI shows them as unavailable.

## Reporting tasks and usage from your scripts

Each tool has an ingest token, shown once when you add the tool and replaceable from its detail panel.

```bash
curl -X POST http://127.0.0.1:4317/api/ingest/<tool-id> \
  -H "Authorization: Bearer <ingest-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "tasks": [
      {"id": "run-42", "name": "Nightly report", "status": "running", "progress": 40,
       "started_at": "2026-11-17T21:00:00Z", "eta": "2026-11-17T21:20:00Z"}
    ],
    "usage": [
      {"day": "2026-11-17", "model": "claude-opus-5-5", "input_tokens": 120000, "output_tokens": 30000, "requests": 42, "cost_usd": 1.85}
    ]
  }'
```

- `status` is one of `running`, `queued`, `scheduled`, `completed`, `failed`. Send `scheduled_for` with scheduled tasks and `error` with failed ones.
- Send `progress` (0–100) with each update of a running task so the app can estimate when it will finish and notice if it stalls. `eta`, `step` (what it's doing now) and `result` (text output, up to 20,000 characters) are optional.
- Re-sending the same task `id` updates it. A usage row sets that day's totals for that model. Rows don't add up.
- A single task can also be sent as `{"task": {...}}`.

## Adding an integration

Add a module in `server/adapters/` and list it in `server/adapters/index.js`. The comment at the top of that file describes the shape: metadata, a `capabilities` map that states honestly what the service exposes, plain-language `notes`, and optional `test()` and `sync()` functions that return daily rows. The UI, alerts and summary pick it up without other changes.

## How it fits together

- `electron/main.js`: the desktop shell. It starts the server inside the app, opens the window, and passes the first-run setup code straight to the window.
- `server/app.js`: Express server, security headers, routing. `server/index.js` runs it from the command line.
- `server/auth.js`: single account, scrypt passwords, HttpOnly SameSite=Strict session cookies, login throttling.
- `server/crypto.js`: AES-256-GCM encryption for stored keys. Keys are never sent back to the browser, only a short hint.
- `server/sync.js`: every minute, syncs API tools that are due (every 30 minutes by default), runs alerts, and refreshes the summary.
- `server/alerts.js`: budget warnings and limits, total-spend ceiling, spending spikes, upcoming scheduled tasks. Each alert is created only once.
- `server/summary.js`: the daily summary. With a Claude API key in Settings it is written by Claude Opus 5.5 (refusal fallback enabled). Without one, it is built from your data by fixed rules.
- `server/adapters/local.js`: Claude Code, Codex and Gemini CLI: sign-in checks, log reading, and how to run a prompt through each one.
- `server/adapters/cloud-runner.js`: the Cloud Runner connection: reads your AI Studio runner's feed (jobs and daily tokens) with the access key you created there.
- `server/projects.js`: Projects: sessions and folder tasks grouped by folder, and Resume, which opens a session in its own app and folder with that app's resume command.
- `server/cloud-link.js`: connecting the Cloud Runner by signing in: opens the runner's /connect page, takes the browser back on this app's own address, and swaps the one-time code for an access key with PKCE.
- `server/cloud-sync.js`: cloud sync: encrypts a backup with a key made from your passphrase (scrypt, AES-256-GCM), uploads it to the runner's backup storage next to its feed a couple of minutes after you change something, hourly otherwise and before the app quits, tries again after failures that may pass, and lists and restores copies.
- `server/cloud-stats.js`: usage stats for the runner's Overview page: a summary of counts and RunFex's own labels, sent with the Cloud Runner connection's key when it changes.
- `server/local/cli.js`: finds and runs those apps without a shell (npm's `.cmd` launchers are unwrapped), and opens sign-in and install windows.
- `server/local/logs.js`: readers for their session logs. Each file is parsed once and cached until it changes.
- `server/local/mcp-bridge.cjs`: the MCP server a CLI starts to reach the app's functions during a run.
- `server/engine-list.js`, `server/engines.js`: which AI the assistant uses, and running a prompt through a CLI with the bridge.
- `server/assistant.js`: the chat. It runs the tool-use loop (API key) or a CLI run, and streams replies to the browser as newline-delimited JSON.
- `server/assistant-tools.js`: the app functions the assistant can call. Read-only tools are available everywhere; actions are available only in the chat.
- `server/runner.js`: background tasks the assistant carries out, with a queue, cancel/retry and follow-ups.
- `server/updates.js`: checks GitHub for a newer release, and downloads and verifies the installer for the desktop app to run.
- `server/auth.js`: your account, sign-in (password, two-step codes, Google), sessions and the Sign-in & security routes.
- `server/totp.js`: authenticator codes (RFC 6238) and recovery codes. `server/google-auth.js`: Sign in with Google (OpenID Connect with PKCE, ID token checks).
- `server/privacy.js`: what the app keeps and where data goes, retention clean-up, session privacy, and erasing everything.
- `public/map.js`: the interactive map: its model (places, routes, regions, hand-offs) and the pan, zoom and search.
- `server/team.js`: AI team tasks (who does each role, the plan → build → review → debug → fix → final check stages, the check runs between them, hand-overs when an AI fails, picking up a stopped task) and Ask all (parallel answers without waiting on a slow one, then a combined one).
- `server/checks.js`: the AI team's check: reading the command you typed (no shell), running it in the folder with a time limit, and which changed files mean it asks you first.
- `server/ratings.js`: your Good / Not good ratings (results, Ask all answers and combined answers, each AI's part in a team, chat replies) with the reasons you gave, what can be rated on a task, and how they lean smart routing for each kind of work.
- `server/search.js`: search inside everything for Ctrl+P: results, AI team and Ask all outputs, conversations, changed files and automations.
- `server/folders.js`: which folders have work running in them, so tasks run side by side but never two in the same folder.
- `server/backup.js`: backups as a JSON file (tools, tasks, conversations, alerts, automations and settings), without secrets, and restoring them.
- `server/automations.js`: saved prompts that run on a schedule, once, or when you start them, and pausing them all; the scheduler in `server/sync.js` starts the ones that are due every minute.
- `server/changes.js`: what a task changed in its folder: reads the folder before and after the run (files only, no programs), keeps each changed file with a line diff, and puts the changes back when you ask.
- `server/router.js`: smart routing: what kind of task a request is, and which ready AI suits it best, weighed for plan headroom, cost, recent failures, your ratings and spread.
- `server/local/git-guard.js`: the push check for git tasks: a hook, set only in that run's environment, that refuses pushes which would overwrite or delete history on the remote, then runs the repository's own hook.
- `server/blocked.js`: AI apps that are signed in but whose account can't use them (Gemini CLI with a personal Google account): marked not ready, with the reason, until the sign-in changes or you press Check again.
- `server/stats.js`: the Statistics page's figures, including what your ratings taught Automatic, every rating a page at a time, and one AI's ratings for its page.
- `server/eta.js`: progress history, finish estimates, and stall and overdue detection.
- `server/claude.js`: the shared Claude API client, the built-in assistant tool, and token recording.
- `scripts/dev-fake-claude.js`: development only. It runs the server against a scripted stand-in for Claude, so you can click through the chat without an API key.
- `test/fixtures/fake-claude.mjs`: a stand-in for the Claude Code CLI that the tests run the whole sign-in path against, MCP bridge included.
- `server/state.js`: builds the single payload the UI renders. `server/demo.js` returns sample data in the same shape, flagged `demo: true`.
- `public/`: the frontend, plain JavaScript with Chart.js. Desktop gets an editor-style workbench (icon bar, explorer, tabs, status bar, command palette, chat panel); phones get a bottom tab bar.

## License

RunFex is released under the [MIT License](LICENSE). It bundles open-source packages under their own permissive licenses (MIT, Apache-2.0, BSD, ISC, and the SIL Open Font License for the Inter font); each package's license text ships with it in the app.
