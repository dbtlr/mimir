import { codePointLength } from '@mimir/helpers';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { isEngineRefusal } from '../api/errors';
import type { T3Catalog, T3ChangeLaunchResult, T3PieceLaunchResult, T3System } from '../api/fns/t3';
import { T3_START_OFFLINE, t3CatalogQuery, t3OriginQuery, useConnectT3 } from '../api/t3-queries';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
import { attemptFor } from '../lib/t3-attempt';
import type { HeldAttempt } from '../lib/t3-attempt';
import { rememberChoice } from '../lib/t3-defaults';
import type { LaunchChoice } from '../lib/t3-defaults';
import { T3_MESSAGE_LIMIT } from '../server/t3-states';
import type { T3LaunchedThread } from '../server/t3-states';
import { toast } from './patterns/notice';
import { openAction } from './t3-launch-answers';

/*
 * What every start with the operator's own message shares, whether it comes
 * from a daily brief's piece or a guidance change: whether T3 can start a
 * thread now and what is missing, the start itself with the attempt a retry
 * reuses, and what a refusal says.
 */

export type ReachableSystem = Extract<T3System, { status: 'reachable' }>;

/** What a start can do now: go ahead, wait for T3's read, or say what is missing. */
export type ThreadStartState =
  | { kind: 'ready'; systems: ReachableSystem[] }
  | { kind: 'waiting' }
  | { kind: 'missing'; reason: string; mend?: 'reconnect' | 'reread' };

const NOT_SET_UP = 'Starting a thread needs T3, which is not set up on this host.';

/** Why a start waits while the browser is offline. */
const OFFLINE_REASON = 'You’re offline. A thread can start once you’re back.';

/**
 * A start's state from the Open in T3 origin (undefined while unread) and
 * the project's catalog. Offline, a catalog not already read says so.
 */
export function threadStartState(
  origin: string | null | undefined,
  catalog: { data: T3Catalog | undefined; isError: boolean },
  online: boolean,
): ThreadStartState {
  const { data } = catalog;
  if (data === undefined && !online) {
    return { kind: 'missing', reason: OFFLINE_REASON };
  }
  if (origin === null) {
    return { kind: 'missing', reason: NOT_SET_UP };
  }
  if (data === undefined) {
    return catalog.isError
      ? { kind: 'missing', mend: 'reread', reason: 'T3 didn’t answer.' }
      : { kind: 'waiting' };
  }
  switch (data.state) {
    case 'unconfigured': {
      return { kind: 'missing', reason: NOT_SET_UP };
    }
    case 'misconfigured': {
      return { kind: 'missing', reason: `T3 is not set up: ${data.setting} is ${data.problem}.` };
    }
    case 'disconnected': {
      return { kind: 'missing', mend: 'reconnect', reason: 'The T3 connection ended.' };
    }
    case 'unreachable': {
      return { kind: 'missing', mend: 'reread', reason: 'T3 didn’t answer.' };
    }
    case 'connected': {
      if (data.noRemote) {
        return {
          kind: 'missing',
          reason: 'T3 can’t start a thread: this project has no git remote.',
        };
      }
      const systems = data.systems.filter(
        (system): system is ReachableSystem =>
          system.status === 'reachable' && system.projects.length > 0,
      );
      return systems.length === 0
        ? { kind: 'missing', reason: 'T3 can’t start a thread: no T3 system has this project.' }
        : { kind: 'ready', systems };
    }
    default: {
      const unexpected: never = data;
      return unexpected;
    }
  }
}

/** What a start that did not start a thread says, in the words of what it starts. */
export type ThreadStartWords = {
  /** The button to press again, as a sentence opens with it: "Start thread again". */
  again: string;
  /** The same after "or": "start again". */
  orAgain: string;
  /** What the text box holds: "prompt", "message". */
  text: string;
  /** What to do once T3 is connected: "start a thread". */
  goal: string;
  /** The record has nothing left to start. */
  gone: string;
};

/** Why a start did not start a thread, and what to do. */
export function threadStartFailure(
  answer: Exclude<T3PieceLaunchResult | T3ChangeLaunchResult, { state: 'launched' }>,
  words: ThreadStartWords,
): string {
  switch (answer.state) {
    case 'unreachable': {
      return `T3 didn’t answer. ${words.again} to retry.`;
    }
    case 'refused': {
      return `T3 refused the thread. Change the settings or ${words.orAgain}.`;
    }
    case 'disconnected': {
      return `The T3 connection ended. Reconnect T3 to ${words.goal}.`;
    }
    case 'misconfigured': {
      return `T3 is not set up: ${answer.setting} is ${answer.problem}.`;
    }
    case 'unconfigured': {
      return 'T3 is not configured.';
    }
    case 'invalid': {
      switch (answer.field) {
        case 'attempt': {
          return `This start could not be sent. ${words.again}.`;
        }
        case 'change':
        case 'piece': {
          return words.gone;
        }
        case 'message': {
          return `The ${words.text} is empty, too long, or holds hidden characters, such as zero-width characters or an emoji joined by one.`;
        }
        case 'branch': {
          return 'The branch name is not valid.';
        }
        default: {
          return 'T3’s options changed. Check the settings.';
        }
      }
    }
    default: {
      const unexpected: never = answer;
      return unexpected;
    }
  }
}

/** Rejects a start that did not start a thread, so a sheet stays open and the text stays put. */
export class NotStartedError extends Error {
  override name = 'NotStartedError';
}

/** Why a message is too long to send, or undefined while it fits. */
export function messageTooLong(text: string, noun: string): string | undefined {
  const length = codePointLength(text);
  return length > T3_MESSAGE_LIMIT
    ? `At most ${T3_MESSAGE_LIMIT.toLocaleString('en-GB')} characters. This ${noun} has ${length.toLocaleString('en-GB')}.`
    : undefined;
}

