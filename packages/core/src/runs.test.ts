import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Kysely } from 'kysely';
import { sql } from 'kysely';

import { chargedTokens, createRunStore } from './runs';
import type { AdmitRun, Run, RunUsage } from './runs';
import type { Store } from './store';
import { postgresDialect } from './store-postgres/dialect';
import { bootPglite, createPgliteTestStore } from './store-postgres/testing';
import type { StoreDialect } from './store-sql/dialect';
import type { DB } from './store-sql/schema';
import { sqliteDialect } from './store-sqlite/dialect';
import { createSqliteTestStore } from './store-sqlite/testing';

beforeAll(bootPglite);

/** The error an action rejects with, or 'accepted' when it resolves. */
async function failureOf(action: Promise<unknown>): Promise<unknown> {
  try {
    await action;
    return 'accepted';
  } catch (error) {
    return error;
  }
}

const STALE_MS = 60_000;
/** A host clock three minutes ahead of the database's. */
const skewed = () => new Date(Date.now() + 3 * 60_000).toISOString();
/** A host clock ten minutes behind the database's. */
const behind = () => new Date(Date.now() - 10 * 60_000).toISOString();
const USAGE: RunUsage = {
  cacheReadTokens: 20,
  cacheWriteTokens: 5,
  inputTokens: 100,
  outputTokens: 50,
};

const admission = (id: string, runner = 'host-a'): AdmitRun => ({
  // A budget no test reaches unless it sets its own.
  budget: { dailyTokens: Number.MAX_SAFE_INTEGER, since: '2026-11-01T00:00:00.000Z' },
  id,
  kind: 'groom',
  model: 'opus',
  project: 'MMR',
  reservedTokens: 1000,
  runner,
  staleAfterMs: STALE_MS,
  task: 'MMR-1',
  trigger: 'console',
});

/** A run row with every count zero, for the charge arithmetic. */
const runRow = (fields: Partial<Run>): Run => ({
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  cost_estimate_usd: null,
  ended_at: null,
  heartbeat_at: '2026-11-01T12:00:00.000Z',
  id: 'r',
  input_tokens: 0,
  kind: 'groom',
  model: 'opus',
  outcome: null,
  output_tokens: 0,
  project: 'MMR',
  reserved_tokens: 0,
  runner: 'host-a',
  started_at: '2026-11-01T12:00:00.000Z',
  state: 'running',
  task: 'MMR-1',
  trigger: 'console',
  usage_settled: false,
  ...fields,
});

describe('chargedTokens', () => {
  const streamed = {
    cache_read_tokens: 20,
    cache_write_tokens: 5,
    input_tokens: 100,
    output_tokens: 50,
  };

  test('a settled run counts its settled total, below or above its reservation', () => {
    expect(
      chargedTokens(
        runRow({ ...streamed, reserved_tokens: 1000, state: 'succeeded', usage_settled: true }),
      ),
    ).toBe(175);
    expect(
      chargedTokens(
        runRow({ ...streamed, reserved_tokens: 10, state: 'failed', usage_settled: true }),
      ),
    ).toBe(175);
  });

  test('a running run counts the larger of its reservation and its streamed usage', () => {
    expect(chargedTokens(runRow({ ...streamed, reserved_tokens: 1000 }))).toBe(1000);
    expect(chargedTokens(runRow({ ...streamed, reserved_tokens: 100 }))).toBe(175);
  });

  test('a closed run whose usage never settled counts the larger of reservation and streamed usage', () => {
    for (const state of ['interrupted', 'failed', 'cancelled'] as const) {
      expect(chargedTokens(runRow({ ...streamed, reserved_tokens: 1000, state }))).toBe(1000);
      expect(chargedTokens(runRow({ ...streamed, reserved_tokens: 1, state }))).toBe(175);
    }
  });
});

type Backend = {
  dialect: StoreDialect;
  open: () => Promise<{ db: Kysely<DB>; store: Store; close: () => Promise<void> }>;
};

