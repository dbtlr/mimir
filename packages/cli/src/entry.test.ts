/**
 * The CLI's real entry (`main.ts` -> `runMimir`) acts only through a paired
 * host. Driving the entry as a process is the only way to prove the wiring: a
 * unit test of the source it builds passes even when the entry opens a store.
 */
import { afterAll, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(import.meta.dir, '..', '..', '..');
const EXPORTER = '0.34.0-next.32';
const GUIDE = 'docs/guides/move-to-a-host.md';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** An unpaired install under a local sandbox authority, holding the given files. */
function install({ board, config }: { board?: string; config?: string } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mimir-entry-')));
  roots.push(root);
  const paths = {
    cache: join(root, 'cache', 'mimir'),
    config: join(root, 'config', 'mimir'),
    data: join(root, 'data', 'mimir'),
  };
  for (const path of Object.values(paths)) {
    mkdirSync(path, { recursive: true });
  }
  const files = {
    config: join(paths.config, 'config.toml'),
    store: join(paths.data, 'store.sqlite'),
  };
  if (config !== undefined) {
    writeFileSync(files.config, config);
  }
  if (board !== undefined) {
    writeFileSync(files.store, board);
  }
  const authority = join(root, 'authority.json');
  writeFileSync(
    authority,
    JSON.stringify({
      id: '12345678-1234-4234-8234-123456789012',
      kind: 'local',
      paths,
      root,
      version: 1,
    }),
  );
  return { authority, files, root };
}

/** Every path under `root`, with each file's bytes and modification time. */
const contents = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return entry.isFile()
        ? [path, readFileSync(path).toString('base64'), statSync(path).mtimeMs]
        : [path];
    })
    .toSorted((a, b) => String(a[0]).localeCompare(String(b[0])));

async function run(authority: string, ...argv: string[]) {
  const child = Bun.spawn(['bun', join(REPO, 'packages/cli/src/main.ts'), ...argv], {
    cwd: tmpdir(),
    env: { ...process.env, MIMIR_SANDBOX_AUTHORITY: authority },
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, output: `${stdout}${stderr}` };
}

test('an unpaired install refuses board reads and writes and creates no store', async () => {
  const { authority, root } = install();
  const before = contents(root);
  const runs = await Promise.all([
    run(authority, 'projects'),
    run(authority, 'create', 'project', 'Aurora', '--key', 'AUR', '--yes'),
  ]);
  for (const { exitCode, output } of runs) {
    expect(exitCode).not.toBe(0);
    expect(output).toContain('not paired with a host');
    expect(output).toContain('mimir pair');
  }
  expect(contents(root)).toEqual(before);
});

test('an old local board is named with its way out and is left unchanged', async () => {
  // Not a database: any attempt to open it would fail with another message.
  const { authority, files, root } = install({ board: 'an old board' });
  const before = contents(root);
  const runs = await Promise.all([
    run(authority, 'projects'),
    run(authority, 'store', 'export', '-'),
    run(authority, 'doctor', '-f', 'json'),
  ]);
  for (const { output } of runs) {
    expect(output).toContain(files.store);
    expect(output).toContain(EXPORTER);
    expect(output).toContain(GUIDE);
  }
  // Doctor reports what it finds and does not gate; the others refuse.
  expect(runs.map(({ exitCode }) => exitCode === 0)).toEqual([false, false, true]);
  expect(contents(root)).toEqual(before);
});

test('a [store] section is named with its way out and opens nothing', async () => {
  const { authority, files, root } = install({
    config: '[store]\nbackend = "postgres"\nurl = "postgres://u:p@127.0.0.1:1/db"\n',
  });
  const before = contents(root);
  const { exitCode, output } = await run(authority, 'projects');
  expect(exitCode).not.toBe(0);
  expect(output).toContain(`${files.config} declares [store]`);
  expect(output).toContain(GUIDE);
  expect(contents(root)).toEqual(before);
});

test('a config that does not parse is named as the problem, not as a missing pairing', async () => {
  const { authority, files, root } = install({
    board: 'an old board',
    config: '[host]\nurl = "http://127.0.0.1:9"\ndevice = laptop\n',
  });
  const before = contents(root);
  const runs = await Promise.all([
    run(authority, 'projects'),
    run(authority, 'doctor', '-f', 'json'),
  ]);
  for (const { output } of runs) {
    expect(output).toContain(`${files.config} is not valid TOML`);
    expect(output).not.toContain('not paired');
  }
  expect(contents(root)).toEqual(before);
});
