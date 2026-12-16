import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';

import { Kysely, sql } from 'kysely';

import { invariant } from '../errors';
import { assertSchemaCurrent, OWNER_SCHEMA_REMEDY, SCHEMA_VERSION } from '../store-sql/migrator';
import type { UpgradeReport } from '../store-sql/migrator';
import type { DB } from '../store-sql/schema';
import { readSchemaVersion, sqliteDialect, upgradeSchema } from './dialect';
import type { BunSqliteOptions } from './driver';
import { createBunSqliteDialect, WRITE_WAIT_MS, whileBusy } from './driver';

/**
 * The local SQLite store's connection (ADR 0032) — one database file, opened
 * in WAL mode with foreign keys enforced, and migrated forward before anything
 * reads it.
 */

/**
 * The file the local store keeps in the installation's data directory. Not
 * `mimir.db`: that is where the SQLite store retired at ADR 0016 kept its
 * tables, and an installation that predates the retirement may still hold it.
 */
export const SQLITE_FILE = 'store.sqlite';

/**
 * SQLite's own busy timeout, which waits synchronously. Opening may wait this
 * long — several processes opening a fresh file contend for the journal-mode
 * switch, and nothing is being served yet. Once open, writers wait for the lock
 * asynchronously in the driver ({@link BunSqliteOptions}), so the timeout drops
 * to a token that only absorbs a momentary lock.
 */
const OPEN_BUSY_TIMEOUT_MS = 5000;
const OPEN_STORE_BUSY_TIMEOUT_MS = 10;

export type SqliteHandle = {
  db: Kysely<DB>;
  /** What opening the store migrated — `applied` is empty on a current store. */
  upgrade: UpgradeReport;
  close: () => Promise<void>;
};

/**
 * Open (creating it when absent) and migrate the SQLite store at `path`, whose
 * directory must exist. `:memory:` opens a private in-process store, as the
 * tests use.
 *
 * The migration runs inside a write transaction, so a failed step leaves the
 * old schema intact, and it refuses a store whose schema is newer than this
 * binary's (ADR 0032 Decision 3).
 */
export async function openSqlite(
  path: string,
  options: BunSqliteOptions & { onMigration?: (name: string) => void } = {},
): Promise<SqliteHandle> {
  const database = new Database(path, {
    create: true,
    readwrite: true,
    strict: true,
  });
  return readySqlite(database, path, options);
}

/**
 * The settings that are per connection and must be set on every open; none
 * writes to the file. Temporary tables, such as an import's staged artifact
 * bodies (MMR-953), are kept in a file whatever the SQLite build's default, so
 * a large import does not hold its bodies in memory. SQLite puts that file, and
 * any statement journal that spills, in the first writable directory of
 * `SQLITE_TMPDIR`, `TMPDIR`, `/var/tmp`, `/usr/tmp`, `/tmp`, and the working
 * directory; with none, the spill fails with "disk I/O error". The host image,
 * whose root is read-only, sets `SQLITE_TMPDIR` to its data directory (MMR-991).
 */
function setConnectionPragmas(database: Database): void {
  database.run('pragma foreign_keys = on');
  database.run('pragma temp_store = file');
  database.run(`pragma busy_timeout = ${String(OPEN_BUSY_TIMEOUT_MS)}`);
}

/**
 * Bind Kysely to an already-migrated SQLite connection (such as a deserialized
 * test snapshot) with the same connection-level pragmas {@link readySqlite}
 * leaves in place once migrations finish.
 */
export function attachMigratedSqlite(
  database: Database,
  options: BunSqliteOptions = {},
): Pick<SqliteHandle, 'close' | 'db'> {
  setConnectionPragmas(database);
  database.run(`pragma busy_timeout = ${String(OPEN_STORE_BUSY_TIMEOUT_MS)}`);
  const db = new Kysely<DB>({ dialect: createBunSqliteDialect(database, options) });
  return {
    close: async () => {
      await db.destroy();
      // Kysely's destroy is a no-op when the handle never ran a query, so close
      // the underlying database directly too.
      database.close();
    },
    db,
  };
}

