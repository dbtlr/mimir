import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from '@tanstack/react-router';
import { useState } from 'react';

import { pendingPairingsQuery } from '../../src/api/device-queries';
import { annotationsQuery, nodeQuery } from '../../src/api/node-queries';
import { archivedProjectsQuery, projectsQuery, treeQuery } from '../../src/api/shell-queries';
import { reviewQuery } from '../../src/api/view-queries';
import { FeedCard } from '../../src/components/patterns/feed/card';
import { CardGrid } from '../../src/components/patterns/feed/card-grid';
import { FeedPreview } from '../../src/components/patterns/feed/feed-preview';
import { PreviewRelation } from '../../src/components/patterns/feed/preview-panel';
import type { Preview } from '../../src/components/patterns/feed/preview-panel';
import { toast } from '../../src/components/patterns/notice';
import { taskRecord } from '../../src/components/task-preview-record';
import { ActionButton } from '../../src/components/ui/action-button';
import { StatusBadge } from '../../src/components/ui/status-badge';
import { nodeLink } from '../../src/lib/record-url';
import { Shell } from '../../src/routes/shell';
import { engineProject, engineTree } from '../../src/test/engine-fixtures';
import { engineNote, engineTask } from '../../src/test/node-fixtures';
import { engineReview, needsYouRow, stripRow } from '../../src/test/views-fixtures';

const MMR = { key: 'MMR', name: 'Mimir' };
const BLOCK = needsYouRow({ id: 'MMR-52', status: 'blocked' }, 'blocked');

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/** A note that wraps over many lines of the drawer. */
const LONG_NOTE = Array.from(
  { length: 6 },
  (_, index) =>
    `Point ${String(index + 1)} of the task agreement: the change ships in one pull request, and the agent merges it once the checks are green and the review passes.`,
).join(' ');

/** A description whose long first paragraph is followed by more: a paragraph, a heading, and a list. */
const LONG_DESCRIPTION = [
  Array.from(
    { length: 9 },
    (_, index) =>
      `Sentence ${String(index + 1)} says where the configuration walk starts and where it stops.`,
  ).join(' '),
  'The second paragraph.',
  '## Acceptance\n\n- A relative ceiling resolves against the handle.\n- The deviation entry is removed.',
].join('\n\n');

/**
 * A description whose footnote sits below the drawer's fold: a reference in
 * its first paragraph, then paragraphs enough to push the note past the
 * drawer's height at 1280 x 900 (e2e/preview-record.test.ts).
 */
const FOOTNOTED_DESCRIPTION = [
  'The access profile warnings are logged when a config is loaded for use.[^1]',
  ...Array.from(
    { length: 12 },
    (_, index) =>
      `Paragraph ${String(index + 2)} says which read logs the warning again, and which write leaves it quiet.`,
  ),
  '[^1]: Each read and write of the management config loads it again.',
].join('\n\n');

/**
 * The task records the page's cache holds, so their previews read them at
 * once: MMR-10 with a long note leading, more than four updates (one a note
 * too long for its line), a summary, and a long description; MMR-12 a
 * question whose reason leads. MMR-11 has none, so its read fails.
 */
