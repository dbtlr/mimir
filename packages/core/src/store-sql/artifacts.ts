import type { Kysely, Transaction } from 'kysely';

import type { ArtifactListQuery, ArtifactRecord, ArtifactStore } from '../artifacts/store';
import { stripTrailingNewline } from '../content';
import { withinWindow } from '../dates';
import { invariant, projectNotFound, validation } from '../errors';
import { canonicalSetOrder } from '../export';
import type { ExportedArtifact } from '../export';
import { renderArtifactRef } from '../ids';
import { now } from '../time';
import { inLists, insertBatched, pairKey } from './batch';
import type { StoreDialect } from './dialect';
import { nextSeq } from './next-seq';
import type { ArtifactRow, DB, Executor } from './schema';

/**
 * The SQL store's `ArtifactStore`. An artifact is one
 * row keyed by its `KEY-aN` stem, its tags in the shared tag table and its
 * links in `artifact_link`; the frozen content is a column.
 *
 * Content is stored WITHOUT its trailing newline — the form the seam hands back
 * — so a create echo, a load, and an export all yield the identical string, and
 * a round trip through the transfer document cannot shed a newline per hop.
 *
 * Allocation is the project's `last_artifact_seq` counter bumped inside the
 * write transaction: one authority, no client-side `max(seq)+1`.
 */

const stemOf = (key: string, seq: number): string => renderArtifactRef({ key, seq });

/** An artifact row's columns but its content and `source_scratch`: what a record is built from. */
type ArtifactFactsRow = Omit<ArtifactRow, 'content' | 'source_scratch'>;

/** The record shape the seam speaks, assembled from the row and its relations. */
function toRecord(row: ArtifactFactsRow, tags: string[], links: string[]): ArtifactRecord {
  return {
    created_at: row.created_at,
    delivery: row.delivery,
    key: row.project_key,
    links,
    seq: row.seq,
    summary: row.summary,
    tags,
    title: row.title,
    updated_at: row.updated_at,
  };
}

/**
 * Tag sets for many artifacts at once, keyed by stem.
 *
 * Ordered in JS by {@link canonicalSetOrder} rather than by a SQL `ORDER BY`:
 * the server's collation is the operator's choice and ranks `Draft` and `draft`
 * differently from the next, and the set order is one rule the whole seam shares
 * (MMR-380).
 */
async function tagsFor(
  ex: Executor,
  dialect: StoreDialect,
  ids: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const chunk of inLists(ids, dialect.maxParameters)) {
    const rows = await ex
      .selectFrom('tag')
      .select(['entity_id', 'tag'])
      .where('entity_type', '=', 'artifact')
      .where('entity_id', 'in', chunk)
      .execute();
    for (const row of rows) {
      out.set(row.entity_id, [...(out.get(row.entity_id) ?? []), row.tag]);
    }
  }
  return sortSets(out);
}

/** Link sets for many artifacts at once, keyed by stem, ordered like the tags. */
async function linksFor(
  ex: Executor,
  dialect: StoreDialect,
  ids: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const chunk of inLists(ids, dialect.maxParameters)) {
    const rows = await ex
      .selectFrom('artifact_link')
      .select(['artifact_id', 'node_id'])
      .where('artifact_id', 'in', chunk)
      .execute();
    for (const row of rows) {
      out.set(row.artifact_id, [...(out.get(row.artifact_id) ?? []), row.node_id]);
    }
  }
  return sortSets(out);
}

/** Every set in the map in the seam's one set order. */
function sortSets(sets: Map<string, string[]>): Map<string, string[]> {
  for (const [id, values] of sets) {
    sets.set(id, canonicalSetOrder(values));
  }
  return sets;
}

/** Decorate artifact rows with their tags and links in one pair of queries. */
async function decorate(
  ex: Executor,
  dialect: StoreDialect,
  rows: readonly ArtifactFactsRow[],
): Promise<ArtifactRecord[]> {
  const ids = rows.map((row) => row.id);
  const tags = await tagsFor(ex, dialect, ids);
  const links = await linksFor(ex, dialect, ids);
  return rows.map((row) => toRecord(row, tags.get(row.id) ?? [], links.get(row.id) ?? []));
}

