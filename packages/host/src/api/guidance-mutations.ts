import type { EngineInput, MimirError } from '@mimir/contract';
import { onlineManager, useMutation } from '@tanstack/react-query';

import { toast } from '../components/patterns/notice';
import { isConflict } from './errors';
import {
  checkTask,
  exceptTask,
  guidanceAnswer,
  guidanceApprove,
  guidanceDecline,
  guidanceDraft,
  guidanceEditChange,
  guidanceEditRule,
  guidanceFollowUps,
  guidanceOpen,
  guidanceRemove,
  guidanceSendBack,
} from './fns/guidance';
import { useInvalidateOnWrite } from './mutations';

/*
 * The operator's guidance writes. Each hook takes its Engine method's own
 * input, so a ruling names the revision it was shown and a save the `edit` it
 * was made over. A write stays pending until the refetches land, so its button
 * cannot send it twice, and a refusal rejects `mutateAsync`, so the caller
 * keeps the words typed.
 */

/** Why a guidance write refused offline did not send. */
export const GUIDANCE_OFFLINE = "You're offline, so nothing changed.";

/** How a surface takes a write's refusals. */
export type GuidanceWriteOptions = {
  /**
   * Takes a `conflict` in place of its toast: the record moved on from what the
   * operator read. The walkthrough and a task's check show what changed, and the
   * edit sheet the newer draft (the refusal's hint carries its text). The reads refresh either
   * way. Every other failure still toasts.
   */
  onConflict?: ((refusal: MimirError) => void) | undefined;
};

/**
 * One write. `networkMode: 'always'` keeps TanStack from pausing it offline,
 * where reconnect would send it with no click: a ruling must never be replayed
 * against a change that may have moved.
 */
function useGuidanceWrite<Input, Answer>(
  write: (options: { data: Input }) => Promise<Answer>,
  { onConflict }: GuidanceWriteOptions = {},
) {
  const invalidate = useInvalidateOnWrite();
  return useMutation({
    mutationFn: (input: Input) => {
      if (!onlineManager.isOnline()) {
        throw new Error(GUIDANCE_OFFLINE);
      }
      return write({ data: input });
    },
    networkMode: 'always',
    onError: (error: Error) => {
      if (onConflict !== undefined && isConflict(error)) {
        onConflict(error);
      } else {
        toast.error(error.message);
      }
    },
    onSettled: invalidate,
  });
}

/** Open a change with its first drafts: Propose a rule, or a rule edited with no change open. */
export const useOpenChange = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceOpen'>, Awaited<ReturnType<typeof guidanceOpen>>>(
    guidanceOpen,
    options,
  );

/** Put a rule in a change, or save over the draft it holds there. */
export const useSaveDraft = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceDraft'>, Awaited<ReturnType<typeof guidanceDraft>>>(
    guidanceDraft,
    options,
  );

/** Take a rule out of a change. */
export const useRemoveRule = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceRemove'>, Awaited<ReturnType<typeof guidanceRemove>>>(
    guidanceRemove,
    options,
  );

/** Edit a rule's kind, tags, related rules, or sources, which need no change and no check. */
export const useEditRule = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceEditRule'>, Awaited<ReturnType<typeof guidanceEditRule>>>(
    guidanceEditRule,
    options,
  );

/** Edit a change's own title or reason, which asks for a new check. */
export const useEditChange = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<
    EngineInput<'guidanceEditChange'>,
    Awaited<ReturnType<typeof guidanceEditChange>>
  >(guidanceEditChange, options);

/** Answer a gap: fixed by a later edit, or left as it is with a reason. */
export const useAnswerGap = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceAnswer'>, Awaited<ReturnType<typeof guidanceAnswer>>>(
    guidanceAnswer,
    options,
  );

/** Link and unlink the work a change calls for. It never asks for a new check. */
export const useLinkFollowUps = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceFollowUps'>, Awaited<ReturnType<typeof guidanceFollowUps>>>(
    guidanceFollowUps,
    options,
  );

/** Approve a change as it was read: its `revision` and `settled_checks`. */
export const useApproveChange = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceApprove'>, Awaited<ReturnType<typeof guidanceApprove>>>(
    guidanceApprove,
    options,
  );

/** Send a change back for more work. */
export const useSendBackChange = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceSendBack'>, Awaited<ReturnType<typeof guidanceSendBack>>>(
    guidanceSendBack,
    options,
  );

/** Decline a change, which closes it. */
export const useDeclineChange = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'guidanceDecline'>, Awaited<ReturnType<typeof guidanceDecline>>>(
    guidanceDecline,
    options,
  );

/** Record that a task still fits the rules, as it was read: its `guidance_number` and `text`. */
export const useCheckTask = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'checkTask'>, Awaited<ReturnType<typeof checkTask>>>(
    checkTask,
    options,
  );

/** Let a task depart from the rules named, as it was read: only the operator can. */
export const useExceptTask = (options?: GuidanceWriteOptions) =>
  useGuidanceWrite<EngineInput<'exceptTask'>, Awaited<ReturnType<typeof exceptTask>>>(
    exceptTask,
    options,
  );
