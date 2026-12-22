import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  configPath,
  DEFAULT_STORE_BACKEND,
  hostOrigin,
  readConfig,
  readRuntimeConfig,
  urlOrigin,
} from './config';
import { MimirError } from './errors';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mimir-config-'));
});
afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

// Fix 2 — rename existing test to match what it actually tests (explicit param)
test('configPath resolves under the given XDG base', () => {
  expect(configPath(dir)).toBe(join(dir, 'mimir', 'config.toml'));
});

// Fix 2 — new test that exercises the env-var path
test('uninstalled config ignores ambient live XDG_CONFIG_HOME', () => {
  const original = process.env.XDG_CONFIG_HOME;
  try {
    process.env.XDG_CONFIG_HOME = dir;
    expect(configPath()).toEndWith('/.dev/config/mimir/config.toml');
  } finally {
    if (original === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = original;
    }
  }
});

test('a missing file reads as an empty config', () => {
  expect(readConfig(join(dir, 'nope', 'config.toml'))).toEqual({ store: {} });
});

test('readConfig reads the [store] section', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[store]\nbackend = "postgres"\n');
  expect(readConfig(file)).toEqual({ store: { backend: 'postgres' } });
});

// Config the reader no longer knows is ignored, never a problem: the CLI no
// longer serves (a leftover `[serve]`), the markdown-vault backend is gone
// (a leftover `[vault]`), and an unrecognized key inside `[store]` is a no-op.
test('readConfig ignores leftover [serve] and [vault] tables and unknown [store] keys', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(
    file,
    '[serve]\nport = 50124\nhosts = "x"\nbind = 5\n[vault]\npath = "/v"\n[vault.snapshot]\ninterval = 900\n[store]\nbackend = "postgres"\nartifacts = "files"\n',
  );
  expect(readConfig(file)).toEqual({ store: { backend: 'postgres' } });
  writeFileSync(file, 'serve = 5\n');
  expect(readConfig(file)).toEqual({ store: {} });
});

test('runtime reads an explicitly selected isolated configuration', () => {
  const file = join(dir, 'sandbox.toml');
  writeFileSync(file, '[store]\nbackend = "postgres"\n');
  expect(readRuntimeConfig(file).store).toEqual({ backend: 'postgres' });
});

// The `[store] backend` fence is back per install: absent means `sqlite`, a named backend is carried
// through, and an unrecognized word is flagged rather than silently opening
// another store.
test('readConfig defaults an absent [store] backend to sqlite at the consumer', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '');
  expect(readConfig(file).store).toEqual({});
  expect(readConfig(file).store.backend ?? DEFAULT_STORE_BACKEND).toBe('sqlite');
});

test('readConfig carries each known [store] backend', () => {
  const file = join(dir, 'config.toml');
  for (const backend of ['sqlite', 'postgres'] as const) {
    writeFileSync(file, `[store]\nbackend = "${backend}"\n`);
    expect(readConfig(file).store).toEqual({ backend });
  }
});

test('readConfig flags an unrecognized or wrong-shaped [store] backend', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[store]\nbackend = "mysql"\n');
  expect(readConfig(file).store).toEqual({ problem: 'invalid-backend' });
  writeFileSync(file, '[store]\nbackend = 7\n');
  expect(readConfig(file).store).toEqual({ problem: 'invalid-backend' });
  // a non-table `store` is malformed, not a silent default
  writeFileSync(file, 'store = "sqlite"\n');
  expect(readConfig(file).store).toEqual({ problem: 'malformed' });
  // an unparseable file marks every section, this one included
  writeFileSync(file, 'not = = toml\n');
  expect(readConfig(file).store).toEqual({ problem: 'malformed' });
});

// The removed backend is its own problem, distinct from a typo, so the refusal
// can name the way off it.
test('readConfig flags the removed norn backend as removed-backend', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[store]\nbackend = "norn"\n');
  expect(readConfig(file).store).toEqual({ problem: 'removed-backend' });
});