/**
 * The most artifacts one export page reads (MMR-927). Bodies are most of a
 * board, so the export holds one page of them at a time, ordered and resumed
 * on `(project_key, seq)`.
 */
const EXPORT_PAGE_ROWS = 100;

/**
 * The most content bytes one export page reads, so a page of large bodies stays
 * small; a page always takes at least one artifact (MMR-927). Bytes, not
 * characters, measured by the dialect's `textBytes`, which reads the stored
 * size on both engines and counts past a NUL.
 */
const EXPORT_PAGE_BYTES = 8 * 1024 * 1024;

/** A place in the export's `(project_key, seq)` order. */
type ExportCursor = { key: string; seq: number };

/** The artifacts after `from` in key-then-sequence order, or all of them. */
const artifactsAfter = (ex: Executor, from: ExportCursor | undefined) =>
  ex
    .selectFrom('artifact')
    // A row-value comparison, so both engines seek the UNIQUE (project_key, seq) index.
    .$if(from !== undefined, (query) =>
      query.where((eb) =>
        eb(eb.refTuple('project_key', 'seq'), '>', eb.tuple(from?.key ?? '', from?.seq ?? 0)),
      ),
    )
    .orderBy('project_key')
    .orderBy('seq');

/**
 * Every artifact with its frozen content and `source_scratch` — the store
 * export's artifact collection, `(key, seq)` ordered and read a page at a
 * time. Content sizes in bytes are read `pageRows` at a time ahead of the
 * rows, so each body is measured once; each page takes, from the first
 * `pageRows` sizes not yet read, the whole rows that fit within `pageBytes`.
 */
export async function* exportArtifacts(
  ex: Executor,
  dialect: StoreDialect,
  pageRows = EXPORT_PAGE_ROWS,
  pageBytes = EXPORT_PAGE_BYTES,
): AsyncGenerator<ExportedArtifact> {
  const unread: { project_key: string; seq: number; bytes: number }[] = [];
  let measured: ExportCursor | undefined;
  let measuredAll = false;
  let yielded: ExportCursor | undefined;
  for (;;) {
    if (unread.length < pageRows && !measuredAll) {
      const sizes = await artifactsAfter(ex, measured)
        .select((eb) => ['project_key', 'seq', dialect.textBytes(eb.ref('content')).as('bytes')])
        .limit(pageRows)
        .execute();
      unread.push(...sizes);
      measuredAll = sizes.length < pageRows;
      const last = sizes.at(-1);
      measured = last === undefined ? measured : { key: last.project_key, seq: last.seq };
    }
    const taken = pageLength(
      unread.slice(0, pageRows).map((row) => row.bytes),
      pageBytes,
    );
    if (taken === 0) {
      return;
    }
    unread.splice(0, taken);
    const rows = await artifactsAfter(ex, yielded).selectAll().limit(taken).execute();
    const records = await decorate(ex, dialect, rows);
    for (const [index, record] of records.entries()) {
      const row = rows[index];
      yield Object.assign(record, {
        content: row?.content ?? '',
        source_scratch: row?.source_scratch ?? null,
      });
    }
    const last = rows.at(-1);
    if (last === undefined) {
      return;
    }
    yielded = { key: last.project_key, seq: last.seq };
  }
}

/**
 * Every artifact without its content: the facts a resume compares through the
 * export, read without the bodies, which are most of a board's bytes. The
 * import compares the bodies in SQL against the ones it staged (MMR-953).
 */
export async function exportArtifactFacts(
  ex: Executor,
  dialect: StoreDialect,
): Promise<Omit<ExportedArtifact, 'content'>[]> {
  const rows = await ex
    .selectFrom('artifact')
    .select([
      'created_at',
      'delivery',
      'id',
      'project_key',
      'seq',
      'source_scratch',
      'summary',
      'title',
      'updated_at',
    ])
    .orderBy('project_key')
    .orderBy('seq')
    .execute();
  const records = await decorate(ex, dialect, rows);
  return records.map((record, index) =>
    Object.assign(record, { source_scratch: rows[index]?.source_scratch ?? null }),
  );
}

/** How many of `sizes` one page takes: at least one, then while the total stays within `budget`. */
function pageLength(sizes: readonly number[], budget: number): number {
  let total = 0;
  for (const [index, size] of sizes.entries()) {
    total += size;
    if (index > 0 && total > budget) {
      return index;
    }
  }
  return sizes.length;
}

