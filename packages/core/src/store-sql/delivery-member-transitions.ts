import type { DeliveryHistory } from '@mimir/contract';
import { abandonStandsIn } from '@mimir/contract';
import type { Expression, Kysely, SqlBool } from 'kysely';
import { sql } from 'kysely';

import { memberWindows } from '../deliveries/since';
import type { MemberWindow } from '../deliveries/since';
import type { JournalSize, MemberTransition } from '../deliveries/store';
import { inLists } from './batch';
import type { StoreDialect } from './dialect';
import { shownInstant } from './dialect';
import type { DB, Executor } from './schema';
import { toRowId } from './schema';

/**
 * The SQL store's read of a delivery's member status changes (MMR-822): the
 * lifecycle and hold rows each member logged inside its membership windows.
 * The history the windows come from and the rows they bound are read in one
 * snapshot, so a leave that lands mid-read cannot let a later change in. The
 * windows are resolved to disjoint instant ranges and bound the read in the
 * database, so a member's history from before it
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

/** Instant keys (`StoreDialect.instant`) compare as text: one width, one precision, one zone. */
function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * One member window with its bounds resolved to instant keys: `end` is the
 * last instant it holds (the abandon an abandon-ended window runs on to
 * included), or null while it is open.
 */
type ResolvedWindow = { task: string; start: string; end: string | null };

/**
 * The windows cut into the sets one statement may bind, each window spending
 * its task, start, end, and its task in an `IN` list.
 */
function windowChunks(windows: readonly ResolvedWindow[], maxParameters: number) {
  return inLists(windows, maxParameters, PARAMETERS_PER_WINDOW);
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
 * The windows with their bounds read from the database as instant keys, one
 * statement per chunk. A window an `abandon` ended runs on to that task's first
 * abandon at or after its end, which only the database knows. A window whose
 * start is no instant, whose end is neither null nor an instant, or that ends
 * before it starts holds no row and is left out.
 */
async function resolveWindows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly MemberWindow[],
): Promise<ResolvedWindow[]> {
  const end = dialect.instant(sql.ref('w.column3'));
  const resolved: ResolvedWindow[] = [];
  for (const chunk of inLists(windows, dialect.maxParameters, PARAMETERS_PER_WINDOW)) {
    const { rows } = await sql<{
      task: string;
      start_key: string | null;
      end_key: string | null;
      open: number | string;
    }>`select w.column1 as task, ${dialect.instant(sql.ref('w.column2'))} as start_key,
        (case when w.column4 = 1 then coalesce(${abandonAfter(dialect)}, ${end}) else ${end} end) as end_key,
        (case when w.column3 is null then 1 else 0 end) as open
      from ${windowRelation(chunk)} as w`.execute(ex);
    for (const row of rows) {
      const open = Number(row.open) === 1;
      if (row.start_key === null || (!open && row.end_key === null)) {
        continue;
      }
      if (!open && row.end_key !== null && row.end_key < row.start_key) {
        continue;
      }
      resolved.push({ end: open ? null : row.end_key, start: row.start_key, task: row.task });
    }
  }
  return resolved;
}

/**
 * Each task's windows with the ones that overlap or touch merged, an open
 * window holding every window that starts after it (imported history can log
 * a join before an earlier one's window), so one task's windows are disjoint
 * and a row falls in at most one of them. The
 * windows are resolved first (`resolveWindows`), so an abandon-ended window is
 * merged by the end it really runs to, and a row is never reached by two
 * windows, whichever statements they fall in.
 */
async function disjointWindows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly MemberWindow[],
): Promise<ResolvedWindow[]> {
  const merged: ResolvedWindow[] = [];
  for (const mine of Map.groupBy(
    await resolveWindows(ex, dialect, windows),
    (w) => w.task,
  ).values()) {
    let current: ResolvedWindow | undefined;
    for (const window of mine.toSorted((a, b) => compareText(a.start, b.start))) {
      // An open window holds every later window of its task.
      if (current !== undefined && (current.end === null || window.start <= current.end)) {
        if (current.end !== null && (window.end === null || window.end >= current.end)) {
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
 * A log row inside one of `windows`, both ends included. Instants compare by
 * their keys at full precision (`StoreDialect.instant`), never as text, and a
 * row whose `at` is no instant is in none.
 */
function inWindows(windows: readonly ResolvedWindow[], at: Expression<string | null>) {
  return sql<SqlBool>`exists (select 1 from (values ${sql.join(
    windows.map((window) => sql`(${window.task}, ${window.start}, ${window.end})`),
  )}) as w
    where w.column1 = transition_log.node_id and ${at} >= w.column2
      and (w.column3 is null or ${at} <= w.column3))`;
}

/** Which status rows a statement reads: every one, or only a task's abandons. */
type Kinds = 'status' | 'abandons';

/** The rows of `kinds` inside one chunk's windows, before the select list. */
function statusRows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly ResolvedWindow[],
  kinds: Kinds,
) {
  const at = dialect.instant(sql.ref('transition_log.at'));
  const rows = ex
    .selectFrom('transition_log')
    .where('transition_log.node_id', 'in', [...new Set(windows.map((window) => window.task))])
    .where(inWindows(windows, at));
  return kinds === 'status'
    ? rows.where('transition_log.kind', 'in', STATUS_KINDS)
    : rows
        .where('transition_log.kind', '=', 'lifecycle')
        .where('transition_log.to_value', '=', 'abandoned');
}

/**
 * The rows of `kinds` inside the disjoint `windows`, in the log's order. The
 * windows are disjoint, so no statement reads a row another has read. The rows
 * are read, not counted, so they are held (and ordered) here.
 */
async function readRows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly ResolvedWindow[],
  kinds: Kinds,
): Promise<MemberTransition[]> {
  const found: { id: number; key: string; row: MemberTransition }[] = [];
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
        found.push({
          id: toRowId(row.id),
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
  return found.toSorted((a, b) => compareText(a.key, b.key) || a.id - b.id).map(({ row }) => row);
}

/**
 * How many status rows fall inside the disjoint `windows`: one `count` per
 * chunk of windows, summed. Each task's windows are disjoint, so no row is
 * counted by two statements and no row id leaves the database.
 */
async function countRows(
  ex: Executor,
  dialect: StoreDialect,
  windows: readonly ResolvedWindow[],
): Promise<number> {
  let total = 0;
  for (const chunk of windowChunks(windows, dialect.maxParameters)) {
    const row = await statusRows(ex, dialect, chunk, 'status')
      .select((eb) => eb.fn.countAll<string | number>().as('count'))
      .executeTakeFirstOrThrow();
    total += Number(row.count);
  }
  return total;
}

/** Every status change `delivery`'s members logged while they were members, oldest first. */
export function readMemberTransitions(
  db: Kysely<DB>,
  dialect: StoreDialect,
  delivery: string,
): Promise<MemberTransition[]> {
  return dialect.snapshot(db, async (tx) => {
    const windows = await disjointWindows(
      tx,
      dialect,
      memberWindows(await historyOf(tx, delivery)),
    );
    return readRows(tx, dialect, windows, 'status');
  });
}

/**
 * `delivery`'s history and how many rows its Journal shows from that history
 * and from its members' status changes, read in one snapshot. The status
 * changes are counted in the database, one `count` per chunk of disjoint
 * windows, summed. A member's `abandoned` history row the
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
    const windows = await disjointWindows(tx, dialect, memberWindows(history));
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
