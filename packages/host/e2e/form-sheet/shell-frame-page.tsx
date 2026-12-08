import { QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';

import { annotationsQuery, nodeQuery } from '../../src/api/node-queries';
import { reviewQuery } from '../../src/api/view-queries';
import { FocusQueue } from '../../src/components/focus-queue';
import { OfflineBanner } from '../../src/components/offline-banner';
import { ListGroup, ListPage } from '../../src/components/patterns/list-page';
import { NoticeBanner } from '../../src/components/patterns/notice-banner';
import {
  Walkthrough,
  WalkthroughBody,
  WalkthroughHeading,
} from '../../src/components/patterns/walkthrough';
import { ScopedWork } from '../../src/components/scoped-work';
import { RecordColumn } from '../../src/components/work-page';
import { NeedsYouPage } from '../../src/routes/needs-you';
import { Shell } from '../../src/routes/shell';
import { engineTask } from '../../src/test/node-fixtures';
import {
  engineReview,
  engineWork,
  frontierRow,
  needsYouRow,
  nowRow,
  stripRow,
} from '../../src/test/views-fixtures';
import { seededClient } from './touch-targets-page';

const params = new URLSearchParams(globalThis.location.search);

const client = seededClient();

const MMR = { key: 'MMR', name: 'Mimir' };

/** The focus queue's two members: a blocked task with a long description, then a question. */
const FIRST = needsYouRow(
  { holdReason: 'Waiting on the vendor’s answer.', id: 'MMR-52', status: 'blocked' },
  'blocked',
);
const SECOND = needsYouRow(
  { id: 'MMR-53', status: 'ready', title: 'Name the export’s columns' },
  'needs_answers',
  {
    question: 'Which names: the ledger’s or the bank’s?',
  },
);

if (params.get('page') === 'focus') {
  client.setQueryData(
    reviewQuery().queryKey,
    engineReview({
      needsYou: [{ project: MMR, rows: [FIRST, SECOND] }],
      projects: [stripRow(MMR, { needsYou: 2 })],
      queue: [FIRST, SECOND].map((row) => ({ id: row.task.id, kind: row.kind })),
    }),
  );
  client.setQueryData(
    nodeQuery('MMR-52').queryKey,
    engineTask({
      description: Array.from(
        { length: 14 },
        (_, index) =>
          `Paragraph ${String(index + 1)} of the description says what the import reads and where the totals land.`,
      ).join('\n\n'),
      id: 'MMR-52',
      status: 'blocked',
    }),
  );
  client.setQueryData(annotationsQuery('MMR-52').queryKey, { items: [] });
}

const root = createRootRoute({ component: Shell });

/** A project page's text, from the page's own gutter to its far edge; `&notice` leads it with a Notice banner and its action. */
function ProjectPage() {
  if (params.get('page') === 'work') {
    return <WorkTab />;
  }
  return (
    <main id="main" className="p-5 max-md:px-3.5">
      {params.has('notice') && (
        <NoticeBanner action={{ label: 'Refresh now', onClick: () => undefined }}>
          An update is ready.
        </NoticeBanner>
      )}
      <h1 className="text-page">Mimir</h1>
      <p className="text-body">
        The page runs the width of the shell's column, so its text meets the column's edges on both
        sides.
      </p>
    </main>
  );
}

const ROWS = ['Draft the import', 'Wire the export', 'Check the totals', 'Name the columns'];

const IDS = Array.from({ length: 10 }, (_, index) => index + 1);

/** A Work tab long enough to scroll: Now and Up next, whose rows carry screen-reader-only words. */
const WORK = engineWork({
  frontier: {
    nextToUnlock: [],
    runnable: IDS.map((n) =>
      frontierRow({
        id: `MMR-${String(20 + n)}`,
        status: 'ready',
        title: `Ready task ${String(n)}`,
      }),
    ),
    toGroom: [],
    waitingOnOthers: [],
  },
  now: IDS.map((n) =>
    nowRow({ id: `MMR-${String(40 + n)}`, title: `Task in flight ${String(n)}` }),
  ),
});

/** A project's Work tab in its record column, as `/p/KEY` draws it, closing with a hidden line. */
function WorkTab() {
  return (
    <RecordColumn offline={false}>
      <h1 className="text-page">Mimir</h1>
      <ScopedWork
        work={WORK}
        projectKey="MMR"
        zone="America/New_York"
        offline={false}
        reads={{
          agentRun: null,
          findings: 0,
          review: undefined,
          reviewFailed: false,
          tree: undefined,
        }}
      />
      <p className="sr-only">The end of the Work tab.</p>
    </RecordColumn>
  );
}

/** Home's focus queue, as `/?mode=focus` draws it. */
function FocusPage() {
  return (
    <>
      <OfflineBanner offline={false} lastSync={null} />
      <FocusQueue offline={false} />
    </>
  );
}

/**
 * An offline list page: the Offline banner over a record column whose list
 * groups' heading bands pin to the top of the scroller, as Tasks' do. With
 * `&walkthrough`, a Walkthrough opened from the page, its own Offline banner
 * at its top, renders in place inside the routed page, as Delivery's does.
 */
function ListPageOffline() {
  return (
    <>
      <OfflineBanner offline lastSync={null} />
      {params.has('walkthrough') && (
        <Walkthrough
          title="Deliver the console"
          progress="1 of 2"
          closeLabel="Close the walkthrough"
          onClose={() => undefined}
          screen="0"
          banner={<OfflineBanner offline lastSync={null} />}
        >
          <WalkthroughBody>
            <WalkthroughHeading>Keep the rail beside the steps?</WalkthroughHeading>
          </WalkthroughBody>
        </Walkthrough>
      )}
      <RecordColumn offline>
        <ListPage label="Tasks" count="8 tasks in flight">
          {['In progress', 'Ready'].map((group) => (
            <ListGroup key={group} title={group} count={ROWS.length}>
              {ROWS.map((row) => (
                <p key={row} className="m-0 py-3 text-body">
                  {row}
                </p>
              ))}
            </ListGroup>
          ))}
        </ListPage>
      </RecordColumn>
    </>
  );
}

/**
 * `?page=list` opens the offline list page, `?page=needs-you` the Needs you
 * page, `?page=focus` the focus queue, and `?page=work` a project's Work tab;
 * otherwise the project page.
 */
const PATHS: Record<string, string> = {
  focus: '/',
  list: '/p/MMR/tasks',
  'needs-you': '/needs-you',
};
const start = PATHS[params.get('page') ?? ''] ?? '/p/MMR';

const router = createRouter({
  history: createMemoryHistory({ initialEntries: [start] }),
  routeTree: root.addChildren([
    createRoute({ component: ProjectPage, getParentRoute: () => root, path: '/p/$key' }),
    createRoute({ component: ListPageOffline, getParentRoute: () => root, path: '/p/$key/tasks' }),
    createRoute({ component: NeedsYouPage, getParentRoute: () => root, path: '/needs-you' }),
    createRoute({ component: FocusPage, getParentRoute: () => root, path: '/' }),
  ]),
});

/**
 * The console's real shell (the top bar, the project drawer below `lg`, the
 * routed column, and the version footer) framing a project page, with
 * `&page=list` an offline list page, or with `&page=needs-you` the Needs you
 * page and its Work through bar, over seeded reads, for the safe-area
 * checks (e2e/safe-area-insets.test.ts); with `&page=focus` the focus queue
 * and with `&page=work` a Work tab, for where a page scrolls
 * (e2e/page-scroll.test.ts); with `&notice` a Notice banner leads the project
 * page (e2e/touch-targets.test.ts).
 */
export function ShellFramePage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
