import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { RecordHeader } from '../../src/components/patterns/record-header';
import type { TrailStep } from '../../src/components/patterns/record-header';

const step = (key: string, label: string): TrailStep => ({
  key,
  label,
  to: { params: { key }, to: '/p/$key' },
});

const SHORT_PROJECT = step('MMR', 'Mimir');
const LONG_PROJECT = step('OPS', 'Operations platform migration and observability overhaul');
const PARENT = step('MMR-717', 'Console readability');
const LONG_PARENT = step(
  'MMR-718',
  'Console readability for every record page, list, deck, and sheet on a phone',
);

/** Each case's trail, keyed by the `data-case` its header sits in. */
const CASES: Record<string, readonly TrailStep[]> = {
  'long-both': [LONG_PROJECT, LONG_PARENT],
  'long-parent': [SHORT_PROJECT, LONG_PARENT],
  'long-project': [LONG_PROJECT, PARENT],
  'many-middles': [
    SHORT_PROJECT,
    step('MMR-300', 'Console foundations'),
    step('MMR-356', 'Console usability'),
    step('MMR-400', 'Record pages and their headers'),
    PARENT,
  ],
  middles: [SHORT_PROJECT, step('MMR-356', 'Console usability'), PARENT],
  short: [SHORT_PROJECT, PARENT],
};

function RecordTrailRoot() {
  return (
    <main className="mx-auto max-w-[900px] px-3.5 py-4 md:px-5">
      {Object.entries(CASES).map(([name, trail]) => (
        <div key={name} data-case={name} className="mb-8">
          <RecordHeader
            trail={trail}
            title="Record pages share one header"
            status={<span>Ready</span>}
            type="Task"
            recordId="MMR-726"
          />
        </div>
      ))}
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({ component: RecordTrailRoot }),
});

/**
 * Record headers whose trails pair a short or long project with a short or
 * long parent, one with a step between them, and one whose
 * steps wrap onto more lines once "…" opens them, under a bare memory router
 * since each step is a router link (e2e/record-trail.test.ts).
 */
export function RecordTrailPage() {
  return <RouterProvider router={router} />;
}
