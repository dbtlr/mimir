import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { DatabaseSandboxAuthority } from '../../core/src/sandbox-authority';
import { hostEnvironment, launchHost } from './host';

const authority: DatabaseSandboxAuthority = {
  containerId: 'a'.repeat(64),
  id: '1234abcd-1234-4234-8234-123456789012',
  image: `postgres@sha256:${'b'.repeat(64)}`,
  paths: {
    cache: '/sandbox/cache/mimir',
    config: '/sandbox/config/mimir',
    data: '/sandbox/data/mimir',
  },
  postgresUrl: `postgres://mimir_sandbox:${'c'.repeat(64)}@127.0.0.1:15432/mimir_sandbox`,
  root: '/sandbox',
  version: 1,
};
const original = { ...process.env };
afterEach(() => {
  process.env = { ...original };
});

test('sandbox host selects its owned endpoint and clears ambient host configuration', () => {
  process.env.MIMIR_DATABASE_URL = 'postgres://live/production';
  process.env.MIMIR_DATABASE_URL_FILE = '/secrets/live';
  process.env.MIMIR_HOSTS = 'live.example';
  process.env.MIMIR_PORT = '80';
  process.env.PGHOST = 'live.example';
  process.env.DATABASE_URL = 'postgres://live/production';
  const env = hostEnvironment(authority, '6543');
  expect(env.MIMIR_DATABASE_URL).toBe(authority.postgresUrl);
  expect(env.MIMIR_SANDBOX_AUTHORITY).toBe('/sandbox/authority.json');
  expect(env.MIMIR_PORT).toBe('6543');
  expect(env.MIMIR_DATABASE_URL_FILE).toBeUndefined();
  expect(env.MIMIR_HOSTS).toBeUndefined();
  expect(env.PGHOST).toBeUndefined();
  expect(env.DATABASE_URL).toBeUndefined();
});

test('sandbox host runs the development server in the host package with loopback and strict port', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimir-host-launch-'));
  try {
    const host = join(root, 'packages', 'host');
    await mkdir(host, { recursive: true });
    await writeFile(join(host, 'package.json'), JSON.stringify({ scripts: { dev: 'bun dev.ts' } }));
    await writeFile(
      join(host, 'dev.ts'),
      `await Bun.write('observed.json', JSON.stringify({ args: process.argv.slice(2), url: process.env.MIMIR_DATABASE_URL, authority: process.env.MIMIR_SANDBOX_AUTHORITY }));`,
    );
    await launchHost(root, authority, { port: '6543' });
    expect(JSON.parse(await readFile(join(host, 'observed.json'), 'utf8'))).toEqual({
      args: ['--host', '127.0.0.1', '--port', '6543', '--strictPort'],
      authority: '/sandbox/authority.json',
      url: authority.postgresUrl,
    });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test('sandbox host timeout stops descendants and retains the sandbox', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimir-host-timeout-'));
  const startup = new AbortController();
  let descendant: number | undefined;
  try {
    const host = join(root, 'packages', 'host');
    await mkdir(host, { recursive: true });
    await writeFile(join(host, 'package.json'), JSON.stringify({ scripts: { dev: 'sh dev.sh' } }));
    // The shell publishes its PID, then becomes sleep with the same PID.
    await writeFile(join(host, 'dev.sh'), 'echo $$ > started; exec sleep 60');
    const started = join(host, 'started');
    const published = async () => {
      const marker = Bun.file(started);
      return (await marker.exists()) && /^[1-9]\d*\n$/.test(await marker.text());
    };
    const waitUntilReady = async () => {
      const deadline = performance.now() + 2_000;
      while (!startup.signal.aborted && performance.now() < deadline) {
        if (await published()) {
          return;
        }
        await Bun.sleep(10);
      }
      // A late wake past the deadline still counts a PID written before it.
      if (!(await published())) {
        throw new Error('Sandbox host fixture did not write its PID.');
      }
    };
    let failure: unknown;
    try {
      await launchHost(root, authority, { timeout: { milliseconds: 0, waitUntilReady } });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect(failure instanceof Error && failure.message).toContain('timed out');
    expect(failure instanceof Error && failure.message).toContain('sandbox remains available');
    descendant = Number((await readFile(started, 'utf8')).trim());
    expect(descendant).toBeGreaterThan(0);
    const deadline = performance.now() + 1_000;
    while (!stopped(descendant) && performance.now() < deadline) {
      await Bun.sleep(10);
    }
    expect(stopped(descendant)).toBe(true);
  } finally {
    startup.abort();
    if (descendant !== undefined) {
      killDescendant(descendant);
    }
    await rm(root, { force: true, recursive: true });
  }
});

test('sandbox host defaults to the isolated development port', () => {
  expect(hostEnvironment(authority).MIMIR_PORT).toBe('64747');
});

test('sandbox passes a canonical decimal port to the host', () => {
  for (const [raw, decimal] of [
    ['0x1999', '6553'],
    ['1e3', '1000'],
    [' 6543 ', '6543'],
    ['6543.0', '6543'],
  ]) {
    expect(hostEnvironment(authority, raw).MIMIR_PORT).toBe(decimal);
  }
});

test('a detached sandbox host does not consume launcher stdin', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimir-host-stdin-'));
  try {
    const host = join(root, 'packages', 'host');
    await mkdir(host, { recursive: true });
    await writeFile(join(host, 'package.json'), JSON.stringify({ scripts: { dev: 'bun dev.ts' } }));
    await writeFile(join(host, 'dev.ts'), "await Bun.write('input.txt', await Bun.stdin.text());");
    const input = join(root, 'terminal-input.txt');
    await writeFile(input, 'terminal input');
    const module = new URL('host.ts', import.meta.url).pathname;
    const child = Bun.spawn(
      [
        process.execPath,
        '-e',
        `import { launchHost } from ${JSON.stringify(module)}; await launchHost(${JSON.stringify(root)}, ${JSON.stringify(authority)}, { timeout: 3000 });`,
      ],
      { stderr: 'pipe', stdin: Bun.file(input), stdout: 'pipe' },
    );
    const [exit, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
      new Response(child.stdout).text(),
    ]);
    expect(exit, stderr).toBe(0);
    expect(await Bun.file(join(host, 'input.txt')).text()).toBe('');
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

// Orphans may remain as zombies until init reaps them. A zombie is dead,
// but still answers signal 0; ps distinguishes it from a surviving child.
function stopped(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
      return true;
    }
    throw error;
  }
  const state = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]);
  return state.stdout.toString().trim().startsWith('Z');
}

// Also clean up a descendant that survives a broken group kill.
function killDescendant(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) {
      throw error;
    }
  }
}
