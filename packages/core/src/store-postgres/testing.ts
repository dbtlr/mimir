import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { Kysely, sql } from 'kysely';
import type { CompiledQuery, DatabaseConnection, Dialect, Driver, QueryResult } from 'kysely';

import type { Store } from '../store';
import { SCHEMA_VERSION } from '../store-sql/migrator';
import type { DB } from '../store-sql/schema';
import { openPostgres } from './client';
import { createPostgresStore, postgresDialect, upgradeSchema } from './dialect';
import { createPgliteDialect } from './pglite';

/**
 * A fresh, migrated Postgres store in this process — the fixture the conformance
 * suites run the Postgres arm on.
 *
 * PGlite rather than a server because the suite must run everywhere: a test lane
 * that needs a database on the runner is a lane that skips, and a skipped
 * conformance arm proves nothing. It is real PostgreSQL, so the constraints,
 * the isolation level, and the SQLSTATEs under test are the real ones.
 */
export type PostgresTestStore = {
  store: Store;
  db: Kysely<DB>;
  close: () => Promise<void>;
};

export type PgliteTestStoreOptions = {
  /**
   * Boot an unpooled PGlite instance and close it on `close()`. Use when a test
   * mutates DDL (`DROP TABLE`, `ALTER TABLE`) or `schema_version`.
   */
  fresh?: boolean;
};

/**
 * Data directories the fixtures boot from, cached on disk under `$TMPDIR` keyed
 * by PGlite version and migration source hash so parallel test files and
 * repeated runs skip the ~1.9 s `initdb` + 29-migration boot.
 *
 * A failure to build a snapshot stays cached in this module: it is deterministic,
 * so every fixture reports it. Disk cache I/O errors fall back to building in
 * memory so a read-only `$TMPDIR` never breaks the suite.
 */
let emptySnapshot: Promise<Blob> | undefined;
let migratedSnapshot: Promise<Blob> | undefined;

