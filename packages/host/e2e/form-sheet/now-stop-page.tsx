import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { useEffect, useState } from 'react';

import { ScopedWork } from '../../src/components/scoped-work';
import type { AgentRun } from '../../src/lib/agent-card';
import { agentRun } from '../../src/test/agent-fixtures';
import { engineWork, frontierRow, nowRow } from '../../src/test/views-fixtures';

const params = new URLSearchParams(globalThis.location.search);

/**
 * `?cards=N`: Now holds N newer tasks before the run's task (MMR-640), so the
 * run's card shows only while the cap (four on a phone, six from 768) reaches
 * it. `&nocard`: the run's task is not in Now, so the run has its own row.
 * `&keepbusy`: one task can start, so Up next keeps the page from going quiet
 * when Now leaves.
 */
const newer = Number(params.get('cards') ?? '0');
const noCard = params.has('nocard');
const keepBusy = params.has('keepbusy');

const FRONTIER = {
  nextToUnlock: [],
  runnable: keepBusy
    ? [frontierRow({ id: 'MMR-700', lifecycle: 'todo', status: 'ready', title: 'Ready to start' })]
    : [],
  toGroom: [],
  waitingOnOthers: [],
};

/**
 * The event a check dispatches on `window`, its `detail` `stopping` or
 * `ended`, to turn the run to stopping or end it, as a poll would read it.
 */
const RUN_EVENT = 'now-stop-run';

const START = Date.parse('2026-06-01T10:00:00.000Z');

const ROWS = [
  ...Array.from({ length: newer }, (_, i) =>
    nowRow(
      { id: `MMR-${String(11 + i)}`, title: `Newer task ${String(i + 1)}` },
      { startedAt: new Date(START - (i + 1) * 60_000) },
    ),
  ),
  ...(noCard
    ? []
    : [
        nowRow(
          { id: 'MMR-640', status: 'queued', title: 'Show each clone’s last sync' },
          { startedAt: new Date(START - 60 * 60_000) },
        ),
      ]),
];

const RUN: AgentRun = {
  ...agentRun({ cancellable: true }),
  taskTitle: 'Show each clone’s last sync',
};

/** A scoped Work tab over fixed rows, its run replaced by `now-stop-run` events. */
function Page() {
  const [run, setRun] = useState<AgentRun | null>(RUN);
  useEffect(() => {
    const change = (event: Event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined;
      setRun((current) =>
        detail === 'ended' || current === null
          ? null
          : { ...current, cancellable: false, stopping: true },
      );
    };
    globalThis.addEventListener(RUN_EVENT, change);
    return () => {
      globalThis.removeEventListener(RUN_EVENT, change);
    };
  }, []);
  return (
    <main className="mx-auto max-w-[900px] px-3.5 py-4 md:px-5">
      <ScopedWork
        work={engineWork({ frontier: FRONTIER, now: ROWS })}
        projectKey="MMR"
        zone="America/New_York"
        offline={false}
        reads={{
          agentRun: run,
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
 * A project's Work tab (`ScopedWork`) with a cancellable agent run, for where
 * focus lands when its Stop leaves or moves (e2e/now-stop-focus.test.ts).
 */
export function NowStopPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
