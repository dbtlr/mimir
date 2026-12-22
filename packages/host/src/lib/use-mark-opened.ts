import type { EngineNode } from '@mimir/contract';
import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { inboxForMark, markedDecisions, useMarkInboxEntry } from '../api/inbox-mutations';
import { inboxQuery } from '../api/view-queries';
import type { InboxPageRow } from '../api/view-queries';
import { useBrowserOnline } from './connectivity';
import type { NodeAnnotation } from './timeline';

/*
 * Opening a record marks its inbox entry read. Each view that opens one (a
 * preview, the inspector, a page, the focus queue, a walkthrough) calls
 * `useMarkOpened` where the record's content shows, and nothing that lists or
 * links a record does.
 */

/**
 * The words a view shows for what its record waits on: the reason of a block or
 * a stop, and the text of a question. One left out is not on screen; null is on
 * screen as a wait that gives no words.
 */
export type OpenedWords = { reason?: string | null; question?: string | null };

/** A record whose content a view shows. */
export type OpenedRecord = {
  /** The task's, delivery's, or brief's id; for decisions, their delivery's id or project's key. */
  subject: string;
} & (
  | { says: OpenedWords; decisions?: undefined; unread?: undefined }
  /** The decisions the view opened: each one it shows, or all a bundle's preview counts. */
  | { decisions: readonly string[]; says?: undefined; unread?: undefined }
  /**
   * The record's own content says it is unread, so it is marked without
   * asking the inbox: a brief that is not its project's latest has no entry.
   */
  | { unread: true; decisions?: undefined; says?: undefined }
);

/** The words a task's record shows, from its own read and its newest note. */
export const taskWords = (
  node: Pick<EngineNode, 'grooming' | 'hold' | 'holdReason'>,
  notes: readonly NodeAnnotation[],
): OpenedWords => ({
  ...(node.hold === 'blocked' ? { reason: node.holdReason ?? null } : {}),
  ...(node.grooming === 'needs_answers' ? { question: notes.at(-1)?.content ?? null } : {}),
});

/** A read the view's content came from. */
export type OpenedRead = Pick<UseQueryResult, 'dataUpdatedAt' | 'fetchStatus' | 'isError'>;

const subscribeVisible = (onChange: () => void) => focusManager.subscribe(onChange);
const isVisible = () => focusManager.isFocused();

/** Whether the page is in view: TanStack's signal, which also refetches when the page returns. */
const usePageVisible = () => useSyncExternalStore(subscribeVisible, isVisible, () => false);

/**
 * Whether the content on screen is the host's current answer. A cached copy
 * still being refreshed, as one restored from the last visit is, may predate
 * what the entry is about.
 */
const isCurrent = (read: OpenedRead) =>
  read.dataUpdatedAt > 0 && read.fetchStatus === 'idle' && !read.isError;

/**
 * Whether the view shows what the entry is about. The record and the inbox are
 * read apart, so a view can still show an earlier block or question when the
 * inbox already holds the entry of the next one.
 */
function saysEntry(row: InboxPageRow, says: OpenedWords): boolean {
  const [shown, waits] =
    row.kind === 'needs_answers' ? [says.question, row.question] : [says.reason, row.reason];
  return shown !== undefined && (shown ?? '').trim() === (waits ?? '').trim();
}

/**
 * The unread entry that opening a record marks. A delivery's stop and its
 * decisions are two entries with one subject. A bundle that holds a decision
 * the view does not show, or a wait whose words it does not show, is not one
 * the operator has read.
 */
export function entryToMark(
  rows: readonly InboxPageRow[],
  { subject, decisions, says }: OpenedRecord,
): InboxPageRow | undefined {
  return rows.find((row) => {
    if (row.read_at !== null) {
      return false;
    }
    return decisions === undefined
      ? row.decisions === undefined &&
          row.subject === subject &&
          says !== undefined &&
          saysEntry(row, says)
      : row.decisions !== undefined &&
          row.decisions.length > 0 &&
          row.decisions.every((id) => decisions.includes(id));
  });
}

/**
 * Marks the inbox entry of the record a view shows, once per entry, while the
 * page is visible and `reads`, which its content came from, are current.
 * `opened` is undefined while the view shows no content. An entry that begins
 * while the view stays open is marked once the view shows its words. A mark
 * that fails is silent, and the next open sends it again.
 *
 * A mark names a record, not an entry, so the inbox is read again before each
 * one: the cached entry may have ended, and the mark would land on the next.
 * The cached inbox is trusted to hold no entry only when it was read after the
 * content was. Otherwise it is read once more, past the view closing, so an
 * entry the cache does not know yet, such as the one a notification just
 * opened, is still marked.
 */
export function useMarkOpened(opened: OpenedRecord | undefined, reads: readonly OpenedRead[]) {
  const qc = useQueryClient();
  const online = useBrowserOnline();
  const visible = usePageVisible();
  const mark = useMarkInboxEntry(false);
  const inbox = useQuery({
    ...inboxQuery,
    enabled: opened !== undefined && opened.unread === undefined,
  });
  const onScreen = visible && online && reads.every(isCurrent);
  // What this view has marked, and what it has asked the inbox about, so a render repeats neither.
  const marked = useRef(new Set<string>());
  const asked = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (opened === undefined || !onScreen) {
      return;
    }
    const shown = [opened.subject, ...(opened.decisions ?? [])].join(' ');
    const keyOf = (entry: string) => `${entry} ${shown}`;
    const send = (entry: string, decisions?: string[]) => {
      const key = keyOf(entry);
      if (!marked.current.has(key) && mark('read', { decisions, subject: opened.subject })) {
        marked.current.add(key);
      }
    };
    if (opened.unread === true) {
      send('own');
      return;
    }
    const cached = entryToMark(inbox.data ?? [], opened);
    if (cached !== undefined && marked.current.has(keyOf(String(cached.id)))) {
      return;
    }
    // An entry the cache holds is asked about at each read of it, until its mark is sent.
    const question = JSON.stringify([
      shown,
      opened.says,
      cached && [cached.id, inbox.dataUpdatedAt],
    ]);
    if (asked.current === question) {
      return;
    }
    asked.current = question;
    const readAt = Math.max(...reads.map((read) => read.dataUpdatedAt));
    const staleTime = cached === undefined ? Date.now() - readAt : 0;
    const ask = async () => {
      try {
        const row = entryToMark((await inboxForMark(qc, staleTime)) ?? [], opened);
        if (row !== undefined) {
          send(
            String(row.id),
            row.decisions && markedDecisions(row.decisions, opened.decisions ?? []),
          );
        }
      } catch {
        // Silent, as a failed mark is: the poll or the next open finds the entry.
      }
    };
    void ask();
  });
}
