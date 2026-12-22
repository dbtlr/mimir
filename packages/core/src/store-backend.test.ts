import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sandboxPostgresUrlFromEnvironment } from './sandbox-authority';
import { buildStore } from './store-backend';
import { openPostgres, upgradeSchema } from './store-postgres/index';
import { createThrowawaySchema } from './store-postgres/testing';
import { buildSqliteStore } from './store-sqlite-backend';

/**
 * The store composition root: `[store] backend` fences which backend
 * an install runs on, and the built store exposes that backend's doctor facet
 * rather than any backend-typed member.
 */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'store-backend-'));
});
afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

// The per-install backend fence. A Postgres install needs
// a connection URL: the fence alone names no database, and falling back to the
// local store would silently open the wrong one.
test('the postgres backend refuses without a connection URL', async () => {
  let threw = false;
  try {
    await buildStore({ store: { backend: 'postgres' } });
  } catch (error) {
    threw = true;
    const message = (error as Error).message;
    expect(message).toContain('MIMIR_DATABASE_URL');
    expect(message).toContain('docs/guides/host.md');
  }
  expect(threw).toBe(true);
});

/**
 * The schema gate at the composition root. Needs a real
 * server, because the point is a database a previous run never touched: PGlite
 * would be a fresh store either way, and the gate's whole job is to tell a
 * fresh store from one an older binary already wrote.
 */
const POSTGRES_URL = sandboxPostgresUrlFromEnvironment();

test.skipIf(POSTGRES_URL === undefined)(
  'a postgres build refuses an unmigrated store, then builds once the schema is upgraded',
  async () => {
    const schema = await createThrowawaySchema(POSTGRES_URL ?? '');
    const config = {
      store: { backend: 'postgres' as const, url: schema.url },
    };
    try {
      let refusal = '';
      try {
        await buildStore(config);
      } catch (error) {
        refusal = (error as Error).message;
      }
      expect(refusal).toContain('the Postgres store has no schema');

      const handle = openPostgres(schema.url);
      try {
        await upgradeSchema(handle.db);
      } finally {
        await handle.close();
      }

      const built = await buildStore(config);
      try {
        expect((await built.store.loadWorkingSet()).nodes).toEqual([]);
        // The backend supplies its own doctor facet.
        expect((await built.doctor.diagnose(undefined)).findings).toEqual([]);
      } finally {
        await built.close();
      }
    } finally {
      await schema.drop();
    }
  },
);

// The default arm: no vault, no norn, nothing but a file the open
// creates. Built over a temporary path — the composition root's own path is
// the installation's data directory.
test('the sqlite arm creates its database on first build and reads it back', async () => {
  const path = join(dir, 'data', 'mimir.db');
  const first = await buildSqliteStore(path);
  try {
    expect((await first.store.loadWorkingSet()).nodes).toEqual([]);
    expect((await first.doctor.diagnose(undefined)).findings).toEqual([]);
    await first.store.transact((writer) =>
      writer.insertProject({ description: null, key: 'MMR', name: 'Mimir', tags: [] }),
    );
  } finally {
    await first.close();
  }
  expect(existsSync(path)).toBe(true);

  const second = await buildSqliteStore(path);
  try {
    expect((await second.store.loadProjects()).map((project) => project.key)).toEqual(['MMR']);
  } finally {
    await second.close();
  }
});

// A helper beside the store's owner opens the owner's store or nothing: the
// existing-only arm never creates the data directory or the file.
test('an existing-only sqlite build refuses a missing store and creates nothing', async () => {
  const path = join(dir, 'data', 'store.sqlite');
  let refusal = '';
  try {
    await buildStore({ store: { backend: 'sqlite' } }, { existing: true, sqliteFile: path });
  } catch (error) {
    refusal = (error as Error).message;
  }
  expect(refusal).toContain(`no store at ${path}`);
  expect(existsSync(join(dir, 'data'))).toBe(false);

  await (await buildSqliteStore(path)).close();
  const built = await buildStore(
    { store: { backend: 'sqlite' } },
    { existing: true, sqliteFile: path },
  );
  try {
    expect(await built.tokens.list()).toEqual([]);
    expect(await built.secrets.read('t3.oauth')).toBeUndefined();
  } finally {
    await built.close();
  }
});

// The host assembles its config from its environment and never sets `[host]` or a store `problem`.
test('the store builder reads neither [host] nor a store problem', async () => {
  const built = await buildStore(
    { host: { url: 'https://mimir.example.test' }, store: { problem: 'malformed' } },
    { sqliteFile: join(dir, 'explicit.sqlite') },
  );
  await built.close();
});
