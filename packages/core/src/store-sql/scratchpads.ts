import type { Scratchpad } from '@mimir/contract';
import type { Insertable, Kysely, Transaction } from 'kysely';

import { conflict, validation } from '../errors';
import { renderArtifactRef } from '../ids';
import { lintScratchpadValue } from '../scratchpads/codec';
import { freezeConflict } from '../scratchpads/recovery';
import type { ScratchpadStore } from '../scratchpads/store';
import { findSourceRef } from './artifacts';
import { insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import type { DB, Executor, ScratchpadRow, ScratchpadTable } from './schema';

/**
 * The SQL store's `ScratchpadStore` — UUID-addressed, project-owned temporary
 * episode documents.
 *
 * The store stamps NOTHING here. A pad's `updatedAt` is both its value and its
 * optimistic-concurrency token, so the caller supplies every timestamp and the
 * store only checks that the one it is handed still matches what it holds.
 */

/** Newest first, ties broken by id — the one order every scratchpad list has. */
const LIST_ORDER = (a: Scratchpad, b: Scratchpad): number =>
  b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);

function toScratchpad(row: ScratchpadRow, dialect: StoreDialect): Scratchpad {
  const { json, list } = dialect.codecs;
  return {
    agenda: json.decode(row.agenda),
    anchors: list.decode(row.anchors),
    createdAt: row.created_at,
    delivery: row.delivery,
    discardReason: row.discard_reason,
    discardedAt: row.discarded_at,
    freezingAt: row.freezing_at,
    id: row.id,
    journal: json.decode(row.journal),
    project: row.project_key,
    title: row.title,
    updatedAt: row.updated_at,
  };
}

/** The whole row one pad becomes — the single write shape create/replace share.
 * The two owned body sections ride JSON document columns. */
function toRow(pad: Scratchpad, dialect: StoreDialect): Insertable<ScratchpadTable> {
  const { json, list } = dialect.codecs;
  return {
    agenda: json.encode(pad.agenda),
    anchors: list.encode(pad.anchors),
    created_at: pad.createdAt,
    delivery: pad.delivery,
    discard_reason: pad.discardReason,
    discarded_at: pad.discardedAt,
    freezing_at: pad.freezingAt,
    id: pad.id,
    journal: json.encode(pad.journal),
    project_key: pad.project,
    title: pad.title,
    updated_at: pad.updatedAt,
  };
}

/** Every scratchpad, whole — the store export's collection. */
export async function exportScratchpads(
  ex: Executor,
  dialect: StoreDialect,
): Promise<Scratchpad[]> {
  const rows = await ex.selectFrom('scratchpad').selectAll().execute();
  return rows.map((row) => toScratchpad(row, dialect)).toSorted(LIST_ORDER);
}

/**
 * Write whole scratchpads — shared by `create`, which hands one, and the store
 * import, which hands the whole collection in batched statements.
 */
export async function insertScratchpads(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  pads: readonly Scratchpad[],
): Promise<void> {
  await insertBatched(
    pads.map((pad) => toRow(pad, dialect)),
    dialect.maxParameters,
    (chunk) => tx.insertInto('scratchpad').values(chunk).execute(),
  );
}

/**
 * Refuse a second live pad on a delivery, naming the pad
 * that holds it. Runs inside the write that would break it.
 */
async function assertDeliveryFree(tx: Executor, pad: Scratchpad): Promise<void> {
  if (pad.delivery === null || pad.discardedAt !== null) {
    return;
  }
  const holder = await tx
    .selectFrom('scratchpad')
    .select('id')
    .where('delivery', '=', pad.delivery)
    .where('discarded_at', 'is', null)
    .where('id', '!=', pad.id)
    .executeTakeFirst();
  if (holder !== undefined) {
    throw conflict(
      `${pad.delivery} already has a live run journal: scratchpad ${holder.id}`,
      'freeze or discard that pad first, or keep working in it',
    );
  }
}

/** One pad's row by its UUID handle, or undefined. */
async function rowOf(ex: Executor, id: string): Promise<ScratchpadRow | undefined> {
  return ex.selectFrom('scratchpad').selectAll().where('id', '=', id).executeTakeFirst();
}

/** Verify the service's comparison still refers to this staged pad and one immutable body. */
async function assertRecoverySource(
  tx: Executor,
  row: ScratchpadRow,
  expected: string,
): Promise<void> {
  const source = await findSourceRef(tx, row.id);
  if (row.freezing_at === null || source === undefined || renderArtifactRef(source) !== expected) {
    throw conflict('the frozen scratchpad changed during recovery', 'read the scratchpad again');
  }
}

