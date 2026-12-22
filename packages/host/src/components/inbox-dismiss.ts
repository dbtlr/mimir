import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { inboxForMark, markedDecisions, useMarkInboxEntry } from '../api/inbox-mutations';
import type { InboxMarkOutcome } from '../api/inbox-mutations';
import type { InboxPageRow } from '../api/view-queries';
import { useBrowserOnline } from '../lib/connectivity';
import { inboxWords } from '../lib/inbox-words';
import type { FeedDismiss } from './patterns/feed/dismiss';
import { toast } from './patterns/notice';

/** How a Dismiss ended: as its mark did, or unsent because the record waits on something else now. */
type DismissEnd = InboxMarkOutcome['state'] | 'changed';

/**
 * Whether the inbox still holds the entry its row was drawn from, saying what
 * the row said. A mark names a record, not an entry, so it would otherwise land
 * on whatever that record waits on by now, which the operator never saw.
 */
function check(row: InboxPageRow, rows: readonly InboxPageRow[]): 'same' | 'changed' | 'gone' {
  const now = rows.find(({ id }) => id === row.id);
  if (now === undefined) {
    // A delivery's stop and its decisions are two entries with one subject.
    const next = rows.some(
      ({ decisions, subject }) =>
        subject === row.subject && (decisions === undefined) === (row.decisions === undefined),
    );
    return next ? 'changed' : 'gone';
  }
  const held = now.decisions ?? [];
  return now.reason === row.reason &&
    now.question === row.question &&
    held.every((id) => row.decisions?.includes(id))
    ? 'same'
    : 'changed';
}

/**
 * Says why a Dismiss left its entry listed, or what took its place. A bundle
 * takes no mark when a decision joined it since its row was drawn, when none is
 * left, or when the one that names it moves or is settled as the mark is sent.
 * The refreshed row shows what the record waits on now.
 */
function announce(row: InboxPageRow, end: DismissEnd): void {
  const { decisions } = row;
  if (end === 'marked') {
    return;
  }
  if (decisions !== undefined && (end !== 'failed' || decisions.length === 0)) {
    toast.info(`${row.title} wasn’t dismissed. Its decisions have changed.`);
  } else if (end === 'changed') {
    toast.info(`${inboxWords(row).title} wasn’t dismissed. It has changed.`);
  } else if (end === 'failed') {
    toast.error(`Couldn’t dismiss ${inboxWords(row).title}.`);
  }
}

/**
 * Each entry's Dismiss, for a list of inbox entries. A press reads the inbox
 * again first and sends the mark only for the entry the row showed (`check`). It
 * is held while the page or the browser is offline, and from the press until
 * the inbox read drops the entry; one that did not dismiss it lets go and says
 * why. An entry is known by its own id, so a record's next entry never starts
 * held.
 */
export function useInboxDismiss(offline: boolean): (row: InboxPageRow) => FeedDismiss {
  const qc = useQueryClient();
  const mark = useMarkInboxEntry(offline);
  const online = useBrowserOnline();
  const [sent, setSent] = useState<ReadonlySet<number>>(() => new Set());

  const dismiss = async (row: InboxPageRow) => {
    const end = (state: DismissEnd) => {
      if (state !== 'marked') {
        setSent((ids) => new Set([...ids].filter((id) => id !== row.id)));
      }
      announce(row, state);
    };
    let rows: readonly InboxPageRow[] | null;
    try {
      rows = await inboxForMark(qc, 0);
    } catch {
      rows = null;
    }
    const found = rows === null ? 'failed' : check(row, rows);
    const held = rows?.find(({ id }) => id === row.id)?.decisions ?? [];
    const decisions = row.decisions && markedDecisions(held, row.decisions);
    if (found !== 'same') {
      end(found);
    } else if (
      !mark('dismiss', { decisions, subject: row.subject }, ({ state }) => {
        end(state);
      })
    ) {
      end('failed');
    }
  };

  return (row) => ({
    held: offline || !online || sent.has(row.id),
    onDismiss: () => {
      setSent((ids) => new Set(ids).add(row.id));
      void dismiss(row);
    },
  });
}
