import type { Expression, Kysely, Selectable, UpdateObject } from 'kysely';
import { sql } from 'kysely';

import { conflict, validation } from './errors';
import type { StoreDialect } from './store-sql/dialect';
import type { DB, RunTable } from './store-sql/schema';
import { now } from './time';

/** One stored run (ADR 0041), with its token counts as numbers and `usage_settled` as a boolean. */
export type Run = Omit<Selectable<RunTable>, 'usage_settled'> & { usage_settled: boolean };

/**
 * The states a runner closes its own run to. Only stale recovery sets
 * `interrupted`, so a runner never passes it.
 */
export type RunClosingState = 'succeeded' | 'failed' | 'cancelled';

/** Token counts for a run, as streamed or settled. */
export type RunUsage = {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
};

export type AdmitRun = {
  id: string;
  project: string;
  /** The task a run works on; null for a run that belongs to the project alone. A `groom` run requires one. */
  task: string | null;
  kind: Run['kind'];
  trigger: Run['trigger'];
  runner: string;
  model: string;
  reservedTokens: number;
  /** A running row whose heartbeat is older than this many ms is interrupted before the insert. */
  staleAfterMs: number;
  /**
   * The daily budget the reservation must fit: the instant the budget day
   * began, an ISO instant, and the day's token budget.
   */
  budget: { since: string; dailyTokens: number };
};

/**
 * Admission inserts the running row, or refuses: `busy` names the run holding
 * the slot (null when it ended before it could be read, so a retry may be
 * admitted); `budget` reports the tokens the day had already charged.
 */
export type AdmitResult =
  | { admitted: true; run: Run }
  | { admitted: false; reason: 'busy'; running: Run | null }
  | { admitted: false; reason: 'budget'; used: number };

/** `held` means the write landed; `lost` means no running row matched id and runner. */
export type RunWrite = 'held' | 'lost';

export type CloseRun = {
  state: RunClosingState;
  outcome: string;
  usage: RunUsage;
  /**
   * True when `usage` is the settled total from the run's result, which replaces
   * the reservation. False when it is only the streamed usage, so an interrupted
   * or failed run with no valid total counts the larger of reservation and usage.
   */
  usageSettled: boolean;
  costEstimateUsd: number | null;
};

/**
 * The host-only run records (ADR 0041). Like host secrets, these rows stay
 * outside the Engine and the Store transfer. Every write after admission is
 * one conditional UPDATE on id, runner, and state = 'running'.
 */
export type RunStore = {
  admit: (input: AdmitRun) => Promise<AdmitResult>;
  heartbeat: (id: string, runner: string) => Promise<RunWrite>;
  recordUsage: (id: string, runner: string, usage: RunUsage) => Promise<RunWrite>;
  close: (id: string, runner: string, close: CloseRun) => Promise<RunWrite>;
  /** Mark running rows with a heartbeat older than staleAfterMs interrupted; returns their ids. */
  recoverStale: (staleAfterMs: number) => Promise<string[]>;
  get: (id: string) => Promise<Run | undefined>;
  /** The run holding the single running slot, if any. */
  running: () => Promise<Run | undefined>;
  /**
   * The database clock's current instant, the time run liveness is judged by
   * (ADR 0041). A host compares a heartbeat with it, never with its own clock.
   */
  databaseNow: () => Promise<string>;
  /**
   * The task's most recent run that is no longer running: the latest
   * `started_at`, the larger id breaking a tie.
   */
  lastEnded: (task: string) => Promise<Run | undefined>;
  /**
   * The project's most recent brief run, running or ended: the latest
   * `started_at`, the larger id breaking a tie.
   */
  latestBrief: (project: string) => Promise<Run | undefined>;
  /**
   * Claim the daily brief's pass for `day`, the operator's local date
   * (`YYYY-MM-DD`), stamped with the database clock. True when this call
   * claimed it; false when the day was already claimed, by any runner. The
   * insert is the claim, so two hosts cannot both run a day's pass.
   */
  claimBriefPass: (day: string, runner: string) => Promise<boolean>;
  /**
   * Hand back `runner`'s claim on `day`'s pass, so the day can be claimed
   * again: a host that stops while its claim lands has run no pass, and one
   * that stops partway through its pass leaves projects still due. Another
   * runner's claim is left alone.
   */
  releaseBriefPass: (day: string, runner: string) => Promise<void>;
  /**
   * The tokens charged to runs that started at or after `since`, an ISO
   * instant: each run counts {@link chargedTokens}. The host's console reads
   * this with the instant its budget day began; admission makes the same sum
   * itself.
   */
  tokensUsedSince: (since: string) => Promise<number>;
};

