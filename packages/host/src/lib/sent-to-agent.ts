import { useMemo, useSyncExternalStore } from 'react';

import type { EngineChange } from '../api/guidance-queries';

/*
 * That a change was sent to an agent from this device. Between the send and
 * the agent starting its check the board knows nothing, so the console keeps
 * the fact here, and only here: another device says the change needs a check,
 * which is what the board knows. It counts until a check starts or the wording
 * moves.
 */

/** One send: when, what it was sent as, and the thread it opened. */
export type SentToAgent = {
  /** When it was sent, in ISO 8601. */
  at: string;
  revision: number;
  /** The highest check number the change had, or 0. */
  checks: number;
  environmentId: string;
  threadId: string;
};

type Sendable = Pick<EngineChange, 'checks' | 'id' | 'lifecycle' | 'revision'>;

const storageKey = (change: string) => `mimir:guidance-sent:${change}`;
const listeners = new Set<() => void>();

const latestCheck = ({ checks }: Pick<EngineChange, 'checks'>): number => checks[0]?.number ?? 0;

const tell = () => {
  for (const listener of listeners) {
    listener();
  }
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab of this browser is the same device.
  globalThis.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener('storage', listener);
  };
}

function read(change: string): string | null {
  try {
    return localStorage.getItem(storageKey(change));
  } catch {
    return null;
  }
}

function parse(raw: string | null): SentToAgent | null {
  if (raw === null) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === 'object' &&
      value !== null &&
      'at' in value &&
      typeof value.at === 'string' &&
      'revision' in value &&
      typeof value.revision === 'number' &&
      'checks' in value &&
      typeof value.checks === 'number' &&
      'environmentId' in value &&
      typeof value.environmentId === 'string' &&
      'threadId' in value &&
      typeof value.threadId === 'string'
    ) {
      const { at, checks, environmentId, revision, threadId } = value;
      return { at, checks, environmentId, revision, threadId };
    }
  } catch {
    // A corrupt entry counts as none.
  }
  return null;
}

/** Whether a send still stands for the change as it is now: no check has started, and the wording has not moved. */
const stands = (sent: SentToAgent | null, change: Sendable): sent is SentToAgent =>
  sent !== null &&
  change.lifecycle === 'open' &&
  sent.revision === change.revision &&
  sent.checks === latestCheck(change);

/** The send this device remembers for a change, while it still stands. */
export function recallSent(change: Sendable): SentToAgent | null {
  const sent = parse(read(change.id));
  return stands(sent, change) ? sent : null;
}

/** Remember a send. A storage failure is ignored: the change then reads as it does on any other device. */
export function rememberSent(
  change: Sendable,
  thread: Pick<SentToAgent, 'environmentId' | 'threadId'>,
  now = new Date(),
): void {
  const sent: SentToAgent = {
    at: now.toISOString(),
    checks: latestCheck(change),
    environmentId: thread.environmentId,
    revision: change.revision,
    threadId: thread.threadId,
  };
  try {
    localStorage.setItem(storageKey(change.id), JSON.stringify(sent));
  } catch {
    return;
  }
  tell();
}

/** `recallSent`, as it changes. */
export function useSentToAgent(change: Sendable): SentToAgent | null {
  const raw = useSyncExternalStore(
    subscribe,
    () => read(change.id),
    () => null,
  );
  const sent = useMemo(() => parse(raw), [raw]);
  return stands(sent, change) ? sent : null;
}