/** A run store over a fresh store of `backend`, its clock under the test's control. */
function runsFixture({ dialect, open }: Backend) {
  const closes: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closes.splice(0)) {
      await close();
    }
  });
  return async () => {
    const handle = await open();
    closes.push(handle.close);
    let time = new Date('2026-11-01T12:00:00.000Z');
    const runs = createRunStore({
      clock: () => time.toISOString(),
      databaseClock: () => time.toISOString(),
      db: handle.db,
      dialect,
    });
    return {
      ...handle,
      advance: (ms: number) => {
        time = new Date(time.getTime() + ms);
      },
      runs,
    };
  };
}

describe('Postgres run liveness', () => {
  const fixture = runsFixture({ dialect: postgresDialect, open: createPgliteTestStore });

  test('reads the time of each statement, not of its transaction, so admission judges staleness after its lock wait', async () => {
    const { db } = await fixture();
    const [first, second] = await postgresDialect.write(db, async (tx) => {
      const read = async () =>
        (await sql<{ at: string }>`select ${postgresDialect.databaseInstant()} as at`.execute(tx))
          .rows[0]?.at ?? '';
      const before = await read();
      await sql`select pg_sleep(0.05)`.execute(tx);
      return [before, await read()];
    });
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
  });
});

describe.each([
  { dialect: sqliteDialect, name: 'SQLite', open: createSqliteTestStore },
  { dialect: postgresDialect, name: 'Postgres', open: createPgliteTestStore },
])('$name runs', (backend) => {
  const fixture = runsFixture(backend);

  test('a host whose clock runs ahead does not interrupt a run the database clock says is live', async () => {
    const { db } = await fixture();
    const hostA = createRunStore({ db, dialect: backend.dialect });
    const hostB = createRunStore({ clock: skewed, db, dialect: backend.dialect });
    await hostA.admit(admission('r1'));
    expect(await hostA.heartbeat('r1', 'host-a')).toBe('held');
    expect(await hostB.recoverStale(120_000)).toEqual([]);
    // Admission on the skewed host is also refused, not given a second slot.
    expect(await hostB.admit(admission('r2', 'host-b'))).toMatchObject({
      admitted: false,
      reason: 'busy',
    });
    expect((await hostA.get('r1'))?.state).toBe('running');
    // Heartbeats keep the stored format, and come from the database's time.
    const beat = (await hostA.get('r1'))?.heartbeat_at ?? '';
    expect(beat).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(Math.abs(Date.parse(beat) - Date.now())).toBeLessThan(30_000);
  });

  test('a host whose clock runs behind admits with database time, so another host does not interrupt its run', async () => {
    const { db } = await fixture();
    const slow = createRunStore({ clock: behind, db, dialect: backend.dialect });
    const normal = createRunStore({ db, dialect: backend.dialect });
    await slow.admit(admission('r1'));
    expect(await normal.recoverStale(120_000)).toEqual([]);
    expect((await normal.get('r1'))?.state).toBe('running');
  });

  test('a host whose clock runs behind heartbeats with database time, so another host does not interrupt its run', async () => {
    const { db } = await fixture();
    const slow = createRunStore({ clock: behind, db, dialect: backend.dialect });
    const normal = createRunStore({ db, dialect: backend.dialect });
    await normal.admit(admission('r1'));
    expect(await slow.heartbeat('r1', 'host-a')).toBe('held');
    expect(await normal.recoverStale(120_000)).toEqual([]);
    expect((await normal.get('r1'))?.state).toBe('running');
  });

  test('databaseNow reads the database clock in the stored format, whatever the host clock says', async () => {
    const { db } = await fixture();
    const now = await createRunStore({ clock: skewed, db, dialect: backend.dialect }).databaseNow();
    expect(now).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(Math.abs(Date.parse(now) - Date.now())).toBeLessThan(30_000);
  });

  test('by the database clock, a heartbeat older than the window is recovered and a newer one is not', async () => {
    const { db } = await fixture();
    const runs = createRunStore({ db, dialect: backend.dialect });
    const beatAgo = async (ms: number) => {
      await db
        .updateTable('runs')
        .set({ heartbeat_at: new Date(Date.now() - ms).toISOString() })
        .where('id', '=', 'r1')
        .execute();
    };
    await runs.admit(admission('r1'));
    await beatAgo(60_000);
    expect(await runs.recoverStale(120_000)).toEqual([]);
    await beatAgo(180_000);
    // Admission recovers the dead host's run and takes the slot.
    expect(await runs.admit(admission('r2', 'host-b'))).toMatchObject({ admitted: true });
    expect((await runs.get('r1'))?.state).toBe('interrupted');
  });

  test('admission inserts a running row with its reservation and zero usage', async () => {
    const { runs } = await fixture();
    const result = await runs.admit(admission('r1'));
    expect(result.admitted).toBe(true);
    expect(await runs.get('r1')).toMatchObject({
      ended_at: null,
      heartbeat_at: '2026-11-01T12:00:00.000Z',
      input_tokens: 0,
      outcome: null,
      reserved_tokens: 1000,
      runner: 'host-a',
      started_at: '2026-11-01T12:00:00.000Z',
      state: 'running',
    });
  });

  test('a second admission is refused by the unique index and names the running run', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    const second = await runs.admit(admission('r2', 'host-b'));
    expect(second).toMatchObject({ admitted: false, reason: 'busy', running: { id: 'r1' } });
    expect(await runs.get('r2')).toBeUndefined();
  });

  // PGlite has one session, so Postgres concurrency is proven in the real-server lane.
  test.skipIf(backend.name === 'Postgres')(
    'simultaneous admissions let exactly one in',
    async () => {
      const { runs } = await fixture();
      const results = await Promise.all(
        ['a', 'b', 'c'].map((id) => runs.admit(admission(id, `host-${id}`))),
      );
      expect(results.filter((result) => result.admitted)).toHaveLength(1);
    },
  );

  test('a closed run frees the slot', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    await runs.close('r1', 'host-a', {
      costEstimateUsd: 1.5,
      outcome: 'groomed',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    expect((await runs.admit(admission('r2'))).admitted).toBe(true);
  });

  test('a brief run belongs to a project and no task: it is admitted, heartbeats, and closes', async () => {
    const { advance, runs } = await fixture();
    const admitted = await runs.admit({ ...admission('b1'), kind: 'brief', task: null });
    expect(admitted).toMatchObject({
      admitted: true,
      run: { kind: 'brief', project: 'MMR', state: 'running', task: null },
    });
    advance(5_000);
    expect(await runs.heartbeat('b1', 'host-a')).toBe('held');
    expect(
      await runs.close('b1', 'host-a', {
        costEstimateUsd: null,
        outcome: 'briefed',
        state: 'succeeded',
        usage: USAGE,
        usageSettled: true,
      }),
    ).toBe('held');
    expect(await runs.get('b1')).toMatchObject({ state: 'succeeded', task: null });
  });

  test('a groom run with no task is refused, and the slot stays free', async () => {
    const { runs } = await fixture();
    expect(await failureOf(runs.admit({ ...admission('g1'), task: null }))).toMatchObject({
      code: 'validation',
    });
    expect(await runs.get('g1')).toBeUndefined();
    expect((await runs.admit(admission('g2'))).admitted).toBe(true);
  });

  test('the database refuses a groom run with no task and a kind it does not know', async () => {
    const { db } = await fixture();
    const row = {
      heartbeat_at: 'h',
      id: 'x',
      kind: 'brief',
      model: 'm',
      project: 'MMR',
      reserved_tokens: 1,
      runner: 'a',
      started_at: 's',
      state: 'failed',
      task: null,
      trigger: 'console',
    } as const;
    await db.insertInto('runs').values(row).execute();
    expect(
      await failureOf(
        db
          .insertInto('runs')
          .values({ ...row, id: 'y', kind: 'groom' })
          .execute(),
      ),
    ).toBeInstanceOf(Error);
    expect(
      await failureOf(
        db
          .insertInto('runs')
          .values({ ...row, id: 'z', kind: 'x' as 'brief' })
          .execute(),
      ),
    ).toBeInstanceOf(Error);
  });

  test('the owner heartbeats, records usage, and closes with settled usage and cost', async () => {
    const { advance, runs } = await fixture();
    await runs.admit(admission('r1'));
    advance(10_000);
    expect(await runs.heartbeat('r1', 'host-a')).toBe('held');
    expect(await runs.recordUsage('r1', 'host-a', USAGE)).toBe('held');
    expect(await runs.get('r1')).toMatchObject({
      heartbeat_at: '2026-11-01T12:00:10.000Z',
      input_tokens: 100,
      state: 'running',
    });
    advance(10_000);
    expect(
      await runs.close('r1', 'host-a', {
        costEstimateUsd: 0.25,
        outcome: 'groomed it',
        state: 'succeeded',
        usage: { ...USAGE, outputTokens: 70 },
        usageSettled: true,
      }),
    ).toBe('held');
    expect(await runs.get('r1')).toMatchObject({
      cost_estimate_usd: 0.25,
      ended_at: '2026-11-01T12:00:20.000Z',
      outcome: 'groomed it',
      output_tokens: 70,
      state: 'succeeded',
    });
  });

  test('a different runner loses every write and the row is untouched', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    const before = await runs.get('r1');
    expect(await runs.heartbeat('r1', 'host-b')).toBe('lost');
    expect(await runs.recordUsage('r1', 'host-b', USAGE)).toBe('lost');
    expect(
      await runs.close('r1', 'host-b', {
        costEstimateUsd: null,
        outcome: 'x',
        state: 'failed',
        usage: USAGE,
        usageSettled: true,
      }),
    ).toBe('lost');
    expect(await runs.get('r1')).toEqual(before);
  });

  test('a run no longer running loses writes, and an unknown id loses too', async () => {
    const { advance, runs } = await fixture();
    await runs.admit(admission('r1'));
    advance(STALE_MS + 1);
    expect(await runs.recoverStale(STALE_MS)).toEqual(['r1']);
    const before = await runs.get('r1');
    expect(await runs.heartbeat('r1', 'host-a')).toBe('lost');
    expect(await runs.recordUsage('r1', 'host-a', USAGE)).toBe('lost');
    expect(
      await runs.close('r1', 'host-a', {
        costEstimateUsd: null,
        outcome: 'x',
        state: 'succeeded',
        usage: USAGE,
        usageSettled: true,
      }),
    ).toBe('lost');
    expect(await runs.get('r1')).toEqual(before);
    expect(await runs.heartbeat('nope', 'host-a')).toBe('lost');
  });

  test('stale recovery interrupts only running rows past the window', async () => {
    const { advance, runs } = await fixture();
    await runs.admit(admission('done'));
    await runs.close('done', 'host-a', {
      costEstimateUsd: null,
      outcome: 'ok',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    await runs.admit(admission('live'));
    advance(STALE_MS - 1_000);
    expect(await runs.recoverStale(STALE_MS)).toEqual([]);
    expect((await runs.get('live'))?.state).toBe('running');
    await runs.heartbeat('live', 'host-a');
    advance(STALE_MS - 1_000);
    expect(await runs.recoverStale(STALE_MS)).toEqual([]);
    advance(2_000);
    expect(await runs.recoverStale(STALE_MS)).toEqual(['live']);
    expect(await runs.get('live')).toMatchObject({
      ended_at: '2026-11-01T12:02:00.000Z',
      state: 'interrupted',
    });
    expect((await runs.get('done'))?.state).toBe('succeeded');
  });

  test('admission recovers a stale holder first and then takes the slot', async () => {
    const { advance, runs } = await fixture();
    await runs.admit(admission('old', 'host-a'));
    advance(STALE_MS + 1);
    expect((await runs.admit(admission('new', 'host-b'))).admitted).toBe(true);
    expect((await runs.get('old'))?.state).toBe('interrupted');
    expect((await runs.running())?.id).toBe('new');
  });

  test('re-admitting an existing id is a conflict, whether or not another run is running', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    expect(await failureOf(runs.admit(admission('r1', 'host-b')))).toMatchObject({
      code: 'conflict',
    });
    await runs.close('r1', 'host-a', {
      costEstimateUsd: null,
      outcome: 'ok',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    expect(await failureOf(runs.admit(admission('r1')))).toMatchObject({ code: 'conflict' });
    await runs.admit(admission('r2'));
    expect(await failureOf(runs.admit(admission('r1', 'host-b')))).toMatchObject({
      code: 'conflict',
    });
  });

  test('token counts of 2^31 and above round-trip as numbers', async () => {
    const { runs } = await fixture();
    const big = 2 ** 31 + 5;
    await runs.admit({ ...admission('r1'), reservedTokens: big });
    const usage = {
      cacheReadTokens: big,
      cacheWriteTokens: big + 1,
      inputTokens: big + 2,
      outputTokens: big + 3,
    };
    await runs.recordUsage('r1', 'host-a', usage);
    expect(await runs.get('r1')).toMatchObject({
      cache_read_tokens: big,
      cache_write_tokens: big + 1,
      input_tokens: big + 2,
      output_tokens: big + 3,
      reserved_tokens: big,
    });
  });

  test('the database refuses negative token counts', async () => {
    const { db } = await fixture();
    const row = {
      heartbeat_at: 'h',
      id: 'x',
      kind: 'groom',
      model: 'm',
      project: 'MMR',
      reserved_tokens: 1,
      runner: 'a',
      started_at: 's',
      state: 'failed',
      task: 'MMR-1',
      trigger: 'console',
    } as const;
    for (const column of [
      'reserved_tokens',
      'input_tokens',
      'cache_read_tokens',
      'cache_write_tokens',
      'output_tokens',
    ] as const) {
      expect(
        await failureOf(
          db
            .insertInto('runs')
            .values({ ...row, [column]: -1 })
            .execute(),
        ),
      ).toBeInstanceOf(Error);
    }
  });

  test('usage_settled is true only when close is given a settled total', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    expect((await runs.get('r1'))?.usage_settled).toBe(false);
    await runs.recordUsage('r1', 'host-a', USAGE);
    expect((await runs.get('r1'))?.usage_settled).toBe(false);
    await runs.close('r1', 'host-a', {
      costEstimateUsd: null,
      outcome: 'x',
      state: 'failed',
      usage: USAGE,
      usageSettled: false,
    });
    expect((await runs.get('r1'))?.usage_settled).toBe(false);
    await runs.admit(admission('r2'));
    await runs.close('r2', 'host-a', {
      costEstimateUsd: null,
      outcome: 'x',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    expect((await runs.get('r2'))?.usage_settled).toBe(true);
  });

  test('a heartbeat exactly at the stale cut-off is not stale', async () => {
    const { advance, runs } = await fixture();
    await runs.admit(admission('r1'));
    advance(STALE_MS);
    expect(await runs.recoverStale(STALE_MS)).toEqual([]);
    advance(1);
    expect(await runs.recoverStale(STALE_MS)).toEqual(['r1']);
  });

  // Postgres too: the day's window is chargedSince's SQL text comparison on
  // started_at, which must order canonical instants by time on both dialects.
  test('admission refuses a reservation that does not fit the day, counting each run by its charge', async () => {
    const { advance, runs } = await fixture();
    const day = { dailyTokens: 3_000, since: '2026-11-01T12:00:00.000Z' };
    // Settled at 175, below its 1000 reservation.
    await runs.admit({ ...admission('settled'), budget: day });
    await runs.close('settled', 'host-a', {
      costEstimateUsd: null,
      outcome: 'done',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    // Failed with no valid total: its 1000 reservation.
    await runs.admit({ ...admission('unsettled'), budget: day });
    await runs.close('unsettled', 'host-a', {
      costEstimateUsd: null,
      outcome: 'aborted',
      state: 'failed',
      usage: USAGE,
      usageSettled: false,
    });
    advance(1_000);
    // 1175 used: a 1825 reservation fits exactly, one more token does not.
    expect(await runs.admit({ ...admission('over'), budget: day, reservedTokens: 1_826 })).toEqual({
      admitted: false,
      reason: 'budget',
      used: 1_175,
    });
    expect(await runs.get('over')).toBeUndefined();
    expect(
      (await runs.admit({ ...admission('fits'), budget: day, reservedTokens: 1_825 })).admitted,
    ).toBe(true);
    // Only runs started at or after the day's start count.
    await runs.close('fits', 'host-a', {
      costEstimateUsd: null,
      outcome: 'done',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    const tomorrow = { dailyTokens: 3_000, since: '2026-11-01T12:00:01.001Z' };
    expect(
      (await runs.admit({ ...admission('next'), budget: tomorrow, reservedTokens: 3_000 }))
        .admitted,
    ).toBe(true);
  });

  test('a running run is reported busy, not as a budget refusal, even when the day is spent', async () => {
    const { runs } = await fixture();
    const day = { dailyTokens: 1_000, since: '2026-11-01T00:00:00.000Z' };
    await runs.admit({ ...admission('r1'), budget: day });
    expect(await runs.admit({ ...admission('r2', 'host-b'), budget: day })).toMatchObject({
      admitted: false,
      reason: 'busy',
      running: { id: 'r1' },
    });
  });

  test('usage since an instant counts runs started at or after the instant, each by its charge', async () => {
    const { advance, runs } = await fixture();
    // Started before the day: never counted.
    await runs.admit(admission('yesterday'));
    await runs.close('yesterday', 'host-a', {
      costEstimateUsd: null,
      outcome: 'done',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    advance(60_000);
    const dayStart = '2026-11-01T12:01:00.000Z';
    // Settled: its total, 175, below its 1000 reservation.
    await runs.admit(admission('settled'));
    await runs.close('settled', 'host-a', {
      costEstimateUsd: 0.1,
      outcome: 'done',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    // Failed without a valid total: max(1000 reserved, 175 streamed).
    await runs.admit(admission('unsettled'));
    await runs.close('unsettled', 'host-a', {
      costEstimateUsd: null,
      outcome: 'aborted',
      state: 'failed',
      usage: USAGE,
      usageSettled: false,
    });
    // Interrupted by stale recovery with streamed usage above its reservation: 2000.
    await runs.admit({ ...admission('stale'), reservedTokens: 10 });
    await runs.recordUsage('stale', 'host-a', { ...USAGE, inputTokens: 1925 });
    advance(STALE_MS + 1);
    expect(await runs.recoverStale(STALE_MS)).toEqual(['stale']);
    // Running: max(1000 reserved, 175 streamed).
    await runs.admit(admission('live'));
    await runs.recordUsage('live', 'host-a', USAGE);
    expect(await runs.tokensUsedSince(dayStart)).toBe(175 + 1000 + 2000 + 1000);
    // The instant is canonicalized, so another spelling of it counts the same runs.
    expect(await runs.tokensUsedSince('2026-11-01T07:01:00-05:00')).toBe(4175);
    expect(await runs.tokensUsedSince('2026-11-02T00:00:00.000Z')).toBe(0);
  });

  test("a task's last ended run is its latest by start that is not running, the id breaking a tie", async () => {
    const { advance, runs } = await fixture();
    const closing = {
      costEstimateUsd: null,
      outcome: 'done',
      state: 'succeeded' as const,
      usage: USAGE,
      usageSettled: true,
    };
    const ran = async (id: string, task: string) => {
      await runs.admit({ ...admission(id), task });
      await runs.close(id, 'host-a', closing);
    };
    expect(await runs.lastEnded('MMR-1')).toBeUndefined();
    // Inserted first with the largest id, then the latest start with the
    // smallest id, then one between: only the start order picks `r-a`.
    await ran('r-c', 'MMR-1');
    advance(1_000);
    await ran('r-a', 'MMR-1');
    advance(-500);
    await ran('r-b', 'MMR-1');
    expect((await runs.lastEnded('MMR-1'))?.id).toBe('r-a');
    // A tie on start goes to the larger id, inserted last on one task and
    // first on the other, so no insertion order breaks both ties right.
    advance(10_000);
    await ran('t-a', 'MMR-2');
    await ran('t-b', 'MMR-2');
    await ran('u-b', 'MMR-3');
    await ran('u-a', 'MMR-3');
    expect((await runs.lastEnded('MMR-2'))?.id).toBe('t-b');
    expect((await runs.lastEnded('MMR-3'))?.id).toBe('u-b');
    // A later run on another task is not this task's.
    expect((await runs.lastEnded('MMR-1'))?.id).toBe('r-a');
    // An interrupted run has ended; a running one has not.
    await runs.admit(admission('stale'));
    advance(STALE_MS + 1);
    await runs.recoverStale(STALE_MS);
    await runs.admit(admission('live'));
    expect(await runs.lastEnded('MMR-1')).toMatchObject({ id: 'stale', state: 'interrupted' });
  });

  test("a project's latest brief run is its newest by start, running or ended, and never a groom run", async () => {
    const { advance, runs } = await fixture();
    const brief = (id: string, project = 'MMR'): AdmitRun => ({
      ...admission(id),
      kind: 'brief',
      project,
      task: null,
    });
    expect(await runs.latestBrief('MMR')).toBeUndefined();
    await runs.admit(brief('b-1'));
    await runs.close('b-1', 'host-a', {
      costEstimateUsd: null,
      outcome: 'failed: no answer',
      state: 'failed',
      usage: USAGE,
      usageSettled: true,
    });
    advance(1_000);
    await runs.admit(admission('g-1'));
    await runs.close('g-1', 'host-a', {
      costEstimateUsd: null,
      outcome: 'done',
      state: 'succeeded',
      usage: USAGE,
      usageSettled: true,
    });
    expect(await runs.latestBrief('MMR')).toMatchObject({ id: 'b-1', state: 'failed' });
    advance(1_000);
    await runs.admit(brief('b-2'));
    expect(await runs.latestBrief('MMR')).toMatchObject({ id: 'b-2', state: 'running' });
    expect(await runs.latestBrief('OPS')).toBeUndefined();
  });

  test("a day's brief pass is claimed once, whichever runner asks, on the database clock", async () => {
    const { db, runs } = await fixture();
    expect(await runs.claimBriefPass('2026-11-01', 'host-a')).toBe(true);
    expect(await runs.claimBriefPass('2026-11-01', 'host-b')).toBe(false);
    expect(await runs.claimBriefPass('2026-11-02', 'host-b')).toBe(true);
    const rows = await db.selectFrom('brief_schedule_pass').selectAll().orderBy('day').execute();
    expect(rows).toEqual([
      { claimed_at: '2026-11-01T12:00:00.000Z', day: '2026-11-01', runner: 'host-a' },
      { claimed_at: '2026-11-01T12:00:00.000Z', day: '2026-11-02', runner: 'host-b' },
    ]);
  });

  test("a runner hands back only its own day's claim, and the day can be claimed again", async () => {
    const { runs } = await fixture();
    expect(await runs.claimBriefPass('2026-11-01', 'host-a')).toBe(true);
    await runs.releaseBriefPass('2026-11-01', 'host-b');
    expect(await runs.claimBriefPass('2026-11-01', 'host-b')).toBe(false);
    await runs.releaseBriefPass('2026-11-01', 'host-a');
    expect(await runs.claimBriefPass('2026-11-01', 'host-b')).toBe(true);
  });
});

// Each of these refusals is an assert in runs.ts that throws before any SQL,
// and the busy fallback is decided in JS over a stubbed dialect, so they run
// on SQLite alone.
describe('SQLite run validation', () => {
  const fixture = runsFixture({ dialect: sqliteDialect, open: createSqliteTestStore });

  test('a brief run that names a task is refused, and no row is written', async () => {
    const { runs } = await fixture();
    expect(
      await failureOf(runs.admit({ ...admission('b1'), kind: 'brief', task: 'MMR-7' })),
    ).toMatchObject({ code: 'validation' });
    expect(await runs.get('b1')).toBeUndefined();
  });

  test('admit and recoverStale refuse a stale window that is not a finite number above zero and at most a day', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    // 0 stays beside -1: the window must be above zero, not merely non-negative.
    for (const bad of [0, -1, Number.NaN, 86_400_001]) {
      expect(await failureOf(runs.admit({ ...admission('r2'), staleAfterMs: bad }))).toMatchObject({
        code: 'validation',
      });
      expect(await failureOf(runs.recoverStale(bad))).toMatchObject({ code: 'validation' });
    }
    expect((await runs.get('r1'))?.state).toBe('running');
  });

  test('close refuses a state a runner cannot close to, and invalid numbers, before writing', async () => {
    const { runs } = await fixture();
    await runs.admit(admission('r1'));
    const ok = {
      costEstimateUsd: null,
      outcome: 'x',
      state: 'failed',
      usage: USAGE,
      usageSettled: false,
    } as const;
    expect(
      await failureOf(runs.close('r1', 'host-a', { ...ok, state: 'running' as never })),
    ).toMatchObject({ code: 'validation' });
    expect(
      await failureOf(runs.close('r1', 'host-a', { ...ok, state: 'interrupted' as never })),
    ).toMatchObject({ code: 'validation' });
    // 1.5 stays beside -1, NaN, and 2^53: a count must be a whole number.
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 53]) {
      expect(
        await failureOf(
          runs.close('r1', 'host-a', { ...ok, usage: { ...USAGE, inputTokens: bad } }),
        ),
      ).toMatchObject({ code: 'validation' });
      expect(
        await failureOf(runs.recordUsage('r1', 'host-a', { ...USAGE, outputTokens: bad })),
      ).toMatchObject({ code: 'validation' });
      expect(
        await failureOf(runs.admit({ ...admission('r2'), reservedTokens: bad })),
      ).toMatchObject({
        code: 'validation',
      });
    }
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        await failureOf(runs.close('r1', 'host-a', { ...ok, costEstimateUsd: bad })),
      ).toMatchObject({ code: 'validation' });
    }
    expect(await runs.get('r1')).toMatchObject({
      ended_at: null,
      input_tokens: 0,
      state: 'running',
    });
  });

  test('admission reports busy, with no holder, when the slot holder ended before it could be read', async () => {
    const { db } = await fixture();
    const raced = {
      ...sqliteDialect,
      isUniqueViolation: () => true,
      write: () => Promise.reject(new Error('slot taken')),
    };
    const runs = createRunStore({ db, dialect: raced });
    expect(await runs.admit(admission('r1'))).toEqual({
      admitted: false,
      reason: 'busy',
      running: null,
    });
  });

  test('admission refuses a budget that is not a token count or a day start that is not an instant', async () => {
    const { runs } = await fixture();
    for (const dailyTokens of [-1, 1.5, Number.NaN]) {
      expect(
        await failureOf(
          runs.admit({
            ...admission('r1'),
            budget: { dailyTokens, since: '2026-11-01T00:00:00Z' },
          }),
        ),
      ).toMatchObject({ code: 'validation' });
    }
    expect(
      await failureOf(
        runs.admit({ ...admission('r1'), budget: { dailyTokens: 1, since: 'yesterday' } }),
      ),
    ).toMatchObject({ code: 'validation' });
    expect(await runs.get('r1')).toBeUndefined();
  });

  test('usage since refuses an instant that is not a date', async () => {
    const { runs } = await fixture();
    expect(await failureOf(runs.tokensUsedSince('yesterday'))).toMatchObject({
      code: 'validation',
    });
  });
});
