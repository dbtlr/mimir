import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { ScopedWork } from '../../src/components/scoped-work';
import { engineWork, frontierRow, nowRow, shippedRow } from '../../src/test/views-fixtures';

/** Four of each, so a card grid's first row reaches its right edge at every width. */
const IDS = [1, 2, 3, 4] as const;

const HOUR = 60 * 60_000;

const WORK = engineWork({
  frontier: {
    nextToUnlock: [],
    runnable: IDS.map((n) =>
      frontierRow({
        id: `MMR-${String(20 + n)}`,
        lifecycle: 'todo',
        status: 'ready',
        title: `Ready task ${String(n)}`,
      }),
    ),
    toGroom: [],
    waitingOnOthers: [],
  },
  now: IDS.map((n) =>
    nowRow({ id: `MMR-${String(10 + n)}`, title: `Task in flight ${String(n)}` }),
  ),
  // Finished in the last few hours, so inside the week's window whenever the check runs.
  shipped: IDS.map((n) =>
    shippedRow(
      { id: `MMR-${String(30 + n)}`, title: `Shipped task ${String(n)}` },
      new Date(Date.now() - n * HOUR),
    ),
  ),
});

function Page() {
  return (
    <main className="mx-auto max-w-[900px] px-3.5 py-4 md:px-5">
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
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({ component: Page }),
});

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

/**
 * A project's Work tab (`ScopedWork`) with every section door showing (Now,
 * Up next, Shipped this week), each with its See all, for where See all's
 * text sits against the section's right edge (e2e/section-see-all.test.ts).
 */
export function SectionDoorsPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
