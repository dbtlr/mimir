import type { EngineBrief, EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

import { latestBriefQuery } from '../api/brief-queries';
import { isNotFound } from '../api/errors';
import { projectQuery } from '../api/node-queries';
import { connectivity } from '../lib/connectivity';
import type { ConnectivitySource } from '../lib/connectivity';
import { projectViewTarget } from '../lib/project-navigation';
import type { ProjectView } from '../lib/project-navigation';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { useArchivedProject } from '../lib/use-archived-project';
import { useMediaQuery } from '../lib/use-media-query';
import { OfflineBanner } from './offline-banner';
import { ViewHeader } from './patterns/record-header';
import { RecordTabs } from './patterns/record-tabs';
import type { RecordTab } from './patterns/record-tabs';
import { UnavailableProject } from './project-unavailable';
import { Skeleton } from './ui/skeleton';
import { ProjectHead, RecordColumn } from './work-page';

/** A project page's tabs: Work, Brief, and Details at `/p/KEY`, the rest its browsers. */
export type ProjectTab = ProjectView;

/** Whether a brief waits to be read: it has pieces and no read mark (ADR 0048). */
export function briefUnread(brief: EngineBrief | null | undefined): boolean {
  return brief != null && brief.pieces.length > 0 && brief.read_at === null;
}

/** A project view with its count and unread dot, and whether it holds anything to show. */
export type ProjectViewEntry = RecordTab<ProjectView> & { filled: boolean };

/**
 * A project's six views in order (ADR 0013, MMR-726 and MMR-868 refinements):
 * Work, Brief, Tasks, Seeds, Artifacts, Details. Brief carries a dot while the
 * latest brief is unread (`briefUnread`). Seeds reads the record's seed tally
 * (MMR-787) and counts the open ones; Artifacts counts what is frozen to the
 * project. `filled` says whether the view holds anything: Tasks while the
 * project holds a task, Seeds while any seed exists, settled ones included,
 * and Artifacts while anything is frozen to it; Work, Brief, and Details once
 * the project's record has arrived.
 */
export function projectViews(project: EngineNode | undefined, unread = false): ProjectViewEntry[] {
  // The leaf tally, not the rollup: the rollup counts roots and drops an idle open-ended one.
  const tasks = Object.values(project?.leafCounts ?? {}).some((count) => count > 0);
  const artifacts = project?.artifacts?.length ?? project?.artifactCount ?? 0;
  const seeds = project?.seedCounts ?? { open: 0, total: 0 };
  return [
    { filled: project !== undefined, label: 'Work', value: 'work' },
    { filled: project !== undefined, label: 'Brief', unread, value: 'brief' },
    { filled: tasks, label: 'Tasks', value: 'tasks' },
    {
      count: seeds.open > 0 ? seeds.open : undefined,
      filled: seeds.total > 0,
      label: 'Seeds',
      value: 'seeds',
    },
    {
      count: artifacts > 0 ? artifacts : undefined,
      filled: artifacts > 0,
      label: 'Artifacts',
      value: 'artifacts',
    },
    { filled: project !== undefined, label: 'Details', value: 'details' },
  ];
}

/**
 * A project's tabs below 1024 (ADR 0013, MMR-726 and MMR-868 refinements):
 * the views that hold something (`projectViews`). Brief always shows, since it
 * holds the brief switch, and Details always shows. The tab being shown always
 * shows, and is the only one while the project's record has not arrived. From
 * 1024 the sidebar lists all six instead (ADR 0050, MMR-970 refinement).
 */
export function projectTabs(
  project: EngineNode | undefined,
  current: ProjectTab,
  unread = false,
): RecordTab<ProjectTab>[] {
  return projectViews(project, unread)
    .filter((tab) => tab.filled || tab.value === current)
    .map(({ filled: _filled, ...tab }) => tab);
}

/**
 * The header's place while the project's record is on its way, or the notice
 * when it cannot come. Beside the sidebar the view's name heads the page over
 * the notice, with no placeholder for a header it will not show.
 */
function HeadPending({ unreachable, view }: { unreachable: boolean; view: string | undefined }) {
  const notice = unreachable && (
    <p className="text-xs text-status-blocked-foreground">
      Unreachable, and nothing cached yet — is the Mimir host running?
    </p>
  );
  if (view !== undefined) {
    return (
      <>
        <ViewHeader title={view} />
        {notice !== false && <div className="mt-3">{notice}</div>}
      </>
    );
  }
  return (
    notice || (
      <div className="flex flex-col gap-2" aria-busy>
        <Skeleton className="h-7 w-1/2" />
        <Skeleton className="h-5 w-1/3" />
      </div>
    )
  );
}

const FrameOffline = createContext(false);

/**
 * Whether the project frame around this component reads offline: the decision
 * its Offline banner shows, from the project's own read and the tab's `reads`.
 * A write inside the frame holds on it, so nothing under the banner sends
 * (ADR 0013 §5).
 */
export function useFrameOffline(): boolean {
  return useContext(FrameOffline);
}

/**
 * Whether the column lifts its 900 cap: Tasks from 768 (ADR 0050), and desktop
 * Seeds (MMR-978) and a working list such as Artifacts (MMR-979) once the
 * sidebar sits beside the page, on the same 1024px query as their layout, so a
 * larger browser text size cannot leave them capped beside the sidebar.
 */
function workspaceOf(tab: ProjectTab, working: boolean, beside: boolean): boolean {
  return tab === 'tasks' || ((tab === 'seeds' || working) && beside);
}

/**
 * A project's page around one of its tabs: the record header and the tab row,
 * with the tab's content below. `/p/KEY` (Work, Details) and the project's
 * browsers (`/p/KEY/tasks`, `/seeds`, `/artifacts`) all render in it, so a
 * project reads as one page whichever tab is open. The frame owns the
 * page's two states that are not the page: a project the server answers 404
 * for (archived or gone, ADR 0015), or a key that reads back as another kind
 * of record, shows the unavailable notice in its place,
 * with no Offline banner, since the server answered; otherwise the banner
 * reads the project and the tab's own `reads` (ADR 0013 §5). From 1024 the
 * sidebar lists the views, so the frame heads the page with the view's name
 * and the project's actions in place of the header and tab row (ADR 0050,
 * MMR-970 refinement).
 */
export function ProjectFrame({
  projectKey,
  tab,
  reads,
  newTaskOutline = false,
  newTaskHome,
  viewAction,
  working = false,
  children,
}: {
  projectKey: string;
  tab: ProjectTab;
  /** The tab's own reads, which count toward the page's connectivity. */
  reads: readonly ConnectivitySource[];
  /** New task takes the page outline: while the Tasks inspector offers Stage, Start or Unblock (ADR 0050, MMR-974), and on desktop Artifacts, which has no action of its own (MMR-979). */
  newTaskOutline?: boolean;
  /** The container the view is narrowed to, which New task suggests as the parent (MMR-975). */
  newTaskHome?: string | undefined;
  /**
   * From 1024, the view heading's main action in New task's place, which
   * moves to More: desktop Seeds' File a seed (ADR 0050, MMR-978 refinement).
   * Below 1024 the project header keeps New task.
   */
  viewAction?: ReactNode;
  /** The view is a working list that takes the page's width from 1024 (Artifacts, MMR-979). */
  working?: boolean;
  children: ReactNode;
}) {
  // An archived project's record 404s; once the archived list names the key,
  // stop asking, so a retry or poll cannot swap the notice for the page.
  const archived = useArchivedProject(projectKey);
  const project = useQuery({ ...projectQuery(projectKey), enabled: archived === undefined });
  // The Brief tab's dot; a miss only drops the dot, so it does not count toward connectivity.
  const brief = useQuery({
    ...latestBriefQuery(projectKey),
    enabled: archived === undefined && project.data?.type === 'project',
  });
  // A node id in the project segment (`/p/MMR-5/tasks`) names no project either.
  const notProject = project.data !== undefined && project.data.type !== 'project';
  const navigate = useNavigate();
  const beside = useMediaQuery(SIDEBAR_BESIDE);

  if (archived !== undefined || isNotFound(project.error) || notProject) {
    return <UnavailableProject projectKey={projectKey} />;
  }
  const conn = connectivity([project, ...reads]);
  const { offline } = conn;

  const tabs = projectTabs(project.data, tab, briefUnread(brief.data));
  const view = beside ? tabs.find((entry) => entry.value === tab)?.label : undefined;
  const workspace = workspaceOf(tab, working, beside);
  return (
    <>
      <OfflineBanner {...conn} />
      <RecordColumn offline={offline} workspace={workspace}>
        {project.data === undefined ? (
          <HeadPending unreachable={project.isError} view={view} />
        ) : (
          // Keyed by the project: the frame outlives a change of project (Back
          // to a cached one), and an editor opened from More must close with
          // the project it was opened for rather than save into the next.
          <ProjectHead
            key={project.data.id}
            record={project.data}
            offline={offline}
            view={view}
            newTaskOutline={newTaskOutline}
            newTaskHome={newTaskHome}
            viewAction={beside ? viewAction : undefined}
          />
        )}
        <RecordTabs
          manual
          listed={!beside}
          tabs={tabs}
          value={tab}
          onSelect={(next) => void navigate(projectViewTarget(projectKey, next))}
        >
          <FrameOffline.Provider value={offline}>{children}</FrameOffline.Provider>
        </RecordTabs>
      </RecordColumn>
    </>
  );
}
