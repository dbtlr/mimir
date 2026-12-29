import type { TaskPickup } from '@mimir/contract';
import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { parseT3LaunchInput } from '../server/t3-input';
import type { T3LaunchInput, T3LaunchedThread } from '../server/t3-states';
import type { TaskText } from './agreement';

/*
 * The launch each task still has to finish (MMR-1211). It outlives the page
 * that sent it, and a reload of the tab, until it is settled or dismissed, so
 * coming back never offers a second launch in its place. The tab's session
 * storage holds what a Retry sends and what the banner says of it, never the
 * task's words, its terms, or the board's own messages. Nothing is ever sent
 * from it without a press.
 */

/**
 * What the launch left: `lost` when T3 did not answer, `unheard` when the host
 * did not, `unqueued` and `unsure` when the thread is known and the task is
 * not, or may be, reserved for it, `changed` when the task moved meanwhile,
 * `taken` when another session holds it, and `untold` when only the message to
 * the thread failed.
 */
const LAUNCH_STOPS = [
  'changed',
  'lost',
  'taken',
  'unheard',
  'unqueued',
  'unsure',
  'untold',
] as const;
export type LaunchStop = (typeof LAUNCH_STOPS)[number];

export type LaunchAttempt = {
  stop: LaunchStop;
  /** What a Retry sends again, the attempt and the version it was pressed over included. */
  input: T3LaunchInput & { pickupVersion: string };
  /** Whether that version was approved, so that launching it lets the task begin. */
  approved: boolean;
  /** That version, whole, to compare with what the board holds now. A reload does not keep it. */
  shown?: TaskPickup | undefined;
  /** The system it launched on, as T3 names it. */
  label: string;
  /** The thread, once T3 has named it. */
  thread?: T3LaunchedThread | undefined;
  /**
   * The board has shown the task queued for this launch's thread, so only telling
   * the thread is left: a Retry must not queue the task again once that is cancelled.
   */
  reserved?: boolean | undefined;
  /**
   * The last Retry was turned away, as when T3 no longer offers its settings. That
   * may pass, and the thread may exist, so the launch stays, and can be given up.
   */
  rejected?: boolean | undefined;
  /** Why the board refused to reserve the task. A reload does not keep it. */
  refusal?: string | undefined;
};

const storedSchema = z.strictObject({
  approved: z.boolean(),
  input: z.unknown(),
  label: z.string().min(1),
  rejected: z.boolean().optional(),
  reserved: z.boolean().optional(),
  stop: z.enum(LAUNCH_STOPS),
  thread: z
    .strictObject({
      environmentId: z.string().min(1),
      label: z.string(),
      threadId: z.string().min(1),
    })
    .optional(),
});

const STORED = 'mimir:t3-attempt:';

/** Writes what a reload needs of a task's launch, or takes it away. Without storage, only a reload loses it. */
function store(task: string, attempt: LaunchAttempt | undefined): void {
  try {
    if (attempt === undefined) {
      sessionStorage.removeItem(`${STORED}${task}`);
      return;
    }
    const { approved, input, label, rejected, reserved, stop, thread } = attempt;
    sessionStorage.setItem(
      `${STORED}${task}`,
      JSON.stringify({ approved, input, label, rejected, reserved, stop, thread }),
    );
  } catch {
    // Storage is blocked or full.
  }
}

/** The launch a reload left for a task; none when it is missing, or is not one this build can send again. */
function restored(task: string): LaunchAttempt | undefined {
  try {
    const raw = sessionStorage.getItem(`${STORED}${task}`);
    if (raw === null) {
      return undefined;
    }
    const { input: sent, ...rest } = storedSchema.parse(JSON.parse(raw));
    const { pickupVersion, workspace, ...input } = parseT3LaunchInput(sent);
    if (pickupVersion !== undefined && input.task === task) {
      const { branch, type } = workspace;
      return {
        ...rest,
        input: {
          ...input,
          pickupVersion,
          workspace: type === 'root' ? { type } : { type, ...(branch !== undefined && { branch }) },
        },
      };
    }
  } catch {
    // Storage is blocked, or holds something else.
  }
  store(task, undefined);
  return undefined;
}

