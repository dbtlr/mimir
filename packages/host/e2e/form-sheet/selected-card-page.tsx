import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { NowSection } from '../../src/components/home-sections';
import { FeedCardList } from '../../src/components/patterns/feed/card-list';
import type { ListCard } from '../../src/components/patterns/feed/card-list';
import type { Preview } from '../../src/components/patterns/feed/preview-panel';
import { useRowStop } from '../../src/components/work-sections';
import { agentRun } from '../../src/test/agent-fixtures';
import { nowRow } from '../../src/test/views-fixtures';

const RUN = {
  ...agentRun({ cancellable: true, task: 'MMR-640' }),
  taskTitle: 'Show each clone’s last sync',
};

/** A card list's card, whose one button is the card's outline button. */
const OUTLINE_CARD: ListCard = {
  action: { kind: 'write', label: 'Start', name: 'Start MMR-1', run: () => undefined },
  card: { id: 'MMR-1', lead: 'Ready', title: 'A card with an outline button' },
  key: 'MMR-1',
  previewKey: 'MMR-1',
};

const PREVIEW: Omit<Preview, 'action'> = {
  lead: 'Ready',
  open: { to: '/' },
  reason: 'A card with an outline button.',
  title: 'A card with an outline button',
};

function SelectedCardRoot() {
  const stop = useRowStop(RUN);
  return (
    <main className="mx-auto flex max-w-[900px] flex-col gap-8 px-3.5 py-4 md:px-5">
      <NowSection
        rows={[nowRow({ id: RUN.task, title: RUN.taskTitle })]}
        agent={{ action: stop.button, detail: 'Agent grooming', row: null, task: RUN.task }}
      />
      <FeedCardList
        sections={[{ cards: [OUTLINE_CARD], count: 1, key: 'up-next', title: 'Up next' }]}
        preview={() => PREVIEW}
        quiet="Nothing to start."
      />
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({ component: SelectedCardRoot }),
});

/** The Now card's preview reads its task's record (MMR-873); the harness has no host, so it fails. */
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

/**
 * A scoped Now card carrying its agent's Stop (MMR-727), the real red-hairline
 * button `useRowStop` builds, beside a card list's card with its outline
 * button, for the selected card's button edges (e2e/selected-card-edge.test.ts).
 * A bare memory router, since a feed card's preview reads the router.
 */
export function SelectedCardPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
