import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { artifactsQuery } from '../../src/api/browse-queries';
import type { ArtifactSummary } from '../../src/api/browse-queries';
import { projectQuery } from '../../src/api/node-queries';
import { archivedProjectsQuery } from '../../src/api/shell-queries';
import { PreviewOpenProvider } from '../../src/components/patterns/feed/preview-open';
import { artifactListFilters } from '../../src/lib/artifact-list';
import { artifactsRoute, createConsoleRouter } from '../../src/router';
import { ShellColumns } from '../../src/routes/shell';
import { engineArtifact } from '../../src/test/browse-fixtures';
import { engineProject } from '../../src/test/engine-fixtures';

/** A custom kind of 64 wide characters, far wider than a phone's row. */
export const LONG_KIND = 'W'.repeat(64);

const FIVE_RECORDS = ['MMR-701', 'MMR-702', 'MMR-703', 'MMR-704', 'MMR-705'];

/**
 * Ten minutes into today at the earliest, so every row (at most ten minutes
 * back) lands in the one open day whenever the harness loads.
 */
const ANCHOR = Math.max(Date.now(), new Date().setHours(0, 10, 0, 0));
const at = (minutesAgo: number) => new Date(ANCHOR - minutesAgo * 60_000);

const ARTIFACTS: ArtifactSummary[] = [
  engineArtifact({
    createdAt: at(1),
    id: 'a1',
    links: FIVE_RECORDS,
    tags: [`kind:${LONG_KIND}`],
    title: 'A long kind on five records',
  }),
  engineArtifact({
    createdAt: at(2),
    id: 'a2',
    tags: [`kind:${LONG_KIND}`],
    title: 'A long kind on no record',
  }),
  engineArtifact({
    createdAt: at(3),
    id: 'a3',
    links: FIVE_RECORDS,
    tags: ['spec'],
    title: 'A short kind on five records',
  }),
];

const PROJECT = engineProject({ id: 'MMR', title: 'Mimir' });

/** A cache holding the reads `/p/MMR/artifacts` makes, which never asks the host again. */
function seededClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(projectQuery('MMR').queryKey, PROJECT);
  client.setQueryData(archivedProjectsQuery.queryKey, []);
  client.setQueryData(artifactsQuery(artifactListFilters({}, 'MMR')).queryKey, {
    items: ARTIFACTS,
    returned: ARTIFACTS.length,
    startsAt: 0,
    total: ARTIFACTS.length,
  });
  return client;
}

const client = seededClient();

// The page's route hooks read the console router's route ids; the harness
// then mounts the Artifacts route under its own root.
createConsoleRouter();

const root = createRootRoute({
  component: () => (
    <PreviewOpenProvider>
      <div className="flex h-dvh flex-col overflow-hidden">
        <ShellColumns sidebar={undefined}>
          <Outlet />
        </ShellColumns>
      </div>
    </PreviewOpenProvider>
  ),
});

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/p/MMR/artifacts'] }),
  routeTree: root.addChildren([artifactsRoute]),
});

/**
 * The Artifacts list over a seeded read whose rows carry a 64-character kind,
 * with and without records, beside a short kind, in the shell's frame
 * (e2e/artifact-kind-overflow.test.ts).
 */
export function ArtifactsPageHarness() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