/**
 * Ready `database`, opened from `path`, as the store: set its connection,
 * refuse a foreign file, and migrate it, as {@link openSqlite} does. Closing
 * the handle closes `database`; a failure closes it before it rethrows.
 */
export async function readySqlite(
  database: Database,
  path: string,
  options: BunSqliteOptions & { onMigration?: (name: string) => void } = {},
): Promise<SqliteHandle> {
  setConnectionPragmas(database);
  const db = new Kysely<DB>({ dialect: createBunSqliteDialect(database, options) });
  try {
    // Before the journal mode, which does write: a refused file is left
    // exactly as it was found.
    await refuseForeignDatabase(db, path);
    // WAL lets a reader keep its snapshot while a writer commits. It is a
    // property of the file, so this is a no-op after the first open.
    // The switch needs the file to itself, and SQLite can refuse it at once
    // while other openers hold it rather than wait, so it is retried.
    await whileBusy(options.writeWaitMs ?? WRITE_WAIT_MS, () =>
      database.run('pragma journal_mode = wal'),
    );
    const upgrade = await upgradeSchema(db, options.onMigration);
    database.run(`pragma busy_timeout = ${String(OPEN_STORE_BUSY_TIMEOUT_MS)}`);
    return { close: () => db.destroy(), db, upgrade };
  } catch (error) {
    await db.destroy();
    throw error;
  }
}

/**
 * Open the SQLite store at `path` as its owner left it, for a process beside
 * the owner such as the host's `mimir-host`. It refuses a missing file and any
 * schema but this build's, and writes nothing: no file, no journal-mode
 * switch, and no migration. The owner already put the file in WAL mode.
 */
export async function openExistingSqlite(
  path: string,
  options: BunSqliteOptions = {},
): Promise<SqliteHandle> {
  if (!existsSync(path)) {
    throw invariant(`no store at ${path}`, OWNER_SCHEMA_REMEDY.missing);
  }
  const database = new Database(path, { create: false, readwrite: true, strict: true });
  setConnectionPragmas(database);
  const db = new Kysely<DB>({ dialect: createBunSqliteDialect(database, options) });
  try {
    await assertSchemaCurrent(db, sqliteDialect, OWNER_SCHEMA_REMEDY);
    database.run(`pragma busy_timeout = ${String(OPEN_STORE_BUSY_TIMEOUT_MS)}`);
    return {
      close: () => db.destroy(),
      db,
      upgrade: { applied: [], from: SCHEMA_VERSION, to: SCHEMA_VERSION },
    };
  } catch (error) {
    await db.destroy();
    throw error;
  }
}

/**
 * Refuse a file that holds tables but no schema version: some other database,
 * not an empty file to create the store in. Migrating it would fail partway or
 * build the store beside data that is not its own.
 */
async function refuseForeignDatabase(db: Kysely<DB>, path: string): Promise<void> {
  // Both reads under the write lock. Apart, another process creating the
  // schema between them would read as tables with no version — a stranger's
  // file. A read snapshot is not enough either: another opener switching the
  // file to WAL can fail a reader mid-transaction without SQLite's busy wait,
  // where a write-lock request is retried (see ./driver).
  const foreign = await sqliteDialect.write(db, async (tx) => {
    if ((await readSchemaVersion(tx)) !== null) {
      return false;
    }
    const tables = await sql<{ name: string }>`
      select name from sqlite_schema where type = 'table' and name not like 'sqlite_%'
    `.execute(tx);
    return tables.rows.length > 0;
  });
  if (foreign) {
    throw invariant(
      `${path} is not a Mimir store: it holds tables but no schema version`,
      'move the file aside; the store is created fresh on the next open',
    );
  }
}
