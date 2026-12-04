import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import {
  createInitiative,
  createProject,
  createRunStore,
  sqliteDialect,
  updateProject,
} from '@mimir/core';
import type { RunStore } from '@mimir/core';
import { createSqliteTestStore } from '@mimir/core/testing';
import type { SqliteTestStore } from '@mimir/core/testing';

import type {
  AgentRunner,
  AgentStatus,
  StartBriefRunInput,
  StartBriefRunResult,
} from './agent-runner';
import type { BriefSchedule } from './agent-settings';
import {
  BUSY_ATTEMPTS,
  BUSY_RETRY_MS,
  createBriefScheduler,
  localClock,
  nextCheckMs,
  passDay,
} from './brief-schedule';
import type { BriefSchedulerOptions, BriefSchedulerTimers } from './brief-schedule';

/*
 * The daily brief's schedule (MMR-871, ADR 0048): once a day, at the hour in
 * the operator's zone, one pass starts a brief run for each project that is
 * due, one at a time. Time is the database clock's, which the run store's
 * injected clock moves here; the day's claim is a row in the store.
 */

const SEVEN_IN_BERLIN: BriefSchedule = { at: '07:00', minuteOfDay: 420, timezone: 'Europe/Berlin' };

describe('the schedule on a clock', () => {
  test('the local day and minute follow the zone, across midnight and a daylight-saving change', () => {
    expect(localClock(new Date('2026-12-03T23:30:00.000Z'), 'Europe/Berlin')).toEqual({
      day: '2026-12-04',
      minute: 30,
    });
    // Summer time: Berlin is two hours ahead.
    expect(localClock(new Date('2026-07-01T05:15:00.000Z'), 'Europe/Berlin')).toEqual({
      day: '2026-07-01',
      minute: 435,
    });
    expect(localClock(new Date('2026-12-04T03:00:00.000Z'), 'America/New_York')).toEqual({
      day: '2026-12-03',
      minute: 1320,
    });
  });

  test("a day's pass is due from the hour on, and not before", () => {
    expect(passDay(new Date('2026-12-04T05:59:00.000Z'), SEVEN_IN_BERLIN)).toBeUndefined();
    expect(passDay(new Date('2026-12-04T06:00:00.000Z'), SEVEN_IN_BERLIN)).toBe('2026-12-04');
    expect(passDay(new Date('2026-12-04T22:59:00.000Z'), SEVEN_IN_BERLIN)).toBe('2026-12-04');
    expect(passDay(new Date('2026-12-04T23:00:00.000Z'), SEVEN_IN_BERLIN)).toBeUndefined();
  });

  test('the next check is the hour when it is near, and an hour at most', () => {
    expect(nextCheckMs(new Date('2026-12-04T05:50:00.000Z'), SEVEN_IN_BERLIN)).toBe(601_000);
    expect(nextCheckMs(new Date('2026-12-04T05:50:30.000Z'), SEVEN_IN_BERLIN)).toBe(571_000);
    expect(nextCheckMs(new Date('2026-12-04T03:00:00.000Z'), SEVEN_IN_BERLIN)).toBe(3_600_000);
    expect(nextCheckMs(new Date('2026-12-04T06:00:00.000Z'), SEVEN_IN_BERLIN)).toBe(3_600_000);
  });
});

/**
 * A runner that admits every start at once and settles it when the test says.
 * A managed policy, as the real runner's, leaves the runtime's state ready but
 * refuses every start.
 */
