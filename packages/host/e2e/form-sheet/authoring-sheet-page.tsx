import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';

import { tasksQuery } from '../../src/api/browse-queries';
import { projectsQuery, treeQuery } from '../../src/api/shell-queries';
import { AuthoringSheet } from '../../src/components/authoring-sheet';
import { engineProject, engineTree } from '../../src/test/engine-fixtures';

/** A project with one initiative and its phase, so a new task has a legal home. */
const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'ready', title: 'Backends', type: 'initiative' }, [
    engineTree({ id: 'MMR-2', parent: 'MMR-1', status: 'ready', title: 'SQLite', type: 'phase' }),
  ]),
  engineTree({ id: 'MMR-3', status: 'ready', title: 'Console', type: 'initiative' }),
]);

/** The open tasks Depends on finds for "sql" (e2e/authoring-sheet-controls.test.ts). */
const SQL_TASKS = [
  { id: 'MMR-40', status: 'ready', title: 'SQLite store adapter' },
  { id: 'MMR-41', status: 'in_progress', title: 'SQL migrations run on start' },
  { id: 'MMR-42', status: 'ready', title: 'Port the SQL schema checks' },
] as const;

/** A cache that holds the sheet's reads and never asks the host for them again. */
function seededClient(): QueryClient {
  // `?hold` keeps each write in flight for 3 s, so a test can act while the sheet commits.
  const hold = new URLSearchParams(globalThis.location.search).has('hold');
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    mutationCache: hold
      ? new MutationCache({
          onMutate: () =>
            // oxlint-disable-next-line promise/avoid-new -- a timed hold has no promise form
            new Promise<void>((resolve) => {
              setTimeout(resolve, 3000);
            }),
        })
      : undefined,
  });
  client.setQueryData(projectsQuery.queryKey, [
    engineProject({ id: 'MMR', title: 'Mimir' }),
    engineProject({ id: 'WEB', title: 'Website' }),
  ]);
  client.setQueryData(treeQuery('MMR').queryKey, TREE);
  client.setQueryData(tasksQuery({ q: 'sql' }).queryKey, [...SQL_TASKS]);
  return client;
}

const client = seededClient();

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/'] }),
  routeTree: createRootRoute({
    component: () => (
      <AuthoringSheet
        open
        onOpenChange={() => undefined}
        projectKey="MMR"
        // `?promote` opens Promote seed instead (e2e/authoring-sheet-controls.test.ts).
        promote={
          new URLSearchParams(globalThis.location.search).has('promote')
            ? { kind: 'idea', seedId: 'MMR-s1' }
            : undefined
        }
      />
    ),
  }),
});

/**
 * The New task sheet, open over seeded reads under a memory router, for the
 * `fit` Segmented checks on its Size and Priority (e2e/fit-segments.test.ts)
 * and its Form sheet controls (e2e/authoring-sheet-controls.test.ts).
 */
export function AuthoringSheetPage() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
