import { useSyncExternalStore } from 'react';

/*
 * The unsent replies to blocked tasks (DESIGN.md, Reply). A reply outlives the
 * surface it was typed in: closing the preview, Skip, or another row keeps it
 * with its task until it is sent or discarded, or the page reloads. It belongs
 * to the request it answers, so the task's next block starts with an empty box.
 */

/** What was typed, the request it answers, and the task's title, for a surface that has lost its row. */
export type ReplyDraft = { reason: string; text: string; title: string };

const drafts = new Map<string, ReplyDraft>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function announce(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Keep what is typed for `task`; an emptied box keeps nothing. */
export function keepReplyDraft(task: string, draft: ReplyDraft): void {
  if (draft.text === '') {
    drafts.delete(task);
  } else {
    drafts.set(task, draft);
  }
  announce();
}

/** Forget a task's reply: it was sent, or discarded. */
export function dropReplyDraft(task: string): void {
  if (drafts.delete(task)) {
    announce();
  }
}

/** Forget every reply, as a reload does. The drafts outlive a test, so its setup calls this after each. */
export function forgetReplyDrafts(): void {
  drafts.clear();
  announce();
}

/** A task's reply when it holds words; a box of blanks holds none. */
export function unsentReply(task: string): ReplyDraft | undefined {
  const draft = drafts.get(task);
  return draft === undefined || draft.text.trim() === '' ? undefined : draft;
}

/** What is typed for a task, as it changes. */
export function useReplyDraft(task: string): ReplyDraft | undefined {
  return useSyncExternalStore(
    subscribe,
    () => drafts.get(task),
    () => undefined,
  );
}

/** Renders again as a task gains or loses an unsent reply, but not on every key typed. */
export function useUnsentReplies(): string {
  return useSyncExternalStore(
    subscribe,
    () => [...drafts.keys()].filter((task) => unsentReply(task) !== undefined).join(' '),
    () => '',
  );
}
