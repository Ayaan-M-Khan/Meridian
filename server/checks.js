/**
 * The check step of an AI team working in a folder: a command you choose for that folder (your tests, a linter, a
 * build), which Meridian runs after the builder's changes and again after the fixes. The reviewer and debugger see its
 * output, and a failing check sends the team on to fix it, so "looks right" becomes "passes".
 *
 * What keeps it safe enough to run on its own:
 * - Only the exact command you typed for that folder, never one an AI suggests. It runs without a shell (one program
 *   and its arguments), in the folder, with a time limit, and without Meridian's own settings in its environment.
 * - A check runs code in the folder, including code the AI just wrote. That's the point of it, so it's off until you
 *   choose a command, and the form says so.
 * - When the AI changed a file that decides what the command runs (package.json's scripts, a Makefile, a test config,
 *   or the script the command names), the team stops and asks you before running it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getRaw, setRaw } from './db.js';
import { IS_WIN, resolveCli, runCli } from './local/cli.js';
import { HttpError } from './util.js';

export const CHECK_TIMEOUT_MS = 10 * 60_000;
const OUTPUT_KEEP = 12_000;

/** Splits a check command into a program and its arguments, the way you'd type it (double quotes group words). */
export function parseCommand(text) {
  if (text == null) return null;
  if (typeof text !== 'string') throw new HttpError(400, 'Type the check command.');
  const s = text.trim();
  if (!s) return null;
  if (s.length > 300) throw new HttpError(400, 'Keep the check command under 300 characters.');
  const args = [];
  let cur = '';
  let quoted = false;
  let started = false;
  let shell = false; // &&, |, >, ; and the like outside quotes: shell syntax, which is never run
  for (const ch of s) {
    if (ch === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && /\s/.test(ch)) {
      if (started) args.push(cur);
      cur = '';
      started = false;
    } else {
      if (!quoted && /[|&<>;]/.test(ch)) shell = true;
      cur += ch;
      started = true;
    }
  }
  if (quoted) throw new HttpError(400, 'A quote in the check command isn’t closed.');
  if (started) args.push(cur);
  if (shell) throw new HttpError(400, 'Use one program and its arguments, like npm test. Shell features such as &&, | and > aren’t run.');
  if (!args[0]) throw new HttpError(400, 'Start the check command with the program to run, like npm or pytest.');
  return args;
}

const isInside = (root, p) => {
  const rel = path.relative(root, p);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** The program a check runs: one on PATH (npm, pytest, cargo…), or a program inside the folder. */
function resolveProgram(name, folder) {
  if (/[\\/]/.test(name)) {
    const full = path.resolve(folder, name);
    if (!isInside(folder, full) || !fs.existsSync(full)) throw new Error(`${name} isn’t in the folder.`);
    if (IS_WIN && /\.(cmd|bat|ps1)$/i.test(full)) throw new Error(`Windows won’t run ${path.basename(full)} without a shell. Use, for example, cmd /c ${name}`);
    return { command: full, prefix: [], env: {} };
  }
  const cli = resolveCli(name);
  if (!cli) throw new Error(`${name} isn’t installed, or isn’t on PATH.`);
  return cli;
}

// Files that decide what a check command runs: a change to one by the AI means the check waits for your OK.
const DEFINES = [
  /^package\.json$/i, /^\.npmrc$/i, /^(gnu)?makefile$/i, /\.mk$/i, /^justfile$/i, /^taskfile\.ya?ml$/i,
  /^pyproject\.toml$/i, /^setup\.(py|cfg)$/i, /^tox\.ini$/i, /^pytest\.ini$/i, /^noxfile\.py$/i, /^conftest\.py$/i,
  /^cargo\.toml$/i, /^build\.rs$/i, /\.(csproj|fsproj|vbproj|sln|props|targets)$/i, /^cmakelists\.txt$/i,
  /^(build|settings)\.gradle(\.kts)?$/i, /^pom\.xml$/i, /^go\.mod$/i, /^deno\.jsonc?$/i, /^bunfig\.toml$/i,
  /^(jest|vitest|vite|webpack|babel|playwright|karma|mocha|rollup)\.config\./i, /^\.mocharc/i, /^\.babelrc/i,
];

/** Whether a changed file (path relative to the folder, with /) decides what this check runs. */
export function definesCheck(rel, args) {
  const name = rel.split('/').pop();
  if (DEFINES.some((re) => re.test(name))) return true;
  const norm = (a) => a.replace(/\\/g, '/').replace(/^\.\//, '');
  return args.some((a) => /[\\/]|\.\w+$/.test(a) && norm(a).toLowerCase() === rel.toLowerCase());
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** Runs a check in a folder. Resolves { ok, code, output, timed_out, ms }; throws when the program can't start. */
export async function runCheck(args, folder, { signal, timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const prog = resolveProgram(args[0], folder);
  const t0 = Date.now();
  // CI and NO_COLOR keep test runners from waiting for input or colouring their output.
  const r = await runCli(prog, args.slice(1), { cwd: folder, timeoutMs, signal, env: { CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' } });
  if (r.aborted) throw Object.assign(new Error('Cancelled.'), { name: 'AbortError' });
  // What it printed, then its errors (each in its own order; a pipe doesn't say how the two interleaved).
  const out = [r.stdout, r.stderr].map((x) => x.replace(ANSI, '').trimEnd()).filter(Boolean).join('\n').trim();
  return {
    ok: r.code === 0 && !r.timedOut,
    code: r.code,
    timed_out: r.timedOut,
    output: out.length > OUTPUT_KEEP ? `…\n${out.slice(-OUTPUT_KEEP)}` : out,
    ms: Date.now() - t0,
  };
}

// The command you chose for each folder, remembered for the next AI team task there.
const key = (folder) => path.resolve(folder).toLowerCase();
export const checkFor = (folder) => (folder ? (getRaw('checks') ?? {})[key(folder)] ?? null : null);
export function saveCheck(folder, command) {
  if (!folder) return;
  const all = { ...(getRaw('checks') ?? {}) };
  if (command) all[key(folder)] = command;
  else delete all[key(folder)];
  setRaw('checks', all);
}
