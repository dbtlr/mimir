import type { UseQueryResult } from '@tanstack/react-query';
import { useRef } from 'react';
import type { ReactNode } from 'react';

import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { emptyBadgeSentence, inboxCardWords, inboxWords, onYourBadge } from '../lib/inbox-words';
import { INBOX_PATH, NEEDS_YOU_PATH, briefLink } from '../lib/record-url';
import { relativeTime } from '../lib/time';
import { useDeckReturn } from './deck-return';
import { inboxEntryKey, unreadEntryCard } from './inbox-cards';
import { useInboxDismiss } from './inbox-dismiss';
import { useEntryPreviews } from './inbox-entry-parts';
import { needsYouContent, useNeedsYouActions } from './needs-you-cards';
import { useConsoleNeedsYouWrites } from './needs-you-deck';
import type { NeedsYouCard } from './needs-you-deck-model';
import { FeedDeck } from './patterns/feed/deck';
import type { DeckCard, DeckCardContent, FeedDeckHandle } from './patterns/feed/deck';
import { leadRuns, recordRuns } from './record-runs';
import { StatusWord } from './ui/status-badge';

/*
 * Home's Inbox: the entries on the badge as a deck. Each is the needs-you card
 * of its record, with that card's preview and action, and a Dismiss of its own.
 */

/** A brief's card: its kind word and its project, and the page it opens. */
function briefContent(row: InboxPageRow): DeckCardContent {
  const { detail, title } = inboxWords(row);
  return {
    age: relativeTime(row.started_at),
    detail: recordRuns(detail),
    id: row.project,
    lead: <StatusWord>Brief</StatusWord>,
    title,
    to: briefLink(row.subject),
  };
}

/** The row as its card shows it, and as its Dismiss covers it: a bundle holds the decisions the card counts. */
const rowAsDrawn = (row: InboxPageRow, card: NeedsYouCard | undefined): InboxPageRow =>
  row.decisions === undefined || card === undefined ? row : { ...row, decisions: card.members };

/**
 * An entry's card: its record's needs-you card, led by what the answer does.
 * What the record waits on comes from the entry's own row, as the inbox page
 * draws it: the review read can still hold an earlier block or question, and a
 * Dismiss is for the words its card showed.
 */
function entryContent(row: InboxPageRow, card: NeedsYouCard | undefined): DeckCardContent {
  const shown = card ?? unreadEntryCard(row);
  if (shown === undefined) {
    return briefContent(row);
  }
  const words = inboxCardWords(rowAsDrawn(row, card));
  const content = needsYouContent(shown);
  const waits = (row.reason ?? row.question)?.trim();
  let said: ReactNode = waits === '' ? undefined : waits;
  if (words.detail !== undefined) {
    said = recordRuns(words.detail);
  } else if (row.decisions !== undefined) {
    said = card === undefined ? recordRuns(inboxWords(row).detail) : content.detail;
  }
  return { ...content, detail: said, detailLead: leadRuns(words.lead) };
}

export function InboxDeck({
  rows,
  count,
  cards,
  review,
  offline,
  onOpenKeyChange,
}: {
  /** The entries on the badge, in the inbox's order, the open one held among them (`useHeldEntry`). */
  rows: readonly InboxPageRow[];
  /** The number on the badge, which the open entry's card can outlast. */
  count: number;
  /** The needs-you set's cards by key, for the entries and for how many wait when none is on the badge. */
  cards: ReadonlyMap<string, NeedsYouCard>;
  review: UseQueryResult<ReviewReport>;
  offline: boolean;
  onOpenKeyChange: (key: string | null) => void;
}) {
  const deck = useRef<FeedDeckHandle>(null);
  const dismissOf = useInboxDismiss(offline);
  const actionOf = useNeedsYouActions({ writes: useConsoleNeedsYouWrites() });
  const previewOf = useEntryPreviews({ cards, review, rows });
  useDeckReturn(
    deck,
    rows.flatMap((row) => cards.get(inboxEntryKey(row)) ?? []),
  );

  const deckCards = rows.map((row): DeckCard => {
    const key = inboxEntryKey(row);
    const card = cards.get(key);
    return {
      action: card && actionOf(card),
      card: entryContent(row, card),
      dismiss: dismissOf(rowAsDrawn(row, card)),
      key,
      previewKey: key,
    };
  });

  return (
    <FeedDeck
      ref={deck}
      title="Inbox"
      count={onYourBadge(count)}
      seeAll={{ to: INBOX_PATH }}
      cards={deckCards}
      preview={previewOf}
      onOpenKeyChange={onOpenKeyChange}
      quiet={emptyBadgeSentence(cards.size)}
      quietDoor={
        cards.size === 0 ? undefined : { label: 'Open Needs you', to: { to: NEEDS_YOU_PATH } }
      }
      offline={offline}
    />
  );
}
