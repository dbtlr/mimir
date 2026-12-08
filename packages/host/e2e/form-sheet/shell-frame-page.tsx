import { QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';

import { OfflineBanner } from '../../src/components/offline-banner';
import { ListGroup, ListPage } from '../../src/components/patterns/list-page';
import {
  Walkthrough,
  WalkthroughBody,
  WalkthroughHeading,
} from '../../src/components/patterns/walkthrough';
import { RecordColumn } from '../../src/components/work-page';
import { NeedsYouPage } from '../../src/routes/needs-you';
import { Shell } from '../../src/routes/shell';
import { seededClient } from './touch-targets-page';

const client = seededClient();

const root = createRootRoute({ component: Shell });

/** A project page's text, from the page's own gutter to its far edge. */
function ProjectPage() {
  return (
    <main id="main" className="p-5 max-md:px-3.5">
      <h1 className="text-page">Mimir</h1>
      <p className="text-body">
        The page runs the width of the shell's column, so its text meets the column's edges on both
        sides.
      </p>
    </main>
  );
}

const ROWS = ['Draft the import', 'Wire the export', 'Check the totals', 'Name the columns'];

const params = new URLSearchParams(globalThis.location.search);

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

/** `?page=list` opens the offline list page, `?page=needs-you` the Needs you page; otherwise the project page. */
const PATHS: Record<string, string> = { list: '/p/MMR/tasks', 'needs-you': '/needs-you' };
const start = PATHS[params.get('page') ?? ''] ?? '/p/MMR';

const router = createRouter({
  history: createMemoryHistory({ initialEntries: [start] }),
  routeTree: root.addChildren([
    createRoute({ component: ProjectPage, getParentRoute: () => root, path: '/p/$key' }),
    createRoute({ component: ListPageOffline, getParentRoute: () => root, path: '/p/$key/tasks' }),
    createRoute({ component: NeedsYouPage, getParentRoute: () => root, path: '/needs-you' }),
  ]),
});

/**
 * The console's real shell (the top bar, the project drawer below `lg`, the
 * routed column, and the version footer) framing a project page, with
 * `&page=list` an offline list page, or with `&page=needs-you` the Needs you
 * page and its Work through bar, over seeded reads, for the safe-area
 * checks (e2e/safe-area-insets.test.ts).
 */
export function ShellFramePage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
