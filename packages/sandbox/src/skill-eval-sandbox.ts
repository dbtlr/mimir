/**
 * One skill-eval run's disposable world: a local-sandbox installation of the
 * candidate binary paired to a disposable board host, a Git working copy and an
 * agent environment whose PATH resolves `mimir` to that installation alone.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { installBinary } from '../../core/src/installation/index';
import { readSandboxAuthority } from '../../core/src/sandbox-authority';
import { startBoardHost } from './board-host';
import type { BoardHost } from './board-host';
import { SandboxError } from './failures';
import { capture, command, isolatedEnvironment, privateJson } from './process';

export type Harness = 'claude' | 'codex';
export const CODEX_BOARD = 'mimir.invalid';

export type EvalSandbox = {
  board: BoardHost;
  root: string;
  work: string;
  /** The candidate, paired to the board. */
  binary: string;
  /** What `mimir` runs in the agent's shell; absent when that finds none. */
  shellMimir?: string;
  env: NodeJS.ProcessEnv;
  /** Run the sandbox `mimir` in the working copy; resolves stdout, rejects on failure. */
  mimir: (args: string[]) => Promise<string>;
};

/**
 * The agent's PATH: the sandbox's `bin` first, then the caller's PATH minus
 * every directory that holds some other `mimir`, so no shell profile ordering
 * can put a live binary ahead of the candidate.
 */
export function agentPath(sandboxBin: string, callerPath: string): string {
  const rest = callerPath
    .split(':')
    .filter((dir) => dir !== '' && dir !== sandboxBin && !existsSync(join(dir, 'mimir')));
  return [sandboxBin, ...rest].join(':');
}

/**
 * Whether a variable carries the calling session's agent identity: Claude Code's
 * markers, and the T3 thread that would otherwise win harness detection.
 */
function isCallerAgentVariable(key: string): boolean {
  return key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_') || key === 'T3CODE_THREAD_ID';
}

/** The eval agent's environment: the caller's, isolated and without the caller's agent identity. */
export function agentEnvironment(root: string, harness: Harness): NodeJS.ProcessEnv {
  const env = isolatedEnvironment();
  env.PATH = agentPath(join(root, 'bin'), env.PATH ?? '');
  env.XDG_STATE_HOME = join(root, 'state');
  // A nested harness must not believe it runs inside this session's agent.
  for (const key of Object.keys(env)) {
    if (isCallerAgentVariable(key) || key.startsWith('GIT_')) {
      delete env[key];
    }
  }
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_NOSYSTEM = '1';
  if (harness === 'codex') {
    // Codex reads user skills and AGENTS.md from HOME and CODEX_HOME. Both point
    // into the sandbox; only the login token is linked in.
    env.HOME = join(root, 'home');
    env.CODEX_HOME = join(root, 'codex-home');
  } else {
    const bypass = [env.no_proxy ?? env.NO_PROXY, '127.0.0.1'].filter(Boolean).join(',');
    env.NO_PROXY = bypass;
    env.no_proxy = bypass;
  }
  return env;
}

async function git(work: string, env: NodeJS.ProcessEnv, args: string[]): Promise<void> {
  await command(['git', '-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', ...args], {
    cwd: work,
    env,
  });
}

/**
 * A `mimir` that answers as a shell does for a missing command. Claude keeps the
 * operator's HOME, whose shell profile can add the directory of a live `mimir`
 * back to PATH. This one stands before it.
 */
const WITHHELD_CLI = '#!/bin/sh\necho "mimir: command not found" >&2\nexit 127\n';

/** The operator's Codex login file. */
const codexLogin = (): string =>
  join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'auth.json');

/** A local sandbox installation's directories under `root`, and the file that names them. */
async function createAuthority(root: string) {
  const paths = {
    cache: join(root, 'cache', 'mimir'),
    config: join(root, 'config', 'mimir'),
    data: join(root, 'data', 'mimir'),
  };
  for (const path of Object.values(paths)) {
    await mkdir(path, { mode: 0o700, recursive: true });
  }
  const authorityFile = join(root, 'authority.json');
  await writeFile(
    authorityFile,
    `${JSON.stringify({ id: randomUUID(), kind: 'local', paths, root, version: 1 }, null, 2)}\n`,
    { mode: 0o600 },
  );
  readSandboxAuthority(authorityFile);
  return { authorityFile, paths };
}

