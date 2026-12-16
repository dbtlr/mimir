import { Database } from 'bun:sqlite';
import { writeFile } from 'node:fs/promises';

import type { Kysely } from 'kysely';

import type { Store } from '../store';
import type { DB } from '../store-sql/schema';
import { attachMigratedSqlite, readySqlite } from './client';
import { createSqliteStore } from './dialect';

/**
 * A fresh, migrated SQLite store in this process — the fixture the conformance
 * suites run the SQLite arm on. In memory, so it needs no file and no cleanup;
 * the file-backed behavior (WAL, the cross-process write lock) has its own
 * tests.
 */
export type SqliteTestStore = {
  store: Store;
  db: Kysely<DB>;
  /** The database's bytes as they stand, which a later `createSqliteTestStore` copies. */
  image: () => Uint8Array;
  close: () => Promise<void>;
};

/**
 * One migrated, empty SQLite image built once per worker process and copied
 * into every fresh test store via `Database.deserialize`.
 */
let blankMigratedImage: Promise<Uint8Array> | undefined;

/** The bytes of an empty, current-schema SQLite store, built once per worker. */
export function migratedSqliteImage(): Promise<Uint8Array> {
  blankMigratedImage ??= (async () => {
    const database = new Database(':memory:', { create: true, readwrite: true, strict: true });
    const handle = await readySqlite(database, ':memory:');
    try {
      return database.serialize();
    } finally {
      await handle.close();
    }
  })();
  return blankMigratedImage;
}

/** Write a pre-migrated empty SQLite store file to `path` so on-disk fixtures skip migrations. */
export async function writeMigratedSqliteFile(path: string): Promise<void> {
  await writeFile(path, await migratedSqliteImage());
}

/**
 * A fresh store, or with `image` a copy of the store whose `image` it is: a
 * fixture seeded once can be copied per case instead of seeded again, and a
 * write to one copy reaches no other.
 */
export async function createSqliteTestStore(image?: Uint8Array): Promise<SqliteTestStore> {
  const bytes = image ?? (await migratedSqliteImage());
  const database = Database.deserialize(bytes, { strict: true });
  const handle = attachMigratedSqlite(database);
  return {
    close: handle.close,
    db: handle.db,
    image: () => database.serialize(),
    store: createSqliteStore(handle.db),
  };
}
