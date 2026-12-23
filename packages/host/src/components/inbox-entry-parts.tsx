import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { useBrowserOnline } from '../lib/connectivity';
import type { InboxWords } from '../lib/inbox-words';
import { hasUnsentReply, useUnsentReplies } from '../lib/reply-drafts';
import { inboxEntryKey, unreadEntryCard } from './inbox-cards';
import { keptPreview, needsYouPreview, previewReply, shownPreview } from './needs-you-cards';
import type { NeedsYouCard } from './needs-you-deck-model';
import type { Preview, PreviewRecord } from './patterns/feed/preview-panel';

/*
 * What the inbox page's rows and Home's cards share in drawing an entry: its
 * detail, and the preview it opens.
 */

/** A detail's runs, its record IDs in mono; nothing when the lead says it all. */
export function inboxDetail(detail: InboxWords['detail']): ReactNode {
  return detail.length === 0
    ? undefined
    : detail.map((run, i) =>
        typeof run === 'string' ? (
          run
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- a sentence's runs never reorder
          <span key={i} className="font-mono">
            {run.id}
          </span>
        ),
      );
}

/**
 * An entry's preview while the review read has no card for it. A task's reads
 * its own record, as any card's does; a delivery's or a bundle's facts come
 * with that read, so it shows how the read stands.
 */
function unreadPreview(card: NeedsYouCard, review: PreviewRecord): Omit<Preview, 'action'> {
  const preview = needsYouPreview(card);
  const { kind } = card.preview.open;
  return kind === 'task' ? preview : { ...preview, noun: kind, record: (blocks) => blocks(review) };
}

/**
 * The preview each listed entry opens, by its key: its needs-you card's, or
 * until the review read brings that card, what the entry's row can say, with
 * any words typed for its task. A brief has none, since it opens its own page.
 */
export function useEntryPreviews({
  rows,
  cards,
  review,
}: {
  rows: readonly InboxPageRow[];
  cards: ReadonlyMap<string, NeedsYouCard>;
  review: UseQueryResult<ReviewReport>;
}): (key: string) => Omit<Preview, 'action'> | undefined {
  useUnsentReplies();
  const online = useBrowserOnline();
  const read: PreviewRecord =
    review.isError || (!online && !review.isFetching)
      ? { retry: () => void review.refetch(), state: 'failed' }
      : { state: 'loading' };
  const listed = new Map(rows.map((row) => [inboxEntryKey(row), row]));
  return (key) => {
    const card = cards.get(key);
    if (card !== undefined) {
      return shownPreview(key, card);
    }
    const row = listed.get(key);
    const unread = row === undefined ? undefined : unreadEntryCard(row);
    if (row === undefined || unread === undefined) {
      return shownPreview(key, undefined);
    }
    // Either read can be the older one, so while the row says the task is blocked its words can
    // be sent: the host refuses them once the block is gone, and they stay.
    const task = { id: row.subject, reason: row.reason?.trim() ?? '', title: unread.title };
    return unread.lead.kind === 'status' && hasUnsentReply(key)
      ? (keptPreview(key, task.reason) ?? {
          ...unreadPreview(unread, read),
          ...previewReply({ answers: true, task }),
        })
      : unreadPreview(unread, read);
  };
}