function stubRunner(store: SqliteTestStore) {
  const starts: StartBriefRunInput[] = [];
  // Each start takes the next answer; `admit` (or an empty queue) admits it.
  let answers: (StartBriefRunResult | 'admit')[] = [];
  let ready = true;
  /** When set, the readiness check waits for it before it answers. */
  let readyGate: Promise<void> | undefined;
  let policy: string[] = [];
  /** How many pieces each project's brief has; one unless set, and `failed` saves no brief. */
  let written: Record<string, number | 'failed'> = {};
  /** Runs held open until the test releases them, by project. */
  const held = new Map<string, Promise<void>>();
  const runner: Pick<AgentRunner, 'startBriefRun' | 'status' | 'runtimeReady'> = {
    runtimeReady: async () => {
      await readyGate;
      return ready && policy.length === 0;
    },
    startBriefRun: async (input) => {
      if (policy.length > 0) {
        return { paths: policy, reason: 'managed-policy', started: false };
      }
      const answer = answers.shift() ?? 'admit';
      if (answer !== 'admit') {
        return answer;
      }
      starts.push(input);
      const runId = `run-${String(starts.length)}`;
      const usage = { cacheReadTokens: 0, cacheWriteTokens: 0, inputTokens: 0, outputTokens: 0 };
      const pieces = written[input.project] ?? 1;
      if (pieces === 'failed') {
        return {
          finished: Promise.resolve({
            outcome: 'failed: the writer returned no brief; no brief was saved',
            runId,
            state: 'failed',
            usage,
            usageSettled: true,
          }),
          runId,
          started: true,
        };
      }
      await held.get(input.project);
      // The writer saves the project's brief, as a run that ends well does;
      // the store keeps no pieces here, and the outcome reports the writer's count.
      const saved = await store.store.briefs.save({
        model: 'writer-1',
        pageReadAt: new Date().toISOString(),
        pieces: [],
        project: input.project,
      });
      return {
        finished: Promise.resolve({
          brief: { id: saved.id, pieces },
          outcome: 'succeeded',
          runId,
          state: 'succeeded',
          usage,
          usageSettled: true,
        }),
        runId,
        started: true,
      };
    },
    status: async (): Promise<AgentStatus> => ({
      agent: ready ? { state: 'ready', tokenModifiedAt: new Date(0) } : { state: 'unconfigured' },
      budget: null,
      managedPolicy: policy,
      model: null,
      running: null,
    }),
  };
  return {
    answer: (next: (StartBriefRunResult | 'admit')[]) => {
      answers = next;
    },
    /** Hold `project`'s next run open, before it saves; the answer releases it. */
    hold: (project: string) => {
      const gate = Promise.withResolvers<void>();
      held.set(project, gate.promise);
      return gate.resolve;
    },
    /** Hold the readiness check until the answer is called. */
    holdReady: () => {
      const gate = Promise.withResolvers<void>();
      readyGate = gate.promise;
      return () => {
        readyGate = undefined;
        gate.resolve();
      };
    },
    runner,
    setPolicy: (paths: string[]) => {
      policy = paths;
    },
    setReady: (value: boolean) => {
      ready = value;
    },
    starts,
    write: (next: Record<string, number | 'failed'>) => {
      written = next;
    },
  };
}

/** Timers the test fires by hand: each armed callback waits in `armed`. */
function manualTimers() {
  const armed: { run: () => void; ms: number }[] = [];
  const timers: BriefSchedulerTimers = {
    setTimeout: (run, ms) => {
      const timer = { ms, run };
      armed.push(timer);
      return () => {
        armed.splice(armed.indexOf(timer), 1);
      };
    },
  };
  return { armed, timers };
}

/** Let pending promise turns run until `done` holds, a few turns at most. */
async function until(done: () => boolean) {
  for (let turn = 0; turn < 10 && !done(); turn++) {
    await Bun.sleep(0);
  }
}

