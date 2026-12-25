/**
 * The CLI's real entry (`main.ts` -> `runMimir`) acts only through a paired
 * host. Driving the entry as a process is the only way to prove the wiring: a
 * unit test of the source it builds passes even when the entry opens a store.
 */
import { afterAll, expect, test } from 'bun:test';
import {
  chmodSync,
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

/** An install under a local sandbox authority: unpaired unless `pairing` is given, holding an old board file when given. */
function install({
  board,
  pairing,
}: { board?: string; pairing?: { origin: string; token: string } } = {}) {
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
  if (pairing !== undefined) {
    const { origin, token } = pairing;
    writeFileSync(join(paths.config, 'config.toml'), `[host]\nurl = "${origin}"\n`);
    const credentials = join(paths.config, 'credentials.toml');
    writeFileSync(
      credentials,
      `origin = "${origin}"\ndevice = "fixture"\ntoken = "${token}"\nissued_at = "2026-12-25T00:00:00.000Z"\n`,
    );
    chmodSync(credentials, 0o600);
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

async function run(
  { authority, env, stdin }: { authority: string; env?: Record<string, string>; stdin?: string },
  ...argv: string[]
) {
  const child = Bun.spawn(['bun', join(REPO, 'packages/cli/src/main.ts'), ...argv], {
    cwd: tmpdir(),
    env: { ...process.env, ...env, MIMIR_SANDBOX_AUTHORITY: authority },
    stderr: 'pipe',
    stdin: stdin === undefined ? 'ignore' : new Blob([stdin]),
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
      { authority },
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

test("a request to the host keeps the device token out of the output when Bun's fetch tracing is on", async () => {
  const token = 'fixture-device-token';
  const seen: (string | null)[] = [];
  const server = Bun.serve({
    fetch: (request) => {
      seen.push(request.headers.get('authorization'));
      return Response.json({ id: 1, jsonrpc: '2.0', result: { tools: [] } });
    },
    hostname: '127.0.0.1',
    port: 0,
  });
  try {
    const { authority } = install({ pairing: { origin: server.url.origin, token } });
    const { exitCode, output } = await run(
      {
        authority,
        env: { BUN_CONFIG_VERBOSE_FETCH: 'curl' },
        stdin: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n',
      },
      'mcp',
    );
    expect(exitCode).toBe(0);
    expect(seen).toContain(`Bearer ${token}`);
    expect(output).not.toContain(token);
  } finally {
    await server.stop(true);
  }
});