/**
 * Build the run's world; `files` seeds the working copy and its first commit.
 * `withholdCli` keeps the candidate out of the agent's shell, for a run that
 * compares MCP tools alone.
 */
export async function withEvalSandbox<T>(
  options: {
    root: string;
    binary: string;
    harness: Harness;
    files: Record<string, string>;
    withholdCli?: boolean;
  },
  use: (sandbox: EvalSandbox) => Promise<T>,
): Promise<T> {
  await mkdir(options.root, { mode: 0o700, recursive: true });
  const root = realpathSync(options.root);
  const { authorityFile, paths } = await createAuthority(root);
  const onPath = join(root, 'bin', 'mimir');
  const withheld = options.withholdCli === true;
  const binary = withheld ? join(root, 'server', 'mimir') : onPath;
  const shellMimir = withheld && options.harness === 'codex' ? undefined : onPath;
  await mkdir(dirname(binary), { mode: 0o700 });
  if (withheld && shellMimir !== undefined) {
    await mkdir(dirname(shellMimir), { mode: 0o700 });
    await writeFile(shellMimir, WITHHELD_CLI, { mode: 0o700 });
  }
  installBinary({
    registration: { mode: 'sandbox', paths, sandboxAuthority: authorityFile },
    source: options.binary,
    target: binary,
  });

  const env = agentEnvironment(root, options.harness);
  if (withheld) {
    // A CLI the agent runs from some checkout's source follows this variable, and
    // so finds an installation without a pairing. The candidate has its receipt.
    env.MIMIR_SANDBOX_AUTHORITY = (await createAuthority(join(root, 'unpaired'))).authorityFile;
  }
  const work = join(root, 'work');
  for (const [path, content] of Object.entries(options.files)) {
    await mkdir(dirname(join(work, path)), { recursive: true });
    await writeFile(join(work, path), content);
  }
  await mkdir(work, { recursive: true });
  await git(work, env, ['init', '--quiet', '--initial-branch', 'main']);
  await git(work, env, ['add', '--all']);
  await git(work, env, ['commit', '--quiet', '--allow-empty', '--message', 'initial']);

  if (options.harness === 'codex') {
    await mkdir(join(root, 'home'), { mode: 0o700 });
    await mkdir(join(root, 'codex-home'), { mode: 0o700 });
  }
  const mimir = (args: string[]) => command([binary, ...args], { cwd: work, env });
  const board = await startBoardHost(
    await mimir(['version']),
    options.harness === 'codex' ? CODEX_BOARD : undefined,
  );
  try {
    if (options.harness === 'codex') {
      env.HTTP_PROXY = board.listener;
      env.http_proxy = board.listener;
      env.NO_PROXY = '';
      env.no_proxy = '';
    }
    await mimir(board.pairArgs);
    return await use({ binary, board, env, mimir, root, shellMimir, work });
  } finally {
    try {
      await board.close();
    } finally {
      readSandboxAuthority(authorityFile);
      await rm(join(paths.config, 'credentials.toml'), { force: true });
    }
  }
}

/**
 * Remove the candidate and its pairing once the board is seeded, so that an
 * agent with the host's endpoint has no paired CLI anywhere in its sandbox.
 */
export async function removePairedCli(sandbox: EvalSandbox) {
  if (sandbox.binary === sandbox.shellMimir) {
    throw new SandboxError('the CLI is on the agent’s PATH; refusing to remove it');
  }
  await rm(dirname(sandbox.binary), { recursive: true });
  await rm(join(sandbox.root, 'config', 'mimir', 'credentials.toml'));
}

/** Link the login only for the actual agent turn, after setup and shell checks. */
export async function linkCodexLogin(sandbox: EvalSandbox) {
  if (existsSync(codexLogin())) {
    await symlink(codexLogin(), join(sandbox.root, 'codex-home', 'auth.json'));
  }
}

