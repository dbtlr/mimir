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

import { briefRunQuery } from '../../src/api/agent-queries';
import {
  briefChangesQuery,
  briefRecordsQuery,
  latestBriefQuery,
} from '../../src/api/brief-queries';
import { seedQuery } from '../../src/api/browse-queries';
import { pendingPairingsQuery } from '../../src/api/device-queries';
import type { BriefRunCard } from '../../src/api/fns/agent';
import { archivedProjectsQuery, projectsQuery, treeQuery } from '../../src/api/shell-queries';
import { t3CatalogQuery, t3OriginQuery } from '../../src/api/t3-queries';
import { reviewQuery } from '../../src/api/view-queries';
import { CitationList } from '../../src/components/patterns/citation-list';
import { FeedPreview } from '../../src/components/patterns/feed/feed-preview';
import { PagedReader } from '../../src/components/patterns/paged-reader';
import { BriefTab } from '../../src/components/project-brief';
import { ActionButton } from '../../src/components/ui/action-button';
import { RecordColumn } from '../../src/components/work-page';
import type { CitedRecord } from '../../src/lib/cited-records';
import { Shell } from '../../src/routes/shell';
import { engineSeed } from '../../src/test/browse-fixtures';
import { engineProject, engineTree } from '../../src/test/engine-fixtures';
import { connectedCatalog, reachableSystem } from '../../src/test/t3-fixtures';
import { engineReview } from '../../src/test/views-fixtures';

/*
 * A project's Brief tab over the console's real shell and seeded reads, for
 * the paged reader on a phone and the cited records' preview drawer
 * (e2e/brief-reader.test.ts), and for the run states' screenshots, which no
 * store serves without a real run. `?brief=` picks the brief: `four` (the
 * default, with Refresh idle), `one`, `failed` (four under the banner of a
 * run that did not finish), `running` (four while a new one is written),
 * `empty` (no brief yet while the first one is written), or
 * `newer` (four, then a newer brief saved after the tab showed them, which
 * the tab cues). `action` is the paged reader alone with a page action whose
 * label wraps. `?t3=` gives the first and third pieces actions, the first
 * with a 1,200-character prompt, for the action drawer
 * (e2e/piece-action.test.ts), and seeds T3's reads: `connected` (one
 * system), or `none` (T3 not set up on the host). `?statement=` replaces
 * the first piece's action statement (a long one, or one holding a long
 * identifier).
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

const params = new URLSearchParams(globalThis.location.search);
const which = params.get('brief') ?? 'four';
const t3 = params.get('t3');
/** `?unread` seeds the brief unread, so the tab marks it once a piece is in view. */
const unread = params.has('unread');
/**
 * `?header` puts a stand-in for the project page's header and tabs (about 270
 * tall, as on a phone) above the tab, so on a short view the reader starts below
 * the fold, as it does on the real page in landscape.
 */
const header = params.has('header');

/** An action prompt near the writer's 1,200-character limit (1,189). */
const LONG_PROMPT = [
  'Triage MMR-s2: the store export ran out of memory on the live board, so the documented backup cannot be taken.',
  'First confirm what backup of the live store exists today and say so plainly, with the date of the newest one and where it is kept.',
  'Then plan an export that writes records as it reads them instead of holding the whole document in memory, and say how long it takes on a board of this size.',
  'Check the import side as well: a streamed export is only useful if the import reads it the same way, so name any change it needs.',
  'Do not change the production host or its memory limit, and do not run the export against the live store until the plan is agreed.',
  'Record what you find on MMR-1 as a note, file anything that needs its own task as a seed, and stop for my answer before any code.',
  'If the cause turns out to be something other than the size of the document, such as one record that cannot be serialised, say that first and stop, because the plan above would not help.',
  'When the plan is agreed, build it behind the existing export command so the backup keeps its name, and add a test that exports a board larger than the memory limit allows.',
  'Keep the plan to one page, with its risks.',
].join(' ');

