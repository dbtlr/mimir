import type { EngineInput } from '@mimir/contract';
import { useMutation } from '@tanstack/react-query';

import { toast } from '../components/patterns/notice';
import { newAttempt } from '../lib/t3-attempt';
import {
  answerDecisions,
  confirm,
  deliveryAbandon,
  deliveryPark,
  deliveryReturn,
  deliveryUnblock,
  deliveryUnpark,
  deliveryUpdate,
  overturn,
} from './fns/deliveries';
import type { AnswerDecisionsInput, T3WakeState } from './fns/deliveries';
import { useInvalidateOnWrite } from './mutations';
import { useWakeAnnouncer } from './wake-announcer';

/*
 * The operator's delivery and decision writes. Each
 * waking write makes one attempt id for the action, sends it with the write,
 * and announces the wake's answer; a Retry goes through `wakeT3` with the
 * state's own `retry`, which carries that attempt. The write refreshes the
 * shared read keys.
 */

/**
 * One waking write: the server function takes the input plus a fresh attempt
 * id, and answers its wake beside the write's own answer. The wake is
 * announced before the refetches land, since they may unmount the control
 * that wrote.
 */
function useWakingWrite<Fields extends object, Answer extends { wake: T3WakeState }>(
  write: (options: { data: Fields & { attempt: string } }) => Promise<Answer>,
) {
  const invalidate = useInvalidateOnWrite();
  const announce = useWakeAnnouncer();
  return useMutation({
    mutationFn: (input: Fields) => write({ data: { ...input, attempt: newAttempt() } }),
    onError: (err: Error) => toast.error(err.message),
    onSettled: invalidate,
    onSuccess: (answer) => {
      announce(answer.wake);
    },
  });
}

/** Clear a delivery's stop and wake its thread. */
export const useDeliveryUnblock = () =>
  useWakingWrite<EngineInput<'deliveryUnblock'>, Awaited<ReturnType<typeof deliveryUnblock>>>(
    deliveryUnblock,
  );

/** Pause a delivery and wake its thread. */
export const useDeliveryPark = () =>
  useWakingWrite<EngineInput<'deliveryPark'>, Awaited<ReturnType<typeof deliveryPark>>>(
    deliveryPark,
  );

/** Resume a paused delivery and wake its thread. */
export const useDeliveryUnpark = () =>
  useWakingWrite<EngineInput<'deliveryUnpark'>, Awaited<ReturnType<typeof deliveryUnpark>>>(
    deliveryUnpark,
  );

/** Send a delivery's milestone back and wake its thread. */
export const useDeliveryReturn = () =>
  useWakingWrite<EngineInput<'deliveryReturn'>, Awaited<ReturnType<typeof deliveryReturn>>>(
    deliveryReturn,
  );

/** Abandon a delivery and wake its thread. */
export const useDeliveryAbandon = () =>
  useWakingWrite<EngineInput<'deliveryAbandon'>, Awaited<ReturnType<typeof deliveryAbandon>>>(
    deliveryAbandon,
  );

/** Edit a delivery and wake the thread its handles name after the edit. */
export const useDeliveryUpdate = () =>
  useWakingWrite<EngineInput<'deliveryUpdate'>, Awaited<ReturnType<typeof deliveryUpdate>>>(
    deliveryUpdate,
  );

/** Overturn a decision and wake the thread of the delivery it names. */
export const useOverturn = () =>
  useWakingWrite<EngineInput<'overturn'>, Awaited<ReturnType<typeof overturn>>>(overturn);

/** Confirm a decision and wake the thread of its delivery when that delivery is stopped. */
export const useConfirm = () =>
  useWakingWrite<EngineInput<'confirm'>, Awaited<ReturnType<typeof confirm>>>(confirm);

/**
 * The decisions walkthrough's Send: the answers written in order and the one
 * wake. The answer's per-decision results are for the caller's done screen.
 */
export const useAnswerDecisions = () =>
  useWakingWrite<
    Omit<AnswerDecisionsInput, 'attempt'>,
    Awaited<ReturnType<typeof answerDecisions>>
  >(answerDecisions);