describe('the morning pass', () => {
  let store: SqliteTestStore;
  let runs: RunStore;
  let time: Date;
  let lines: string[];
  /** The projects of each announcement the passes made. */
  let announced: string[][];

  /** Move the database clock and the store's write clock together. */
  const at = (iso: string) => {
    time = new Date(iso);
    setSystemTime(time);
  };

  beforeEach(async () => {
    at('2026-12-04T05:00:00.000Z');
    store = await createSqliteTestStore();
    runs = createRunStore({
      databaseClock: () => time.toISOString(),
      db: store.db,
      dialect: sqliteDialect,
    });
    lines = [];
    announced = [];
    for (const key of ['AAA', 'BBB', 'OFF']) {
      await createProject(store.store, { description: null, key, name: key });
      await createInitiative(store.store, { projectId: key, title: 'Plan' });
    }
    await updateProject(store.store, 'AAA', { briefed: true });
    await updateProject(store.store, 'BBB', { briefed: true });
  });
  afterEach(async () => {
    setSystemTime();
    await store.close();
  });

  function scheduler(
    stub: ReturnType<typeof stubRunner>,
    timers?: BriefSchedulerTimers,
    overrides: Partial<Pick<BriefSchedulerOptions, 'due' | 'runs'>> = {},
  ) {
    return createBriefScheduler({
      agent: stub.runner,
      announce: (projects) => {
        announced.push([...projects]);
      },
      due: () => store.store.briefs.due(),
      log: (line) => {
        lines.push(line);
      },
      runnerId: 'host-a',
      runs,
      schedule: SEVEN_IN_BERLIN,
      timers: timers ?? manualTimers().timers,
      ...overrides,
    });
  }

  test('before the hour nothing runs; at the hour each briefed project gets one run, in turn', async () => {
    const stub = stubRunner(store);
    const pass = scheduler(stub);
    await pass.tick();
    expect(stub.starts).toEqual([]);
    at('2026-12-04T06:00:00.000Z');
    await pass.tick();
    expect(stub.starts).toEqual([
      { kind: 'brief', project: 'AAA', trigger: 'schedule' },
      { kind: 'brief', project: 'BBB', trigger: 'schedule' },
    ]);
    expect(lines).toContain('host: the daily brief pass for 2026-12-04 starts 2 brief runs');
  });

  test('a host that was down at the hour runs the pass when it starts, at most once that day', async () => {
    at('2026-12-04T13:00:00.000Z');
    const stub = stubRunner(store);
    await scheduler(stub).tick();
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA', 'BBB']);
    // A project changes, and the host restarts later the same day: the store
    // holds the day's claim, so no second pass runs.
    at('2026-12-04T15:00:00.000Z');
    await createInitiative(store.store, { projectId: 'AAA', title: 'More' });
    at('2026-12-04T20:00:00.000Z');
    const restarted = stubRunner(store);
    await scheduler(restarted).tick();
    expect(restarted.starts).toEqual([]);
    // The next morning the changed project is due again, and only it.
    at('2026-12-05T06:30:00.000Z');
    await scheduler(restarted).tick();
    expect(restarted.starts.map((start) => start.project)).toEqual(['AAA']);
  });

  test('a project whose switch is off gets no run; switched on, it is due', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    await scheduler(stub).tick();
    expect(stub.starts.map((start) => start.project)).not.toContain('OFF');
    await updateProject(store.store, 'OFF', { briefed: true });
    at('2026-12-05T06:00:00.000Z');
    await scheduler(stub).tick();
    expect(stub.starts.slice(2).map((start) => start.project)).toEqual(['OFF']);
  });

  test('while agent runs are not ready the day stays unclaimed, and the pass runs once they are', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    stub.setReady(false);
    const pass = scheduler(stub);
    await pass.tick();
    expect(stub.starts).toEqual([]);
    stub.setReady(true);
    at('2026-12-04T09:00:00.000Z');
    await pass.tick();
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA', 'BBB']);
  });

  test('while a managed policy blocks runs the day stays unclaimed; removed at 09:00, that tick runs the pass', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    stub.setPolicy(['/etc/claude-code/managed-settings.json']);
    const pass = scheduler(stub);
    await pass.tick();
    expect(stub.starts).toEqual([]);
    stub.setPolicy([]);
    at('2026-12-04T08:00:00.000Z');
    await pass.tick();
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA', 'BBB']);
  });

  test('a host stopped while the readiness check is pending claims no day, so its next start runs the pass', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const release = stub.holdReady();
    const pass = scheduler(stub);
    const ticking = pass.tick();
    await pass.stop();
    release();
    await ticking;
    expect(stub.starts).toEqual([]);
    const restarted = stubRunner(store);
    await scheduler(restarted).tick();
    expect(restarted.starts.map((start) => start.project)).toEqual(['AAA', 'BBB']);
  });

  test('a host stopped while its claim is in flight hands the day back once the claim lands', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const landing = Promise.withResolvers<void>();
    let claiming = false;
    const slowClaim: BriefSchedulerOptions['runs'] = {
      claimBriefPass: async (day, runner) => {
        claiming = true;
        await landing.promise;
        return runs.claimBriefPass(day, runner);
      },
      databaseNow: () => runs.databaseNow(),
      releaseBriefPass: (day, runner) => runs.releaseBriefPass(day, runner),
    };
    const pass = scheduler(stub, undefined, { runs: slowClaim });
    const ticking = pass.tick();
    await until(() => claiming);
    expect(claiming).toBe(true);
    let stopped = false;
    const stopping = (async () => {
      await pass.stop();
      stopped = true;
    })();
    await Bun.sleep(0);
    // Stop waits for the claim in flight to settle.
    expect(stopped).toBe(false);
    landing.resolve();
    await stopping;
    await ticking;
    expect(stub.starts).toEqual([]);
    const restarted = stubRunner(store);
    await scheduler(restarted).tick();
    expect(restarted.starts.map((start) => start.project)).toEqual(['AAA', 'BBB']);
  });

  test('a host stopped while a project is read again before its start starts no run', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const reread = Promise.withResolvers<void>();
    let reads = 0;
    const due = async () => {
      reads += 1;
      // The first read is the pass's list; the second is AAA's read before its start.
      if (reads === 2) {
        await reread.promise;
      }
      return store.store.briefs.due();
    };
    const pass = scheduler(stub, undefined, { due });
    const ticking = pass.tick();
    await until(() => reads === 2);
    await pass.stop();
    reread.resolve();
    await ticking;
    expect(stub.starts).toEqual([]);
  });

  test('stop waits for a start in flight to land', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const release = stub.hold('AAA');
    const pass = scheduler(stub);
    const ticking = pass.tick();
    await until(() => stub.starts.length === 1);
    let stopped = false;
    const stopping = (async () => {
      await pass.stop();
      stopped = true;
    })();
    await Bun.sleep(0);
    expect(stopped).toBe(false);
    release();
    await stopping;
    await ticking;
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA']);
  });

  test('a project whose read before its start fails is skipped, and the pass goes on', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    let reads = 0;
    const due = async () => {
      reads += 1;
      // The second read is AAA's, before its start.
      if (reads === 2) {
        throw new Error('the store is busy');
      }
      return store.store.briefs.due();
    };
    await scheduler(stub, undefined, { due }).tick();
    expect(stub.starts.map((start) => start.project)).toEqual(['BBB']);
    expect(
      lines.some((line) => line.includes('skips AAA') && line.includes('the store is busy')),
    ).toBe(true);
  });

  test('a host stopped partway through its pass hands the day back, so the next host runs the rest', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const release = stub.hold('AAA');
    const pass = scheduler(stub);
    const ticking = pass.tick();
    await until(() => stub.starts.length === 1);
    const stopping = pass.stop();
    release();
    await stopping;
    await ticking;
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA']);
    const restarted = stubRunner(store);
    await scheduler(restarted).tick();
    expect(restarted.starts.map((start) => start.project)).toEqual(['BBB']);
  });

  test('a failed read of the due projects leaves the day unclaimed, and the next check runs the pass', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    let failOnce = true;
    const due = async () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('the store is busy');
      }
      return store.store.briefs.due();
    };
    const pass = scheduler(stub, undefined, { due });
    await pass.tick();
    expect(stub.starts).toEqual([]);
    expect(lines.some((line) => line.includes('the store is busy'))).toBe(true);
    await pass.tick();
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA', 'BBB']);
  });

  test('stop ends a pass waiting out a busy slot, with no start after the wait', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const { armed, timers } = manualTimers();
    stub.answer([{ reason: 'busy', running: null, started: false }]);
    const pass = scheduler(stub, timers);
    const ticking = pass.tick();
    for (let turn = 0; turn < 10 && armed.length === 0; turn++) {
      await Bun.sleep(0);
    }
    expect(armed).toHaveLength(1);
    await pass.stop();
    armed.shift()?.run();
    await ticking;
    expect(stub.starts).toEqual([]);
  });

  test('a slot busy on every attempt skips the project at once, with no wait after the last', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const { armed, timers } = manualTimers();
    stub.answer(
      Array.from({ length: BUSY_ATTEMPTS }, () => ({
        reason: 'busy' as const,
        running: null,
        started: false as const,
      })),
    );
    const pass = scheduler(stub, timers);
    const ticking = pass.tick();
    let waits = 0;
    // Run each wait as it is armed, until the pass starts the next project.
    for (let turn = 0; turn < 5000 && stub.starts.length === 0; turn++) {
      const timer = armed.find((each) => each.ms === BUSY_RETRY_MS);
      if (timer === undefined) {
        await Bun.sleep(0);
        continue;
      }
      waits += 1;
      armed.splice(armed.indexOf(timer), 1);
      timer.run();
    }
    await ticking;
    expect(waits).toBe(BUSY_ATTEMPTS - 1);
    expect(stub.starts.map((start) => start.project)).toEqual(['BBB']);
    expect(lines.some((line) => line.includes('skips AAA: the slot stayed busy'))).toBe(true);
  });

  test('a busy slot is waited out; a project refusal skips the project; a budget refusal ends the pass', async () => {
    at('2026-12-04T06:00:00.000Z');
    await createProject(store.store, { description: null, key: 'CCC', name: 'CCC' });
    await updateProject(store.store, 'CCC', { briefed: true });
    const stub = stubRunner(store);
    const { armed, timers } = manualTimers();
    stub.answer([
      { reason: 'busy', running: null, started: false },
      'admit',
      { reason: 'brief-off', started: false },
      {
        dailyTokens: 10,
        reason: 'budget',
        resetsAt: new Date('2026-12-05T00:00:00.000Z'),
        runTokens: 5,
        started: false,
        timezone: 'UTC',
        usedTokens: 9,
      },
    ]);
    const ticking = scheduler(stub, timers).tick();
    // The busy refusal waits for its retry before AAA starts.
    for (let turn = 0; turn < 10 && armed.length === 0; turn++) {
      await Bun.sleep(0);
    }
    expect(armed).toHaveLength(1);
    armed.shift()?.run();
    await ticking;
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA']);
    expect(lines.some((line) => line.includes('BBB') && line.includes('brief-off'))).toBe(true);
    expect(lines.some((line) => line.includes('budget') && line.includes('ends'))).toBe(true);
  });

  test('a project a request briefed while the pass ran an earlier one gets no run', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const release = stub.hold('AAA');
    const ticking = scheduler(stub).tick();
    for (let turn = 0; turn < 10 && stub.starts.length === 0; turn++) {
      await Bun.sleep(0);
    }
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA']);
    // A Refresh writes BBB's brief while AAA's run is open.
    await store.store.briefs.save({
      model: 'writer-1',
      pageReadAt: time.toISOString(),
      pieces: [],
      project: 'BBB',
    });
    release();
    await ticking;
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA']);
  });

  test('start checks at once and re-arms from the database clock; stop disarms it', async () => {
    at('2026-12-04T05:50:00.000Z');
    const stub = stubRunner(store);
    const { armed, timers } = manualTimers();
    const pass = scheduler(stub, timers);
    await pass.start();
    expect(armed.map((timer) => timer.ms)).toEqual([601_000]);
    await pass.stop();
    expect(armed).toEqual([]);
  });

  test('a pass that writes several briefs announces once, naming each project in turn', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    await scheduler(stub).tick();
    expect(announced).toEqual([['AAA', 'BBB']]);
    // A second check the same day runs no pass, so it announces nothing.
    await scheduler(stub).tick();
    expect(announced).toHaveLength(1);
  });

  test('a brief with no pieces, or a run that saved none, is left out, and a pass with neither announces nothing', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    stub.write({ AAA: 0, BBB: 1 });
    await scheduler(stub).tick();
    expect(announced).toEqual([['BBB']]);
    // Both projects change later that day, so both are due the next morning.
    at('2026-12-04T15:00:00.000Z');
    await createInitiative(store.store, { projectId: 'AAA', title: 'More' });
    await createInitiative(store.store, { projectId: 'BBB', title: 'More' });
    at('2026-12-05T06:00:00.000Z');
    stub.write({ AAA: 0, BBB: 'failed' });
    await scheduler(stub).tick();
    expect(stub.starts.map((start) => start.project)).toEqual(['AAA', 'BBB', 'AAA', 'BBB']);
    expect(announced).toEqual([['BBB']]);
  });

  test('a pass with no project due announces nothing', async () => {
    at('2026-12-04T06:00:00.000Z');
    await updateProject(store.store, 'AAA', { briefed: false });
    await updateProject(store.store, 'BBB', { briefed: false });
    const stub = stubRunner(store);
    await scheduler(stub).tick();
    expect(stub.starts).toEqual([]);
    expect(announced).toEqual([]);
  });

  test('a pass that ends early still announces the briefs it wrote', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    stub.answer([
      'admit',
      {
        dailyTokens: 10,
        reason: 'budget',
        resetsAt: new Date('2026-12-05T00:00:00.000Z'),
        runTokens: 5,
        started: false,
        timezone: 'UTC',
        usedTokens: 9,
      },
    ]);
    await scheduler(stub).tick();
    expect(announced).toEqual([['AAA']]);
  });

  test('a request writes a brief outside the pass, so it announces nothing', async () => {
    at('2026-12-04T06:00:00.000Z');
    const stub = stubRunner(store);
    const pass = scheduler(stub);
    // A Refresh starts its run through the runner, never through the schedule.
    const refresh = await stub.runner.startBriefRun({
      kind: 'brief',
      project: 'AAA',
      trigger: 'console',
    });
    expect(refresh.started).toBe(true);
    await pass.tick();
    expect(announced).toEqual([['BBB']]);
  });
});
