import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { useState } from 'react';

import { pendingPairingsQuery } from '../../src/api/device-queries';
import { archivedProjectsQuery, projectsQuery, treeQuery } from '../../src/api/shell-queries';
import { reviewQuery } from '../../src/api/view-queries';
import { FeedCard } from '../../src/components/patterns/feed/card';
import { CardGrid } from '../../src/components/patterns/feed/card-grid';
import { FeedPreview } from '../../src/components/patterns/feed/feed-preview';
import type { Preview } from '../../src/components/patterns/feed/preview-panel';
import { toast } from '../../src/components/patterns/notice';
import { ActionButton } from '../../src/components/ui/action-button';
import { StatusBadge } from '../../src/components/ui/status-badge';
import { nodeLink } from '../../src/lib/record-url';
import { Shell } from '../../src/routes/shell';
import { engineProject, engineTree } from '../../src/test/engine-fixtures';
import { engineReview, needsYouRow, stripRow } from '../../src/test/views-fixtures';

const MMR = { key: 'MMR', name: 'Mimir' };
const BLOCK = needsYouRow({ id: 'MMR-52', status: 'blocked' }, 'blocked');

/** A cache that holds the shell's reads and never asks the host for them again. */
function seededClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(
    reviewQuery().queryKey,
    engineReview({
      needsYou: [{ project: MMR, rows: [BLOCK] }],
      projects: [stripRow(MMR, { needsYou: 1 })],
      queue: [{ id: BLOCK.task.id, kind: BLOCK.kind }],
    }),
  );
  client.setQueryData(projectsQuery.queryKey, [engineProject({ id: 'MMR', title: 'Mimir' })]);
  client.setQueryData(archivedProjectsQuery.queryKey, []);
  client.setQueryData(
    treeQuery('MMR').queryKey,
    engineTree({ id: 'MMR', status: 'in_progress', type: 'project' }, []),
  );
  client.setQueryData(pendingPairingsQuery.queryKey, []);
  return client;
}

/** Facts enough to run the drawer's body past its footer at any desktop height. */
const MANY_FACTS = Array.from({ length: 40 }, (_, index) => ({
  label: `Fact ${String(index + 1)}`,
  value: `Value ${String(index + 1)}`,
}));

const PREVIEWS: Record<string, Preview> = {
  'MMR-1': {
    facts: [{ label: 'Harness', value: 'Claude Code' }],
    id: 'MMR-1',
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('MMR-1'),
    title: 'A short preview',
  },
  'MMR-2': {
    facts: MANY_FACTS,
    id: 'MMR-2',
    lead: <StatusBadge status="ready" />,
    open: nodeLink('MMR-2'),
    title: 'A long preview',
  },
  'MMR-3': {
    action: {
      keepsOpen: true,
      label: 'Refuse',
      name: 'Refuse MMR-3',
      onAction: () => {
        toast.error('Couldn’t start MMR-3', {
          action: {
            label: 'Retry',
            onClick: () => {
              document.body.dataset.retried = String(
                Number(document.body.dataset.retried ?? 0) + 1,
              );
            },
          },
        });
      },
    },
    id: 'MMR-3',
    lead: <StatusBadge status="ready" />,
    open: nodeLink('MMR-3'),
    reason: 'Needs an answer before it can start.',
    title: 'A preview whose action is refused',
  },
};

/** The project's feed: four cards in the page's centred column, one with its own button. */
function FeedPage() {
  const [presses, setPresses] = useState(0);
  return (
    <main tabIndex={-1} data-presses={presses} className="min-h-0 flex-1 overflow-y-auto" id="main">
      <div className="mx-auto w-full max-w-[900px] px-3.5 pt-4 pb-10 md:px-5 md:pt-6">
        <FeedPreview preview={(key) => PREVIEWS[key]}>
          {/* The left column stays clear of the drawer at every desktop width, so a press can land there. */}
          <CardGrid>
            <FeedCard
              previewKey="MMR-2"
              lead={<StatusBadge status="ready" />}
              id="MMR-2"
              title="A long preview"
              action={
                <ActionButton
                  size="form"
                  variant="formOutline"
                  className="md:h-9"
                  onClick={() => {
                    setPresses((count) => count + 1);
                  }}
                >
                  Start MMR-2
                </ActionButton>
              }
            />
            <FeedCard
              previewKey="MMR-1"
              lead={<StatusBadge status="in_progress" />}
              id="MMR-1"
              title="A short preview"
            />
            <FeedCard
              previewKey="MMR-3"
              lead={<StatusBadge status="ready" />}
              id="MMR-3"
              title="A preview whose action is refused"
            />
            <FeedCard
              previewKey="MMR-1"
              lead={<StatusBadge status="in_progress" />}
              id="MMR-1"
              title="Another short preview"
            />
          </CardGrid>
        </FeedPreview>
      </div>
    </main>
  );
}

const client = seededClient();

const root = createRootRoute({ component: Shell });

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/p/MMR'] }),
  routeTree: root.addChildren([
    createRoute({ component: FeedPage, getParentRoute: () => root, path: '/p/$key' }),
    createRoute({
      component: () => <main id="main">Home</main>,
      getParentRoute: () => root,
      path: '/',
    }),
  ]),
});

/**
 * The console's real shell (top bar, sidebar, Notice host) over seeded reads,
 * around a project's feed of cards whose previews open the preview drawer:
 * one short, one long enough to scroll, and one whose action raises a toast
 * with Retry, which counts its presses on the body's `data-retried`. A press
 * on the card's own Start counts on the main's `data-presses`
 * (e2e/preview-drawer.test.ts).
 */
export function PreviewDrawerPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
