import { useSyncExternalStore } from 'react';

/*
 * The unsent replies to blocked tasks (DESIGN.md, Reply). A reply outlives the
 * surface it was typed in: closing the preview, Skip, or another row keeps it
 * with its task until it is sent or discarded, or the page reloads. It belongs
 * to the request it answers, so a task's next block starts with an empty box
 * and never takes the words typed for the one before.
 */

/** What was typed, the request it answers, and the task's title, for a surface that has lost its row. */
export type ReplyDraft = { reason: string; text: string; title: string };

/** Each task's replies, one for each request, oldest first. */
const drafts = new Map<string, readonly ReplyDraft[]>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function store(task: string, next: readonly ReplyDraft[]): void {
  if (next.length === 0) {
    drafts.delete(task);
  } else {
    drafts.set(task, next);
  }
  for (const listener of listeners) {
    listener();
  }
}

const draftsOf = (task: string): readonly ReplyDraft[] => drafts.get(task) ?? [];

/** The words typed for one request of a task, as typed. */
const textFor = (task: string, reason: string): string =>
  draftsOf(task).find((draft) => draft.reason === reason)?.text ?? '';

/** Keep what is typed for the request `draft` names; an emptied box keeps nothing. */
export function keepReplyDraft(task: string, draft: ReplyDraft): void {
  const all = draftsOf(task);
  const at = all.findIndex(({ reason }) => reason === draft.reason);
  if (draft.text === '') {
    dropReplyDraft(task, draft.reason);
  } else {
    store(task, at === -1 ? [...all, draft] : all.with(at, draft));
  }
}

/** Forget the reply to one request: it was sent, or discarded. */
export function dropReplyDraft(task: string, reason: string): void {
  store(
    task,
    draftsOf(task).filter((draft) => draft.reason !== reason),
  );
}

/** Put a discarded reply back, unless its request has newer words; whether it did. */
export function restoreReplyDraft(task: string, draft: ReplyDraft): boolean {
  if (textFor(task, draft.reason).trim() !== '') {
    return false;
  }
  keepReplyDraft(task, draft);
  return true;
}

/**
 * A request was cleared with `sent`: forget its reply if those are its words.
 * One cleared from More, past the words typed beside it, leaves them unsent.
 */
export function replySent(task: string, reason: string, sent: string): void {
  if (textFor(task, reason).trim() === sent.trim()) {
    dropReplyDraft(task, reason);
  }
}

/** Forget every reply, as a reload does. The drafts outlive a test, so its setup calls this after each. */
export function forgetReplyDrafts(): void {
  for (const task of drafts.keys()) {
    store(task, []);
  }
}

/**
 * The oldest reply with words in it that answers a request the task no longer
 * waits with. `waits` is the reason it is blocked on you with now, if it is.
 */
export function keptReply(task: string, waits: string | undefined): ReplyDraft | undefined {
  return draftsOf(task).find(({ reason, text }) => reason !== waits && text.trim() !== '');
}

/** Whether a task holds words nobody has sent, for any request; a box of blanks holds none. */
export const hasUnsentReply = (task: string): boolean => keptReply(task, undefined) !== undefined;

/** What is typed for a task's request, as it changes. */
export function useReplyText(task: string, reason: string): string {
  return useSyncExternalStore(
    subscribe,
    () => textFor(task, reason),
    () => '',
  );
}

/** `keptReply`, as it changes. */
export function useKeptReply(task: string, waits: string | undefined): ReplyDraft | undefined {
  return useSyncExternalStore(
    subscribe,
    () => keptReply(task, waits),
    () => undefined,
  );
}

/** Renders again as a task gains or loses an unsent reply, but not on every key typed. */
export function useUnsentReplies(): string {
  return useSyncExternalStore(
    subscribe,
    () =>
      JSON.stringify(
        [...drafts].map(([task, all]) => ({
          requests: all.flatMap(({ reason, text }) => (text.trim() === '' ? [] : reason)),
          task,
        })),
      ),
    () => '',
  );
}