const usageColumns = (usage: RunUsage) => ({
  cache_read_tokens: usage.cacheReadTokens,
  cache_write_tokens: usage.cacheWriteTokens,
  input_tokens: usage.inputTokens,
  output_tokens: usage.outputTokens,
});

// The driver may hand a bigint column over as a string.
const asCount = (value: unknown): number => Number(value);

const CLOSING_STATES = new Set<string>(['succeeded', 'failed', 'cancelled']);

const assertTokenCount = (name: string, value: number) => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw validation(`${name} must be a non-negative safe integer, got ${value}`);
  }
};

const assertUsage = (usage: RunUsage) => {
  assertTokenCount('inputTokens', usage.inputTokens);
  assertTokenCount('cacheReadTokens', usage.cacheReadTokens);
  assertTokenCount('cacheWriteTokens', usage.cacheWriteTokens);
  assertTokenCount('outputTokens', usage.outputTokens);
};

// A heartbeat window longer than a day means a dead runner holds the one running
// slot for that long; the cap also keeps the stale cut-off a valid date.
const MAX_STALE_WINDOW_MS = 86_400_000;

const assertStaleWindow = (staleAfterMs: number) => {
  if (!Number.isFinite(staleAfterMs) || staleAfterMs <= 0 || staleAfterMs > MAX_STALE_WINDOW_MS) {
    throw validation(
      `staleAfterMs must be above 0 and at most ${MAX_STALE_WINDOW_MS} (one day), got ${staleAfterMs}`,
    );
  }
};

/** `since` as epoch milliseconds, or a validation error. */
const instantMs = (since: string): number => {
  const at = new Date(since).getTime();
  if (Number.isNaN(at)) {
    throw validation(`since must be an ISO instant, got ${since}`);
  }
  return at;
};

/** A run's tokens processed: input, cache reads, cache writes, and output. */
const usageTotal = (run: Run) =>
  run.input_tokens + run.cache_read_tokens + run.cache_write_tokens + run.output_tokens;

/**
 * What a run charges against the daily budget (ADR 0041, "The budget is a
 * token count Mimir keeps"). A settled run counts its settled total, which
 * replaces the reservation. A running run, and a closed run whose usage never
 * settled (interrupted, or failed with no valid total), counts its
 * reservation or its streamed usage, whichever is larger.
 */
export function chargedTokens(run: Run): number {
  const used = usageTotal(run);
  return run.state !== 'running' && run.usage_settled ? used : Math.max(run.reserved_tokens, used);
}

