import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
  useRouterState,
} from '@tanstack/react-router';

import {
  briefChangesQuery,
  briefInboxQuery,
  briefQuery,
  briefRecordsQuery,
  latestBriefQuery,
} from '../../src/api/brief-queries';
import { projectsQuery } from '../../src/api/shell-queries';
import { reviewQuery } from '../../src/api/view-queries';
import { JumpPaletteProvider } from '../../src/components/jump-palette';
import { PreviewOpenProvider } from '../../src/components/patterns/feed/preview-open';
import { BriefTab } from '../../src/components/project-brief';
import { ProjectDrawer, ProjectSidebar } from '../../src/components/project-sidebar';
import { SeedCaptureProvider } from '../../src/components/seed-capture';
import { RecordColumn } from '../../src/components/work-page';
import { useMediaQuery } from '../../src/lib/use-media-query';
import { InboxPage } from '../../src/routes/inbox';
import { DESKTOP, ShellColumns } from '../../src/routes/shell';
import { inboxBrief } from '../../src/test/brief-fixtures';
import { engineProject } from '../../src/test/engine-fixtures';
import { engineReview } from '../../src/test/views-fixtures';

/** Written a few minutes apart this morning, newest first, as the Engine returns them. */
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);

/** Three unread briefs; one project's name is long enough to wrap on a phone. */
const UNREAD = [
  inboxBrief('NORN-b7', { pieces: 3, savedAt: at(20) }),
  inboxBrief('LM-b12', { pieces: 4, savedAt: at(22) }),
  inboxBrief('MMR-b31', { pieces: 4, savedAt: at(25) }),
];

const PROJECTS = [
  engineProject({ id: 'NORN', title: 'Norn' }),
  engineProject({
    id: 'LM',
    title: 'Loom, the command line for changelog fragments and release notes',
  }),
  engineProject({ id: 'MMR', title: 'Mimir' }),
];

/** `&empty`: an inbox with nothing unread. */
const empty = new URLSearchParams(globalThis.location.search).has('empty');

/**
 * A cache that holds the inbox, the project names, the review, and each
 * listed brief's own reads (each its project's latest and first, so it has no
 * strip), and never asks the host for them again.
 */
function seededClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(briefInboxQuery.queryKey, empty ? [] : UNREAD);
  client.setQueryData(projectsQuery.queryKey, PROJECTS);
  client.setQueryData(reviewQuery().queryKey, engineReview());
  for (const brief of UNREAD) {
    client.setQueryData(briefQuery(brief.id).queryKey, brief);
    client.setQueryData(latestBriefQuery(brief.project_key).queryKey, brief);
    client.setQueryData(briefRecordsQuery(brief.id).queryKey, []);
    client.setQueryData(briefChangesQuery(brief).queryKey, null);
  }
  return client;
}

const client = seededClient();

/** The shell's frame: the drawer's top bar below `lg`, the sidebar beside the page from `lg` up. */
function Frame() {
  const desktop = useMediaQuery(DESKTOP);
  const context = { kind: 'all' } as const;
  return (
    <SeedCaptureProvider>
      <JumpPaletteProvider>
        <PreviewOpenProvider>
          <div className="flex h-dvh flex-col overflow-hidden">
            <header className="z-20 flex items-center gap-2 border-b border-line bg-well-950 px-2 pt-2 pb-2">
              {!desktop && <ProjectDrawer context={context} />}
            </header>
            <ShellColumns sidebar={desktop ? <ProjectSidebar context={context} /> : undefined}>
              <Outlet />
            </ShellColumns>
          </div>
        </PreviewOpenProvider>
      </JumpPaletteProvider>
    </SeedCaptureProvider>
  );
}

/**
 * Where a brief's row leads, the brief's own page: the Brief tab's reader for
 * the brief the path names, under a line that names the address for the
 * check to read.
 */
function BriefStandIn() {
  const href = useRouterState({ select: (s) => s.location.href });
  const { key = '', seq = '' } = useParams({ strict: false });
  const project = PROJECTS.find((candidate) => candidate.id === key);
  return (
    <RecordColumn offline={false}>
      <p data-testid="brief-path">{href}</p>
      {project !== undefined && (
        <BriefTab project={project} briefId={`${key}-b${seq}`} offline={false} />
      )}
    </RecordColumn>
  );
}

const root = createRootRoute({ component: Frame });

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ['/'] }),
  routeTree: root.addChildren([
    createRoute({ component: () => <main />, getParentRoute: () => root, path: '/' }),
    createRoute({ component: InboxPage, getParentRoute: () => root, path: '/inbox' }),
    createRoute({
      component: BriefStandIn,
      getParentRoute: () => root,
      path: '/p/$key/b{$seq}',
    }),
  ]),
});

/**
 * The inbox and its sidebar door over seeded reads, in the shell's frame,
 * under a memory router that starts on Home (e2e/inbox-page.test.ts).
 */
export function InboxPageHarness() {
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
