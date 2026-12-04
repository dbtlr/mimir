import type { BriefPiece, ConsoleOutput, EngineBrief } from '@mimir/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from '@tanstack/react-router';

import {
  briefChangesQuery,
  briefRecordsQuery,
  latestBriefQuery,
} from '../../src/api/brief-queries';
import { seedQuery } from '../../src/api/browse-queries';
import { pendingPairingsQuery } from '../../src/api/device-queries';
import { archivedProjectsQuery, projectsQuery, treeQuery } from '../../src/api/shell-queries';
import { reviewQuery } from '../../src/api/view-queries';
import { CitationList } from '../../src/components/patterns/citation-list';
import { FeedPreview } from '../../src/components/patterns/feed/feed-preview';
import { PagedReader } from '../../src/components/patterns/paged-reader';
import { BriefTab } from '../../src/components/project-brief';
import type { BriefRunFailure } from '../../src/components/project-brief';
import { ActionButton } from '../../src/components/ui/action-button';
import { RecordColumn } from '../../src/components/work-page';
import type { CitedRecord } from '../../src/lib/cited-records';
import { Shell } from '../../src/routes/shell';
import { engineSeed } from '../../src/test/browse-fixtures';
import { engineProject, engineTree } from '../../src/test/engine-fixtures';
import { engineReview } from '../../src/test/views-fixtures';

/*
 * A project's Brief tab over the console's real shell and seeded reads, for
 * the paged reader on a phone and the cited records' preview drawer
 * (e2e/brief-reader.test.ts), and for the failed-run state's screenshots,
 * which no store can serve until the brief run exists. `?brief=` picks the
 * brief: `four` (the default), `one`, `failed` (four under the failed run's
 * banner), or `newer` (four, then a newer brief saved after the tab showed
 * them, which the tab cues). `action` is the paged reader alone with a page
 * action whose label wraps, which the brief's pieces do not carry yet.
 */

const LONG = 'The record’s title runs long enough that it needs two lines in the margin, and more';

/** Six records each, so the margin's and the rows' disclosures both show. */
const CITES = ['MMR-1', 'MMR-s2', 'MMR-a3', 'MMR-4', 'MMR-5', 'MMR-6'];

function piece(index: number, extra: Partial<BriefPiece> = {}): BriefPiece {
  return {
    action_prompt: null,
    action_statement: null,
    brief: Array.from(
      { length: 3 },
      (_, sentence) =>
        `Sentence ${String(sentence + 1)} of piece ${String(index)} says what the claim rests on and why it matters now.`,
    ).join(' '),
    related_records: CITES,
    theme: 'momentum',
    title: `Piece ${String(index)} makes one claim, in a sentence that wraps onto a second line.`,
    ...extra,
  };
}

const FOUR: BriefPiece[] = [
  piece(1, { theme: 'urgent' }),
  piece(2, { related_records: ['MMR-4', 'EMB-1'] }),
  piece(3, { theme: 'opportunity' }),
  piece(4, { theme: 'forgotten' }),
];

const RECORDS: CitedRecord[] = [
  { id: 'MMR-1', kind: 'task', state: 'found', title: 'Fix the board export' },
  { id: 'MMR-s2', kind: 'seed', state: 'found', title: 'Export runs out of memory' },
  { id: 'MMR-a3', kind: 'artifact', state: 'found', title: LONG },
  { id: 'MMR-4', kind: 'phase', state: 'found', title: 'Foundation' },
  { id: 'MMR-5', kind: 'task', state: 'found', title: 'Device check' },
  { id: 'MMR-6', kind: 'task', state: 'found', title: 'Push test' },
  { id: 'EMB-1', state: 'missing' },
];

const params = new URLSearchParams(globalThis.location.search);
const which = params.get('brief') ?? 'four';

const BRIEF: EngineBrief = {
  id: 'MMR-b2',
  model: 'Claude Fable 5.2',
  page_read_at: new Date(Date.now() - 2 * 60 * 60_000),
  pieces: which === 'one' ? [piece(1)] : FOUR,
  project_key: 'MMR',
  read_at: new Date(),
  saved_at: new Date(Date.now() - 115 * 60_000),
  seq: 2,
};

const FAILURE: BriefRunFailure | undefined =
  which === 'failed'
    ? {
        age: '07:12',
        reason: 'The writer stopped after 10 minutes. The last good brief stays below.',
        title: "This morning's brief did not finish",
      }
    : undefined;