/** The run rows over one store handle. */
export function createRunStore({
  db,
  dialect,
  clock = now,
  databaseClock,
}: {
  db: Kysely<DB>;
  dialect: StoreDialect;
  clock?: () => string;
  /**
   * Replaces the database's own clock for heartbeats and the stale cutoff.
   * Tests use it to move liveness time without waiting; a host leaves it
   * unset so liveness never rests on hosts agreeing on wall time.
   */
  databaseClock?: () => string;
}): RunStore {
  // Stored instants are canonical, including those from injected clocks.
  const clockMs = () => new Date(clock()).getTime();
  const instant = (ms: number = clockMs()) => new Date(ms).toISOString();
  // Liveness time: the database's clock, `offsetMs` from now, so a host with a
  // skewed clock cannot mark another host's live run stale (ADR 0041).
  const liveness = (offsetMs = 0): Expression<string> =>
    databaseClock === undefined
      ? dialect.databaseInstant(offsetMs)
      : sql<string>`${new Date(new Date(databaseClock()).getTime() + offsetMs).toISOString()}`;

  // Postgres returns bigint columns as strings and SQLite stores booleans as 0/1.
  const toRun = (row: Selectable<RunTable>): Run => ({
    ...row,
    cache_read_tokens: asCount(row.cache_read_tokens),
    cache_write_tokens: asCount(row.cache_write_tokens),
    input_tokens: asCount(row.input_tokens),
    output_tokens: asCount(row.output_tokens),
    reserved_tokens: asCount(row.reserved_tokens),
    usage_settled: dialect.codecs.bool.decode(row.usage_settled),
  });
  const get: RunStore['get'] = async (id) => {
    const row = await db.selectFrom('runs').selectAll().where('id', '=', id).executeTakeFirst();
    return row === undefined ? undefined : toRun(row);
  };
  const running: RunStore['running'] = async () => {
    const row = await db
      .selectFrom('runs')
      .selectAll()
      .where('state', '=', 'running')
      .executeTakeFirst();
    return row === undefined ? undefined : toRun(row);
  };
  const lastEnded: RunStore['lastEnded'] = async (task) => {
    const row = await db
      .selectFrom('runs')
      .selectAll()
      .where('task', '=', task)
      .where('state', '!=', 'running')
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row === undefined ? undefined : toRun(row);
  };

  const latestBrief: RunStore['latestBrief'] = async (project) => {
    const row = await db
      .selectFrom('runs')
      .selectAll()
      .where('project', '=', project)
      .where('kind', '=', 'brief')
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row === undefined ? undefined : toRun(row);
  };

  const claimBriefPass: RunStore['claimBriefPass'] = async (day, runner) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      throw validation(`a brief pass's day is a YYYY-MM-DD date, got ${day}`);
    }
    const inserted = await db
      .insertInto('brief_schedule_pass')
      .values({ claimed_at: liveness(), day, runner })
      .onConflict((clash) => clash.column('day').doNothing())
      .executeTakeFirst();
    return Number(inserted.numInsertedOrUpdatedRows ?? 0) > 0;
  };

  const releaseBriefPass: RunStore['releaseBriefPass'] = async (day, runner) => {
    await db
      .deleteFrom('brief_schedule_pass')
      .where('day', '=', day)
      .where('runner', '=', runner)
      .execute();
  };

  // Stored instants are canonical ISO strings, so text order is time order.
  const chargedSince = async (ex: Kysely<DB>, since: string) => {
    const rows = await ex.selectFrom('runs').selectAll().where('started_at', '>=', since).execute();
    return rows.reduce((sum, row) => sum + chargedTokens(toRun(row)), 0);
  };

  // The one ownership check: id, runner, and still running, in the UPDATE itself.
  const ownedWrite = async (
    id: string,
    runner: string,
    set: UpdateObject<DB, 'runs'>,
  ): Promise<RunWrite> => {
    const result = await dialect.write(db, (tx) =>
      tx
        .updateTable('runs')
        .set(set)
        .where('id', '=', id)
        .where('runner', '=', runner)
        .where('state', '=', 'running')
        .executeTakeFirst(),
    );
    return Number(result.numUpdatedRows) === 0 ? 'lost' : 'held';
  };

  const markStale = (tx: Kysely<DB>, staleAfterMs: number) => {
    const at = clockMs();
    return tx
      .updateTable('runs')
      .set({
        ended_at: instant(at),
        outcome: 'interrupted: the runner stopped heartbeating',
        state: 'interrupted',
      })
      .where('state', '=', 'running')
      .where('heartbeat_at', '<', liveness(-staleAfterMs))
      .returning('id')
      .execute();
  };

  return {
    admit: async (input) => {
      assertStaleWindow(input.staleAfterMs);
      assertTokenCount('reservedTokens', input.reservedTokens);
      assertTokenCount('dailyTokens', input.budget.dailyTokens);
      if (input.kind === 'groom' && input.task === null) {
        throw validation('a groom run works on a task, so it needs a task');
      }
      if (input.kind === 'brief' && input.task !== null) {
        throw validation('a brief run belongs to a project, so it takes no task');
      }
      const since = instant(instantMs(input.budget.since));
      const at = instant();
      try {
        // One write transaction checks the slot and the budget and inserts, so
        // no other admission can land between the sum and the insert: SQLite
        // holds its one write lock from BEGIN IMMEDIATE, and Postgres takes the
        // dialect's admission lock (see `StoreDialect.lockRunAdmission`).
        return await dialect.write(db, async (tx): Promise<AdmitResult> => {
          await dialect.lockRunAdmission(tx);
          if (
            (await tx
              .selectFrom('runs')
              .select('id')
              .where('id', '=', input.id)
              .executeTakeFirst()) !== undefined
          ) {
            // A primary-key clash is the caller's bug, not a busy slot.
            throw conflict(`run ${input.id} already exists`, 'admit each run under a fresh id');
          }
          await markStale(tx, input.staleAfterMs);
          const holder = await tx
            .selectFrom('runs')
            .selectAll()
            .where('state', '=', 'running')
            .executeTakeFirst();
          if (holder !== undefined) {
            return { admitted: false, reason: 'busy', running: toRun(holder) };
          }
          const used = await chargedSince(tx, since);
          if (used + input.reservedTokens > input.budget.dailyTokens) {
            return { admitted: false, reason: 'budget', used };
          }
          const run = await tx
            .insertInto('runs')
            .values({
              heartbeat_at: liveness(),
              id: input.id,
              kind: input.kind,
              model: input.model,
              project: input.project,
              reserved_tokens: input.reservedTokens,
              runner: input.runner,
              started_at: at,
              state: 'running',
              task: input.task,
              trigger: input.trigger,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
          return { admitted: true, run: toRun(run) };
        });
      } catch (error) {
        if (!dialect.isUniqueViolation(error)) {
          throw error;
        }
        // Two admissions under one id raced past the check above.
        if ((await get(input.id)) !== undefined) {
          throw conflict(`run ${input.id} already exists`, 'admit each run under a fresh id');
        }
        // The running-slot index refused the insert; its holder may have ended since.
        return { admitted: false, reason: 'busy', running: (await running()) ?? null };
      }
    },
    claimBriefPass,
    close: async (id, runner, close) => {
      if (!CLOSING_STATES.has(close.state)) {
        throw validation(`a run closes as succeeded, failed, or cancelled, not ${close.state}`);
      }
      assertUsage(close.usage);
      if (close.costEstimateUsd !== null && !Number.isFinite(close.costEstimateUsd)) {
        throw validation('costEstimateUsd must be a finite number or null');
      }
      return ownedWrite(id, runner, {
        ...usageColumns(close.usage),
        cost_estimate_usd: close.costEstimateUsd,
        ended_at: instant(),
        outcome: close.outcome,
        state: close.state,
        usage_settled: dialect.codecs.bool.encode(close.usageSettled),
      });
    },
    databaseNow: async () => {
      const { rows } = await sql<{ now: string }>`select ${liveness()} as now`.execute(db);
      const read = rows[0]?.now;
      if (read === undefined) {
        throw new Error('the database returned no time');
      }
      return read;
    },
    get,
    heartbeat: (id, runner) => ownedWrite(id, runner, { heartbeat_at: liveness() }),
    lastEnded,
    latestBrief,
    recordUsage: async (id, runner, usage) => {
      assertUsage(usage);
      return ownedWrite(id, runner, usageColumns(usage));
    },
    recoverStale: async (staleAfterMs) => {
      assertStaleWindow(staleAfterMs);
      return (await dialect.write(db, (tx) => markStale(tx, staleAfterMs))).map((row) => row.id);
    },
    releaseBriefPass,
    running,
    tokensUsedSince: async (since) => chargedSince(db, instant(instantMs(since))),
  };
}
