import type { AccessGrantStore } from './access-grants';
import type { GlobalConfig } from './config';
import { DEFAULT_STORE_BACKEND } from './config';
import type { DoctorBackend } from './doctor/contract';
import type { HostSecretStore } from './host-secrets';
import type { KindSettingStore } from './kind-settings';
import type { PushSubscriptionStore } from './push-subscriptions';
import type { RunStore } from './runs';
/**
 * Composition root for the work-state store. The backend
 * is a fence, never a per-project choice: the working-set load is deliberately
 * whole-store because dependency edges cross project boundaries. The host, the
 * only Mimir program that opens a store, builds through {@link buildStore} with a
 * config it assembles from its environment.
 *
 * This module is the fence and nothing else. It names no backend type: each arm
 * lives in its own module and returns a {@link BuiltStore} whose only doctor
 * surface is the backend's own facet.
 */
import type { Store } from './store';
import { buildPostgresStore } from './store-postgres-backend';
import { buildSqliteStore } from './store-sqlite-backend';
import type { TokenStore } from './tokens';

export type BuiltStore = {
  store: Store;
  /** Release every backend resource: the database file or the pool. */
  close: () => Promise<void>;
  /** The backend's read-only doctor facet. */
  doctor: DoctorBackend;
  /** Sealed host secrets, outside work state and board transfers. */
  secrets: HostSecretStore;
  /** Web Push subscriptions, outside work state and board transfers. */
  pushSubscriptions: PushSubscriptionStore;
  /** Inbox kind settings, outside work state and board transfers. */
  kindSettings: KindSettingStore;
  /** Host-owned agent-run records, outside work state and board transfers. */
  runs: RunStore;
  /** Remote clients' access grants, outside work state and board transfers. */
  accessGrants: AccessGrantStore;
  /** Host transport credentials, outside work state and board transfers. */
  tokens: TokenStore;
};

/** What a single run may override about the store it opens. */
export type StoreOverride = {
  /** Explicit SQLite location for a store owner, creating and migrating on open. */
  sqliteFile?: string;
  /** Designated store owners, such as the host, may upgrade a Postgres store before serving. */
  upgrade?: boolean;
  /**
   * Open the store as its owner left it: refuse a missing SQLite file or any
   * schema but this build's, and write nothing. It wins over `upgrade`. A
   * Postgres store is otherwise never moved without `upgrade`, so there it
   * only changes the remedy.
   */
  existing?: boolean;
  onMigration?: (name: string) => void;
};

/**
 * Build the store the given config names, as its owner (the host). The config is
 * explicit: this never reads the CLI's config file. An open failure (a newer
 * schema, an unreadable or foreign database file, an unreachable server)
 * propagates so the caller fails fast.
 */
export async function buildStore(
  config: GlobalConfig,
  override: StoreOverride = {},
): Promise<BuiltStore> {
  const backend = config.store.backend ?? DEFAULT_STORE_BACKEND;
  return backend === 'postgres'
    ? await buildPostgresStore(config, override)
    : await buildSqliteStore(override.sqliteFile, {
        existing: override.existing,
        onMigration: override.onMigration,
      });
}