test('readConfig carries a [store] url alongside the backend', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[store]\nbackend = "postgres"\nurl = "postgres://mimir@db.local/mimir"\n');
  expect(readConfig(file).store).toEqual({
    backend: 'postgres',
    url: 'postgres://mimir@db.local/mimir',
  });
  // The url is carried on its own too: the backend fence decides whether it is needed.
  writeFileSync(file, '[store]\nurl = "postgres://mimir@db.local/mimir"\n');
  expect(readConfig(file).store).toEqual({ url: 'postgres://mimir@db.local/mimir' });
});

test('readConfig flags a wrong-shaped [store] url rather than dropping it', () => {
  // A Postgres install whose url is unusable must not quietly open the default
  // local store instead — the same silent-wrong-store trap the backend word guards.
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[store]\nbackend = "postgres"\nurl = 7\n');
  expect(readConfig(file).store).toEqual({ problem: 'invalid-url' });
  writeFileSync(file, '[store]\nbackend = "postgres"\nurl = ""\n');
  expect(readConfig(file).store).toEqual({ problem: 'invalid-url' });
});

// Remote mode: `[host] url` names the host that owns this install's
// store. A config without the section carries no `host` at all.
test('readConfig carries a [host] url', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[host]\nurl = "https://mimir.example.test"\n');
  expect(readConfig(file)).toEqual({ host: { url: 'https://mimir.example.test' }, store: {} });
  writeFileSync(file, '[store]\nbackend = "sqlite"\n');
  expect(readConfig(file)).not.toHaveProperty('host');
});

// A `[host]` that parsed to nothing usable is still a `[host]`: the consumer
// refuses it rather than opening a local store in its place.
test('readConfig flags an unusable [host] rather than dropping it', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, 'host = "https://mimir.example.test"\n');
  expect(readConfig(file).host).toEqual({ problem: 'malformed' });
  for (const url of ['7', '""', '"not a url"', '"ftp://mimir.example.test"']) {
    writeFileSync(file, `[host]\nurl = ${url}\n`);
    expect(readConfig(file).host).toEqual({ problem: 'invalid-url' });
  }
  writeFileSync(file, '[host]\n');
  expect(readConfig(file).host).toEqual({ problem: 'invalid-url' });
});

test('readConfig flags [host] beside [store], even an empty [store]', () => {
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[store]\n[host]\nurl = "http://mimir.example.test:64647"\n');
  expect(readConfig(file).host).toEqual({ problem: 'with-store' });
});

test('urlOrigin reduces an http or https URL to its origin and refuses the rest', () => {
  expect(urlOrigin('https://Mimir.Example.test:443/trpc/?q=1')).toBe('https://mimir.example.test');
  expect(urlOrigin('http://user:pw@127.0.0.1:64647/')).toBe('http://127.0.0.1:64647');
  expect(urlOrigin('http://[::1]:80')).toBe('http://[::1]');
  for (const value of ['ftp://mimir.example.test', 'not a url', '', 7, undefined]) {
    expect(urlOrigin(value)).toBeUndefined();
  }
});

test('hostOrigin is the origin of a usable [host] url', () => {
  expect(hostOrigin({ host: { url: 'https://Mimir.Example.test/trpc/' }, store: {} })).toBe(
    'https://mimir.example.test',
  );
});

test('hostOrigin refuses [host] beside [store] with the way out', () => {
  expect(() => hostOrigin({ host: { problem: 'with-store' }, store: {} }, '/cfg.toml')).toThrow(
    new MimirError(
      'invariant',
      '/cfg.toml holds both [host] and [store]',
      'keep one: remove [store] to use the host. If a board still lives in that store, move it first (docs/guides/move-to-a-host.md)',
    ),
  );
});

test('hostOrigin refuses an unusable or absent [host] with the key to set', () => {
  for (const host of [
    { problem: 'malformed' as const },
    { problem: 'invalid-url' as const },
    undefined,
  ]) {
    let refusal: unknown;
    try {
      hostOrigin({ ...(host === undefined ? {} : { host }), store: {} }, '/cfg.toml');
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MimirError);
    expect((refusal as MimirError).message).toContain('/cfg.toml');
    expect((refusal as MimirError).hint).toBe("set [host] url to the host's http or https URL");
  }
});
