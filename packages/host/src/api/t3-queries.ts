import {
  onlineManager,
  queryOptions,
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { toast } from '../components/patterns/notice';
import { leaveFor } from '../lib/leave-for';
import {
  dropPendingLaunch,
  isPendingLaunch,
  keepPendingLaunch,
  pendingLaunch,
} from '../lib/pending-launch';
import {
  connectT3,
  launchChangeT3,
  launchPieceT3,
  launchT3,
  t3Catalog,
  t3Origin,
  t3Status,
} from './fns/t3';
import type {
  T3ChangeLaunchInput,
  T3ConnectResult,
  T3LaunchInput,
  T3LaunchResult,
  T3PieceLaunchInput,
} from './fns/t3';
import { useInvalidateOnWrite } from './mutations';

/*
 * The T3 Code integration's reads and its one write. Their answers
 * come from another service, so they stay out of the offline snapshot
 * (UNPERSISTED_QUERY_KEY_ROOTS in queries.ts holds `t3`).
 */

/** Why a T3 start refused offline did not send. */
export const T3_START_OFFLINE = "You're offline, so the thread didn't start.";

/** Why a second launch of a task did not send while its first is still pending. */
export const T3_LAUNCH_PENDING =
  'An earlier launch of this task is still pending. Retry or dismiss it first.';

/** Why an old notice's Retry did not send: its launch was settled or dismissed since. */
const T3_LAUNCH_SETTLED = 'That launch is no longer pending, so nothing was sent.';

const LAUNCH_KEY = ['t3', 'launch'];

/** Whether a launch of this task is on its way, whichever view sent it. */
export const useLaunchingT3 = (task: string): boolean =>
  useIsMutating({
    mutationKey: LAUNCH_KEY,
    predicate: ({ state: { variables } }) =>
      typeof variables === 'object' &&
      variables !== null &&
      'task' in variables &&
      variables.task === task,
  }) > 0;

/**
 * Sends a task's launch, kept as pending before it leaves: from then on only
 * the same request may follow it, so no second thread opens.
 */
function sendLaunch(input: T3LaunchInput): Promise<T3LaunchResult> {
  if (pendingLaunch(input.task) !== undefined && !isPendingLaunch(input)) {
    throw new Error(T3_LAUNCH_PENDING);
  }
  return sendOnline(() => {
    keepPendingLaunch(input);
    return launchT3({ data: input });
  });
}

/**
 * Whether an answer leaves nothing to retry. A first request is settled by any
 * answer that says no thread opened; `not_sent` is a thread whose first message
 * may not have arrived. A Retry follows one that may have opened a thread,
 * which a later refusal does not rule out, so only landing settles it.
 */
const settles = ({ state }: T3LaunchResult, isRetry: boolean): boolean =>
  state === 'launched' ||
  (!isRetry && state !== 'not_queued' && state !== 'not_sent' && state !== 'unreachable');

/**
 * Sends a start unless the browser is offline. With `networkMode: 'always'`
 * TanStack never pauses the write offline, where reconnect would send it with
 * no click; the refusal sits right before the POST (MMR-845's pattern).
 */
function sendOnline<T>(send: () => Promise<T>): Promise<T> {
  if (!onlineManager.isOnline()) {
    throw new Error(T3_START_OFFLINE);
  }
  return send();
}

/** The Connections page's T3 state; a failure of T3 is a state, not an error. */
export const t3StatusQuery = queryOptions({
  queryFn: () => t3Status(),
  queryKey: ['t3', 'status'],
});

/** The systems one project can launch onto. */
export const t3CatalogQuery = (project: string) =>
  queryOptions({
    queryFn: () => t3Catalog({ data: { project } }),
    queryKey: ['t3', 'catalog', project],
  });

/**
 * The Open in T3 origin: null when the feature is not configured. It changes
 * only with the host's settings, so it is read once and kept.
 */
export const t3OriginQuery = queryOptions({
  queryFn: () => t3Origin(),
  queryKey: ['t3', 'origin'],
  refetchInterval: false,
  staleTime: 5 * 60_000,
});

/**
 * Launch a task in a new T3 thread. Every answer is a
 * state, handed to `onAnswer`; only a thrown failure toasts here. The task's
 * reads and the catalog refresh after any answer, since the launch may have
 * queued the task or changed what T3 offers. A launch that has not settled
 * stays pending (`lib/pending-launch.ts`), and `retry` sends it while it does.
 */
export function useLaunchT3(
  onAnswer: (answer: T3LaunchResult, input: T3LaunchInput, retry: () => void) => void,
) {
  const qc = useQueryClient();
  const invalidateWrites = useInvalidateOnWrite();
  // A Retry sends the same input, attempt included, through the same mutation.
  const send = useRef<(input: T3LaunchInput) => void>(() => {});
  // A notice outlives a dismissal, so its Retry checks that its launch still stands.
  const retry = (input: T3LaunchInput) => {
    if (isPendingLaunch(input)) {
      send.current(input);
    } else {
      toast.error(T3_LAUNCH_SETTLED);
    }
  };
  const mutation = useMutation({
    mutationFn: sendLaunch,
    mutationKey: LAUNCH_KEY,
    networkMode: 'always',
    onError: (err: Error, input) => {
      if (err.message === T3_START_OFFLINE || err.message === T3_LAUNCH_PENDING) {
        toast.error(err.message);
        return;
      }
      // The host may already have opened a thread. Reuse the request ID on an explicit retry.
      toast.error(err.message, {
        action: {
          label: 'Retry',
          onClick: () => {
            retry(input);
          },
        },
      });
    },
    onMutate: (input) => ({ isRetry: isPendingLaunch(input) }),
    onSettled: async () => {
      await Promise.all([
        invalidateWrites(),
        qc.invalidateQueries({ queryKey: ['t3', 'catalog'] }),
      ]);
    },
    // The answer is announced before the refetches land: they may unmount the
    // control that started the launch, since a queued task offers no launch.
    onSuccess: (answer, input, { isRetry }) => {
      if (settles(answer, isRetry)) {
        dropPendingLaunch(input);
      }
      onAnswer(answer, input, () => {
        retry(input);
      });
    },
  });
  useEffect(() => {
    send.current = mutation.mutate;
  }, [mutation.mutate]);
  return mutation;
}

/**
 * A start that carries the operator's own message. The caller reads every
 * answer from `mutateAsync`; the catalog
 * refreshes after any answer, since a refusal may mean T3's offer changed.
 * Nothing on the board changes, so no board read refreshes.
 */
function useMessageLaunch<Input, Answer>(launch: (input: Input) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => sendOnline(() => launch(input)),
    networkMode: 'always',
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['t3', 'catalog'] });
    },
  });
}

/** Start a daily brief piece's action in a new T3 thread. */
export const useLaunchPieceT3 = () =>
  useMessageLaunch((input: T3PieceLaunchInput) => launchPieceT3({ data: input }));

/** Send a guidance change to an agent in a new T3 thread. */
export const useLaunchChangeT3 = () =>
  useMessageLaunch((input: T3ChangeLaunchInput) => launchChangeT3({ data: input }));

/**
 * Connect (or Reconnect) T3. An authorization URL sends the browser to T3's
 * connect screen; any other answer is a state, handed to `onRefused` while
 * the T3 reads refresh.
 */
export function useConnectT3(
  onRefused: (answer: Exclude<T3ConnectResult, { state: 'authorize' }>) => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => connectT3(),
    onError: (err: Error) => toast.error(err.message),
    onSuccess: (answer) => {
      if (answer.state === 'authorize') {
        leaveFor(answer.url);
        return;
      }
      onRefused(answer);
      void qc.invalidateQueries({ queryKey: ['t3'] });
    },
  });
}
