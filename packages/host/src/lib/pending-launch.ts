import { useSyncExternalStore } from 'react';

import { parseT3LaunchInput } from '../server/t3-input';
import type { T3LaunchInput } from '../server/t3-states';

/*
 * The launch each task still has to settle. A launch whose answer never came
 * may have opened a thread, and only the same request finds that thread again,
 * so the request outlives the page that sent it and a reload of the tab. It
 * stays until it lands, is refused, or is dismissed. The tab's session storage
 * holds the request alone: the task's ID and the launch choice, never the
 * task's words. Nothing is ever sent from it without a press.
 */

const storageKey = (task: string) => `mimir:t3-pending:${task}`;

/** Writes a task's request, or takes it away. Without storage, only a reload loses it. */
function store(task: string, input: T3LaunchInput | undefined): void {
  try {
    if (input === undefined) {
      sessionStorage.removeItem(storageKey(task));
    } else {
      sessionStorage.setItem(storageKey(task), JSON.stringify(input));
    }
  } catch {
    // Storage is blocked or full.
  }
}

/** The request a reload left for a task; none when it is missing, unreadable, or another task's. */
function restored(task: string): T3LaunchInput | undefined {
  try {
    const raw = sessionStorage.getItem(storageKey(task));
    if (raw === null) {
      return undefined;
    }
    const { workspace, ...input } = parseT3LaunchInput(JSON.parse(raw));
    if (input.task === task) {
      const { branch, type } = workspace;
      return {
        ...input,
        workspace: type === 'root' ? { type } : { type, ...(branch !== undefined && { branch }) },
      };
    }
  } catch {
    // Storage is blocked, or holds something this build cannot send.
  }
  return undefined;
}

/** Each task's pending request, once asked for; undefined for a task that has none. */
const pending = new Map<string, T3LaunchInput | undefined>();
const listeners = new Set<() => void>();

function tell(): void {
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

/** The launch a task still has to settle. The first read of a task takes up what a reload left. */
export function pendingLaunch(task: string): T3LaunchInput | undefined {
  if (!pending.has(task)) {
    pending.set(task, restored(task));
  }
  return pending.get(task);
}

/** Whether this very request is the one its task still has to settle. */
export const isPendingLaunch = (input: T3LaunchInput): boolean =>
  pendingLaunch(input.task)?.attempt === input.attempt;

/** Keep a request that is about to leave for the host. */
export function keepPendingLaunch(input: T3LaunchInput): void {
  pending.set(input.task, input);
  store(input.task, input);
  tell();
}

/** Forget a request that was settled or dismissed; a later launch of its task stays. */
export function dropPendingLaunch(input: T3LaunchInput): void {
  if (isPendingLaunch(input)) {
    pending.set(input.task, undefined);
    store(input.task, undefined);
    tell();
  }
}

/** `pendingLaunch`, as it changes. */
export function usePendingLaunch(task: string): T3LaunchInput | undefined {
  return useSyncExternalStore(
    subscribe,
    () => pendingLaunch(task),
    () => undefined,
  );
}

/** Forget every launch between tests, or with `stored: false` only what a reload forgets. */
export function forgetPendingLaunches({ stored = true }: { stored?: boolean } = {}): void {
  if (stored) {
    for (const task of pending.keys()) {
      store(task, undefined);
    }
  }
  pending.clear();
  tell();
}
