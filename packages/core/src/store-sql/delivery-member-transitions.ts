import type { DeliveryHistory } from '@mimir/contract';
import { abandonStandsIn } from '@mimir/contract';
import type { Expression, Kysely, SqlBool } from 'kysely';
import { sql } from 'kysely';

import { memberWindows } from '../deliveries/since';
import type { MemberWindow } from '../deliveries/since';
import type { JournalSize, MemberTransition } from '../deliveries/store';
import { rowsPerStatement } from './batch';
import type { StoreDialect } from './dialect';
import type { DB, Executor } from './schema';
import { toRowId } from './schema';

/**
 * The SQL store's read of a delivery's member status changes (MMR-822): the
 * lifecycle and hold rows each member logged inside its membership windows.
 * The history the windows come from and the rows they bound are read in one
 * snapshot, so a leave that lands mid-read cannot let a later change in. The
 * windows bound the read in the database, so a member's history from before it
 * joined or after it left never leaves the store.
 */

/** The task log kinds that change a task's status word. */
const STATUS_KINDS = ['lifecycle', 'hold'] as const;

/** The bind parameters one window may spend: its task, start, and end, and its task in the `IN` list. */
const PARAMETERS_PER_WINDOW = 4;

/** The delivery's history, in log order, as the delivery read carries it. */
async function historyOf(ex: Executor, delivery: string): Promise<DeliveryHistory[]> {
  return ex
    .selectFrom('delivery_history')
    .select(['at', 'kind', 'from_value', 'to_value', 'reason', 'task'])
    .where('delivery_id', '=', delivery)
    .orderBy('id')
    .execute();
}

/** Canonical instants compare as text: one width, one precision, one zone. */
function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * Each task's windows with the ones that overlap or touch merged, so one
 * task's windows are disjoint and a row falls in at most one of them. A task
 * that leaves and rejoins in one instant has one window, not one per rejoin.
 * A window an `abandon` ended is neither merged into another nor another into
 * it: its end runs on to the abandon, which only the database knows, so by text
 * it may be shorter than a window it must outlast, and merging would drop the
 * abandon. It may overlap other windows of its task, so a row can be reached by
 * two windows; the readers count a row once.
 */
function mergedWindows(windows: readonly MemberWindow[]): MemberWindow[] {
  const merged: MemberWindow[] = [];
  for (const mine of Map.groupBy(windows, (window) => window.task).values()) {
    const ordered = mine.toSorted((a, b) => compareText(a.start, b.start));
    let current: MemberWindow | undefined;
    for (const window of ordered) {
      if (window.untilAbandon) {
        merged.push({ ...window });
        continue;
      }
      if (current !== undefined && current.end !== null && window.start <= current.end) {
        if (window.end === null || window.end >= current.end) {
          current.end = window.end;
        }
        continue;
      }
      current = { ...window };
      merged.push(current);
    }
  }
  return merged;
}

/**
 * `windows` cut into the sets one statement may bind, each task's windows kept
 * together while they fit. Only a task with more windows than one statement
 * binds is split; a row two statements reach (an abandon-ended window overlaps
 * its task's others) is read and counted once by its id.
 */
function windowChunks(windows: readonly MemberWindow[], maxParameters: number): MemberWindow[][] {
  const budget = rowsPerStatement(PARAMETERS_PER_WINDOW, maxParameters);
  const chunks: MemberWindow[][] = [];
  let chunk: MemberWindow[] = [];
  for (const mine of Map.groupBy(windows, (window) => window.task).values()) {
    if (chunk.length > 0 && chunk.length + mine.length > budget) {
      chunks.push(chunk);
      chunk = [];
    }
    for (const window of mine) {
      if (chunk.length === budget) {
        chunks.push(chunk);
        chunk = [];
      }
      chunk.push(window);
    }
  }
  if (chunk.length > 0) {
    chunks.push(chunk);
  }
  return chunks;
}

/**
 * The windows as a relation, one row each: `column1` the task, `column2` the
 * start, `column3` the end (null while open), `column4` 1 when an `abandon`
 * ended it. A joined relation keeps the statement's expression depth flat
 * however many windows it carries, where an `OR` per window does not.
 */
function windowRelation(windows: readonly MemberWindow[]) {
  return sql`(values ${sql.join(
    windows.map(
      (window) =>
        sql`(${window.task}, ${window.start}, ${window.end}, ${sql.lit(window.untilAbandon ? 1 : 0)})`,
    ),
  )})`;
}

/**
 * The first lifecycle row to `abandoned` of window `w`'s task at or after its
 * end, as an instant key (ADR 0042: the abandon and its reason are the run's).
 */
function abandonAfter(dialect: StoreDialect) {
  const at = dialect.instant(sql.ref('abandon.at'));
  return sql<string | null>`(select min(${at}) from transition_log as abandon
    where abandon.node_id = w.column1 and abandon.kind = 'lifecycle'
      and abandon.to_value = 'abandoned' and ${at} >= ${dialect.instant(sql.ref('w.column3'))})`;
}

/**
 * A log row inside one of `windows`, both ends included; a window an `abandon`
 * ended runs on to that abandon. Instants compare by their keys at full
 * precision (`StoreDialect.instant`), never as text, and a row whose `at` is
 * no instant is in none.
 */
