import type { UseQueryResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import type { ReactNode } from 'react';

import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
import { emptyInboxSentence, inboxWords } from '../lib/inbox-words';
import type { InboxWords } from '../lib/inbox-words';
import { briefLink } from '../lib/record-url';
import { statusMark } from '../lib/state-marks';
import { relativeTime } from '../lib/time';
import { useReturnTargetResolver } from '../lib/walkthrough-mark';
import { inboxEntryKey, unreadEntryCard } from './inbox-cards';
import { useInboxDismiss } from './inbox-dismiss';
import { attentionMark, needsYouPreview, useNeedsYouActions } from './needs-you-cards';
import { useConsoleNeedsYouWrites } from './needs-you-deck';
import type { NeedsYouCard } from './needs-you-deck-model';
import { cardElement, useCardActions } from './patterns/feed/card-actions';
import type { ActionCard } from './patterns/feed/card-actions';
import { FeedPreview } from './patterns/feed/feed-preview';
import { FEED_FOCUS_RING } from './patterns/feed/link';
import type { Preview, PreviewRecord } from './patterns/feed/preview-panel';
import { Quiet } from './patterns/feed/quiet';
import { RowGroup } from './patterns/feed/row-group';
import type { RowGroupEntry } from './patterns/feed/row-group';
import { FeedSection } from './patterns/feed/section-head';
import { ROW_TARGET } from './patterns/leave-focus';
import { StateMark } from './ui/state-mark';

/*
 * The inbox's entries as the page lists them: a framed group of the kinds whose
 * badge is on, then one of the rest, each row with its Dismiss. A row opens the
 * preview its card opens on the Needs you page, with that card's action,
 * from the review read; a brief opens its own page.
 */

/** The attribute that carries an entry's key on its row. */
const IDENTITY = 'data-row-id';

/** The mark its card leads with; a brief has none, since it is no record's state. */
function markOf({ kind }: InboxPageRow): ReactNode {
  switch (kind) {
    case 'blocked_holding':
    case 'blocked': {
      return <StateMark mark={statusMark('blocked')} />;
    }
    case 'delivery_stopped': {
      return <StateMark mark={attentionMark('Stopped')} />;
    }
    case 'brief': {
      return undefined;
    }
    default: {
      return <StateMark mark={attentionMark('Decisions')} />;
    }
  }
}

/** A detail's runs, its record IDs in mono; nothing when the lead says it all. */
function detailOf(detail: InboxWords['detail']): ReactNode {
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

export function InboxList({
  rows,
  cards,
  review,
  offline,
  onOpenKeyChange,
}: {
  /** The entries to show, the open one held among them (`useHeldEntry`). */
  rows: readonly InboxPageRow[];
  /** The needs-you set's cards by key, as far as the review read has brought them. */
  cards: ReadonlyMap<string, NeedsYouCard>;
  review: UseQueryResult<ReviewReport>;
  offline: boolean;
  onOpenKeyChange: (key: string | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const online = useBrowserOnline();
  const dismissOf = useInboxDismiss(offline);
  const actionOf = useNeedsYouActions({ writes: useConsoleNeedsYouWrites() });

  const read: PreviewRecord =
    review.isError || (!online && !review.isFetching)
      ? { retry: () => void review.refetch(), state: 'failed' }
      : { state: 'loading' };
  const listed = new Map(rows.map((row) => [inboxEntryKey(row), row]));
  const previewOf = (key: string): Omit<Preview, 'action'> | undefined => {
    const card = cards.get(key);
    if (card !== undefined) {
      return needsYouPreview(card);
    }
    const row = listed.get(key);
    const unread = row === undefined ? undefined : unreadEntryCard(row);
    return unread === undefined ? undefined : unreadPreview(unread, read);
  };
  const actionCards = [...listed.keys()].map((key): ActionCard => {
    const card = cards.get(key);
    return { action: card && actionOf(card), key, previewKey: key };
  });
  const actions = useCardActions({
    cards: actionCards,
    identity: IDENTITY,
    offline,
    preview: previewOf,
    root,
  });

  // A walkthrough opened from a row's preview returns to the row, which has no button of its own.
  useReturnTargetResolver((entry) => {
    const target = cardElement(root.current, IDENTITY, entry)?.querySelector<HTMLElement>(
      `[${ROW_TARGET}]`,
    );
    target?.focus();
    return target !== undefined && target !== null;
  });

  const rowOf = (row: InboxPageRow): RowGroupEntry => {
    const { detail, lead, title } = inboxWords(row);
    const key = inboxEntryKey(row);
    return {
      age: relativeTime(row.started_at),
      detail: detailOf(detail),
      detailLead: lead,
      dismiss: dismissOf(row),
      id: key,
      key: row.project,
      kind: 'entry',
      lead: markOf(row),
      name: title,
      opens: row.kind === 'brief' ? { to: briefLink(row.subject) } : { previewKey: key },
    };
  };
  const group = (title: string, badge: boolean) => {
    const held = rows.filter((row) => row.badge === badge);
    return (
      held.length > 0 && (
        <FeedSection title={title} count={held.length}>
          <RowGroup label={title} framed rows={held.map(rowOf)} />
        </FeedSection>
      )
    );
  };

  return (
    // The empty state sits inside too, so the preview of the last entry closes as any other's does.
    <FeedPreview preview={actions.preview} onOpenKeyChange={onOpenKeyChange}>
      <div ref={root}>
        {group('Counts toward your badge', true)}
        {group('Everything else', false)}
        {rows.length === 0 && (
          <EmptyInbox waiting={review.data === undefined ? undefined : cards.size} />
        )}
      </div>
    </FeedPreview>
  );
}

/**
 * The inbox with nothing in it, and the way to what still needs the operator,
 * unless nothing does. `waiting` is undefined while the review read has not said.
 */
function EmptyInbox({ waiting }: { waiting: number | undefined }) {
  return (
    <>
      <Quiet>{emptyInboxSentence(waiting)}</Quiet>
      {waiting !== 0 && (
        <Link
          to="/needs-you"
          className={cn(
            'flex min-h-11 w-fit items-center text-label font-medium text-accent-foreground underline underline-offset-3 md:min-h-9',
            FEED_FOCUS_RING,
          )}
        >
          Open Needs you
        </Link>
      )}
    </>
  );
}