/** The first and third pieces' actions, with `?t3=`. */
const ACTIONS: Partial<BriefPiece>[] =
  t3 === null
    ? []
    : [
        {
          action_prompt: LONG_PROMPT,
          action_statement: params.get('statement') ?? 'Fix the board export',
        },
        {},
        {
          action_prompt: 'Plan the iPhone test pass the device check needs.',
          action_statement: 'Prepare an iPhone test pass',
        },
      ];

const FOUR: BriefPiece[] = [
  piece(1, { theme: 'urgent', ...ACTIONS[0] }),
  piece(2, { related_records: ['MMR-4', 'EMB-1'] }),
  piece(3, { theme: 'opportunity', ...ACTIONS[2] }),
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

const BRIEF: EngineBrief = {
  id: 'MMR-b2',
  model: 'Claude Fable 5.2',
  page_read_at: new Date(Date.now() - 2 * 60 * 60_000),
  pieces: which === 'one' ? [piece(1, ACTIONS[0])] : FOUR,
  project_key: 'MMR',
  read_at: unread ? null : new Date(),
  saved_at: new Date(Date.now() - 115 * 60_000),
  seq: 2,
};

/** The project's latest brief run: a good one, one that stopped at its time limit, or one writing. */
function briefRun(): BriefRunCard {
  const startedAt = new Date(Date.now() - 50 * 60_000);
  const ended = { endedAt: new Date(Date.now() - 30 * 60_000), stale: false, startedAt } as const;
  const latest = {
    failed: {
      ...ended,
      id: 'run-b',
      outcome:
        'failed: the run did not finish within its time limit (20 minutes) and was stopped; no brief was saved',
      state: 'failed',
      trigger: 'schedule',
    },
    running: {
      endedAt: null,
      id: 'run-c',
      outcome: null,
      stale: false,
      startedAt: new Date(Date.now() - 2 * 60_000),
      state: 'running',
      trigger: 'console',
    },
  } as const;
  // `empty` has no brief yet while its first one is written.
  const shown = which === 'empty' ? 'running' : which;
  return {
    budget: {
      dailyTokens: 20_000_000,
      remainingTokens: 16_000_000,
      resetsAt: new Date(Date.now() + 12 * 3_600_000),
      runTokens: 4_000_000,
      timezone: 'UTC',
      usedTokens: 4_000_000,
    },
    latest: shown === 'failed' || shown === 'running' ? latest[shown] : null,
    otherRun: null,
    state: 'ready',
  };
}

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
  client.setQueryData(latestBriefQuery('MMR').queryKey, which === 'empty' ? null : BRIEF);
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
  if (t3 !== null) {
    client.setQueryData(t3OriginQuery.queryKey, {
      origin: t3 === 'none' ? null : 'https://t3.example',
    });
    client.setQueryData(
      t3CatalogQuery('MMR').queryKey,
      connectedCatalog([reachableSystem({ label: 'asgard' })]),
    );
  }
  client.setQueryData(briefRunQuery('MMR').queryKey, briefRun());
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
          <ActionButton size="form" variant="action" className="h-auto min-h-11 py-2.5 text-center">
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
      {header && (
        <div data-testid="header-stand-in" className="h-[270px]">
          <h2>Mimir</h2>
        </div>
      )}
      <BriefTab project={PROJECT} offline={false} />
    </RecordColumn>
  );
}

/** Where a preview's Open lands: a stand-in for the record's page that names it. */
function RecordPage() {
  const { key, seq } = useParams({ strict: false });
  return <main id="main">{`Record ${key ?? ''}-${seq ?? ''}`}</main>;
}

const client = seededClient();
/** The ids of the read marks the tab sent, in order, for e2e/brief-reader.test.ts. */
const marks: string[] = [];
Object.assign(globalThis, { briefMarks: marks });
// The harness has no host, so each mark fails; the test reads the ids the tab sent.
const sent = new Set<number>();
client.getMutationCache().subscribe((event) => {
  if (event.type !== 'updated' || event.action.type !== 'pending') {
    return;
  }
  const { variables } = event.action;
  if (typeof variables === 'string' && !sent.has(event.mutation.mutationId)) {
    sent.add(event.mutation.mutationId);
    marks.push(variables);
  }
});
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
