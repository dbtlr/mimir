import type { Caller, HistoryEntry } from '@mimir/contract';
import type { Kysely, Transaction } from 'kysely';

import { notFound, validation } from '../errors';
import type { ExportedSeed } from '../export';
import { renderSeedRef } from '../ids';
import type { SeedRecord, SeedStore } from '../seeds/store';
import {
  TERMINAL_SEED_LIFECYCLES,
  assertLiveSeed,
  assertSeedFieldsUnchanged,
  canTransitionSeed,
  seedEdgesHint,
} from '../seeds/store';
import { now } from '../time';
import { lockActiveBoard } from './archive-lock';
import { inLists, insertBatched } from './batch';
import type { StoreDialect } from './dialect';
import { nextSeq } from './next-seq';
import { storedProse } from './prose';
import type { DB, Executor, SeedRow } from './schema';
import { createSqlWriter } from './writer';

/**
 * The SQL store's `SeedStore` (MMR-244) — a seed is one row keyed by its `KEY-sN`
 * stem, its `## Seed Description` prose a column and its `## History` an
 * append-only child table.
 *
 * The lifecycle machine and the terminal freeze live here, the seam owns
 * them, not the verbs. The lifecycle field and its history record can never
 * diverge: they are written in the one transaction the seam already runs in.
 */

const stemOf = (key: string, seq: number): string => renderSeedRef({ key, seq });

function toRecord(row: SeedRow, dialect: StoreDialect): SeedRecord {
  return {
    created_at: row.created_at,
    key: row.project_key,
    kind: row.kind,
    lifecycle: row.lifecycle,
    requester: row.requester,
    seq: row.seq,
    spawned: dialect.codecs.list.decode(row.spawned),
    title: row.title,
    updated_at: row.updated_at,
  };
}

/** One seed's `## History`, in insertion order. */
async function historyOf(ex: Executor, id: string): Promise<HistoryEntry[]> {
  const rows = await ex
    .selectFrom('seed_history')
    .selectAll()
    .where('seed_id', '=', id)
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    at: row.at,
    caller: row.caller,
    from: row.from_value,
    kind: row.kind,
    reason: row.reason,
    to: row.to_value,
  }));
}

/** Append one lifecycle record to a seed's log. */
async function appendHistory(
  tx: Transaction<DB>,
  id: string,
  entry: { from: string; to: string; reason: string | null; at: string },
  caller: Caller | null,
): Promise<void> {
  await tx
    .insertInto('seed_history')
    .values({
      at: entry.at,
      caller,
      from_value: entry.from,
      kind: 'lifecycle',
      reason: entry.reason,
      seed_id: id,
      to_value: entry.to,
    })
    .execute();
}

/** Every seed with its description prose and its own history — the export's collection. */
export async function exportSeeds(ex: Executor, dialect: StoreDialect): Promise<ExportedSeed[]> {
  const rows = await ex
    .selectFrom('seed')
    .selectAll()
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  const exported: ExportedSeed[] = [];
  for (const row of rows) {
    exported.push({
      ...toRecord(row, dialect),
      description: storedProse(row.description),
      history: await historyOf(ex, row.id),
    });
  }
  return exported;
}

/**
 * Write whole seeds at their EXISTING identities — the import's writer.
 *
 * Plural because the import brings the whole collection at once: two batched
 * statements per chunk (the rows, then every seed's `## History` together)
 * rather than one round trip per seed and one per history entry.
 *
 * The history rows are written in document order across the whole batch, which
 * is the order `historyOf` reads them back in — `seed_history` has no ordering
 * column but its own insertion id.
 */
export async function insertExportedSeeds(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  seeds: readonly ExportedSeed[],
): Promise<void> {
  const rows = seeds.map((seed) => ({
    created_at: seed.created_at,
    description: seed.description,
    id: stemOf(seed.key, seed.seq),
    kind: seed.kind,
    lifecycle: seed.lifecycle,
    project_key: seed.key,
    requester: seed.requester,
    seq: seed.seq,
    spawned: dialect.codecs.list.encode(seed.spawned),
    title: seed.title,
    updated_at: seed.updated_at,
  }));
  await insertBatched(rows, dialect.maxParameters, (chunk) =>
    tx.insertInto('seed').values(chunk).execute(),
  );

  const history = seeds.flatMap((seed) =>
    seed.history.map((entry) => ({
      at: entry.at,
      caller: entry.caller,
      from_value: entry.from,
      kind: entry.kind,
      reason: entry.reason,
      seed_id: stemOf(seed.key, seed.seq),
      to_value: entry.to,
    })),
  );
  await insertBatched(history, dialect.maxParameters, (chunk) =>
    tx.insertInto('seed_history').values(chunk).execute(),
  );
}

