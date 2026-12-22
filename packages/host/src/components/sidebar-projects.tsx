import type { EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';

import { usePendingPins } from '../api/shell-mutations';
import { projectsQuery } from '../api/shell-queries';
import { cn } from '../lib/cn';
import { homeShortlist, overlayPins } from '../lib/project-switcher';
import { INBOX_PATH, NEEDS_YOU_PATH } from '../lib/record-url';
import { useNeedsYouCounts } from './needs-you-counts';
import { FEED_LINK_TEXT } from './patterns/feed/link';
import { CHILD_INDENT, ContainerRowLink } from './sidebar-containers';
import { ROW_CURRENT, SIDEBAR_ROW } from './sidebar-selection';
import { Skeleton } from './ui/skeleton';

/*
 * Home's level of the sidebar: Home is the
 * root, and its children are the active
 * projects, the ones that need the operator first, then pinned, then the most
 * recently active, six in all. See all leads to the Projects list (MMR-790).
 * Finding any other project by name is the switcher's job, above.
 */

const NO_COUNTS: ReadonlyMap<string, number> = new Map();

/** A project's row: the container row, with the switcher row's dot, key, and name, and its needs-you cards as the tally. */
function ProjectLink({
  project,
  needsYou,
  onNavigate,
}: {
  project: EngineNode;
  needsYou: number;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <ContainerRowLink
      target={{ params: { key: project.id }, to: '/p/$key' }}
      mark={undefined}
      status={project.status}
      projectKey={project.id}
      title={project.title}
      tally={needsYou > 0 ? needsYou.toLocaleString('en-US') : undefined}
      tallyName={`${needsYou.toLocaleString('en-US')} ${needsYou === 1 ? 'needs' : 'need'} you`}
      indent
      onNavigate={onNavigate}
    />
  );
}

/**
 * The list's last row: "See all 11 projects", in the See all treatment, a
 * link to `/projects` that is the page while there. Its words start where the
 * rows' keys do, past the status dot's 8.
 */
function SeeAllProjects({
  count,
  onNavigate,
}: {
  count: number;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <Link
      to="/projects"
      onClick={onNavigate}
      className={cn(SIDEBAR_ROW, CHILD_INDENT, FEED_LINK_TEXT, 'font-medium', ROW_CURRENT)}
    >
      <span aria-hidden="true" className="w-2 shrink-0" />
      See all {count.toLocaleString('en-US')} {count === 1 ? 'project' : 'projects'}
    </Link>
  );
}

/** Home's row is the page on `/`; it holds every page outside a project but those with a row of their own above it. */
function homeMark(pathname: string): 'page' | 'holds' | undefined {
  if (pathname === '/') {
    return 'page';
  }
  return pathname === INBOX_PATH || pathname === NEEDS_YOU_PATH ? undefined : 'holds';
}

/**
 * Home's container list: the Home row, washed on `/` and ringed on every other
 * page outside a project but the inbox and Needs you, whose own rows are the page, then the projects. `onNavigate` fires when a pick
 * moves the page, so the drawer can close behind it.
 */
export function HomeContainers({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const projects = useQuery(projectsQuery);
  const pendingPins = usePendingPins();
  const needsYou = useNeedsYouCounts()?.byProject ?? NO_COUNTS;
  const listed = projects.data;
  const loaded = () => {
    if (listed === undefined) {
      return projects.isError ? (
        <p className="px-2 py-1.5 text-xs text-ink-dim">Couldn’t load the projects.</p>
      ) : (
        <Skeleton aria-busy="true" className="mx-2 my-1 ml-6 h-24" />
      );
    }
    // A pin in flight shows as already made; the server's list catches up on settle.
    const rows = homeShortlist(overlayPins(listed, pendingPins), needsYou);
    return (
      <>
        {rows.map((p) => (
          <ProjectLink
            key={p.id}
            project={p}
            needsYou={needsYou.get(p.id) ?? 0}
            onNavigate={onNavigate}
          />
        ))}
        <SeeAllProjects count={listed.length} onNavigate={onNavigate} />
      </>
    );
  };
  return (
    <>
      <ContainerRowLink
        target={{ to: '/' }}
        mark={homeMark(pathname)}
        title="Home"
        onNavigate={onNavigate}
      />
      {loaded()}
    </>
  );
}
