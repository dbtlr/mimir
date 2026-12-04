import type { Kysely } from 'kysely';

import type { CitedIds, CitedRecordRow } from '../daily-brief/store';
import type { StoreDialect } from './dialect';
import type { DB, Executor } from './schema';

/*
 * The records a brief cites (ADR 0048): each kind read by its ids in one
 * statement, joined to its project so a record whose project is archived reads
 * as absent. A cited record may sit on any active project.
 */

type Read = (ex: Executor, ids: string[]) => Promise<CitedRecordRow[]>;

const nodes: Read = (ex, ids) =>
  ex
    .selectFrom('node')
    .innerJoin('project', 'project.key', 'node.project_key')
    .select(['node.id as id', 'node.type as kind', 'node.title as title'])
    .where('project.archived_at', 'is', null)
    .where('node.id', 'in', ids)
    .execute();

const seeds: Read = async (ex, ids) =>
  (
    await ex
      .selectFrom('seed')
      .innerJoin('project', 'project.key', 'seed.project_key')
      .select(['seed.id as id', 'seed.title as title'])
      .where('project.archived_at', 'is', null)
      .where('seed.id', 'in', ids)
      .execute()
  ).map((row) => ({ id: row.id, kind: 'seed', title: row.title }));

const artifacts: Read = async (ex, ids) =>
  (
    await ex
      .selectFrom('artifact')
      .innerJoin('project', 'project.key', 'artifact.project_key')
      .select(['artifact.id as id', 'artifact.title as title'])
      .where('project.archived_at', 'is', null)
      .where('artifact.id', 'in', ids)
      .execute()
  ).map((row) => ({ id: row.id, kind: 'artifact', title: row.title }));

const deliveries: Read = async (ex, ids) =>
  (
    await ex
      .selectFrom('delivery')
      .innerJoin('project', 'project.key', 'delivery.project_key')
      .select(['delivery.id as id', 'delivery.title as title'])
      .where('project.archived_at', 'is', null)
      .where('delivery.id', 'in', ids)
      .execute()
  ).map((row) => ({ id: row.id, kind: 'delivery', title: row.title }));

const decisions: Read = async (ex, ids) =>
  (
    await ex
      .selectFrom('decision')
      .innerJoin('project', 'project.key', 'decision.project_key')
      .select(['decision.id as id', 'decision.question as title'])
      .where('project.archived_at', 'is', null)
      .where('decision.id', 'in', ids)
      .execute()
  ).map((row) => ({ id: row.id, kind: 'decision', title: row.title }));

const CITED_KINDS = ['node', 'seed', 'artifact', 'delivery', 'decision'] as const;

const READS: Record<keyof CitedIds, Read> = {
  artifact: artifacts,
  decision: decisions,
  delivery: deliveries,
  node: nodes,
  seed: seeds,
};

/** The cited ids an active project holds now, with their kinds and titles, in no order. */
export function loadCitedRecords(
  db: Kysely<DB>,
  dialect: StoreDialect,
  ids: CitedIds,
): Promise<CitedRecordRow[]> {
  return dialect.snapshot(db, async (tx) => {
    const found: CitedRecordRow[] = [];
    for (const kind of CITED_KINDS) {
      const wanted = ids[kind];
      if (wanted.length > 0) {
        found.push(...(await READS[kind](tx, wanted)));
      }
    }
    return found;
  });
}