const requireFromHere = createRequire(import.meta.url);
const PGLITE_VERSION: string = (() => {
  try {
    const raw = readFileSync(requireFromHere.resolve('@electric-sql/pglite/package.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      typeof parsed.version === 'string'
    ) {
      return parsed.version;
    }
  } catch {
    // Fall back to a stable tag if package metadata is unavailable.
  }
  return 'unknown';
})();
const CACHE_DIR = join(tmpdir(), 'mimir-pglite-cache');

function hashFilesInto(hash: ReturnType<typeof createHash>, files: readonly string[]): void {
  for (const file of files) {
    hash.update(file);
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
}

function sortedTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((entry) => entry.endsWith('.ts') && !entry.endsWith('.test.ts'))
    .toSorted()
    .map((entry) => join(dir, entry));
}

function migrationCacheHash(): string {
  const hash = createHash('sha256');
  hash.update(`pglite:${PGLITE_VERSION}\0schema:${String(SCHEMA_VERSION)}\0`);
  const migrationsDir = join(import.meta.dir, 'migrations');
  const contractDir = join(import.meta.dir, '../../../contract/src');
  const files = [
    ...sortedTsFiles(migrationsDir),
    ...sortedTsFiles(contractDir),
    join(import.meta.dir, 'dialect.ts'),
    join(import.meta.dir, '../store-sql/migrator.ts'),
  ].filter((file) => existsSync(file));
  if (files.length > 0) {
    hashFilesInto(hash, files);
  }
  for (const [name, fn] of Object.entries(postgresDialect.migrations)) {
    hash.update(`${name}:${fn.toString()}\0`);
  }
  return hash.digest('hex').slice(0, 16);
}

function emptyCachePath(): string {
  return join(CACHE_DIR, `empty-${PGLITE_VERSION}.tar`);
}

function migratedCachePath(): string {
  return join(CACHE_DIR, `migrated-${PGLITE_VERSION}-${migrationCacheHash()}.tar`);
}

function readCachedBlob(path: string): Blob | undefined {
  try {
    if (!existsSync(path)) {
      return undefined;
    }
    return new Blob([readFileSync(path)]);
  } catch {
    return undefined;
  }
}

async function writeCachedBlob(path: string, blob: Blob): Promise<void> {
  const temp = `${path}.${String(process.pid)}.${crypto.randomUUID()}.tmp`;
  try {
    mkdirSync(CACHE_DIR, { mode: 0o700, recursive: true });
    writeFileSync(temp, new Uint8Array(await blob.arrayBuffer()));
    renameSync(temp, path);
  } catch {
    try {
      rmSync(temp, { force: true });
    } catch {
      // Best-effort cleanup of a failed temp file; the in-memory blob still works.
    }
  }
}

async function dumpOf(pg: PGlite): Promise<Blob> {
  try {
    // Flush to the data files so each boot from the dump skips WAL recovery.
    await pg.exec('checkpoint');
    return await pg.dumpDataDir('none');
  } finally {
    await pg.close();
  }
}

function emptyDataDir(): Promise<Blob> {
  emptySnapshot ??= (async () => {
    const cached = readCachedBlob(emptyCachePath());
    if (cached !== undefined) {
      return cached;
    }
    const blob = await dumpOf(new PGlite());
    await writeCachedBlob(emptyCachePath(), blob);
    return blob;
  })();
  return emptySnapshot;
}

/**
 * An empty instance to migrate, and the empty snapshot it starts as. An empty
 * snapshot this process already holds (a file that booted empty first) loads
 * in a fraction of `initdb`'s time; otherwise `initdb` runs once, and its dump
 * becomes the empty snapshot, so neither boot pays it twice.
 */
async function emptyInstance(): Promise<{ emptyBlob: Blob; pg: PGlite }> {
  if (emptySnapshot !== undefined) {
    const emptyBlob = await emptySnapshot;
    return { emptyBlob, pg: new PGlite({ loadDataDir: emptyBlob }) };
  }
  const pg = new PGlite();
  try {
    await pg.exec('checkpoint');
    const emptyBlob = await pg.dumpDataDir('none');
    emptySnapshot ??= Promise.resolve(emptyBlob);
    return { emptyBlob, pg };
  } catch (error) {
    await pg.close();
    throw error;
  }
}

function migratedDataDir(): Promise<Blob> {
  migratedSnapshot ??= (async () => {
    const cachedMigrated = readCachedBlob(migratedCachePath());
    if (cachedMigrated !== undefined) {
      // Files calling `bootPglite()` may also call `createEmptyPglite()`, so keep
      // `emptySnapshot` ready too without running `initdb` when it is cached.
      emptySnapshot ??= emptyDataDir();
      await emptySnapshot;
      return cachedMigrated;
    }
    const { emptyBlob, pg } = await emptyInstance();
    try {
      // Not destroyed: destroying the Kysely handle would close `pg` before the dump.
      await upgradeSchema(new Kysely<DB>({ dialect: createPgliteDialect(pg) }));
    } catch (error) {
      await pg.close();
      throw error;
    }
    const migratedBlob = await dumpOf(pg);
    await Promise.all([
      writeCachedBlob(emptyCachePath(), emptyBlob),
      writeCachedBlob(migratedCachePath(), migratedBlob),
    ]);
    return migratedBlob;
  })();
  return migratedSnapshot;
}

/**
 * Build (or load from `$TMPDIR` cache) this file's migrated snapshot and the
 * empty one it starts from, so any boot cost lands in a hook rather than a test
 * (MMR-642).
 *
 * Every test file that opens a Postgres store calls this first, as
 * `beforeAll(bootPglite)`; Bun counts a `beforeAll` in the file's time, not a
 * test's. A file that only opens empty databases calls {@link bootEmptyPglite}
 * instead. Opening a store before either has run is refused, so a file that
 * forgets the hook fails, alone and in the default lane.
 */
export async function bootPglite(): Promise<void> {
  await migratedDataDir();
}

/** {@link bootPglite} for a file that opens only empty databases: no migration runs. */
export async function bootEmptyPglite(): Promise<void> {
  await emptyDataDir();
}

/** The snapshot a fixture boots from, refused when no `beforeAll` started building it. */
function booted(snapshot: Promise<Blob> | undefined, boot: string): Promise<Blob> {
  if (snapshot === undefined) {
    throw new Error(
      `the PGlite snapshot is not built: call beforeAll(${boot}) in this test file, so the boot is not paid inside a test`,
    );
  }
  return snapshot;
}

/** A fresh, empty Postgres database in this process: no schema, nothing migrated. */
export async function createEmptyPglite(): Promise<PGlite> {
  return new PGlite({ loadDataDir: await booted(emptySnapshot, 'bootEmptyPglite') });
}

/** A fresh, already-migrated Postgres database in this process, for tests that build their own Kysely handle. */
export async function createMigratedPglite(): Promise<PGlite> {
  return new PGlite({ loadDataDir: await booted(migratedSnapshot, 'bootPglite') });
}

/** A Kysely handle over a fresh, unmigrated database, for tests of the migrator's own callers. */
export async function createEmptyPostgresDb(): Promise<Pick<PostgresTestStore, 'close' | 'db'>> {
  const pg = await createEmptyPglite();
  const db = new Kysely<DB>({ dialect: createPgliteDialect(pg) });
  return {
    close: async () => {
      await db.destroy();
      if (!pg.closed) {
        await pg.close();
      }
    },
    db,
  };
}

/**
 * Per-file checkout pool of booted migrated PGlite instances.
 *
 * Reusing a booted PGlite instance via `TRUNCATE ... RESTART IDENTITY CASCADE`
 * takes ~20 ms versus ~250–600 ms to boot a fresh WASM database from the tar
 * dump. Pooling handles files that keep `sharedSeededStore` open while tests
 * open one or two additional stores concurrently.
 */
const idlePool: PGlite[] = [];
let truncateDataTablesSql: string | undefined;

async function truncateSqlFor(pg: PGlite): Promise<string> {
  if (truncateDataTablesSql !== undefined) {
    return truncateDataTablesSql;
  }
  const result = await pg.query<{ tablename: string }>(
    `select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_version' order by tablename`,
  );
  const quoted = result.rows.map((row) => `"${row.tablename.replaceAll('"', '""')}"`).join(', ');
  truncateDataTablesSql = `truncate table ${quoted} restart identity cascade`;
  return truncateDataTablesSql;
}

async function resetPooledPglite(pg: PGlite): Promise<void> {
  await pg.exec('rollback; reset all');
  await pg.exec(await truncateSqlFor(pg));
}

/**
 * Wrap {@link createPgliteDialect} for a pooled checkout: queries fail once the
 * checkout closes, and destroying the Kysely wrapper does not close the shared
 * `PGlite` instance.
 */
function createPooledPgliteDialect(pg: PGlite, isClosed: () => boolean): Dialect {
  const base = createPgliteDialect(pg);
  return {
    createAdapter: () => base.createAdapter(),
    createDriver: (): Driver => {
      const driver = base.createDriver();
      return {
        acquireConnection: async (): Promise<DatabaseConnection> => {
          if (isClosed()) {
            throw new Error('the Postgres test store is closed');
          }
          const inner = await driver.acquireConnection();
          return {
            executeQuery: <R>(compiled: CompiledQuery): Promise<QueryResult<R>> => {
              if (isClosed()) {
                return Promise.reject(new Error('the Postgres test store is closed'));
              }
              return inner.executeQuery(compiled);
            },
            streamQuery: <R>(compiled: CompiledQuery, chunkSize: number) =>
              inner.streamQuery<R>(compiled, chunkSize),
          };
        },
        beginTransaction: (connection, settings) => driver.beginTransaction(connection, settings),
        commitTransaction: (connection) => driver.commitTransaction(connection),
        destroy: () => Promise.resolve(),
        init: () => driver.init(),
        releaseConnection: (connection) => driver.releaseConnection(connection),
        rollbackTransaction: (connection) => driver.rollbackTransaction(connection),
      };
    },
    createIntrospector: (db) => base.createIntrospector(db),
    createQueryCompiler: () => base.createQueryCompiler(),
  };
}

async function checkoutPglite(): Promise<PGlite> {
  const snapshot = await booted(migratedSnapshot, 'bootPglite');
  while (idlePool.length > 0) {
    const candidate = idlePool.pop();
    if (candidate === undefined || candidate.closed) {
      continue;
    }
    try {
      await resetPooledPglite(candidate);
      return candidate;
    } catch {
      try {
        await candidate.close();
      } catch {
        // Discard a damaged instance and boot a fresh one below.
      }
    }
  }
  return new PGlite({ loadDataDir: snapshot });
}

export async function createPgliteTestStore(
  options: PgliteTestStoreOptions = {},
): Promise<PostgresTestStore> {
  if (options.fresh) {
    const pg = new PGlite({ loadDataDir: await booted(migratedSnapshot, 'bootPglite') });
    const db = new Kysely<DB>({ dialect: createPgliteDialect(pg) });
    // Kysely's destroy is a no-op on a handle that never ran a query, so close
    // the database itself too: a closed store must refuse what follows.
    const close = async () => {
      await db.destroy();
      if (!pg.closed) {
        await pg.close();
      }
    };
    return { close, db, store: createPostgresStore(db) };
  }

  const pg = await checkoutPglite();
  let closed = false;
  const db = new Kysely<DB>({ dialect: createPooledPgliteDialect(pg, () => closed) });
  const close = async () => {
    if (closed) {
      return;
    }
    closed = true;
    await db.destroy();
    if (!pg.closed) {
      idlePool.push(pg);
    }
  };
  return { close, db, store: createPostgresStore(db) };
}

/**
 * A throwaway schema on a real Postgres server, and the handle that removes it.
 *
 * The real-Postgres lane needs isolation without a database per case, so each
 * case gets its own SQL schema and a connection URL pinned to it through
 * libpq's `options=-c search_path=...`. Every unqualified name the backend uses
 * — including the fresh-store probe, which looks `schema_version` up among
 * `current_schemas` — then resolves inside that schema, so a lane run neither
 * sees nor disturbs anything else in the database.
 */
export type ThrowawaySchema = {
  name: string;
  /** The connection URL with `search_path` pinned to {@link name}. */
  url: string;
  drop: () => Promise<void>;
};

/** `url` with libpq `options` pinning the session search path to `schema`. */
function withSearchPath(url: string, schema: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}options=${encodeURIComponent(`-c search_path=${schema}`)}`;
}

export async function createThrowawaySchema(url: string): Promise<ThrowawaySchema> {
  const name = `mimir_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = openPostgres(url);
  try {
    await sql.raw(`CREATE SCHEMA ${name}`).execute(admin.db);
  } finally {
    await admin.close();
  }
  return {
    drop: async () => {
      const cleanup = openPostgres(url);
      try {
        await sql.raw(`DROP SCHEMA ${name} CASCADE`).execute(cleanup.db);
      } finally {
        await cleanup.close();
      }
    },
    name,
    url: withSearchPath(url, name),
  };
}
