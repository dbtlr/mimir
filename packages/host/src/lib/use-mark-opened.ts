import { focusManager, onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { useMarkInboxEntry } from '../api/inbox-mutations';
import { inboxQuery } from '../api/view-queries';
import type { InboxPageRow } from '../api/view-queries';
import { useBrowserOnline } from './connectivity';

/*
 * Opening a record marks its inbox entry read. Each view that opens one (a
 * preview, the inspector, a page, the focus queue, a walkthrough) calls
 * `useMarkOpened` where the record's content shows, and nothing that lists or
 * links a record does.
 */

/** A record whose content a view shows. */
export type OpenedRecord = {
  /** The task's, delivery's, or brief's id; for decisions, their delivery's id or project's key. */
  subject: string;
  /** The decisions the view shows, when it opened decisions rather than one record. */
  decisions?: readonly string[];
  /**
   * The record's own content says it is unread, so it is marked without
   * asking the inbox: a brief that is not its project's latest has no entry.
   */
  unread?: true;
};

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
 * The unread entry that opening a record marks. A delivery's stop and its
 * decisions are two entries with one subject. A bundle that holds a decision
 * the view does not show is not one the operator has read.
 */
export function entryToMark(
  rows: readonly InboxPageRow[],
  { subject, decisions }: OpenedRecord,
): InboxPageRow | undefined {
  return rows.find((row) => {
    if (row.read_at !== null) {
      return false;
    }
    return decisions === undefined
      ? row.decisions === undefined && row.subject === subject
      : row.decisions !== undefined &&
          row.decisions.length > 0 &&
          row.decisions.every((id) => decisions.includes(id));
  });
}

/**
 * Marks the inbox entry of the record a view shows, once per entry, while the
 * page is visible and `reads`, which its content came from, are current.
 * `opened` is undefined while the view shows no content. An entry that begins
 * while the view stays open is marked when the inbox's poll brings it. A mark
 * that fails is silent, and the next open sends it again.
 *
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
    const send = (entry: string, decisions?: string[]) => {
      const key = `${entry} ${shown}`;
      if (!marked.current.has(key) && mark('read', { decisions, subject: opened.subject })) {
        marked.current.add(key);
      }
    };
    const sendEntry = (rows: readonly InboxPageRow[]): boolean => {
      const row = entryToMark(rows, opened);
      if (row !== undefined) {
        // The first decision names the bundle, so one the entry still holds leads.
        const held = row.decisions;
        send(
          String(row.id),
          held === undefined ? undefined : [...new Set([...held, ...(opened.decisions ?? [])])],
        );
      }
      return row !== undefined;
    };
    if (opened.unread === true) {
      send('own');
      return;
    }
    if (sendEntry(inbox.data ?? []) || asked.current === shown) {
      return;
    }
    asked.current = shown;
    const readAt = Math.max(...reads.map((read) => read.dataUpdatedAt));
    const ask = async () => {
      // A read that waits out a drop must not mark on reconnect for a view that may have closed.
      let dropped = false;
      const stop = onlineManager.subscribe((isOnline) => {
        dropped ||= !isOnline;
      });
      try {
        const rows = await qc.fetchQuery({ ...inboxQuery, staleTime: Date.now() - readAt });
        if (!dropped) {
          sendEntry(rows);
        }
      } catch {
        // Silent, as a failed mark is: the poll or the next open finds the entry.
      } finally {
        stop();
      }
    };
    void ask();
  });
}
