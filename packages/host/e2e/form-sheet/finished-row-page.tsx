import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { FinishedRow } from '../../src/components/patterns/feed/day-fold';

/** One unbroken token far wider than a phone's column, as a pasted URL or hash is. */
const LONG_REASON = `superseded-by-${'x'.repeat(160)}`;

function FinishedRowsRoot() {
  return (
    <main className="mx-auto max-w-[900px] px-3.5 py-4 md:px-5">
      <div data-row="abandoned">
        <FinishedRow
          to={{ to: '/' }}
          status="abandoned"
          title="Dead end with a long reason"
          time="15:00"
          reason={LONG_REASON}
        />
      </div>
      <div data-row="done">
        <FinishedRow to={{ to: '/' }} status="done" title="Shipped cleanly" time="14:00" />
      </div>
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({ component: FinishedRowsRoot }),
});

/**
 * An abandoned finished row whose reason is one long unbroken token, beside a
 * done row, under a bare memory router since a row is a router link
 * (e2e/finished-row-wrap.test.ts).
 */
export function FinishedRowPage() {
  return <RouterProvider router={router} />;
}
