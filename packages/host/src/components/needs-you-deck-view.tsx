import { useMemo, useRef } from 'react';
import type { ReactNode } from 'react';

import type { ReviewReport } from '../api/view-queries';
import { scopeCards } from '../lib/scoped-work';
import { useReturnTargetResolver } from '../lib/walkthrough-mark';
import { needsYouContent, needsYouPreview, useNeedsYouActions } from './needs-you-cards';
import type { NeedsYouWrites } from './needs-you-cards';
import { needsYouCards } from './needs-you-deck-model';
import { FeedDeck } from './patterns/feed/deck';
import type { DeckCard, FeedDeckHandle } from './patterns/feed/deck';
import type { FeedLink } from './patterns/feed/link';

/*
 * The Needs you deck over the review report (ADR 0019, MMR-721 refinement):
 * the cards `needsYouCards` maps, drawn and acted on as `needs-you-cards.tsx`
 * maps them, and the walkthrough's return. Its write comes in through
 * `writes`, so /kit and the Chromium harness run it without the console's
 * server functions; `NeedsYouDeck` (needs-you-deck.tsx) passes the console's own.
 */

/** A run on a task's card: the task it grooms, its facts, and its Stop, when it can be stopped. */
export type DeckRun = { task: string; detail: ReactNode; control: ReactNode };

export function NeedsYouDeckView({
  report,
  writes,
  offline = false,
  seeAll,
  countItems = false,
  scope,
  quiet = 'Nothing needs you.',
  run,
  className,
}: {
  report: ReviewReport;
  writes: NeedsYouWrites;
  offline?: boolean;
  seeAll?: FeedLink;
  /** The head counts the set's records beside the cards, as the top-bar alert counts them (Home, MMR-722). */
  countItems?: boolean;
  /**
   * Keep the cards that hold one of these records, a scoped page's needs-you
   * set by ID (MMR-727); a bundle shows whole when any of its decisions is here.
   */
  scope?: readonly string[];
  /** The line that takes the deck's place when it has no card. */
  quiet?: string;
  /**
   * A running agent's run that rides on its task's card (desktop Work, ADR
   * 0050's MMR-977 refinement): its facts take the detail line and its Stop
   * follows the card's button, as on a Now card.
   */
  run?: DeckRun;
  className?: string;
}) {
  const cards = useMemo(
    () => (scope === undefined ? needsYouCards(report) : scopeCards(needsYouCards(report), scope)),
    [report, scope],
  );
  const deck = useRef<FeedDeckHandle>(null);
  const actionOf = useNeedsYouActions({ writes });

  // A walkthrough's return asks the deck for its entry's card, a bundle or a question named by
  // its task's ID, before it queries the page. The shell asks while React is still committing
  // the page, so the turn, which renders at once, waits a microtask, and answers with whether
  // the deck held the card.
  const entries = useMemo(
    () =>
      new Set(
        cards
          .filter((card) => card.action?.kind === 'review' || card.action?.kind === 'answer')
          .map((card) => card.key),
      ),
    [cards],
  );
  const turnAfterCommit = async (entry: string): Promise<boolean> => {
    await Promise.resolve();
    return deck.current?.turnTo(entry) ?? false;
  };
  useReturnTargetResolver((entry) => (entries.has(entry) ? turnAfterCommit(entry) : false));

  const deckCards: DeckCard[] = cards.map((card) => {
    const content = needsYouContent(card);
    const carries = run !== undefined && card.preview.open.kind === 'task' && card.key === run.task;
    return {
      action: actionOf(card),
      card: carries ? { ...content, detail: run.detail } : content,
      ...(carries ? { control: run.control } : {}),
      key: card.key,
      previewKey: card.key,
    };
  });
  const previews = new Map(cards.map((card) => [card.key, card]));

  return (
    <FeedDeck
      ref={deck}
      title="Needs you"
      seeAll={seeAll}
      cards={deckCards}
      items={countItems ? report.queue.length : undefined}
      preview={(key) => {
        const card = previews.get(key);
        return card === undefined ? undefined : needsYouPreview(card);
      }}
      quiet={quiet}
      offline={offline}
      className={className}
    />
  );
}
