import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useLinkProps, useRouterState } from '@tanstack/react-router';
import { useId, useState } from 'react';
import type { ComponentType } from 'react';

import { latestBriefQuery } from '../api/brief-queries';
import { isNotFound } from '../api/errors';
import { guidanceRulesQuery } from '../api/guidance-queries';
import { nodeQuery, projectQuery } from '../api/node-queries';
import { cn } from '../lib/cn';
import { useHolderOf } from '../lib/held-page';
import { projectLocationOf, projectOutlineOf, projectViewTarget } from '../lib/project-navigation';
import type { OutlineRow, ProjectLocation, ProjectView } from '../lib/project-navigation';
import { projectPlaceOf } from '../lib/project-sidebar';
import { nodeLink } from '../lib/record-url';
import { briefUnread, projectViews } from './project-frame';
import type { ProjectViewEntry } from './project-frame';
import { ContainerRowLink, useProjectStructure } from './sidebar-containers';
import { ROW_SELECTED, SIDEBAR_ROW } from './sidebar-selection';
import {
  ArtifactsIcon,
  BriefIcon,
  ChevronRightIcon,
  DetailsIcon,
  GuidanceIcon,
  SeedsIcon,
  SettingsIcon,
  TasksIcon,
  WorkIcon,
} from './ui/icons';
import { Skeleton } from './ui/skeleton';

/*
 * Desktop project navigation: beside a project
 * page, under the switcher, the project's views, then an outline of its
 * initiatives and their phases. The route decides the marks: one selected view
 * when the page has one, and in the outline the container that is the page or
 * the one that holds the record it shows. A known archived or unavailable
 * project shows neither, and its page says why. Below 1024 the drawer keeps
 * the container list (`sidebar-containers.tsx`).
 */

const VIEW_ICON: Record<ProjectView, ComponentType<{ className?: string }>> = {
  artifacts: ArtifactsIcon,
  brief: BriefIcon,
  details: DetailsIcon,
  guidance: GuidanceIcon,
  seeds: SeedsIcon,
  tasks: TasksIcon,
  work: WorkIcon,
};

/** A row's 16 glyph, in `ink-dim`, in the accent's foreground while the row is selected. */
const ROW_ICON = 'size-4 text-ink-dim group-aria-[current]:text-accent-foreground md:size-4';

/** The count at a row's right edge, which the row's name says in words. */
const ROW_COUNT = 'ml-auto text-meta font-normal text-ink-dim';

/** What a view's count counts, where the view's own name does not say it. */
const COUNTED: Partial<Record<ProjectView, string>> = { guidance: ' in force', seeds: ' open' };

/**
 * One of the project's views. The route decides its mark, not the router: a
 * view is the page on its own route (`aria-current="page"`), and stays
 * selected on a record it lists (`aria-current="true"`), such as a task
 * under Tasks, without claiming that its list is the page.
 */
function ViewLink({
  projectKey,
  view,
  selected,
}: {
  projectKey: string;
  view: ProjectViewEntry;
  selected: ProjectLocation['view'];
}) {
  const linkProps = useLinkProps(projectViewTarget(projectKey, view.value));
  const Icon = VIEW_ICON[view.value];
  let current: 'page' | 'true' | undefined;
  if (selected?.value === view.value) {
    current = selected.page ? 'page' : 'true';
  }
  const said =
    view.count === undefined ? '' : `, ${String(view.count)}${COUNTED[view.value] ?? ''}`;
  return (
    <a {...linkProps} aria-current={current} className={cn(SIDEBAR_ROW, ROW_SELECTED, 'group')}>
      <Icon className={ROW_ICON} />
      <span className="min-w-0 truncate">{view.label}</span>
      {view.count !== undefined && (
        <span aria-hidden="true" className={ROW_COUNT}>
          {view.count.toLocaleString('en-US')}
        </span>
      )}
      {view.unread === true && (
        <span aria-hidden="true" className="ml-auto flex size-5 items-center justify-center">
          <span className="size-[7px] rounded-full bg-accent" />
        </span>
      )}
      {said !== '' && <span className="sr-only">{said}</span>}
      {view.unread === true && <span className="sr-only">, unread</span>}
    </a>
  );
}

/** How an outline row stands to the page. */
function markOf(location: ProjectLocation, id: string): 'page' | 'holds' | undefined {
  return location.outline?.id === id ? location.outline.mark : undefined;
}

/**
 * Which initiatives show their phases: shut at first but for the branch that
 * holds the page. Reveal it on navigation even inside the same initiative.
 * The reader's toggles hold in between. Keyed by project
 * (the caller remounts it per project), so nothing carries across projects.
 */
function useOpenBranches(branch: string | undefined) {
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(branch === undefined ? [] : [branch]),
  );
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [seen, setSeen] = useState({ branch, pathname });
  if (seen.branch !== branch || seen.pathname !== pathname) {
    setSeen({ branch, pathname });
    if (branch !== undefined && !open.has(branch)) {
      setOpen(new Set([...open, branch]));
    }
  }
  const toggle = (id: string) => {
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  };
  return [open, toggle] as const;
}

/**
 * An initiative's row: a disclosure button for its phases, when it has any,
 * beside its link, then its phases indented 16 under it. The button is its
 * own tab stop, so a keyboard opens a branch without leaving the page.
 */
