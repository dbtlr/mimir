import type { RunStore } from '@mimir/core';

import type { AgentRunner, BriefRunRefusal } from './agent-runner';
import type { BriefSchedule } from './agent-settings';

/*
 * The daily brief's schedule (ADR 0048, ADR 0041's MMR-871 refinement). Once
 * a day, from the set hour in the operator's time zone, one pass starts a
 * brief run, trigger `schedule`, for each project the store says is due, one
 * at a time. The time is the database clock's, as run liveness reads it, and
 * the pass claims its day in the store before it starts a run, so a host that
 * restarts later that day, or a second host, runs no second pass. A host that
 * was down at the hour finds the day unclaimed when it starts, and runs it.
 * A pass that saved a brief with pieces announces those projects once, when
 * it ends (ADR 0045's MMR-872 refinement); a request (Refresh) never does,
 * since it starts its run without the schedule.
 */

/** The longest the schedule sleeps between checks, so a clock change or a daylight-saving shift is caught within it. */
export const MAX_CHECK_MS = 3_600_000;
/** How long a pass waits for another run to free the slot before it tries a start again. */
export const BUSY_RETRY_MS = 60_000;
/** How many times a pass tries one project's start while the slot is busy. */
export const BUSY_ATTEMPTS = 30;
/** How long the schedule waits before its next check after a check fails. */
const FAILED_CHECK_MS = 300_000;

/** The timer the schedule arms, which answers a function that disarms it; a test fires it by hand. */
export type BriefSchedulerTimers = {
  setTimeout: (run: () => void, ms: number) => () => void;
};

const REAL_TIMERS: BriefSchedulerTimers = {
  setTimeout: (run, ms) => {
    const timer = setTimeout(run, ms);
    // The schedule never keeps the process alive.
    timer.unref();
    return () => {
      clearTimeout(timer);
    };
  },
};

/** The operator's local date (`YYYY-MM-DD`) and minute of the day at `instant` in `zone`. */
export function localClock(instant: Date, zone: string): { day: string; minute: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    month: '2-digit',
    timeZone: zone,
    year: 'numeric',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    minute: Number(part('hour')) * 60 + Number(part('minute')),
  };
}

/** The local date whose pass is due at `instant`: today's, once the hour has come. */
export function passDay(instant: Date, schedule: BriefSchedule): string | undefined {
  const { day, minute } = localClock(instant, schedule.timezone);
  return minute >= schedule.minuteOfDay ? day : undefined;
}

/**
 * How long to sleep before the next check: until the hour, a second past it,
 * when it comes within {@link MAX_CHECK_MS}; otherwise that cap.
 */
export function nextCheckMs(instant: Date, schedule: BriefSchedule): number {
  const { minute } = localClock(instant, schedule.timezone);
  const minutesAway =
    minute < schedule.minuteOfDay
      ? schedule.minuteOfDay - minute
      : 24 * 60 - minute + schedule.minuteOfDay;
  const intoMinute = instant.getUTCSeconds() * 1000 + instant.getUTCMilliseconds();
  return Math.min(minutesAway * 60_000 - intoMinute + 1000, MAX_CHECK_MS);
}

export type BriefSchedulerOptions = {
  schedule: BriefSchedule;
  runs: Pick<RunStore, 'databaseNow' | 'claimBriefPass' | 'releaseBriefPass'>;
  agent: Pick<AgentRunner, 'startBriefRun' | 'runtimeReady'>;
  /**
   * Told once, when a pass ends, the projects whose run saved a brief with
   * pieces, in the order the pass ran them; never called with none.
   * Synchronous: it sends in the background and never throws.
   */
  announce: (projects: readonly string[]) => void;
  /** The projects due a brief now (core's `BriefStore.due`), read again before each start. */
  due: () => Promise<string[]>;
  /** The host process that claims a day, recorded on the claim. */
  runnerId: string;
  log: (line: string) => void;
  timers?: BriefSchedulerTimers;
};

export type BriefScheduler = {
  /** Check now, then keep checking until {@link BriefScheduler.stop}. */
  start: () => Promise<void>;
  /**
   * Disarm the next check; a pass in flight ends after its current run. It
   * waits for a claim or a run's start in flight to land, and hands back the
   * day of a claim or a pass cut short, so the next start that day runs the
   * projects still due.
   */
  stop: () => Promise<void>;
  /** One check: run today's pass if it is due and unclaimed. Never rejects. */
  tick: () => Promise<void>;
};

/** Refusals that concern one project: the pass skips it and goes on. */
const PROJECT_REFUSALS = new Set<BriefRunRefusal['reason']>([
  'brief-names-task',
  'brief-off',
  'project-archived',
  'project-not-found',
]);