function changes(): ConsoleOutput<'briefChanges'> {
  const search = {
    atOrAfter: new Date(Date.now() - 26 * 60 * 60_000).toISOString(),
    atOrBefore: BRIEF.page_read_at.toISOString(),
  };
  const key = { key: 'MMR' };
  return {
    previousBriefId: 'MMR-b1',
    previousSavedAt: new Date(Date.now() - 25 * 60 * 60_000),
    seeds: { count: 5, target: { params: key, search, to: '/p/$key/seeds' } },
    sessions: {
      count: 2,
      target: {
        params: key,
        search: { ...search, tag: 'session_summary' },
        to: '/p/$key/artifacts',
      },
    },
    tasks: {
      count: 7,
      target: { params: key, search: { ...search, status: 'done' }, to: '/p/$key/tasks' },
    },
  };
}

const PROJECT = engineProject({ briefed: true, id: 'MMR', title: 'Mimir' });

/** A cache that holds the shell's and the tab's reads and never asks the host for them again. */
function seededClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(reviewQuery().queryKey, engineReview({ needsYou: [], projects: [] }));
  client.setQueryData(projectsQuery.queryKey, [PROJECT]);
  client.setQueryData(archivedProjectsQuery.queryKey, []);
  client.setQueryData(
    treeQuery('MMR').queryKey,
    engineTree({ id: 'MMR', status: 'in_progress', type: 'project' }, []),
  );
  client.setQueryData(pendingPairingsQuery.queryKey, []);
  client.setQueryData(latestBriefQuery('MMR').queryKey, BRIEF);
  client.setQueryData(briefRecordsQuery(BRIEF.id).queryKey, RECORDS);
  client.setQueryData(briefChangesQuery(BRIEF).queryKey, changes());
  client.setQueryData(
    seedQuery('MMR-s2').queryKey,
    engineSeed({
      createdAt: new Date(Date.now() - 3 * 24 * 60 * 60_000),
      id: 'MMR-s2',
      lede: 'The export holds the whole board in memory, so a large board stops it partway.',
      title: 'Export runs out of memory',
    }),
  );
  return client;
}

/** A 60-character action, which wraps in the bar's slot at 320. */
const LONG_ACTION = 'Start the device session that settles the four open questions';

/** The paged reader with a page action that wraps, over one piece's records as rows. */
function ActionReader() {
  return (
    <FeedPreview preview={() => undefined}>
      <PagedReader
        meta="Friday, written 07:02"
        index={0}
        count={4}
        previousLabel="Previous piece"
        nextLabel="Next piece"
        onTurn={() => undefined}
        action={
          <ActionButton size="form" variant="action" className="h-auto min-h-11 py-2.5">
            {LONG_ACTION}
          </ActionButton>
        }
      >
        <h3>Piece 1 makes one claim.</h3>
        <CitationList
          layout="rows"
          citations={RECORDS.flatMap((record) =>
            record.state === 'found'
              ? [{ id: record.id, state: 'found', title: record.title }]
              : [],
          )}
        />
      </PagedReader>
    </FeedPreview>
  );
}

function BriefPage() {
  if (which === 'action') {
    return (
      <RecordColumn offline={false}>
        <ActionReader />
      </RecordColumn>
    );
  }
  return (
    <RecordColumn offline={false}>
      <BriefTab project={PROJECT} failure={FAILURE} offline={false} />
    </RecordColumn>
  );
}

/** Where a preview's Open lands: a stand-in for the record's page that names it. */
function RecordPage() {
  const { key, seq } = useParams({ strict: false });
  return <main id="main">{`Record ${key ?? ''}-${seq ?? ''}`}</main>;
}

const client = seededClient();
if (which === 'newer') {
  // Saved after the tab first showed MMR-b2: the tab keeps MMR-b2 and cues this one.
  setTimeout(() => {
    const newer: EngineBrief = {
      ...BRIEF,
      id: 'MMR-b3',
      read_at: null,
      saved_at: new Date(),
      seq: 3,
    };
    client.setQueryData(latestBriefQuery('MMR').queryKey, newer);
  }, 300);
}
const root = createRootRoute({ component: Shell });
const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/p/MMR'] }),
  routeTree: root.addChildren([
    createRoute({ component: BriefPage, getParentRoute: () => root, path: '/p/$key' }),
    createRoute({ component: RecordPage, getParentRoute: () => root, path: '/p/$key/$seq' }),
  ]),
});

export function BriefHarness() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