const RECORDS = [
  {
    node: engineTask({
      createdAt: minutesAgo(3 * 24 * 60),
      description: LONG_DESCRIPTION,
      history: [
        { at: minutesAgo(9), from: 'todo', kind: 'lifecycle', reason: null, to: 'in_progress' },
        {
          at: minutesAgo(60),
          from: 'none',
          kind: 'hold',
          reason: 'Waiting on LM-702.',
          to: 'blocked',
        },
        { at: minutesAgo(50), from: 'blocked', kind: 'hold', reason: null, to: 'none' },
        {
          at: minutesAgo(2 * 24 * 60),
          from: 'todo',
          kind: 'lifecycle',
          reason: null,
          to: 'queued',
        },
      ],
      id: 'MMR-10',
      status: 'in_progress',
      summary: 'A relative ceiling resolves against the handle, not the process.',
      title: 'A task with a long note',
    }),
    notes: [
      engineNote(
        'Ruling: the owner chose a new record, ADR-0220, that answers the ceiling question for every plugin at once, so no plugin carries its own rule.',
        minutesAgo(22).toISOString(),
      ),
      engineNote(LONG_NOTE, minutesAgo(5).toISOString()),
    ],
  },
  {
    node: engineTask({
      createdAt: minutesAgo(11 * 60),
      description: FOOTNOTED_DESCRIPTION,
      id: 'MMR-12',
      status: 'ready',
      title: 'Access profile log lines repeat on management config reads and writes',
    }),
    notes: [
      engineNote('Graded a nit in review and left out of CPA-5.', minutesAgo(60).toISOString()),
    ],
  },
];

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
  for (const { node, notes } of RECORDS) {
    client.setQueryData(nodeQuery(node.id).queryKey, node);
    client.setQueryData(annotationsQuery(node.id).queryKey, { items: notes });
  }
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
  'MMR-10': {
    facts: [
      { label: 'Size', value: 'Small' },
      {
        label: 'Depends on',
        value: (
          <PreviewRelation
            id="MMR-9"
            title="A handle’s working directory is read once, when the handle is made, and never again"
          />
        ),
      },
      // Enough facts that the disclosure can scroll to the body's top at any width.
      ...MANY_FACTS.slice(0, 20),
    ],
    id: 'MMR-10',
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('MMR-10'),
    record: taskRecord('MMR-10'),
    title: 'A task with a long note',
  },
  'MMR-11': {
    id: 'MMR-11',
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('MMR-11'),
    record: taskRecord('MMR-11'),
    title: 'A task whose details fail',
  },
  'MMR-12': {
    action: { label: 'Answer…', name: 'Answer MMR-12', onAction: () => undefined },
    id: 'MMR-12',
    lead: <StatusBadge status="ready" />,
    open: nodeLink('MMR-12'),
    reason:
      'Needs an answer before it can start. Which fix: a parse entry point that does not log, or a log on change of state?',
    record: taskRecord('MMR-12', {}),
    title: 'Access profile log lines repeat on management config reads and writes',
  },
  'MMR-13': {
    id: 'MMR-13',
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('MMR-13'),
    record: (blocks) => blocks({ state: 'loading' }),
    title: 'A task whose details are loading',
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
              project="Mimir"
              age="9m"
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
            <FeedCard
              previewKey="MMR-10"
              lead={<StatusBadge status="in_progress" />}
              id="MMR-10"
              title="A task with a long note"
            />
            <FeedCard
              previewKey="MMR-11"
              lead={<StatusBadge status="in_progress" />}
              id="MMR-11"
              title="A task whose details fail"
            />
            <FeedCard
              previewKey="MMR-12"
              lead={<StatusBadge status="ready" />}
              id="MMR-12"
              title="Access profile log lines repeat on management config reads and writes"
            />
            <FeedCard
              previewKey="MMR-13"
              lead={<StatusBadge status="in_progress" />}
              id="MMR-13"
              title="A task whose details are loading"
            />
          </CardGrid>
        </FeedPreview>
      </div>
    </main>
  );
}

/** Where a card's ID link lands: a stand-in for the record's page that names the record. */
function RecordPage() {
  const { key, seq } = useParams({ strict: false });
  return <main id="main">{`Record ${key ?? ''}-${seq ?? ''}`}</main>;
}

const client = seededClient();

const root = createRootRoute({ component: Shell });

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/p/MMR'] }),
  routeTree: root.addChildren([
    createRoute({ component: FeedPage, getParentRoute: () => root, path: '/p/$key' }),
    createRoute({ component: RecordPage, getParentRoute: () => root, path: '/p/$key/$seq' }),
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
 * (e2e/preview-drawer.test.ts). Three task cards read their records, which
 * the cache holds for two of them, and a fourth's read never answers
 * (e2e/preview-record.test.ts). A card's ID
 * link lands on a stand-in record page that names the record, and the short
 * preview's card shows a project's name and an age (e2e/card-id-link.test.ts).
 */
export function PreviewDrawerPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