function OutlineBranch({
  row,
  location,
  open,
  onToggle,
}: {
  row: OutlineRow;
  location: ProjectLocation;
  open: boolean;
  onToggle: () => void;
}) {
  const phasesId = useId();
  const hasPhases = row.children.length > 0;
  return (
    <li>
      <div className="flex min-w-0 items-center gap-0.5">
        {hasPhases ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={phasesId}
            aria-label={`Phases of ${row.title}`}
            onClick={onToggle}
            className="flex h-8 w-6 shrink-0 items-center justify-center rounded-md text-ink-dim transition-colors hover:bg-well-800 hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronRightIcon
              className={cn(
                'size-3 transition-transform [stroke-width:2.5] md:size-3',
                open && 'rotate-90',
              )}
            />
          </button>
        ) : (
          <span aria-hidden="true" className="w-6 shrink-0" />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <ContainerRowLink
            target={nodeLink(row.id)}
            mark={markOf(location, row.id)}
            status={row.status}
            title={row.title}
          />
        </div>
      </div>
      {hasPhases && (
        <ul id={phasesId} hidden={!open} className="ml-10.5 flex flex-col gap-px pt-px">
          {row.children.map((phase) => (
            <li key={phase.id} className="flex min-w-0 flex-col">
              <ContainerRowLink
                target={nodeLink(phase.id)}
                mark={markOf(location, phase.id)}
                status={phase.status}
                title={phase.title}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * The outline: "Initiatives" over the project's initiatives in tree order,
 * finished ones included. While the tree loads, the head over a skeleton;
 * when it fails with nothing cached, a quiet line. A project with no
 * initiative shows no outline.
 */
function ProjectOutline({
  rows,
  loading,
  failed,
  location,
}: {
  rows: OutlineRow[] | undefined;
  loading: boolean;
  failed: boolean;
  location: ProjectLocation;
}) {
  const headId = useId();
  const [open, toggle] = useOpenBranches(location.branch);
  if (rows?.length === 0 || (rows === undefined && !loading && !failed)) {
    return null;
  }
  return (
    <>
      <hr aria-hidden="true" className="my-2.5 border-line" />
      <p id={headId} className="px-2 pb-1 text-meta font-semibold text-ink-dim">
        Initiatives
      </p>
      {rows === undefined && loading && <Skeleton aria-busy="true" className="mx-2 my-1 h-16" />}
      {rows === undefined && failed && (
        <p className="px-2 py-1.5 text-xs text-ink-dim">Couldn’t load the initiatives.</p>
      )}
      {rows !== undefined && (
        <ul aria-labelledby={headId} className="flex flex-col gap-px">
          {rows.map((row) => (
            <OutlineBranch
              key={row.id}
              row={row}
              location={location}
              open={open.has(row.id)}
              onToggle={() => {
                toggle(row.id);
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The project's views and outline, under the switcher. Remount it per
 * project (`key`), so no selection or open branch carries to another.
 */
export function ProjectNavigation({ projectKey }: { projectKey: string }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const tab = useRouterState({
    select: (s) => {
      const value: unknown = (s.location.search as Record<string, unknown>).tab;
      return typeof value === 'string' ? value : undefined;
    },
  });
  const holder = useHolderOf(pathname);
  // Observe the record page's own read without starting a second request.
  // A task can load even when the project tree is unavailable.
  const place = projectPlaceOf(pathname);
  const queries = place?.kind === 'node' ? [{ ...nodeQuery(place.id), enabled: false }] : [];
  const [record] = useQueries({ queries });
  const { archived, tree, unavailable } = useProjectStructure(projectKey);
  const project = useQuery({ ...projectQuery(projectKey), enabled: archived === undefined });
  const notProject = project.data !== undefined && project.data.type !== 'project';
  const gone = archived !== undefined || unavailable || isNotFound(project.error) || notProject;
  const brief = useQuery({
    ...latestBriefQuery(projectKey),
    enabled: !gone && project.data?.type === 'project',
  });
  const rules = useQuery({
    ...guidanceRulesQuery(projectKey),
    enabled: !gone && project.data?.type === 'project',
  });
  if (gone) {
    return null;
  }
  const location = projectLocationOf({
    holder,
    nodeType: record && !isNotFound(record.error) ? record.data?.type : undefined,
    pathname,
    tab,
    tree: tree.data,
  });
  const views = projectViews(project.data, {
    rules: rules.data?.rules.length,
    unread: briefUnread(brief.data),
  });
  return (
    <>
      <div className="flex flex-col gap-px">
        {views.map((view) => (
          <ViewLink key={view.value} projectKey={projectKey} view={view} selected={location.view} />
        ))}
      </div>
      <ProjectOutline
        rows={tree.data === undefined ? undefined : projectOutlineOf(tree.data)}
        loading={tree.isPending}
        failed={tree.isError}
        location={location}
      />
    </>
  );
}

/** Settings' row, last in the sidebar beside a project page, under a hairline. */
export function SidebarSettings() {
  return (
    <div className="mt-auto flex flex-col pt-3">
      <hr aria-hidden="true" className="mb-3 border-line" />
      <Link to="/settings" className={cn(SIDEBAR_ROW, 'group')}>
        <SettingsIcon className={ROW_ICON} />
        Settings
      </Link>
    </div>
  );
}