/** Each task's launch, once asked for; undefined for a task that has none. */
const attempts = new Map<string, LaunchAttempt | undefined>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The launch a task still has to finish, read now. The first read of a task takes up what a reload left. */
export function launchAttempt(task: string): LaunchAttempt | undefined {
  if (!attempts.has(task)) {
    attempts.set(task, restored(task));
  }
  return attempts.get(task);
}

export function keepLaunchAttempt(task: string, attempt: LaunchAttempt): void {
  attempts.set(task, attempt);
  store(task, attempt);
  changed();
}

export function dropLaunchAttempt(task: string): void {
  store(task, undefined);
  if (launchAttempt(task) !== undefined) {
    attempts.set(task, undefined);
    changed();
  }
}

/** What no answer leaves: a task already known to be queued for its thread still has only the thread to tell. */
export const unheardStop = (task: string): LaunchStop =>
  launchAttempt(task)?.stop === 'untold' ? 'untold' : 'unheard';

/**
 * A launch is about to leave for the host. This page waits for its answer, so
 * only a reload reads it: one during the call finds a launch nobody heard back
 * from. Its answer settles it, by a keep, a drop, or `unsendLaunch`.
 */
export function sendingLaunch(task: string, attempt: Omit<LaunchAttempt, 'stop'>): void {
  store(task, { ...attempt, stop: unheardStop(task) });
}

/** The launch on its way changed nothing, so what the task had left to finish before it stands again. */
export function unsendLaunch(task: string): void {
  store(task, launchAttempt(task));
}

/** The stops that say the board holds no reservation from this launch. */
const UNRESERVED: ReadonlySet<LaunchStop> = new Set(['changed', 'lost', 'unqueued']);

/**
 * The operator has just answered `pickup`, so what is left of the launch goes
 * on over that version: the one they have now read and approved. One that may
 * have queued the task keeps the version it did that with, by which the host
 * finds the reservation again.
 */
export function carryLaunchAttempt(task: string, pickup: TaskPickup): void {
  const held = launchAttempt(task);
  if (held === undefined || !UNRESERVED.has(held.stop)) {
    return;
  }
  const waiting = held.thread === undefined ? 'lost' : 'unqueued';
  keepLaunchAttempt(task, {
    ...held,
    approved: pickup.approved,
    input: { ...held.input, pickupVersion: pickup.version },
    shown: pickup,
    stop: held.stop === 'changed' ? waiting : held.stop,
  });
}

/** A version of a task as a view showed it, with the words on screen then, once they were read. */
export type ShownPickup = { pickup: TaskPickup; words: TaskText | undefined };

/** What each task was shown as when another view of it stopped a launch, for its page to compare. */
const stopped = new Map<string, ShownPickup>();

/** Keeps what a launch stopped over, words included, so only in memory. */
export function keepStoppedLaunch(task: string, shown: ShownPickup): void {
  stopped.set(task, shown);
}

/** That, left where it is. */
export const stoppedLaunch = (task: string): ShownPickup | undefined => stopped.get(task);

/** Hands it to `compare` once, as soon as the view that answers the task is `ready`. */
export function useStoppedLaunch(
  task: string,
  ready: boolean,
  compare: (shown: ShownPickup) => void,
): void {
  const show = useEffectEvent(compare);
  useEffect(() => {
    const shown = ready ? stopped.get(task) : undefined;
    if (shown !== undefined) {
      stopped.delete(task);
      show(shown);
    }
  }, [ready, task]);
}

/** `launchAttempt`, as it changes. */
export function useLaunchAttempt(task: string): LaunchAttempt | undefined {
  return useSyncExternalStore(
    subscribe,
    () => launchAttempt(task),
    () => undefined,
  );
}

/** Forget every launch between tests, or with `stored: false` only what a reload forgets. */
export function forgetLaunchAttempts({ stored = true }: { stored?: boolean } = {}): void {
  if (stored) {
    for (const task of attempts.keys()) {
      store(task, undefined);
    }
  }
  attempts.clear();
  stopped.clear();
  changed();
}