/**
 * Write whole artifacts at their EXISTING identities — the import's writer.
 *
 * Plural because the import brings the whole collection at once: three batched
 * statements per chunk (rows, tags, links) rather than three per artifact.
 */
export async function insertExportedArtifacts(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  artifacts: readonly ExportedArtifact[],
): Promise<void> {
  const rows = artifacts.map((artifact) => ({
    content: artifact.content,
    created_at: artifact.created_at,
    delivery: artifact.delivery,
    id: stemOf(artifact.key, artifact.seq),
    project_key: artifact.key,
    seq: artifact.seq,
    source_scratch: artifact.source_scratch,
    summary: artifact.summary,
    title: artifact.title,
    updated_at: artifact.updated_at,
  }));
  await insertBatched(rows, dialect.maxParameters, (chunk) =>
    tx.insertInto('artifact').values(chunk).execute(),
  );
  await writeRelations(
    tx,
    dialect,
    artifacts.map((artifact) => ({
      id: stemOf(artifact.key, artifact.seq),
      links: artifact.links,
      tags: artifact.tags,
    })),
  );
}

/** One artifact's relations as the writer takes them. */
type ArtifactRelations = {
  id: string;
  tags: readonly string[];
  links: readonly string[];
};

/**
 * The tag and link rows of any number of artifacts, deduped across the whole
 * batch. `ON CONFLICT DO NOTHING` would settle a repeat on its own; deduping
 * first keeps a repeated tag from spending bind parameters, which are the
 * budget the batch is chunked against (see ./batch).
 */
async function writeRelations(
  tx: Transaction<DB>,
  dialect: StoreDialect,
  artifacts: readonly ArtifactRelations[],
): Promise<void> {
  const tags = new Map<string, { entity_id: string; entity_type: 'artifact'; tag: string }>();
  const links = new Map<string, { artifact_id: string; node_id: string }>();
  for (const artifact of artifacts) {
    for (const tag of artifact.tags) {
      tags.set(pairKey(artifact.id, tag), {
        entity_id: artifact.id,
        entity_type: 'artifact',
        tag,
      });
    }
    for (const node_id of artifact.links) {
      links.set(pairKey(artifact.id, node_id), { artifact_id: artifact.id, node_id });
    }
  }
  await insertBatched([...tags.values()], dialect.maxParameters, (chunk) =>
    tx
      .insertInto('tag')
      .values(chunk)
      .onConflict((oc) => oc.doNothing())
      .execute(),
  );
  await insertBatched([...links.values()], dialect.maxParameters, (chunk) =>
    tx
      .insertInto('artifact_link')
      .values(chunk)
      .onConflict((oc) => oc.doNothing())
      .execute(),
  );
}

/** One artifact row by its canonical identity, or undefined. */
const rowOf = async (ex: Executor, key: string, seq: number): Promise<ArtifactRow | undefined> =>
  ex.selectFrom('artifact').selectAll().where('id', '=', stemOf(key, seq)).executeTakeFirst();

/** Every task a `member` row in the delivery's history names, each once. */
async function everMembers(ex: Executor, delivery: string): Promise<string[]> {
  const rows = await ex
    .selectFrom('delivery_history')
    .select('task')
    .distinct()
    .where('delivery_id', '=', delivery)
    .where('kind', '=', 'member')
    .where('task', 'is not', null)
    .execute();
  return rows.flatMap((row) => (row.task === null ? [] : [row.task]));
}

/** The transition guards need only the source identity, even for a large frozen Journal. */
export async function findSourceRef(ex: Executor, id: string) {
  const rows = await ex
    .selectFrom('artifact')
    .select(['project_key as key', 'seq'])
    .where('source_scratch', '=', id)
    .limit(2)
    .execute();
  if (rows.length > 1) {
    throw invariant(`scratchpad ${id} produced more than one artifact`);
  }
  return rows[0];
}

