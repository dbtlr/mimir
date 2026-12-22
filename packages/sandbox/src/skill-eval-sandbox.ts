/**
 * One skill-eval run's disposable world: a local-sandbox installation of the
 * candidate binary paired to a disposable board host, a Git working copy and an
 * agent environment whose PATH resolves `mimir` to that installation alone.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { chmod, copyFile, cp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { installBinary } from '../../core/src/installation/index';
import { readSandboxAuthority } from '../../core/src/sandbox-authority';
import { startBoardHost } from './board-host';
import type { BoardHost } from './board-host';
import { SandboxError } from './failures';
import { command, isolatedEnvironment, privateJson } from './process';

export type Harness = 'claude' | 'codex';
export const CODEX_BOARD = 'mimir.invalid';

export type EvalSandbox = {
  board: BoardHost;
  root: string;
  work: string;
  binary: string;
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

/** The operator's Codex login file. */
const codexLogin = (): string =>
  join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'auth.json');

/** Build the run's world; `files` seeds the working copy and its first commit. */
export async function withEvalSandbox<T>(
  options: {
    root: string;
    binary: string;
    harness: Harness;
    files: Record<string, string>;
  },
  use: (sandbox: EvalSandbox) => Promise<T>,
): Promise<T> {
  await mkdir(options.root, { mode: 0o700, recursive: true });
  const root = realpathSync(options.root);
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
  const binary = join(root, 'bin', 'mimir');
  await mkdir(dirname(binary), { mode: 0o700 });
  installBinary({
    registration: { mode: 'sandbox', paths, sandboxAuthority: authorityFile },
    source: options.binary,
    target: binary,
  });

  const env = agentEnvironment(root, options.harness);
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
    return await use({ binary, board, env, mimir, root, work });
  } finally {
    try {
      await board.close();
    } finally {
      readSandboxAuthority(authorityFile);
      await rm(join(paths.config, 'credentials.toml'), { force: true });
    }
  }
}

/** Link the login only for the actual agent turn, after setup and shell checks. */
export async function linkCodexLogin(sandbox: EvalSandbox) {
  if (existsSync(codexLogin())) {
    await symlink(codexLogin(), join(sandbox.root, 'codex-home', 'auth.json'));
  }
}

/** Install the skill under test where the harness discovers project skills. */
export async function installSkill(sandbox: EvalSandbox, skill: string, harness: Harness) {
  const base = harness === 'claude' ? '.claude' : '.agents';
  await cp(skill, join(sandbox.work, base, 'skills', 'mimir'), { recursive: true });
}

/**
 * Refuse to run an agent unless its shell reaches the sandbox binary. `mimir`
 * must resolve on the agent's PATH to the sandbox (Codex's login zsh may reorder
 * PATH, so it is checked there), and the operator's interactive zsh setup must
 * define no `mimir` alias or function. Claude's actual tool shell is also probed
 * once per evaluation (`verifyClaudeShell` in skill-eval.ts).
 */
export async function assertSandboxResolution(sandbox: EvalSandbox, harness: Harness) {
  const run = (shell: string[], script: string) =>
    command([...shell, script], { cwd: sandbox.work, env: sandbox.env });
  const pathShell = harness === 'codex' ? ['/bin/zsh', '-lc'] : ['/bin/zsh', '-fc'];
  const resolved = (await run(pathShell, 'whence -p mimir')).split('\n').at(-1) ?? '';
  if (resolved === '' || realpathSync(resolved) !== sandbox.binary) {
    throw new SandboxError(`mimir resolves to ${resolved || 'nothing'}, not the sandbox binary`);
  }
  const kind = (await run(['/bin/zsh', '-ic'], 'whence -w mimir')).split('\n').at(-1) ?? '';
  if (kind !== 'mimir: command') {
    throw new SandboxError(`the interactive shell defines ${kind}; refusing to run`);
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
