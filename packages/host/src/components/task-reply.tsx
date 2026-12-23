import type { EngineNode } from '@mimir/contract';
import { onlineManager, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';

import { taskWrites, useClearing, useTransition } from '../api/node-mutations';
import { nodeQuery } from '../api/node-queries';
import { t3OriginQuery } from '../api/t3-queries';
import { blockedThread } from '../lib/blocked-thread';
import { useBrowserOnline } from '../lib/connectivity';
import {
  dropReplyDraft,
  keepReplyDraft,
  restoreReplyDraft,
  useKeptReply,
  useReplyText,
} from '../lib/reply-drafts';
import { dropSecondPress } from './patterns/feed/double-press';
import { toast } from './patterns/notice';
import { ReplyButton, ReplyField } from './patterns/reply';
import { useFrameOffline } from './project-frame';
import { ActionButton } from './ui/action-button';
import type { ActionButtonProps } from './ui/action-button';

/*
 * The answer to a task blocked on you (DESIGN.md, Reply), as its preview, its
 * page, the focus queue and the Tasks inspector place it. The field and the
 * button share the unsent reply, kept by task, so each surface can put them
 * where it needs them. Once the block is cleared without it, `answers` turns
 * false: what was typed stays, and can only be discarded.
 */

/** The task answered, and the request it waits with. */
export type ReplyTask = { id: string; title: string; reason: string };

const UNBLOCK = 'Unblock';
const REPLY = 'Reply and unblock';
const NOT_SENT = 'This block was cleared without your reply.';
const WAITS_AGAIN = `${NOT_SENT} Discard it to see what the task waits on now.`;

/** The reply a task takes: one that is blocked on you, or nothing. */
export function replyTaskOf(
  node: Pick<EngineNode, 'blockOwner' | 'hold' | 'holdReason' | 'id' | 'title'>,
): ReplyTask | undefined {
  return node.hold === 'blocked' && node.blockOwner === 'you'
    ? { id: node.id, reason: node.holdReason?.trim() ?? '', title: node.title }
    : undefined;
}

/**
 * A reply as a surface shows it. `answers` is whether its block still waits
 * for it; `hides` is whether it stands where the task's next request would.
 */
export type ShownReply = { task: ReplyTask; answers: boolean; hides?: boolean };

/**
 * What a surface with room for one reply shows of a task: what was typed for a
 * request since cleared without it, else the reply to its block, or nothing.
 */
export function useTaskReply(node: EngineNode | undefined): ShownReply | undefined {
  const task = node === undefined ? undefined : replyTaskOf(node);
  const kept = useKeptReply(node?.id ?? '', task?.reason);
  if (node !== undefined && kept !== undefined) {
    return { answers: false, hides: task !== undefined, task: { ...kept, id: node.id } };
  }
  return task === undefined ? undefined : { answers: true, task };
}

/** Whether a T3 thread will be told: one waits on the block, and the host is set up for T3. */
function useTellsThread(id: string): boolean {
  const { data: node } = useQuery({ ...nodeQuery(id), enabled: false });
  const { data: t3 } = useQuery(t3OriginQuery);
  return node !== undefined && t3?.origin != null && blockedThread(node) !== null;
}

/**
 * Whether the reply is still being answered: its block waits, or the write that
 * cleared it has not reported back, which a slow T3 can hold past a poll.
 */
function useAnswers({ task, answers }: ShownReply): boolean {
  return useClearing(task.id) === task.reason || answers;
}

function helpFor({ replies, tells }: { replies: boolean; tells: boolean }): string {
  if (tells) {
    return `${replies ? 'Saves your reply' : 'Clears the block'} and tells the agent’s T3 thread.`;
  }
  return replies ? 'Saves your reply and clears the block.' : 'Clears the block.';
}

/** The reply's label, box, and what sending it does. */
export function TaskReplyField(shown: ShownReply) {
  const { task, hides = false } = shown;
  const text = useReplyText(task.id, task.reason);
  const tells = useTellsThread(task.id);
  const answers = useAnswers(shown);
  const sending = useIsMutating(taskWrites(task.id)) > 0;
  const kept = hides ? WAITS_AGAIN : NOT_SENT;
  return (
    <ReplyField
      help={answers ? helpFor({ replies: text.trim() !== '', tells }) : kept}
      value={text}
      readOnly={sending}
      kept={!answers}
      onChange={(next) => {
        keepReplyDraft(task.id, { reason: task.reason, text: next, title: task.title });
      }}
    />
  );
}

type TaskReplyButtonProps = {
  size?: ActionButtonProps['size'];
  className?: string;
  /** Told as the write is sent; what it returns is told whether it succeeded (MMR-976). */
  sent?: (key: string) => (succeeded: boolean) => void;
};

/** The reply's button: it sends the reply, or discards one that can no longer be sent. */
export function TaskReplyButton({
  task,
  answers,
  sent,
  ...look
}: ShownReply & TaskReplyButtonProps) {
  return useAnswers({ answers, task }) ? (
    <SendReply task={task} sent={sent} {...look} />
  ) : (
    <DiscardReply task={task} {...look} />
  );
}

/**
 * Drops the words from the task, and offers them back: this button stands
 * where the one that sends them stood until the block was cleared.
 */
function DiscardReply({
  task,
  size = 'form',
  className,
}: { task: ReplyTask } & Omit<TaskReplyButtonProps, 'sent'>) {
  const text = useReplyText(task.id, task.reason);
  return (
    <ActionButton
      size={size}
      variant="formOutline"
      className={className}
      onClick={({ clientX: x, clientY: y, detail }) => {
        // The next request's Unblock can take this place before a double press's second lands.
        if (detail > 0) {
          dropSecondPress({ x, y });
        }
        dropReplyDraft(task.id, task.reason);
        toast(
          <>
            Discarded your reply to{' '}
            <b className="font-mono [font-size-adjust:var(--mono-adjust)]">{task.id}</b>
          </>,
          {
            action: {
              label: 'Undo',
              onClick: () => {
                if (!restoreReplyDraft(task.id, { reason: task.reason, text, title: task.title })) {
                  toast.info('Kept the reply you typed since.');
                }
              },
            },
          },
        );
      }}
    >
      Discard reply
    </ActionButton>
  );
}

/**
 * Clears the block, with the reply when one is typed. It holds offline and
 * while a write to the task runs, and a refusal, shown by the write's own
 * handler, keeps the words and gives it back the focus.
 */
function SendReply({
  task,
  size = 'form',
  className,
  sent,
}: { task: ReplyTask } & TaskReplyButtonProps) {
  const text = useReplyText(task.id, task.reason).trim();
  const qc = useQueryClient();
  const { mutateAsync } = useTransition(task.id);
  const online = useBrowserOnline();
  const frameOffline = useFrameOffline();
  const sending = useIsMutating(taskWrites(task.id)) > 0;
  const send = async (button: HTMLElement) => {
    // Read at the press: a second one can land before the hold renders.
    if (frameOffline || !onlineManager.isOnline() || qc.isMutating(taskWrites(task.id)) > 0) {
      return;
    }
    const settle = sent?.(task.id);
    try {
      await mutateAsync({
        request: task.reason,
        verb: 'unblock',
        ...(text === '' ? {} : { reason: text }),
      });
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
      onClick={({ clientX: x, clientY: y, currentTarget, detail }) => {
        // The next task's button, or Discard, can stand here before a double press's second lands.
        if (detail > 0) {
          dropSecondPress({ x, y });
        }
        void send(currentTarget);
      }}
    />
  );
}
