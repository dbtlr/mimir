import type { TaskPickup } from '@mimir/contract';
import { onlineManager, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { sendPickupAnswer } from '../lib/pickup-answer';
import type { AnswerOutcome, PickupAnswer } from '../lib/pickup-answer';
import { answerPickup, pickup } from './fns/pickup';
import { invalidateWrites } from './mutations';
import { transitionKey } from './node-mutations';
import { POLL_MS } from './queries';

/*
 * A task's pickup: its read, under the node's own key so every write that
 * refreshes the node refreshes it, and the operator's answer.
 */

/**
 * Where a task stands with its agreement. An off project answers null and is
 * not polled: turning the workflow on is rare, and the next visit reads it. It
 * is never fresh enough to skip a read: a snapshot restored from seconds ago
 * would show an approval just given as missing until the next poll.
 */
export const pickupQuery = (id: string) =>
  queryOptions({
    queryFn: () => pickup({ data: { id } }),
    queryKey: ['node', id, 'pickup'],
    refetchInterval: (query) => (query.state.data === null ? false : POLL_MS),
    staleTime: 0,
  });

/** Reads a task's pickup anew, for a comparison that must not take a read already under way. */
export async function rereadPickup(qc: QueryClient, id: string): Promise<TaskPickup | null> {
  const query = pickupQuery(id);
  await qc.cancelQueries({ exact: true, queryKey: query.queryKey });
  return qc.fetchQuery({ ...query, staleTime: 0 });
}

/** What an answer says when the browser is offline as it is pressed. */
export const ANSWER_OFFLINE =
  'You’re offline. Nothing is recorded, and nothing will be sent later. Press again once you’re back.';

/**
 * Sends one answer over the version on screen and says how it ended
 * (`sendPickupAnswer`); it never rejects. It holds the task's verbs as a verb
 * does, until the refetches land. `networkMode: 'always'` keeps TanStack from
 * pausing it offline, where reconnect would send it with no press.
 */
export function useAnswerPickup(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      answer,
      shown,
    }: {
      answer: PickupAnswer;
      shown: TaskPickup;
    }): Promise<AnswerOutcome> => {
      if (!onlineManager.isOnline()) {
        return { kind: 'failed', note: ANSWER_OFFLINE };
      }
      return sendPickupAnswer(
        { answer: (data) => answerPickup({ data }), read: () => rereadPickup(qc, id) },
        shown,
        answer,
      );
    },
    mutationKey: transitionKey(id),
    networkMode: 'always',
    onSettled: () => invalidateWrites(qc),
    // The host has just answered with it, so the page shows it even if the refetch fails.
    onSuccess: async (outcome) => {
      if (outcome.kind === 'recorded') {
        const { queryKey } = pickupQuery(id);
        await qc.cancelQueries({ exact: true, queryKey });
        qc.setQueryData(queryKey, outcome.pickup);
      }
    },
  });
}