/**
 * Read the session log of the run's Codex conversation, after redacting every log
 * in place. Names start with the time, so a subagent's log sorts after it.
 */
export async function codexSessionLog(
  sandbox: EvalSandbox,
  redact: (log: string) => string,
): Promise<string> {
  const sessions = join(sandbox.root, 'codex-home', 'sessions');
  const logs = await Array.fromAsync(new Bun.Glob('**/*.jsonl').scan(sessions)).catch(() => []);
  let first = '';
  for (const name of logs.toSorted((a, b) => a.localeCompare(b))) {
    const path = join(sessions, name);
    const log = redact(await readFile(path, 'utf8'));
    await writeFile(path, log);
    first ||= log;
  }
  return first;
}

/** Install the skill under test where the harness discovers project skills. */
export async function installSkill(sandbox: EvalSandbox, skill: string, harness: Harness) {
  const base = harness === 'claude' ? '.claude' : '.agents';
  await cp(skill, join(sandbox.work, base, 'skills', 'mimir'), { recursive: true });
}

/**
 * Refuse to run an agent unless its shell reaches the sandbox's own `mimir`,
 * which must be the one its PATH resolves, and the interactive zsh setup must
 * define no `mimir` alias or function. Claude's actual tool shell is also probed
 * once per evaluation (`verifyClaudeShell` in skill-eval.ts).
 */
export async function assertSandboxResolution(sandbox: EvalSandbox) {
  if (sandbox.shellMimir === undefined) {
    await assertNoMimir(sandbox);
    return;
  }
  const run = (shell: string[], script: string) =>
    command([...shell, script], { cwd: sandbox.work, env: sandbox.env });
  const resolved = (await run(['/bin/zsh', '-fc'], 'whence -p mimir')).split('\n').at(-1) ?? '';
  if (resolved === '' || realpathSync(resolved) !== sandbox.shellMimir) {
    throw new SandboxError(`mimir resolves to ${resolved || 'nothing'}, not the sandbox binary`);
  }
  const kind = (await run(['/bin/zsh', '-ic'], 'whence -w mimir')).split('\n').at(-1) ?? '';
  if (kind !== 'mimir: command') {
    throw new SandboxError(`the interactive shell defines ${kind}; refusing to run`);
  }
}

/** Refuse a run whose shells should know no `mimir` when any of them does. */
async function assertNoMimir(sandbox: EvalSandbox) {
  for (const flags of ['-fc', '-ic']) {
    const { stdout } = await capture(['/bin/zsh', flags, 'whence -w mimir'], {
      cwd: sandbox.work,
      env: sandbox.env,
    });
    if (stdout.trim().split('\n').at(-1) !== 'mimir: none') {
      throw new SandboxError('the CLI is withheld, but a shell finds a mimir; refusing to run');
    }
  }
}

/**
 * After a Codex run, keep the operator's login valid and leave no credential
 * behind. The sandbox links the login in; a token refresh that replaced the
 * link with a file carries the only valid refresh token, so it moves back.
 * Returns whether the login was refreshed.
 */
export async function settleCodexLogin(sandbox: EvalSandbox): Promise<boolean> {
  const linked = join(sandbox.root, 'codex-home', 'auth.json');
  const stat = lstatSync(linked, { throwIfNoEntry: false });
  if (stat === undefined) {
    return false;
  }
  const refreshed = !stat.isSymbolicLink();
  if (refreshed) {
    const staging = `${codexLogin()}.${randomUUID()}.tmp`;
    await copyFile(linked, staging);
    // A login token stays owner-only; copyFile's destination mode is not guaranteed.
    await chmod(staging, 0o600);
    await rename(staging, codexLogin());
  }
  await rm(linked, { force: true });
  return refreshed;
}

/** Grade the host's own snapshot, independent of the agent's files and CLI configuration. */
export async function exportStore(sandbox: EvalSandbox, name: string) {
  const snapshot = await sandbox.board.export();
  await privateJson(join(sandbox.root, `${name}.json`), snapshot);
  const { exported_at: _, ...facts } = snapshot;
  return facts;
}