export function createBriefScheduler(options: BriefSchedulerOptions): BriefScheduler {
  const { agent, announce, due, log, runnerId, runs, schedule } = options;
  const timers = options.timers ?? REAL_TIMERS;
  let disarm: (() => void) | undefined;
  let stopped = false;
  /** A day's claim in flight: true when it holds the day for this pass. */
  let claiming: Promise<boolean> | undefined;
  /** A run's start in flight, which stop waits for so the host closes the runner after it. */
  let starting: Promise<unknown> | undefined;
  /** The day of a pass in flight, which stop hands back so the next host runs what is left. */
  let passing: string | undefined;

  const wait = (ms: number) =>
    // oxlint-disable-next-line promise/avoid-new -- the injected timer has no promise form
    new Promise<void>((resolve) => {
      timers.setTimeout(resolve, ms);
    });

  /**
   * Start one project's run and wait for it to settle; false when the pass
   * should end. A run that saved a brief with pieces adds its project to `briefed`.
   */
  const runOne = async (day: string, project: string, briefed: string[]): Promise<boolean> => {
    for (let attempt = 1; attempt <= BUSY_ATTEMPTS; attempt++) {
      // Read again before each start: a request may have briefed the project
      // while an earlier run of the pass, or a busy slot, held it back.
      if (!(await due()).includes(project)) {
        log(`host: the daily brief pass for ${day} skips ${project}: no longer due`);
        return true;
      }
      // The read may land after stop; a closing host starts no billable run.
      if (stopped) {
        return false;
      }
      const request = agent.startBriefRun({ kind: 'brief', project, trigger: 'schedule' });
      starting = request;
      const start = await request.finally(() => {
        starting = undefined;
      });
      if (start.started) {
        const { brief, outcome, runId, state } = await start.finished;
        log(`host: agent run ${runId} on ${project} (${state}): ${outcome}`);
        // A brief with no pieces is saved read: it enters no inbox, so it is not news.
        if (brief !== undefined && brief.pieces > 0) {
          briefed.push(project);
        }
        return true;
      }
      if (start.reason === 'busy') {
        if (stopped) {
          return false;
        }
        // The last attempt waits for nothing: no start follows it.
        if (attempt === BUSY_ATTEMPTS) {
          break;
        }
        await wait(BUSY_RETRY_MS);
        if (stopped) {
          return false;
        }
        continue;
      }
      if (PROJECT_REFUSALS.has(start.reason)) {
        log(`host: the daily brief pass for ${day} skips ${project}: ${start.reason}`);
        return true;
      }
      log(`host: the daily brief pass for ${day} ends at ${project}: ${start.reason}`);
      return false;
    }
    log(`host: the daily brief pass for ${day} skips ${project}: the slot stayed busy`);
    return true;
  };

  /** Claim `day`; a claim that lands after stop is handed back. */
  const claim = async (day: string): Promise<boolean> => {
    const claimed = await runs.claimBriefPass(day, runnerId);
    if (claimed && stopped) {
      await runs.releaseBriefPass(day, runnerId);
      return false;
    }
    return claimed;
  };

  /** Run each due project in turn, then announce the new briefs once, however the pass ended. */
  const pass = async (day: string, projects: readonly string[]) => {
    log(
      `host: the daily brief pass for ${day} starts ${String(projects.length)} brief run${projects.length === 1 ? '' : 's'}`,
    );
    const briefed: string[] = [];
    passing = day;
    try {
      for (const project of projects) {
        if (stopped) {
          return;
        }
        let goOn: boolean;
        try {
          goOn = await runOne(day, project, briefed);
        } catch (error) {
          // One project's fault skips it; the rest of the morning still gets its briefs.
          log(`⚠ host: the daily brief pass for ${day} skips ${project}: ${String(error)}`);
          continue;
        }
        if (!goOn) {
          return;
        }
      }
    } finally {
      // A stopped pass keeps `passing` for stop to hand back.
      if (!stopped) {
        passing = undefined;
      }
      // A host that is closing sends nothing: its channel's store is going away.
      if (briefed.length > 0 && !stopped) {
        announce(briefed);
      }
    }
  };

  const tick: BriefScheduler['tick'] = async () => {
    try {
      const day = passDay(new Date(await runs.databaseNow()), schedule);
      if (day === undefined) {
        return;
      }
      // Claimed only once runs can start, by the runner's own checks, so a runtime fixed
      // or a managed policy removed later that day still runs it.
      if (!(await agent.runtimeReady())) {
        return;
      }
      // Read before the claim, so a failed read leaves the day for the next check.
      const projects = await due();
      if (stopped) {
        return;
      }
      claiming = claim(day);
      const claimed = await claiming.finally(() => {
        claiming = undefined;
      });
      if (claimed) {
        await pass(day, projects);
      }
    } catch (error) {
      log(`⚠ host: the daily brief schedule's check failed: ${String(error)}`);
    }
  };

  const arm = async (): Promise<void> => {
    if (stopped) {
      return;
    }
    let ms = FAILED_CHECK_MS;
    try {
      ms = nextCheckMs(new Date(await runs.databaseNow()), schedule);
    } catch (error) {
      log(`⚠ host: the daily brief schedule could not read the database clock: ${String(error)}`);
    }
    if (!stopped) {
      disarm = timers.setTimeout(() => {
        void checkAndArm();
      }, ms);
    }
  };

  const checkAndArm = async () => {
    await tick();
    await arm();
  };

  return {
    start: checkAndArm,
    stop: async () => {
      stopped = true;
      disarm?.();
      // A failed claim or start is the check's to log.
      await claiming?.catch(() => false);
      await starting?.catch(() => undefined);
      // A pass cut short hands its day back: the projects it did not brief stay due,
      // and those it briefed are not, so the next host's check runs only the rest.
      if (passing !== undefined) {
        const day = passing;
        passing = undefined;
        await runs.releaseBriefPass(day, runnerId).catch((error: unknown) => {
          log(
            `⚠ host: the daily brief pass for ${day} could not hand its day back: ${String(error)}`,
          );
        });
      }
    },
    tick,
  };
}
