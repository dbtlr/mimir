import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { FeedCardList } from '../../src/components/patterns/feed/card-list';
import type { ListCard } from '../../src/components/patterns/feed/card-list';
import { FeedDeck } from '../../src/components/patterns/feed/deck';
import type { DeckCard } from '../../src/components/patterns/feed/deck';
import type { Preview } from '../../src/components/patterns/feed/preview-panel';
import { ConfirmCard } from '../../src/components/ui/confirm-card';

/** One card for both blocks: a deck card is a list card with the same fields. */
const CARD: DeckCard & ListCard = {
  action: { kind: 'write', label: 'Start', name: 'Start MMR-1', run: () => undefined },
  card: { id: 'MMR-1', lead: 'Ready', title: 'A card to space' },
  key: 'MMR-1',
  previewKey: 'MMR-1',
};

const PREVIEW: Omit<Preview, 'action'> = {
  lead: 'Ready',
  open: { to: '/' },
  reason: 'A card to space.',
  title: 'A card to space',
};

function deck(cards: readonly DeckCard[]) {
  return (
    <FeedDeck title="Needs you" cards={cards} preview={() => PREVIEW} quiet="Nothing needs you." />
  );
}

function list(cards: readonly ListCard[]) {
  return (
    <FeedCardList
      sections={cards.length === 0 ? [] : [{ cards, count: 1, key: 'up-next', title: 'Up next' }]}
      preview={() => PREVIEW}
      quiet="Nothing to start."
    />
  );
}

/**
 * A column of its own, `flow-root` so a first child's top margin stays inside
 * it and shows as a gap; `sibling` puts Home's notifications card, the real
 * ConfirmCard with the card's words, above the feed block, as it sits above
 * the Needs you deck on Home. A `flex`
 * column, as the work and delivery pages lay out, keeps every margin, so a
 * margin set twice would show there as 64.
 */
function Column({
  name,
  sibling,
  flex = false,
  children,
}: {
  name: string;
  sibling: boolean;
  flex?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-column={name} className={flex ? 'mb-16 flex flex-col' : 'mb-16 flow-root'}>
      {sibling && (
        // The wrapper only marks the card for the test, which measures from the card's own box.
        <div data-sibling>
          <ConfirmCard
            title="Get notified when something needs you"
            confirm={{ label: 'Turn on', onClick: () => undefined, variant: 'outline' }}
            cancel={{ label: 'Not now', onClick: () => undefined }}
          >
            This browser shows a notification when a record waits on you. You can turn it off any
            time in Settings › Notifications.
          </ConfirmCard>
        </div>
      )}
      {children}
    </div>
  );
}

function SpacingRoot() {
  return (
    <main className="mx-auto max-w-[900px] px-3.5 py-4 md:px-5">
      <Column name="deck-quiet-after" sibling>
        {deck([])}
      </Column>
      <Column name="deck-cards-after" sibling>
        {deck([CARD])}
      </Column>
      <Column name="deck-quiet-first" sibling={false}>
        {deck([])}
      </Column>
      <Column name="deck-cards-first" sibling={false}>
        {deck([CARD])}
      </Column>
      <Column name="list-quiet-after" sibling>
        {list([])}
      </Column>
      <Column name="list-cards-after" sibling>
        {list([CARD])}
      </Column>
      <Column name="list-quiet-first" sibling={false}>
        {list([])}
      </Column>
      <Column name="list-cards-first" sibling={false}>
        {list([CARD])}
      </Column>
      <Column name="deck-cards-flex" sibling flex>
        {deck([CARD])}
      </Column>
      <Column name="list-cards-flex" sibling flex>
        {list([CARD])}
      </Column>
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({ component: SpacingRoot }),
});

/**
 * The feed deck and card list after a sibling block and first in their
 * column, each in its card state and its quiet state, under a bare memory
 * router since a feed card's preview reads the router (e2e/feed-spacing.test.ts).
 */
export function FeedSpacingPage() {
  return <RouterProvider router={router} />;
}
