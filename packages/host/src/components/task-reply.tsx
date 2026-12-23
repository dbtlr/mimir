import type { EngineNode } from '@mimir/contract';
import { onlineManager, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';

import { taskWrites, useTransition } from '../api/node-mutations';
import { nodeQuery } from '../api/node-queries';
import { t3OriginQuery } from '../api/t3-queries';
import { blockedThread } from '../lib/blocked-thread';
import { useBrowserOnline } from '../lib/connectivity';
import { dropReplyDraft, keepReplyDraft, useReplyDraft } from '../lib/reply-drafts';
import { ReplyButton, ReplyField } from './patterns/reply';
import { useFrameOffline } from './project-frame';
import { ActionButton } from './ui/action-button';
import type { ActionButtonProps } from './ui/action-button';

/*
 * The answer to a task blocked on you (DESIGN.md, Reply), as its preview, its
 * page, the focus queue and the Tasks inspector place it. The field and the
 * button share the unsent reply, kept by task, so each surface can put them
 * where it needs them. Once the block is cleared elsewhere, `answers` turns
 * false: what was typed stays, and can only be discarded.
 */

/** The task answered, and the request it waits with. */
export type ReplyTask = { id: string; title: string; reason: string };

const UNBLOCK = 'Unblock';
const REPLY = 'Reply and unblock';
const NOT_SENT = 'This block was cleared elsewhere, so your reply was not sent.';

/** The reply a task takes: one that is blocked on you, or nothing. */
export function replyTaskOf(
  node: Pick<EngineNode, 'blockOwner' | 'hold' | 'holdReason' | 'id' | 'title'>,
): ReplyTask | undefined {
  return node.hold === 'blocked' && node.blockOwner === 'you'
    ? { id: node.id, reason: node.holdReason?.trim() ?? '', title: node.title }
    : undefined;
}

/** The reply an inspected or opened task takes, and whether its block still waits for it. */
export type InspectedReply = { task: ReplyTask; answers: boolean };

/**
 * What a surface showing the task itself offers: the reply to its block, or
 * what was typed for a block since cleared elsewhere, or nothing.
 */
export function useTaskReply(node: EngineNode | undefined): InspectedReply | undefined {
  const draft = useReplyDraft(node?.id ?? '');
  if (node === undefined) {
    return undefined;
  }
  const task = replyTaskOf(node);
  if (task !== undefined) {
    return { answers: true, task };
  }
  return draft === undefined || draft.text.trim() === ''
    ? undefined
    : { answers: false, task: { ...draft, id: node.id } };
}

/** The words typed for this request; an earlier request's are not this one's. */
function useTyped({ id, reason }: ReplyTask): string {
  const draft = useReplyDraft(id);
  return draft?.reason === reason ? draft.text : '';
}

/** Whether a T3 thread will be told: one waits on the block, and the host is set up for T3. */
function useTellsThread(id: string): boolean {
  const { data: node } = useQuery({ ...nodeQuery(id), enabled: false });
  const { data: t3 } = useQuery(t3OriginQuery);
  return node !== undefined && t3?.origin != null && blockedThread(node) !== null;
}

function helpFor({ replies, tells }: { replies: boolean; tells: boolean }): string {
  if (tells) {
    return `${replies ? 'Saves your reply' : 'Clears the block'} and tells the agent’s T3 thread.`;
  }
  return replies ? 'Saves your reply and clears the block.' : 'Clears the block.';
}

/** The reply's label, box, and what sending it does. */
export function TaskReplyField({ task, answers = true }: { task: ReplyTask; answers?: boolean }) {
  const text = useTyped(task);
  const tells = useTellsThread(task.id);
  const sending = useIsMutating(taskWrites(task.id)) > 0;
  return (
    <ReplyField
      help={answers ? helpFor({ replies: text.trim() !== '', tells }) : NOT_SENT}
      value={text}
      readOnly={sending}
      kept={!answers}
      onChange={(next) => {
        keepReplyDraft(task.id, { reason: task.reason, text: next, title: task.title });
      }}
    />
  );
}

/**
 * The reply's button: it clears the block, with the reply when one is typed.
 * It holds offline and while a write to the task runs, and a refusal, shown by
 * the write's own handler, keeps the words and gives it back the focus.
 */
export function TaskReplyButton({
  task,
  answers = true,
  size = 'form',
  className,
  sent,
}: {
  task: ReplyTask;
  answers?: boolean;
  size?: ActionButtonProps['size'];
  className?: string;
  /** Told as the write is sent; what it returns is told whether it succeeded (MMR-976). */
  sent?: (key: string) => (succeeded: boolean) => void;
}) {
  const text = useTyped(task).trim();
  const qc = useQueryClient();
  const { mutateAsync } = useTransition(task.id);
  const online = useBrowserOnline();
  const frameOffline = useFrameOffline();
  const sending = useIsMutating(taskWrites(task.id)) > 0;
  if (!answers) {
    return (
      <ActionButton
        size={size}
        variant="formOutline"
        className={className}
        onClick={() => {
          dropReplyDraft(task.id);
        }}
      >
        Discard reply
      </ActionButton>
    );
  }
  const send = async (button: HTMLElement) => {
    // Read at the press: a second one can land before the hold renders.
    if (frameOffline || !onlineManager.isOnline() || qc.isMutating(taskWrites(task.id)) > 0) {
      return;
    }
    const settle = sent?.(task.id);
    try {
      await mutateAsync({ verb: 'unblock', ...(text === '' ? {} : { reason: text }) });
      settle?.(true);
    } catch {
      settle?.(false);
      // Safari focuses no pressed button, so focus can be on nothing.
      if (document.activeElement === null || document.activeElement === document.body) {
        button.focus();
      }
    }
  };
  return (
    <ReplyButton
      size={size}
      className={className}
      label={text === '' ? UNBLOCK : REPLY}
      widest={REPLY}
      held={frameOffline || !online || sending}
      onClick={(event) => {
        void send(event.currentTarget);
      }}
    />
  );
}
