/**
 * The SQLite backend arm of the store composition root — the local
 * tier, and the default. It opens the installation's one database file, which
 * migrates it forward, and pairs the store with the shared SQL doctor facet.
 * `close` releases the database. Nothing outside the binary is needed: no
 * external tool, no server.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { createAccessGrantStore } from './access-grants';
import { createSqlDoctorBackend } from './doctor/sql/backend';
import { sqliteStorePath } from './env';
import { createHostSecretStore } from './host-secrets';
import { createKindSettingStore } from './kind-settings';
import { createPushSubscriptionStore } from './push-subscriptions';
import { createRunStore } from './runs';
import type { BuiltStore, StoreOverride } from './store-backend';
import type { SqliteHandle } from './store-sqlite/index';
import {
  createSqliteStore,
  openExistingSqlite,
  openSqlite,
  sqliteDialect,
} from './store-sqlite/index';
import { createTokenStore } from './tokens';

/** Build the SQLite store for this process over the installation's database
 * file, migrating it forward on open, or with `existing` opening it as it is. */
export async function buildSqliteStore(
  path: string = sqliteStorePath(),
  { existing = false, onMigration }: Pick<StoreOverride, 'existing' | 'onMigration'> = {},
): Promise<BuiltStore> {
  return builtOver(
    existing ? await openExistingSqlite(path) : await openInstallationSqlite(path, onMigration),
  );
}

/** The store, its doctor facet, and its release over one open handle. */
function builtOver(handle: SqliteHandle): BuiltStore {
  return {
    accessGrants: createAccessGrantStore({ db: handle.db, dialect: sqliteDialect }),
    close: () => handle.close(),
    doctor: createSqlDoctorBackend(handle.db, sqliteDialect),
    kindSettings: createKindSettingStore({ db: handle.db, dialect: sqliteDialect }),
    pushSubscriptions: createPushSubscriptionStore({ db: handle.db, dialect: sqliteDialect }),
    runs: createRunStore({ db: handle.db, dialect: sqliteDialect }),
    secrets: createHostSecretStore({ db: handle.db, dialect: sqliteDialect }),
    store: createSqliteStore(handle.db),
    tokens: createTokenStore({ db: handle.db, dialect: sqliteDialect }),
  };
}

/**
 * Open the installation's SQLite store — the one opener the composition root
 * uses. A fresh installation's data directory may not
 * exist until this first open.
 */
function openInstallationSqlite(
  path: string = sqliteStorePath(),
  onMigration?: (name: string) => void,
): Promise<SqliteHandle> {
  mkdirSync(dirname(path), { recursive: true });
  return openSqlite(path, { onMigration });
}
