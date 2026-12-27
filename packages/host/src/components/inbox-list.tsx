import type { UseQueryResult } from '@tanstack/react-query';
import { useRef } from 'react';
import type { ReactNode } from 'react';

import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { emptyInboxSentence, inboxWords } from '../lib/inbox-words';
import { NEEDS_YOU_PATH, briefLink } from '../lib/record-url';
import { statusMark } from '../lib/state-marks';
import { relativeTime } from '../lib/time';
import { useReturnTargetResolver } from '../lib/walkthrough-mark';
import { inboxEntryKey } from './inbox-cards';
import { useInboxDismiss } from './inbox-dismiss';
import { useEntryPreviews } from './inbox-entry-parts';
import { attentionMark, useNeedsYouActions } from './needs-you-cards';
import { useConsoleNeedsYouWrites } from './needs-you-deck';
import type { NeedsYouCard } from './needs-you-deck-model';
import { cardElement, useCardActions } from './patterns/feed/card-actions';
import type { ActionCard } from './patterns/feed/card-actions';
import { FeedPreview } from './patterns/feed/feed-preview';
import { Quiet, QuietDoor } from './patterns/feed/quiet';
import { RowGroup } from './patterns/feed/row-group';
import type { RowGroupEntry } from './patterns/feed/row-group';
import { FeedSection } from './patterns/feed/section-head';
import { ROW_TARGET } from './patterns/leave-focus';
import { recordRuns } from './record-runs';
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

export function InboxList({
  rows,
  listed,
  cards,
  review,
  offline,
  onOpenKeyChange,
}: {
  /** The entries to show, the open one held among them (`useHeldEntry`). */
  rows: readonly InboxPageRow[];
  /** The entries the read lists, which the groups count. */
  listed: readonly InboxPageRow[];
  /** The needs-you set's cards by key, as far as the review read has brought them. */
  cards: ReadonlyMap<string, NeedsYouCard>;
  review: UseQueryResult<ReviewReport>;
  offline: boolean;
  onOpenKeyChange: (key: string | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const dismissOf = useInboxDismiss(offline);
  const actionOf = useNeedsYouActions({ writes: useConsoleNeedsYouWrites() });

  const previewOf = useEntryPreviews({ cards, review, rows });
  const actionCards = rows.map((row): ActionCard => {
    const key = inboxEntryKey(row);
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
      detail: recordRuns(detail),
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
        <FeedSection title={title} count={listed.filter((row) => row.badge === badge).length}>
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
      {waiting !== 0 && <QuietDoor label="Open Needs you" to={{ to: NEEDS_YOU_PATH }} />}
    </>
  );
}
