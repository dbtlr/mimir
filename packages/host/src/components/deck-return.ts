import type { RefObject } from 'react';

import { useReturnTargetResolver } from '../lib/walkthrough-mark';
import type { NeedsYouCard } from './needs-you-deck-model';
import type { FeedDeckHandle } from './patterns/feed/deck';

/**
 * Lets a deck of needs-you cards answer a walkthrough's return, which asks for
 * its entry's card, a bundle or a question named by its task's ID, before it
 * queries the page. The shell asks while React is still committing the page,
 * so the turn, which renders at once, waits a microtask, and answers with
 * whether the deck held the card.
 */
export function useDeckReturn(
  deck: RefObject<FeedDeckHandle | null>,
  cards: readonly NeedsYouCard[],
): void {
  const turnAfterCommit = async (entry: string): Promise<boolean> => {
    await Promise.resolve();
    return deck.current?.turnTo(entry) ?? false;
  };
  const held = (entry: string) =>
    cards.some(
      ({ action, key }) =>
        key === entry && (action?.kind === 'review' || action?.kind === 'answer'),
    );
  useReturnTargetResolver((entry) => (held(entry) ? turnAfterCommit(entry) : false));
}
