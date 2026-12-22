import type { InboxKind } from '@mimir/contract';
import type { Kysely } from 'kysely';

import type { StoreDialect } from './store-sql/dialect';
import type { DB } from './store-sql/schema';

/** The two attention settings an inbox kind has. */
export type KindSettingName = 'badge' | 'push';

/** What the operator has chosen for one kind; an absent setting was never set. */
export type KindSettingRecord = { kind: InboxKind; badge?: boolean; push?: boolean };

/**
 * The operator's inbox kind settings, one row per kind changed, once for the
 * whole host. Defaults are not stored: resolving them belongs to the host. Like
 * push subscriptions, these rows stay outside the Engine and the Store transfer.
 */
export type KindSettingStore = {
  list: () => Promise<KindSettingRecord[]>;
  /** Store one setting of one kind, leaving the kind's other setting as it is. */
  set: (kind: InboxKind, name: KindSettingName, value: boolean) => Promise<void>;
  /** Forget a kind's settings; no row is not an error. */
  reset: (kind: InboxKind) => Promise<void>;
};

/** The kind-setting rows over one store handle. */
export function createKindSettingStore({
  db,
  dialect,
}: {
  db: Kysely<DB>;
  dialect: StoreDialect;
}): KindSettingStore {
  const { bool } = dialect.codecs;
  return {
    list: async () => {
      const rows = await db.selectFrom('inbox_kind_setting').selectAll().execute();
      return rows.map((row) => {
        const record: KindSettingRecord = { kind: row.kind };
        if (row.badge !== null) {
          record.badge = bool.decode(row.badge);
        }
        if (row.push !== null) {
          record.push = bool.decode(row.push);
        }
        return record;
      });
    },
    reset: async (kind) => {
      await dialect.write(db, (tx) =>
        tx.deleteFrom('inbox_kind_setting').where('kind', '=', kind).execute(),
      );
    },
    set: async (kind, name, value) => {
      const change = { [name]: bool.encode(value) };
      await dialect.write(db, (tx) =>
        tx
          .insertInto('inbox_kind_setting')
          .values({ badge: null, kind, push: null, ...change })
          .onConflict((oc) => oc.column('kind').doUpdateSet(change))
          .execute(),
      );
    },
  };
}