const rowOf = async (ex: Executor, key: string, seq: number): Promise<SeedRow | undefined> =>
  ex.selectFrom('seed').selectAll().where('id', '=', stemOf(key, seq)).executeTakeFirst();

/** The row a mutation targets, or the canonical absent-seed refusal. */
const mutableRow = async (tx: Transaction<DB>, key: string, seq: number): Promise<SeedRow> => {
  const row = await rowOf(tx, key, seq);
  if (row === undefined) {
    throw notFound(`${stemOf(key, seq)} doesn't exist`);
  }
  return row;
};

export function createSqlSeedStore(
  db: Kysely<DB>,
  dialect: StoreDialect,
  caller: Caller | null,
): SeedStore {
  const { list } = dialect.codecs;
  async function loadRecord(ex: Executor, key: string, seq: number, opts?: { content?: boolean }) {
    const row = await rowOf(ex, key, seq);
    if (row === undefined) {
      return undefined;
    }
    return opts?.content === true
      ? { ...toRecord(row, dialect), description: storedProse(row.description) }
      : toRecord(row, dialect);
  }
  return {
    async countForProject(key) {
      // `count` skips the CASE's nulls, so `open` counts only the live rows.
      const row = await db
        .selectFrom('seed')
        .select((eb) => [
          eb.fn.countAll<string | number>().as('total'),
          eb.fn
            .count<string | number>(
              eb
                .case()
                .when('lifecycle', 'not in', [...TERMINAL_SEED_LIFECYCLES])
                .then(1)
                .end(),
            )
            .as('open'),
        ])
        .where('project_key', '=', key)
        .executeTakeFirstOrThrow();
      return { open: Number(row.open), total: Number(row.total) };
    },

    async create(input) {
      return dialect.write(db, async (tx) => {
        const last = (await lockActiveBoard(tx, input.key)).last_seed_seq;
        const seq = nextSeq(last, input.key, 'seed');
        await tx
          .updateTable('project')
          .set({ last_seed_seq: seq })
          .where('key', '=', input.key)
          .execute();
        const timestamp = now();
        const description = storedProse(input.description);
        await tx
          .insertInto('seed')
          .values({
            created_at: timestamp,
            description,
            id: stemOf(input.key, seq),
            kind: input.kind,
            lifecycle: 'new',
            project_key: input.key,
            requester: input.requester,
            seq,
            spawned: list.encode([]),
            title: input.title,
            updated_at: timestamp,
          })
          .execute();
        // Echoed IN FULL from what was just written: a fresh seed is `new` with
        // nothing spawned, so the verb renders this without a read-back.
        return {
          created_at: timestamp,
          description,
          key: input.key,
          kind: input.kind,
          lifecycle: 'new',
          requester: input.requester,
          seq,
          spawned: [],
          title: input.title,
          updated_at: timestamp,
        };
      });
    },

    async germinate(key, seq, node) {
      await dialect.write(db, async (tx) => {
        await lockActiveBoard(tx, key);
        const row = await mutableRow(tx, key, seq);
        assertLiveSeed(
          row.id,
          row.lifecycle,
          'promote applies only to a new, parked, or promoted seed',
        );
        // A spawn creates its node here, after the lock and the live check, so
        // the node and the link commit together or not at all (MMR-952).
        const nodeStem =
          typeof node === 'string' ? node : await node(createSqlWriter(tx, dialect, caller));
        const spawned = list.decode(row.spawned);
        const alreadyLinked = spawned.includes(nodeStem);
        // The first promote crosses into `promoted` from whichever live state
        // the seed waited in — untriaged or parked.
        const needsPromote = row.lifecycle !== 'promoted';
        // Idempotent for an existing stem: the stem is already linked AND the
        // seed is already promoted, so a retried `promote --link` cannot
        // double-record. A spawn mints a new stem, so this never fires for one.
        if (alreadyLinked && !needsPromote) {
          return;
        }
        const at = now();
        await tx
          .updateTable('seed')
          .set({
            ...(alreadyLinked ? {} : { spawned: list.encode([...spawned, nodeStem]) }),
            ...(needsPromote ? { lifecycle: 'promoted' as const } : {}),
            updated_at: at,
          })
          .where('id', '=', row.id)
          .execute();
        if (needsPromote) {
          const reason = `promoted — spawned ${nodeStem}`;
          await appendHistory(
            tx,
            row.id,
            { at, from: row.lifecycle, reason, to: 'promoted' },
            caller,
          );
        }
      });
    },

    async listAll() {
      const rows = await db
        .selectFrom('seed')
        .selectAll()
        .orderBy('project_key')
        .orderBy('seq')
        .execute();
      return rows.map((row) => toRecord(row, dialect));
    },

    async listForProject(key) {
      const rows = await db
        .selectFrom('seed')
        .selectAll()
        .where('project_key', '=', key)
        .orderBy('seq')
        .execute();
      return rows.map((row) => toRecord(row, dialect));
    },

    load: (key, seq, opts) => loadRecord(db, key, seq, opts),

    async loadDescriptions(refs) {
      const out = new Map<string, string | null>();
      if (refs.length === 0) {
        return out;
      }
      const stems = [...new Set(refs.map(({ key, seq }) => stemOf(key, seq)))];
      for (const chunk of inLists(stems, dialect.maxParameters)) {
        const rows = await db
          .selectFrom('seed')
          .select(['id', 'description'])
          .where('id', 'in', chunk)
          .execute();
        for (const row of rows) {
          out.set(row.id, storedProse(row.description));
        }
      }
      return out;
    },

    loadDetail: (key, seq, opts) =>
      dialect.snapshot(db, async (tx) => {
        const record = await loadRecord(tx, key, seq, opts);
        return record === undefined
          ? undefined
          : { ...record, history: await historyOf(tx, stemOf(key, seq)) };
      }),

    async loadHistory(key, seq) {
      const row = await rowOf(db, key, seq);
      // `undefined` when the seed is absent, `[]` when its history is empty —
      // the distinction the triage pass reads a terminal resolution from.
      return row === undefined ? undefined : historyOf(db, row.id);
    },

    async patch(key, seq, patch, expected) {
      await dialect.write(db, async (tx) => {
        await lockActiveBoard(tx, key);
        const row = await mutableRow(tx, key, seq);
        assertLiveSeed(
          row.id,
          row.lifecycle,
          'patches (title/kind/description) apply only to a new, parked, or promoted seed',
        );
        // Checked over the row this write read, so no other write lands between
        // the check and the update: SQLite's write lock keeps it out, and a
        // Postgres write that slips in fails serialization and replays (MMR-990).
        if (expected !== undefined) {
          assertSeedFieldsUnchanged(
            row.id,
            { description: storedProse(row.description), kind: row.kind, title: row.title },
            {
              ...expected,
              ...(expected.description === undefined
                ? {}
                : { description: storedProse(expected.description) }),
            },
          );
        }
        const changes = {
          ...(patch.title === undefined ? {} : { title: patch.title }),
          ...(patch.kind === undefined ? {} : { kind: patch.kind }),
          ...(patch.description === undefined
            ? {}
            : { description: storedProse(patch.description) }),
        };
        // An empty patch writes nothing — no columns, no stamp.
        if (Object.keys(changes).length === 0) {
          return;
        }
        await tx
          .updateTable('seed')
          .set({ ...changes, updated_at: now() })
          .where('id', '=', row.id)
          .execute();
      });
    },

    async transition(key, seq, to, reason) {
      await dialect.write(db, async (tx) => {
        await lockActiveBoard(tx, key);
        const row = await mutableRow(tx, key, seq);
        if (!canTransitionSeed(row.lifecycle, to)) {
          throw validation(`a seed cannot move ${row.lifecycle} → ${to}`, seedEdgesHint());
        }
        const at = now();
        await tx
          .updateTable('seed')
          .set({ lifecycle: to, updated_at: at })
          .where('id', '=', row.id)
          .execute();
        await appendHistory(tx, row.id, { at, from: row.lifecycle, reason, to }, caller);
      });
    },
  };
}