/** Whether a start can go ahead, as its button and the line under it read. */
export type ThreadStart = {
  /** The Open in T3 origin; null without one, and undefined while unread. */
  origin: string | null | undefined;
  /** What T3 offers, whatever the browser's connection: an open sheet keeps its draft on it. */
  state: ThreadStartState;
  /** `state`, held with its reason while the browser is offline, even over a cached catalog. */
  shown: ThreadStartState;
  /** Mends what `shown` says is missing, when the console can. */
  mend: { label: string; disabled: boolean; handleMend: () => void } | null;
};

/** Reads whether T3 can start a thread for a project. `enabled` is false where nothing would start. */
export function useThreadStart(project: string, enabled = true): ThreadStart {
  const online = useBrowserOnline();
  const originRead = useQuery({ ...t3OriginQuery, enabled });
  const origin = originRead.data?.origin;
  // T3 is another service, so its catalog is read on mount and on demand, not polled.
  const catalogRead = useQuery({
    ...t3CatalogQuery(project),
    enabled: enabled && origin !== null && origin !== undefined,
    refetchInterval: false,
  });
  // An origin read that failed first stands in for the catalog, so Try again reads it again.
  const catalog =
    origin === undefined && originRead.isError
      ? {
          data: undefined,
          isError: true,
          isFetching: originRead.isFetching,
          refetch: () => originRead.refetch(),
        }
      : catalogRead;
  const connect = useConnectT3((answer) => {
    toast.error(
      answer.state === 'misconfigured'
        ? `T3 is not set up: ${answer.setting} is ${answer.problem}.`
        : 'Connect T3 is not available.',
    );
  });
  const state = threadStartState(origin, catalog, online);
  const shown: ThreadStartState =
    !online && state.kind === 'ready' ? { kind: 'missing', reason: OFFLINE_REASON } : state;
  let mend: ThreadStart['mend'] = null;
  if (shown.kind === 'missing' && shown.mend === 'reconnect') {
    mend = {
      disabled: !online || connect.isPending,
      handleMend: () => {
        connect.mutate();
      },
      label: 'Reconnect T3',
    };
  } else if (shown.kind === 'missing' && shown.mend === 'reread') {
    mend = {
      disabled: !online || catalog.isFetching,
      handleMend: () => void catalog.refetch(),
      label: 'Try again',
    };
  }
  return { mend, origin, shown, state };
}

/**
 * The start itself, over one launch function. `attempts` reads and keeps the
 * attempt a retry reuses, held by the caller across openings, so a start sent
 * again unchanged after T3 did not answer reaches the same thread. `start`
 * resolves with the thread and rejects when none started, with `failure` said.
 */
export function useStartThread({
  project,
  origin,
  attempts,
  words,
  launch,
}: {
  project: string;
  origin: string | null;
  attempts: { held: () => HeldAttempt | null; keep: (attempt: HeldAttempt | null) => void };
  words: ThreadStartWords;
  launch: (
    input: LaunchChoice & { attempt: string; message: string },
  ) => Promise<T3PieceLaunchResult | T3ChangeLaunchResult>;
}) {
  const [failure, setFailure] = useState<string | null>(null);

  async function start(choice: LaunchChoice, message: string): Promise<T3LaunchedThread> {
    const next = attemptFor(attempts.held(), JSON.stringify([choice, message]));
    let answer: T3PieceLaunchResult | T3ChangeLaunchResult;
    try {
      answer = await launch({ ...choice, attempt: next.attempt, message });
    } catch (error) {
      if (
        isEngineRefusal(error) ||
        (error instanceof Error && error.message === T3_START_OFFLINE)
      ) {
        // Refused before any thread could start: say why. An attempt held from
        // an earlier start the host did not answer stays, as that start may have
        // reached T3.
        setFailure(error.message);
        throw new NotStartedError('refused', { cause: error });
      }
      // The request may have reached the host: a retry keeps the attempt.
      attempts.keep(next);
      setFailure(`The host didn’t answer. ${words.again} to retry.`);
      throw error;
    }
    attempts.keep(answer.state === 'unreachable' ? next : null);
    if (answer.state !== 'launched') {
      setFailure(threadStartFailure(answer, words));
      throw new NotStartedError(answer.state);
    }
    setFailure(null);
    rememberChoice(project, choice);
    const action =
      origin === null
        ? undefined
        : openAction(origin, {
            harness: 't3',
            host: answer.environmentId,
            session: answer.threadId,
          });
    toast.success(`Thread started on ${answer.label}.`, action === undefined ? {} : { action });
    return answer;
  }

  return { failure, start };
}

/** A text button under the action that mends what is missing: Reconnect T3, Try again. */
function MendButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative ml-1 rounded-sm font-medium text-accent-foreground underline underline-offset-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent disabled:text-ink-dim disabled:no-underline',
        // The hit area: 44 tall on a phone, 36 from 768, around the 20 line.
        "after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] md:after:-inset-y-2",
      )}
    >
      {label}
    </button>
  );
}

/** What a start is missing, under its button, with the control that mends it. Nothing while it is ready or waiting. */
export function ThreadStartMissing({
  id,
  start,
  className,
}: {
  /** Names the line, which the held button is described by. */
  id: string;
  start: ThreadStart;
  className?: string;
}) {
  const { mend, shown } = start;
  return shown.kind === 'missing' ? (
    <p id={id} className={cn('m-0 text-meta leading-5 text-pretty text-ink-dim', className)}>
      {shown.reason}
      {mend !== null && (
        <MendButton label={mend.label} disabled={mend.disabled} onClick={mend.handleMend} />
      )}
    </p>
  ) : null;
}