export function createSqlScratchpadStore(db: Kysely<DB>, dialect: StoreDialect): ScratchpadStore {
  return {
    async create(pad) {
      if (lintScratchpadValue(pad).length > 0) {
        throw validation('the scratchpad Journal or Agenda is not valid for persistence');
      }
      await dialect.write(db, async (tx) => {
        if ((await rowOf(tx, pad.id)) !== undefined) {
          throw conflict(`scratchpad ${pad.id} already exists`);
        }
        const project = await tx
          .selectFrom('project')
          .select('key')
          .where('key', '=', pad.project)
          .executeTakeFirst();
        if (project === undefined) {
          throw validation('the scratchpad is not valid for persistence');
        }
        await assertDeliveryFree(tx, pad);
        await insertScratchpads(tx, dialect, [pad]);
      });
    },

    async delete(id, expectedUpdatedAt, expectedArtifact) {
      await dialect.write(db, async (tx) => {
        const row = await rowOf(tx, id);
        // An absent pad is already deleted — silence, not a refusal.
        if (row === undefined) {
          return;
        }
        if (row.updated_at !== expectedUpdatedAt) {
          throw validation(
            'the scratchpad changed concurrently',
            'reload it and retry the mutation',
          );
        }
        if (expectedArtifact !== undefined) {
          await assertRecoverySource(tx, row, expectedArtifact);
        }
        await tx.deleteFrom('scratchpad').where('id', '=', id).execute();
      });
    },

    async forDelivery(delivery) {
      const row = await db
        .selectFrom('scratchpad')
        .selectAll()
        .where('delivery', '=', delivery)
        .where('discarded_at', 'is', null)
        .orderBy('id')
        .executeTakeFirst();
      return row === undefined ? undefined : toScratchpad(row, dialect);
    },

    async list(project) {
      const rows = await db
        .selectFrom('scratchpad')
        .selectAll()
        .where('discarded_at', 'is', null)
        .$if(project !== undefined, (qb) => qb.where('project_key', '=', project ?? ''))
        .execute();
      return rows.map((row) => toScratchpad(row, dialect)).toSorted(LIST_ORDER);
    },

    async load(id) {
      const row = await rowOf(db, id);
      return row === undefined ? undefined : toScratchpad(row, dialect);
    },

    async replace(pad, expectedUpdatedAt, mismatchedArtifact) {
      await dialect.write(db, async (tx) => {
        const row = await rowOf(tx, pad.id);
        if (row === undefined) {
          throw validation(`${pad.id} does not name a readable scratchpad`);
        }
        if (row.updated_at !== expectedUpdatedAt) {
          throw validation(
            'the scratchpad changed concurrently',
            'reload it and retry the mutation',
          );
        }
        // A concurrent import can add an Artifact without moving the pad's token.
        if (mismatchedArtifact !== undefined) {
          await assertRecoverySource(tx, row, mismatchedArtifact);
        } else if (row.freezing_at !== pad.freezingAt) {
          const source = await findSourceRef(tx, pad.id);
          if (source !== undefined) {
            if (row.freezing_at === null) {
              throw freezeConflict(pad, source);
            }
            throw validation(
              'the scratchpad already has a frozen artifact',
              'check the freeze result',
            );
          }
        }
        if (pad.updatedAt <= row.updated_at) {
          throw validation('the scratchpad updatedAt must advance on replacement');
        }
        if (lintScratchpadValue(pad).length > 0) {
          throw validation('the scratchpad Journal or Agenda is not valid for persistence');
        }
        if (pad.project !== row.project_key || pad.createdAt !== row.created_at) {
          throw validation('scratchpad project and createdAt are immutable');
        }
        await assertDeliveryFree(tx, pad);
        const next = toRow(pad, dialect);
        await tx
          .updateTable('scratchpad')
          .set({
            agenda: next.agenda,
            anchors: next.anchors,
            delivery: next.delivery,
            discard_reason: next.discard_reason,
            discarded_at: next.discarded_at,
            freezing_at: next.freezing_at,
            journal: next.journal,
            title: next.title,
            updated_at: next.updated_at,
          })
          .where('id', '=', pad.id)
          .execute();
      });
    },
  };
}
