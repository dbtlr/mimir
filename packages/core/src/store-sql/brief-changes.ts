import { sql } from 'kysely';
import type { Expression, Kysely } from 'kysely';

import type { BriefChangeCounts, ChangeWindow } from '../daily-brief/store';
import { SESSION_SUMMARY_TAG } from '../intent/sessions';
import type { StoreDialect } from './dialect';
import type { DB } from './schema';

/**
 * The strip's counts over a window the caller sets (ADR 0048): finished tasks by
 * `completed_at`, session summaries and seeds by `created_at`, counted in SQL.
 */
export async function countBriefChanges(
  db: Kysely<DB>,
  dialect: StoreDialect,
  project: string,
  window: ChangeWindow,
): Promise<BriefChangeCounts> {
  // One statement, so its three counts read one consistent state.
  // Imports can preserve offsets and extra fraction digits. Normalize first,
  // then use the millisecond precision of the lists' date filters.
  const inWindow = (value: Expression<string>) => {
    const millis = sql<string | null>`substr(${dialect.instant(value)}, 1, 23)`;
    return sql<boolean>`${millis} between ${window.atOrAfter.slice(0, -1)} and ${window.atOrBefore.slice(0, -1)}`;
  };
  const counts = await db
    .selectNoFrom((eb) => [
      eb
        .selectFrom('node')
        .select((row) => row.fn.countAll<number | string>().as('count'))
        .where('project_key', '=', project)
        .where('type', '=', 'task')
        .where('lifecycle', '=', 'done')
        .where((row) => inWindow(row.fn.coalesce('completed_at', row.val(''))))
        .as('tasks'),
      eb
        .selectFrom('artifact')
        .select((row) => row.fn.countAll<number | string>().as('count'))
        .where('project_key', '=', project)
        .where((row) => inWindow(row.ref('created_at')))
        .where((row) =>
          row.exists(
            row
              .selectFrom('tag')
              .select('entity_id')
              .whereRef('entity_id', '=', 'artifact.id')
              .where('entity_type', '=', 'artifact')
              .where('tag', '=', SESSION_SUMMARY_TAG),
          ),
        )
        .as('sessions'),
      eb
        .selectFrom('seed')
        .select((row) => row.fn.countAll<number | string>().as('count'))
        .where('project_key', '=', project)
        .where((row) => inWindow(row.ref('created_at')))
        .as('seeds'),
    ])
    .executeTakeFirstOrThrow();
  return {
    seeds: Number(counts.seeds),
    sessions: Number(counts.sessions),
    tasks: Number(counts.tasks),
  };
}
