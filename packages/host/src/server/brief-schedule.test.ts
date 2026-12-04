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
import { createBriefScheduler, localClock, nextCheckMs, passDay } from './brief-schedule';
import type { BriefSchedulerTimers } from './brief-schedule';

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
  let policy: string[] = [];
  const runner: Pick<AgentRunner, 'startBriefRun' | 'status' | 'runtimeReady'> = {
    runtimeReady: async () => ready && policy.length === 0,
    startBriefRun: async (input) => {
      if (policy.length > 0) {
        return { paths: policy, reason: 'managed-policy', started: false };
      }
      const answer = answers.shift() ?? 'admit';
      if (answer !== 'admit') {
        return answer;
      }
      starts.push(input);
      // The writer saves the project's brief, as a run that ends well does.
      await store.store.briefs.save({
        model: 'writer-1',
        pageReadAt: new Date().toISOString(),
        pieces: [],
        project: input.project,
      });
      return {
        finished: Promise.resolve({
          outcome: 'succeeded',
          runId: `run-${String(starts.length)}`,
          state: 'succeeded',
          usage: { cacheReadTokens: 0, cacheWriteTokens: 0, inputTokens: 0, outputTokens: 0 },
          usageSettled: true,
        }),
        runId: `run-${String(starts.length)}`,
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
    runner,
    setPolicy: (paths: string[]) => {
      policy = paths;
    },
    setReady: (value: boolean) => {
      ready = value;
    },
    starts,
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

describe('the morning pass', () => {
  let store: SqliteTestStore;
  let runs: RunStore;
  let time: Date;
  let lines: string[];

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

  function scheduler(stub: ReturnType<typeof stubRunner>, timers?: BriefSchedulerTimers) {
    return createBriefScheduler({
      agent: stub.runner,
      due: () => store.store.briefs.due(),
      log: (line) => {
        lines.push(line);
      },
      runnerId: 'host-a',
      runs,
      schedule: SEVEN_IN_BERLIN,
      timers: timers ?? manualTimers().timers,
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
    pass.stop();
    armed.shift()?.run();
    await ticking;
    expect(stub.starts).toEqual([]);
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

  test('start checks at once and re-arms from the database clock; stop disarms it', async () => {
    at('2026-12-04T05:50:00.000Z');
    const stub = stubRunner(store);
    const { armed, timers } = manualTimers();
    const pass = scheduler(stub, timers);
    await pass.start();
    expect(armed.map((timer) => timer.ms)).toEqual([601_000]);
    pass.stop();
    expect(armed).toEqual([]);
  });
});
