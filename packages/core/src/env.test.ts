import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { IS_PRODUCTION, resolveRuntimePaths, sqliteStorePath } from './env';
import type { Installation } from './installation';

test('source runs do not gain live installation authority', () => {
  expect(IS_PRODUCTION).toBe(false);
});

test('the dev store is an isolated repo-local .dev file, never the production path', () => {
  const path = sqliteStorePath();
  expect(path).toEndWith('/.dev/store.sqlite');
  expect(path).not.toContain('/.local/share/mimir');
});

test('an unregistered compiled $bunfs binary falls back to .dev beside its executable, never ambient XDG', () => {
  const paths = resolveRuntimePaths({
    envAuthority: () => undefined,
    execPath: '/opt/mimir-dist/mimir',
    installation: undefined,
    installing: false,
    moduleUrl: 'file:///$bunfs/root/mimir',
  });
  expect(paths).toEqual({
    cache: '/opt/mimir-dist/.dev/cache/mimir',
    config: '/opt/mimir-dist/.dev/config/mimir',
    data: '/opt/mimir-dist/.dev',
  });
});

test('a registered live installation resolves its recorded paths directly', () => {
  const recorded = {
    cache: '/bound/cache',
    config: '/bound/config',
    data: '/bound/data',
  };
  const liveRecord: Installation = {
    executable: '/bound/bin/mimir',
    mode: 'live',
    paths: recorded,
    sha256: 'deadbeef',
    version: 1,
  };
  expect(
    resolveRuntimePaths({
      envAuthority: () => undefined,
      execPath: '/bound/bin/mimir',
      installation: liveRecord,
      installing: false,
      moduleUrl: 'file:///$bunfs/root/mimir',
    }),
  ).toEqual(recorded);
});

test('a registered sandbox installation resolves its authority paths and refuses a path mismatch', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mimir-env-sandbox-')));
  try {
    const paths = {
      cache: join(root, 'cache', 'mimir'),
      config: join(root, 'config', 'mimir'),
      data: join(root, 'data', 'mimir'),
    };
    for (const dir of Object.values(paths)) {
      mkdirSync(dir, { recursive: true });
    }
    const sandboxAuthority = join(root, 'authority.json');
    writeFileSync(
      sandboxAuthority,
      JSON.stringify({
        id: '1234abcd-1234-4234-8234-123456789012',
        kind: 'local',
        paths,
        root,
        version: 1,
      }),
    );
    const sandboxRecord: Installation = {
      executable: join(root, 'bin', 'mimir'),
      mode: 'sandbox',
      paths,
      sandboxAuthority,
      sha256: 'deadbeef',
      version: 1,
    };
    expect(
      resolveRuntimePaths({
        execPath: sandboxRecord.executable,
        installation: sandboxRecord,
        installing: false,
        moduleUrl: 'file:///$bunfs/root/mimir',
      }),
    ).toEqual(paths);

    const mismatched: Installation = {
      ...sandboxRecord,
      paths: { ...paths, data: join(root, 'elsewhere') },
    };
    expect(() =>
      resolveRuntimePaths({
        execPath: mismatched.executable,
        installation: mismatched,
        installing: false,
        moduleUrl: 'file:///$bunfs/root/mimir',
      }),
    ).toThrow('Sandbox installation paths do not match its authority.');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
