import type { Kysely, Selectable } from 'kysely';

import { notFound } from '../errors';
import type { InboxEntry, InboxOps, InboxStore } from '../inbox/store';
import type { StoreDialect } from './dialect';
import type { DB, Executor, InboxEntryTable } from './schema';
import { toRowId } from './schema';

/** The SQL store's inbox slice: one `inbox_entry` row per episode, marks set once. */

function toEntry(row: Selectable<InboxEntryTable>): InboxEntry {
  return { ...row, id: toRowId(row.id) };
}

async function loadRow(ex: Executor, id: number) {
  return ex.selectFrom('inbox_entry').selectAll().where('id', '=', id).executeTakeFirst();
}

function opsOn(ex: Executor): InboxOps {
  return {
    bundleOf: async (decision) => {
      const rows = await ex
        .selectFrom('decision as named')
        .innerJoin('decision as member', (join) =>
          join
            .onRef('member.project_key', '=', 'named.project_key')
            .on((eb) =>
              eb.or([
                eb('member.delivery', '=', eb.ref('named.delivery')),
                eb.and([eb('member.delivery', 'is', null), eb('named.delivery', 'is', null)]),
              ]),
            ),
        )
        .select(['member.id', 'named.delivery', 'named.project_key'])
        .where('named.id', '=', decision)
        .where('named.lifecycle', '=', 'provisional')
        .where('member.lifecycle', '=', 'provisional')
        .execute();
      const [first] = rows;
      return first === undefined
        ? undefined
        : { decisions: rows.map((row) => row.id), subject: first.delivery ?? first.project_key };
    },
    end: async (id, at) => {
      await ex
        .updateTable('inbox_entry')
        .set({ ended_at: at })
        .where('id', '=', id)
        .where('ended_at', 'is', null)
        .execute();
    },
    listEnded: async ({ endedAt, kinds, subjects }) => {
      const rows = await ex
        .selectFrom('inbox_entry')
        .selectAll()
        .where('subject', 'in', subjects)
        .where('kind', 'in', kinds)
        .where('ended_at', 'in', endedAt)
        .execute();
      return rows.map((row) => toEntry(row));
    },
    listOpen: async () => {
      const rows = await ex
        .selectFrom('inbox_entry')
        .selectAll()
        .where('ended_at', 'is', null)
        .orderBy('id')
        .execute();
      return rows.map((row) => toEntry(row));
    },
    mark: async (id, mark, at) => {
      const row = await loadRow(ex, id);
      if (row === undefined) {
        throw notFound(`inbox entry ${String(id)} doesn't exist`);
      }
      if (row[mark] !== null) {
        return toEntry(row);
      }
      await ex
        .updateTable('inbox_entry')
        .set({ [mark]: at })
        .where('id', '=', id)
        .where(mark, 'is', null)
        .execute();
      return toEntry({ ...row, [mark]: at });
    },
    open: async ({ at, kind, project, subject }) => {
      const row = await ex
        .insertInto('inbox_entry')
        .values({
          dismissed_at: null,
          ended_at: null,
          kind,
          project_key: project,
          read_at: null,
          started_at: at,
          subject,
        })
        .onConflict((oc) =>
          oc.columns(['subject', 'kind']).where('ended_at', 'is', null).doNothing(),
        )
        .returningAll()
        .executeTakeFirst();
      return row === undefined ? undefined : toEntry(row);
    },
  };
}

export function createSqlInboxStore(db: Kysely<DB>, dialect: StoreDialect): InboxStore {
  const alone = opsOn(db);
  return {
    bundleOf: (decision) => alone.bundleOf(decision),
    end: (id, at) => dialect.write(db, (tx) => opsOn(tx).end(id, at)),
    listEnded: (filter) => alone.listEnded(filter),
    listOpen: () => alone.listOpen(),
    mark: (id, mark, at) => dialect.write(db, (tx) => opsOn(tx).mark(id, mark, at)),
    open: (input) => dialect.write(db, (tx) => opsOn(tx).open(input)),
    transact: (fn) => dialect.write(db, (tx) => fn(opsOn(tx))),
  };
}

/**
 * Set `read_at` on a brief's open entry, if it has one and it is unread. Run in
 * the brief's own transaction, so the brief's mark and its entry's land together.
 */
export async function markBriefEntryRead(ex: Executor, briefId: string, at: string): Promise<void> {
  await ex
    .updateTable('inbox_entry')
    .set({ read_at: at })
    .where('kind', '=', 'brief')
    .where('subject', '=', briefId)
    .where('ended_at', 'is', null)
    .where('read_at', 'is', null)
    .execute();
}
