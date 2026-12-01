import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { projectsQuery, treeQuery } from '../../src/api/shell-queries';
import { AuthoringSheet } from '../../src/components/authoring-sheet';
import { engineProject, engineTree } from '../../src/test/engine-fixtures';

/** A project with one initiative and its phase, so a new task has a legal home. */
const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'ready', title: 'Backends', type: 'initiative' }, [
    engineTree({ id: 'MMR-2', parent: 'MMR-1', status: 'ready', title: 'SQLite', type: 'phase' }),
  ]),
]);

/** A cache that holds the sheet's reads and never asks the host for them again. */
function seededClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(projectsQuery.queryKey, [engineProject({ id: 'MMR', title: 'Mimir' })]);
  client.setQueryData(treeQuery('MMR').queryKey, TREE);
  return client;
}

const client = seededClient();

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/'] }),
  routeTree: createRootRoute({
    component: () => <AuthoringSheet open onOpenChange={() => undefined} projectKey="MMR" />,
  }),
});

/**
 * The New task sheet, open over seeded reads under a memory router, for the
 * `fit` Segmented checks on its Size and Priority (e2e/fit-segments.test.ts).
 */
export function AuthoringSheetPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
