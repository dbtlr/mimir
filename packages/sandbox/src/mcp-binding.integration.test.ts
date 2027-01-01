import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pkg from '../../cli/package.json';
import { mcpClient } from '../../cli/src/testing/mcp';
import { VERSION } from '../../cli/src/version';
import { SQLITE_FILE } from '../../core/src/store-sqlite/index';
import { startBoardHost } from './board-host';
import type { BoardHost } from './board-host';
import { command } from './process';

/**
 * `mimir mcp` resolves its Project Binding from the directory it is spawned in
 * (MMR-558). Pair a disposable copy to a fresh loopback host. Release validation
 * supplies MIMIR_TEST_BINARY, the binary the workflow just built; the sandbox
 * lane defaults to dist/mimir, which `bun run build` produces.
 * What the tools do is proved at the host. These prove the compiled binary
 * serves them, and finds the clone and the pairing its own process has.
 */
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const enabled = process.env.MIMIR_SANDBOX_LIFECYCLE_TEST === '1';

const expectedVersion = process.env.MIMIR_TEST_BINARY === undefined ? VERSION : pkg.version;
let host: BoardHost;
let root: string;
let binary: string;
let bound: string;
let unbound: string;

function environment() {
  return { HOME: root, PATH: '/usr/bin:/bin', TMPDIR: root };
}

/** A CLI subprocess, bounded and fully drained by the shared sandbox helper. */
function run(args: string[], cwd: string): Promise<string> {
  // 60 s: one compiled-CLI or git process, which can start slowly on a cold CI runner.
  return command(args, { cwd, env: environment(), timeout: 60_000 });
}

beforeAll(async () => {
  if (!enabled) {
    return;
  }
  root = await realpath(await mkdtemp(join(tmpdir(), 'mimir-loom-mcp-binding-')));
  binary = join(root, 'bin', 'mimir');
  bound = join(root, 'clone');
  unbound = join(root, 'plain');
  await mkdir(join(root, 'bin'));
  await mkdir(bound);
  await mkdir(unbound);
  await copyFile(process.env.MIMIR_TEST_BINARY ?? join(repository, 'dist', 'mimir'), binary);
  await chmod(binary, 0o755);
  await run(['git', 'init', '-q'], bound);
  expect(await run(['git', 'rev-parse', '--absolute-git-dir'], bound)).toBe(join(bound, '.git'));
  host = await startBoardHost(expectedVersion);
  await run([binary, ...host.pairArgs], root);
  await run([binary, 'create', 'project', 'Demo', '--key', 'DEMO', '-y'], root);
  await run([binary, 'bind', 'DEMO'], bound);
  await run([binary, 'create', 'initiative', 'Work', '--parent', 'DEMO'], root);
  await run([binary, 'create', 'task', 'the bound task', '--parent', 'DEMO-1'], root);
  // A second board, so a portfolio-wide answer is told apart from the bound one.
  await run([binary, 'create', 'project', 'Other', '--key', 'OTHR', '-y'], root);
  await run([binary, 'create', 'initiative', 'Work', '--parent', 'OTHR'], root);
  await run([binary, 'create', 'task', 'the other task', '--parent', 'OTHR-1'], root);
  // 60 s: the hook pairs the CLI and seeds two projects in sequence.
}, 60_000);

afterAll(async () => {
  if (enabled) {
    try {
      await host?.close();
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
});

// Release validation's candidate is a release build, which reports the version
// the workflow stamped into package.json; the sandbox lane's dist/mimir is a
// development build, which reports the CLI's development version.
test.skipIf(!enabled)('the compiled candidate reports its build version', async () => {
  expect(await run([binary, 'version'], root)).toBe(expectedVersion);
});

test.skipIf(!enabled)('the compiled candidate supports the installation protocol', async () => {
  expect(await run([binary, 'installation-protocol'], root)).toBe('{"installationProtocol":1}');
});

test.skipIf(!enabled)('a plugin hook ignores the launching clone’s Git environment', () => {
  const output = execFileSync(
    binary,
    ['plugin-start', join(repository, 'plugins/mimir/routing.md')],
    {
      cwd: bound,
      encoding: 'utf8',
      env: {
        ...environment(),
        GIT_COMMON_DIR: join(bound, '.git'),
        GIT_DIR: join(bound, '.git'),
        GIT_WORK_TREE: bound,
      },
      input: JSON.stringify({ cwd: unbound, hookEventName: 'SessionStart' }),
    },
  );
  expect(output).toContain('Mimir routing is off');
});

/** Serve `use` a client of `mimir mcp` started in `cwd`. */
async function withServer<T>(
  cwd: string,
  use: (client: ReturnType<typeof mcpClient>) => Promise<T>,
): Promise<T> {
  const server = spawn(binary, ['mcp'], {
    cwd,
    env: environment(),
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  try {
    return await use(mcpClient(server.stdin, server.stdout));
  } finally {
    // The server ends with its client.
    server.stdin.end();
    expect(await exited).toEqual([0, null]);
  }
}

test.skipIf(!enabled)(
  'mimir mcp serves the host’s twenty-one tools, and names the project its directory is bound to',
  async () => {
    await withServer(bound, async (client) => {
      expect(await client.initialize()).toContain('is bound to the project DEMO');
      const names = (await client.tools()).map(({ name }) => name);
      expect(new Set(names).size).toBe(21);
      expect(names).toHaveLength(21);
      const next = await client.call('next', { project: 'DEMO' });
      expect(next.text).toContain('the bound task');
      expect(next.text).not.toContain('the other task');
    });
    expect(await withServer(unbound, (client) => client.initialize())).toContain(
      'is bound to no project',
    );
  },
  // 30 s: the case starts the compiled CLI as an MCP server process twice.
  30_000,
);

test.skipIf(!enabled)(
  'a write through mimir mcp reaches the host as this device’s, and the paired CLI reads it',
  async () => {
    expect(await run([binary, 'bind'], bound)).toBe('DEMO');
    await withServer(bound, async (client) => {
      const note = { action: 'annotate', content: 'Bound evidence', id: 'DEMO-2' };
      expect(await client.call('note', note)).toMatchObject({ isError: false });
      await client.call('task_status', { action: 'start', id: 'DEMO-2' });
    });
    const device = host.pairArgs.at(-1) ?? '';
    const stored = await host.engine.getNode({ facets: ['history'], id: 'DEMO-2' });
    expect(stored.history?.map(({ caller }) => caller)).toEqual([`device:${device}`]);
    expect(await run([binary, 'get', 'DEMO-2', '--col', 'annotations'], bound)).toContain(
      'Bound evidence',
    );
    expect(await Bun.file(join(root, 'bin', '.dev', SQLITE_FILE)).exists()).toBe(false);
  },
  // 30 s: the compiled CLI starts for binding, the MCP server and the read.
  30_000,
);

test.skipIf(!enabled)('a paired CLI approval survives pickup over stdio MCP', async () => {
  const id = 'DEMO-2';
  const { version } = await host.engine.agreement({ id });
  await run(
    [
      binary,
      'agree',
      'approve',
      '--task',
      `${id}:${version}`,
      '--reply',
      'Approved for later',
      '--target',
      'main',
      '--method',
      'squash',
      '--terms',
      'Check the empty file',
    ],
    bound,
  );
  await withServer(bound, async (client) => {
    await client.initialize();
    const answer = await client.call('get', { id, view: 'agreement' });
    expect(answer.text).toContain('Approved for later');
    expect(answer.text).toContain(`device:${host.pairArgs.at(-1) ?? ''}`);
  });
});