function inWindows(
  dialect: StoreDialect,
  windows: readonly MemberWindow[],
  at: Expression<string | null>,
): Expression<SqlBool> {
  const end = dialect.instant(sql.ref('w.column3'));
  return sql<SqlBool>`exists (select 1 from ${windowRelation(windows)} as w
    where w.column1 = transition_log.node_id and ${at} >= ${dialect.instant(sql.ref('w.column2'))}
      and (w.column3 is null or ${at} <= (case when w.column4 = 1
        then coalesce(${abandonAfter(dialect)}, ${end}) else ${end} end)))`;
}

/** Which status rows a statement reads: every one, or only a task's abandons. */
type Kinds = 'status' | 'abandons';

/** The rows of `kinds` inside one chunk's windows, before the select list. */
function statusRows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly MemberWindow[],
  kinds: Kinds,
) {
  const at = dialect.instant(sql.ref('transition_log.at'));
  const rows = ex
    .selectFrom('transition_log')
    .where('transition_log.node_id', 'in', [...new Set(windows.map((window) => window.task))])
    .where(inWindows(dialect, windows, at));
  return kinds === 'status'
    ? rows.where('transition_log.kind', 'in', STATUS_KINDS)
    : rows
        .where('transition_log.kind', '=', 'lifecycle')
        .where('transition_log.to_value', '=', 'abandoned');
}

/** An instant key (`StoreDialect.instant`) as the instant it shows: to the millisecond, in UTC. */
export function shownInstant(key: string): string {
  return `${key.slice(0, 23)}Z`;
}

/** The rows of `kinds` inside `windows`, in the log's order, each read once however many statements read it. */
async function readRows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly MemberWindow[],
  kinds: Kinds,
): Promise<MemberTransition[]> {
  const byId = new Map<number, { key: string; row: MemberTransition }>();
  const at = dialect.instant(sql.ref('transition_log.at'));
  for (const chunk of windowChunks(windows, dialect.maxParameters)) {
    for (const row of await statusRows(ex, dialect, chunk, kinds)
      .select(['id', 'node_id', 'kind', 'from_value', 'to_value', 'reason'])
      .select(at.as('key'))
      .execute()) {
      if (
        row.node_id !== null &&
        row.key !== null &&
        (row.kind === 'lifecycle' || row.kind === 'hold')
      ) {
        byId.set(toRowId(row.id), {
          key: row.key,
          row: {
            at: shownInstant(row.key),
            from: row.from_value,
            kind: row.kind,
            reason: row.reason,
            task: row.node_id,
            to: row.to_value,
          },
        });
      }
    }
  }
  // The log's order: the instant at full precision, then the row id.
  return [...byId.entries()]
    .toSorted(([a, left], [b, right]) => compareText(left.key, right.key) || a - b)
    .map(([, entry]) => entry.row);
}

/**
 * How many status rows fall inside `windows`. One statement counts in the
 * database; when the windows need several, a row two of them reach (a span an
 * abandon ran on past the next join) is counted once, by its id.
 */
async function countRows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly MemberWindow[],
): Promise<number> {
  const chunks = windowChunks(windows, dialect.maxParameters);
  const [only] = chunks;
  if (only === undefined) {
    return 0;
  }
  if (chunks.length === 1) {
    const row = await statusRows(ex, dialect, only, 'status')
      .select((eb) => eb.fn.countAll<string | number>().as('count'))
      .executeTakeFirstOrThrow();
    return Number(row.count);
  }
  const ids = new Set<number>();
  for (const chunk of chunks) {
    for (const row of await statusRows(ex, dialect, chunk, 'status').select('id').execute()) {
      ids.add(toRowId(row.id));
    }
  }
  return ids.size;
}

/** Every status change `delivery`'s members logged while they were members, oldest first. */
export function readMemberTransitions(
  db: Kysely<DB>,
  dialect: StoreDialect,
  delivery: string,
): Promise<MemberTransition[]> {
  return dialect.snapshot(db, async (tx) =>
    readRows(tx, dialect, mergedWindows(memberWindows(await historyOf(tx, delivery))), 'status'),
  );
}

/**
 * `delivery`'s history and how many rows its Journal shows from that history
 * and from its members' status changes, read in one snapshot. The status
 * changes are counted in the database. A member's `abandoned` history row the
 * task's own abandon stands in for is not counted: the task's abandons inside
 * its spans are read, which are few, and matched by the rule the console
 * renders with (`abandonStandsIn`).
 */
export function readJournalSize(
  db: Kysely<DB>,
  dialect: StoreDialect,
  delivery: string,
): Promise<JournalSize> {
  return dialect.snapshot(db, async (tx) => {
    const history = await historyOf(tx, delivery);
    const windows = mergedWindows(memberWindows(history));
    const abandons = (await readRows(tx, dialect, windows, 'abandons')).map(
      ({ at, kind, task, to }) => ({ at: new Date(at), kind, task, to }),
    );
    const shown = history.filter(
      (row) => !abandonStandsIn({ ...row, at: new Date(row.at) }, abandons),
    );
    return {
      history,
      size: { history: shown.length, transitions: await countRows(tx, dialect, windows) },
    };
  });
}
