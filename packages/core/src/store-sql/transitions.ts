import type { TransitionView } from '@mimir/contract';

import { validation } from '../errors';
import type { LatestLifecycle, TransitionsFeed } from '../transitions/store';
import { inLists } from './batch';
import type { StoreDialect } from './dialect';
import type { Executor } from './schema';
import { toRowId } from './schema';

/**
 * The SQL store's transition feed. It reads ONE
 * append-only table with a real insertion sequence, so the order is true and
 * the cursor is monotonic.
 *
 * The cursor stays opaque and the same shape of promise holds: pass back what
 * you were given, and you resume strictly after it.
 */

const SEP = '|';

type Cursor = { at: string; id: number };

function encodeCursor(cursor: Cursor): string {
  return `${cursor.at}${SEP}${String(cursor.id)}`;
}

/** Decode a resume cursor; a malformed token is a caller error, not a miss. */
function decodeCursor(since: string): Cursor {
  const [at, rawId, ...rest] = since.split(SEP);
  const id = Number(rawId);
  if (
    at === undefined ||
    at === '' ||
    rawId === undefined ||
    rawId === '' ||
    rest.length > 0 ||
    !Number.isInteger(id)
  ) {
    throw validation(`invalid cursor ${since}`, 'pass back a next_cursor you were given');
  }
  return { at, id };
}

/**
 * Each node's latest transition of one `kind`, one query per `IN`-list chunk.
 * The inner select takes each node's highest id of that kind, reading that
 * node's rows off `idx_transition_node` (`node_id, id`), so its cost grows
 * with the named nodes' own histories, never the whole log; the outer reads
 * just those rows, filtered to the same nodes. The result holds at most one
 * row per node.
 */
export async function latestTransitions(
  ex: Executor,
  dialect: StoreDialect,
  kind: 'lifecycle' | 'hold',
  nodeIds: readonly string[],
): Promise<ReadonlyMap<string, LatestLifecycle>> {
  const out = new Map<string, LatestLifecycle>();
  // Each node id binds twice: in the outer filter and in the inner select.
  for (const chunk of inLists(nodeIds, dialect.maxParameters, 2)) {
    const rows = await ex
      .selectFrom('transition_log')
      .select(['node_id', 'to_value', 'reason', 'at'])
      // The outer filter on the named nodes lets Postgres read the outer rows off
      // `idx_transition_node` too, rather than scanning the log to join the ids.
      .where('node_id', 'in', chunk)
      .where('id', 'in', (eb) =>
        eb
          .selectFrom('transition_log')
          .select((inner) => inner.fn.max('id').as('id'))
          .where('node_id', 'in', chunk)
          .where('kind', '=', kind)
          .groupBy('node_id'),
      )
      .execute();
    for (const row of rows) {
      if (row.node_id !== null) {
        out.set(row.node_id, { at: row.at, reason: row.reason, to: row.to_value });
      }
    }
  }
  return out;
}

/**
 * Each project's latest `archive` transition, kept when it is an unarchive. The
 * inner select takes each project's highest `archive` id off
 * `idx_transition_project` (`project_key, id`).
 */
async function lastUnarchived(
  ex: Executor,
  dialect: StoreDialect,
  projectKeys: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  for (const chunk of inLists(projectKeys, dialect.maxParameters, 2)) {
    const rows = await ex
      .selectFrom('transition_log')
      .select(['project_key', 'to_value', 'at'])
      .where('project_key', 'in', chunk)
      .where('id', 'in', (eb) =>
        eb
          .selectFrom('transition_log')
          .select((inner) => inner.fn.max('id').as('id'))
          .where('project_key', 'in', chunk)
          .where('kind', '=', 'archive')
          .groupBy('project_key'),
      )
      .execute();
    for (const row of rows) {
      if (row.project_key !== null && row.to_value === 'active') {
        out.set(row.project_key, row.at);
      }
    }
  }
  return out;
}

export function createSqlTransitionsFeed(ex: Executor, dialect: StoreDialect): TransitionsFeed {
  return {
    lastUnarchived: (projectKeys) => lastUnarchived(ex, dialect, projectKeys),
    latestHold: (nodeIds) => latestTransitions(ex, dialect, 'hold', nodeIds),
    latestLifecycle: (nodeIds) => latestTransitions(ex, dialect, 'lifecycle', nodeIds),
    list: async (opts = {}) => {
      if (opts.limit !== undefined && (!Number.isInteger(opts.limit) || opts.limit < 1)) {
        throw validation(`invalid limit ${String(opts.limit)}`);
      }
      // An absent OR empty `since` reads from the start.
      const after =
        opts.since === undefined || opts.since === '' ? undefined : decodeCursor(opts.since);
      let query = ex
        .selectFrom('transition_log')
        .select(['id', 'node_id', 'project_key', 'kind', 'from_value', 'to_value', 'reason', 'at'])
        .orderBy('at')
        .orderBy('id');
      if (after !== undefined) {
        // Strictly after the cursor's row on the composite (at, id) order — a
        // SQL row-value comparison, which is exactly the tuple order the ORDER
        // BY imposes rather than a hand-expanded re-statement of it.
        query = query.where((eb) => eb(eb.refTuple('at', 'id'), '>', eb.tuple(after.at, after.id)));
      }
      if (opts.limit !== undefined) {
        query = query.limit(opts.limit);
      }
      const rows = await query.execute();
      const items = rows.map((row): TransitionView => ({
        at: row.at,
        from: row.from_value,
        kind: row.kind,
        // Entity-keyed: exactly one of the two is set.
        node: row.node_id ?? row.project_key ?? '',
        reason: row.reason,
        to: row.to_value,
      }));
      const last = rows.at(-1);
      return last === undefined
        ? { items }
        : { items, nextCursor: encodeCursor({ at: last.at, id: toRowId(last.id) }) };
    },
  };
}
