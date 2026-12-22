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

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** An unpaired install under a local sandbox authority, holding an old board file when given. */
function install({ board }: { board?: string } = {}) {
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
  const files = { store: join(paths.data, 'store.sqlite') };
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

test('the entry refuses board work on an unpaired install, creating no store and opening no old one', async () => {
  const fresh = install();
  // Not a database: any attempt to open it would fail with another message.
  const old = install({ board: 'an old board' });
  for (const { authority, root } of [fresh, old]) {
    const before = contents(root);
    const { exitCode, output } = await run(
      authority,
      'create',
      'project',
      'Aurora',
      '--key',
      'AUR',
      '--yes',
    );
    expect(exitCode).toBe(1);
    expect(output).toContain('not paired with a host');
    expect(output.includes(old.files.store)).toBe(root === old.root);
    expect(contents(root)).toEqual(before);
  }
});