/** Read through the caller's transaction so the lookup and allocation serialize together. */
async function findSourceArtifact(ex: Executor, dialect: StoreDialect, id: string) {
  const ref = await findSourceRef(ex, id);
  if (ref === undefined) {
    return undefined;
  }
  const row = await rowOf(ex, ref.key, ref.seq);
  if (row === undefined) {
    throw invariant(`scratchpad ${id} lost its frozen artifact`);
  }
  const [record] = await decorate(ex, dialect, [row]);
  return record === undefined ? undefined : { ...record, content: row.content };
}

export function createSqlArtifactStore(db: Kysely<DB>, dialect: StoreDialect): ArtifactStore {
  return {
    async applyTag(key, seq, tag) {
      await dialect.write(db, async (tx) => {
        const row = await rowOf(tx, key, seq);
        if (row === undefined) {
          return;
        }
        const applied = await tx
          .insertInto('tag')
          .values({ entity_id: row.id, entity_type: 'artifact', tag })
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        // A no-op re-tag writes nothing — no row, no stamp (MMR-303 posture).
        if ((applied.numInsertedOrUpdatedRows ?? 0n) === 0n) {
          return;
        }
        await tx
          .updateTable('artifact')
          .set({ updated_at: now() })
          .where('id', '=', row.id)
          .execute();
      });
    },

    async create(input) {
      return dialect.write(db, async (tx) => {
        if (input.sourceScratch !== undefined && input.expectedScratchUpdatedAt !== undefined) {
          const existing = await findSourceArtifact(tx, dialect, input.sourceScratch);
          if (existing !== undefined) {
            return existing;
          }
          const staged = await tx
            .selectFrom('scratchpad')
            .select('id')
            .where('id', '=', input.sourceScratch)
            .where('updated_at', '=', input.expectedScratchUpdatedAt)
            .where('freezing_at', 'is not', null)
            .executeTakeFirst();
          if (staged === undefined) {
            throw validation(
              'the scratchpad changed concurrently',
              'reload it and retry the mutation',
            );
          }
        }
        // The counter bump IS the allocation: read, refuse past
        // int32, and write the next value inside the write transaction, so two
        // concurrent creates cannot be handed the same sequence.
        const project = await tx
          .selectFrom('project')
          .select('last_artifact_seq')
          .where('key', '=', input.key)
          .executeTakeFirst();
        if (project === undefined) {
          throw projectNotFound(input.key);
        }
        const seq = nextSeq(project.last_artifact_seq, input.key, 'artifact');
        await tx
          .updateTable('project')
          .set({ last_artifact_seq: seq })
          .where('key', '=', input.key)
          .execute();
        const id = stemOf(input.key, seq);
        const timestamp = now();
        const content = stripTrailingNewline(input.content);
        const summary = input.summary ?? null;
        const delivery = input.delivery ?? null;
        // A journal links every task that was ever a member of its delivery,
        // read here so the membership is the one this transaction sees.
        const links =
          delivery === null ? input.links : [...input.links, ...(await everMembers(tx, delivery))];
        await tx
          .insertInto('artifact')
          .values({
            content,
            created_at: timestamp,
            delivery,
            id,
            project_key: input.key,
            seq,
            source_scratch: input.sourceScratch ?? null,
            summary,
            title: input.title,
            updated_at: timestamp,
          })
          .execute();
        await writeRelations(tx, dialect, [{ id, links, tags: input.tags }]);
        // SQLite can replace a lone surrogate in text while the pad's JSON preserves it.
        // Freeze must compare against the stored body before deleting the original.
        let savedContent = content;
        if (input.sourceScratch !== undefined && !content.isWellFormed()) {
          const saved = await tx
            .selectFrom('artifact')
            .select('content')
            .where('id', '=', id)
            .executeTakeFirstOrThrow();
          savedContent = saved.content;
        }
        // Return the complete record in read-back order without a caller-side load.
        return {
          content: savedContent,
          created_at: timestamp,
          delivery,
          key: input.key,
          links: canonicalSetOrder([...new Set(links)]),
          seq,
          summary,
          tags: canonicalSetOrder([...new Set(input.tags)]),
          title: input.title,
          updated_at: timestamp,
        };
      });
    },

    findBySourceScratch: (id) => findSourceArtifact(db, dialect, id),

    async list(query: ArtifactListQuery) {
      let rows = await db
        .selectFrom('artifact')
        .selectAll()
        .$if(query.project !== undefined, (qb) => qb.where('project_key', '=', query.project ?? ''))
        .$if(query.excludeProjects !== undefined && query.excludeProjects.length > 0, (qb) =>
          qb.where('project_key', 'not in', query.excludeProjects ?? []),
        )
        // Newest-first, seq as the stable tiebreak (matches insertion order).
        .orderBy('created_at', 'desc')
        .orderBy('seq', 'desc')
        .execute();
      if (query.created !== undefined) {
        const created = query.created;
        rows = rows.filter((row) => withinWindow(created, row.created_at));
      }
      if (query.q !== undefined) {
        // Title-only and case-insensitive — the documented scope of `q`.
        const needle = query.q.toLowerCase();
        rows = rows.filter((row) => row.title.toLowerCase().includes(needle));
      }
      if (query.tag !== undefined) {
        const tagged = new Set(
          (
            await db
              .selectFrom('tag')
              .select('entity_id')
              .where('entity_type', '=', 'artifact')
              .where('tag', '=', query.tag)
              .execute()
          ).map((row) => row.entity_id),
        );
        rows = rows.filter((row) => tagged.has(row.id));
      }
      const total = rows.length;
      const offset = query.offset ?? 0;
      const page = rows.slice(offset, offset + (query.limit ?? 100));
      return { items: await decorate(db, dialect, page), total };
    },

    async listForDelivery(delivery) {
      const rows = await db
        .selectFrom('artifact')
        .selectAll()
        .where('delivery', '=', delivery)
        .orderBy('created_at')
        .orderBy('seq')
        .execute();
      return decorate(db, dialect, rows);
    },

    async listForNode(nodeStem) {
      const rows = await db
        .selectFrom('artifact')
        .innerJoin('artifact_link', 'artifact_link.artifact_id', 'artifact.id')
        .where('artifact_link.node_id', '=', nodeStem)
        .selectAll('artifact')
        .orderBy('artifact.seq')
        .execute();
      return decorate(db, dialect, rows);
    },

    async listForProject(key) {
      const rows = await db
        .selectFrom('artifact')
        .selectAll()
        .where('project_key', '=', key)
        .orderBy('seq')
        .execute();
      return decorate(db, dialect, rows);
    },

    async load(key, seq, opts) {
      const row = await rowOf(db, key, seq);
      if (row === undefined) {
        return undefined;
      }
      const [record] = await decorate(db, dialect, [row]);
      if (record === undefined) {
        return undefined;
      }
      return opts?.content === true ? { ...record, content: row.content } : record;
    },

    async removeTags(key, seq, tags) {
      if (tags.length === 0) {
        return 0;
      }
      return dialect.write(db, async (tx) => {
        const row = await rowOf(tx, key, seq);
        if (row === undefined) {
          return 0;
        }
        const deleted = await tx
          .deleteFrom('tag')
          .where('entity_type', '=', 'artifact')
          .where('entity_id', '=', row.id)
          .where('tag', 'in', tags)
          .executeTakeFirst();
        const removed = Number(deleted.numDeletedRows);
        // A no-op removal writes nothing — no row, no stamp.
        if (removed === 0) {
          return 0;
        }
        await tx
          .updateTable('artifact')
          .set({ updated_at: now() })
          .where('id', '=', row.id)
          .execute();
        return removed;
      });
    },

    async updateMetadata(key, seq, patch) {
      return dialect.write(db, async (tx) => {
        const row = await rowOf(tx, key, seq);
        if (row === undefined) {
          return false;
        }
        const changes: { title?: string; summary?: string | null } = {};
        if (patch.title !== undefined) {
          changes.title = patch.title;
        }
        if (patch.summary !== undefined) {
          changes.summary = patch.summary;
        }
        const changed =
          (changes.title !== undefined && changes.title !== row.title) ||
          (patch.summary !== undefined && patch.summary !== row.summary);
        // A patch that changes nothing still reports PRESENCE, and writes
        // nothing — clearing an already-absent summary is the reachable case.
        if (!changed) {
          return true;
        }
        await tx
          .updateTable('artifact')
          .set({ ...changes, updated_at: now() })
          .where('id', '=', row.id)
          .execute();
        return true;
      });
    },
  };
}
