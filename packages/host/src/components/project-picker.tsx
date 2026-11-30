import type { EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useId, useState } from 'react';

import { usePendingPins } from '../api/shell-mutations';
import { archivedProjectsQuery, projectsQuery } from '../api/shell-queries';
import { reviewQuery } from '../api/view-queries';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import type { SidebarContext } from '../lib/project-sidebar';
import {
  ALL_PROJECTS_KEY,
  filterProjects,
  groupProjects,
  overlayPins,
  projectSwitchTarget,
} from '../lib/project-switcher';
import { DRAWER_TAP_ROW } from '../lib/touch-target';
import { lazySheet } from './lazy-sheet';
import { RecordSwitcher, RecordSwitcherGroup, RecordSwitcherItem } from './patterns/record-picker';
import {
  LeadingMark,
  NeedsYouCount,
  PinToggle,
  ProjectRowContent,
  Snowflake,
  projectListMessage,
  projectStatusWord,
  usePinToggle,
} from './project-options';
import { StatusDot } from './status-dot';
import { ChevronDownIcon, ChevronRightIcon } from './ui/icons';

/** The picker heads the project and All projects contexts; Settings has none. */
type WorkContext = Exclude<SidebarContext, { kind: 'settings' }>;

const NewProjectSheet = lazySheet(
  async () => (await import('./new-project-sheet')).NewProjectSheet,
);

/**
 * The project switcher: the sidebar's header (MMR-496, MMR-497). Its button
 * names the current project and, when other projects have something waiting on the operator,
 * says how many. It opens a searchable popover: pinned projects first, then
 * the rest by recent activity, each with its needs-you count; archived projects
 * fold away at the bottom. A trailing "+ New project" row opens the
 * create-project sheet (MMR-230).
 *
 * Outside a project (`/`, `/doctor`) the button reads "All projects" with the
 * needs-you count across every project, and the list opens on an "All projects"
 * option that leads back to `/` (MMR-505).
 *
 * The same popover opens inside the phone drawer; `onNavigate` lets the drawer
 * close behind a pick.
 */
export function ProjectPicker({
  context,
  onNavigate,
}: {
  context: WorkContext;
  /** Called when a pick moves the page, so a drawer can close behind it. */
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const projectKey = context.kind === 'project' ? context.key : undefined;
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const archivedId = useId();
  // Showing the archive adds its group at the list's end, which a full list has scrolled out of
  // view. Its rows mount a frame after the group, so the scroll waits for them.
  useEffect(() => {
    if (!showArchived) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      document.getElementById(archivedId)?.scrollIntoView({ block: 'nearest' });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [showArchived, archivedId]);
  const projects = useQuery(projectsQuery);
  const review = useQuery(reviewQuery());
  const conn = connectivity([projects]);
  const pendingPins = usePendingPins();
  const { announcement, toggle } = usePinToggle(conn.offline);
  const active = projects.data?.find((p) => p.id === projectKey);
  // The fold lists the archived projects once the switcher opens; an archived
  // project's pages still open (as the unavailable notice), so the header names
  // it from the archived list once the active list lacks it.
  const archived = useQuery({
    ...archivedProjectsQuery,
    enabled: open || (projectKey !== undefined && projects.isSuccess && active === undefined),
  });
  const frozen = active === undefined ? archived.data?.find((p) => p.id === projectKey) : undefined;
  const current = active ?? frozen;
  const needsYouByKey = new Map(review.data?.projects.map((p) => [p.key, p.needsYou]));
  const everywhere = [...needsYouByKey.values()].reduce((sum, count) => sum + count, 0);
  const elsewhere = everywhere - (needsYouByKey.get(projectKey ?? '') ?? 0);

  // A pin in flight shows as already made; the server's list catches up on settle.
  const groups = groupProjects(overlayPins(projects.data ?? [], pendingPins));
  const pinned = filterProjects(groups.pinned, query);
  const rest = filterProjects(groups.rest, query);
  const archivedRows = filterProjects(archived.data ?? [], query);
  // All projects leads the list, but only while no search narrows it to projects.
  const showAll = query.trim() === '';
  const message = projectListMessage({
    failed: projects.isError,
    hasRows: pinned.length + rest.length > 0 || archivedRows.length > 0,
    loading: projects.isPending,
    query,
  });

  const pick = (key: string) => {
    setOpen(false);
    if (key === ALL_PROJECTS_KEY) {
      // `/` is already All projects; `/doctor` reads as it too, but picking it leads home.
      if (pathname !== '/') {
        onNavigate?.();
        void navigate({ to: '/' });
      }
      return;
    }
    if (key === projectKey) {
      return;
    }
    onNavigate?.();
    void navigate(projectSwitchTarget(pathname, key));
  };

  const togglePin = (key: string) => {
    const project = [...pinned, ...rest].find((p) => p.id === key);
    if (project !== undefined) {
      toggle(project);
    }
  };

  const row = (p: EngineNode) => (
    <RecordSwitcherItem
      key={p.id}
      value={p.id}
      label={p.title}
      data-project={p.id}
      className="group/row"
    >
      <ProjectRowContent project={p} needsYou={needsYouByKey.get(p.id) ?? 0} />
      {p.archivedAt == null && (
        <PinToggle
          pinned={p.pinned === true}
          pinnable={!conn.offline}
          onToggle={() => {
            togglePin(p.id);
          }}
        />
      )}
    </RecordSwitcherItem>
  );

  return (
    <>
      <RecordSwitcher
        value={projectKey ?? ALL_PROJECTS_KEY}
        onPick={pick}
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setShowArchived(false);
          }
          setOpen(next);
        }}
        query={query}
        onQueryChange={setQuery}
        searchLabel={SEARCH_LABEL}
        listLabel="Projects"
        shortcut={{
          keys: 'Alt+P',
          matches: (event) => event.altKey && event.code === 'KeyP',
          run: togglePin,
        }}
        buttonClassName={cn(
          'group flex w-full items-center gap-2 rounded-lg bg-well-850 px-3 py-2 text-left inset-ring inset-ring-ink-dim transition-colors hover:bg-well-800 focus-visible:outline-2 focus-visible:outline-accent',
          DRAWER_TAP_ROW,
        )}
        button={
          <>
            {context.kind === 'all' ? (
              <>
                <LeadingMark>
                  <AllProjectsGlyph />
                </LeadingMark>
                <span className="min-w-0 flex-1 truncate text-label font-semibold text-ink-bright">
                  All projects
                </span>
                <NeedsYouCount count={everywhere} />
              </>
            ) : (
              <>
                {current !== undefined && (
                  <LeadingMark>
                    {frozen === undefined ? <StatusDot status={current.status} /> : <Snowflake />}
                  </LeadingMark>
                )}
                <span
                  className={cn(
                    'font-mono text-meta font-bold text-ink-bright [font-size-adjust:var(--mono-adjust)]',
                    frozen !== undefined && 'text-ink-dim',
                  )}
                >
                  {context.key}
                </span>{' '}
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-label font-semibold text-ink-bright',
                    frozen !== undefined && 'text-ink-dim',
                  )}
                >
                  {current?.title}
                </span>
                {current !== undefined && (
                  <span className="sr-only">, {projectStatusWord(current)}</span>
                )}
                {elsewhere > 0 && (
                  <span className="flex shrink-0 items-center gap-1 text-micro font-semibold text-attention-foreground before:size-1.5 before:rounded-full before:bg-attention">
                    <span aria-hidden="true">{elsewhere} elsewhere</span>
                    <span className="sr-only">
                      , {elsewhere} {elsewhere === 1 ? 'needs you' : 'need you'} in other projects
                    </span>
                  </span>
                )}
              </>
            )}
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0 text-ink-dim transition-transform group-data-[open]:rotate-180"
            >
              <path
                d="m6 9 6 6 6-6"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </>
        }
        after={
          <>
            {message !== undefined && <p className="px-2 py-3 text-meta text-ink-dim">{message}</p>}
            {archivedRows.length > 0 && (
              <button
                type="button"
                aria-expanded={showArchived}
                aria-controls={showArchived ? archivedId : undefined}
                // Keep focus in the search box, so the keys still drive the list.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  setShowArchived((v) => !v);
                }}
                className="mt-1 flex w-full items-center gap-2.5 rounded-sm px-2 py-2 text-left text-meta leading-5 font-medium text-ink-dim hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent max-md:min-h-11"
              >
                {/* In the rows' leading column, so the label starts on the key column. */}
                <LeadingMark>
                  {showArchived ? (
                    <ChevronDownIcon className="size-3 md:size-3" />
                  ) : (
                    <ChevronRightIcon className="size-3 md:size-3" />
                  )}
                </LeadingMark>
                {showArchived ? 'Hide' : 'Show'} archived · {archivedRows.length}
              </button>
            )}
            <p role="status" aria-live="polite" className="sr-only">
              {announcement}
            </p>
          </>
        }
        footer={
          <button
            type="button"
            disabled={conn.offline}
            onClick={() => {
              setOpen(false);
              setCreating(true);
            }}
            className="w-full rounded-md px-2 py-2 text-left text-meta font-medium text-ink-dim transition-colors hover:bg-line/50 hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 max-md:py-3"
          >
            + New project
          </button>
        }
      >
        {showAll && (
          <RecordSwitcherItem value={ALL_PROJECTS_KEY} label="All projects">
            <LeadingMark>
              <AllProjectsGlyph />
            </LeadingMark>
            <span className="shrink-0 text-meta font-semibold text-ink-bright">All projects</span>{' '}
            <span className="min-w-0 flex-1 truncate text-xs text-ink-dim">
              Work across every project
            </span>
            {everywhere > 0 && (
              <>
                {' '}
                <NeedsYouCount count={everywhere} />
              </>
            )}
          </RecordSwitcherItem>
        )}
        {pinned.length > 0 && (
          <RecordSwitcherGroup label="Pinned">{pinned.map(row)}</RecordSwitcherGroup>
        )}
        {rest.length > 0 && (
          <RecordSwitcherGroup label="Recent">{rest.map(row)}</RecordSwitcherGroup>
        )}
        {showArchived && archivedRows.length > 0 && (
          <RecordSwitcherGroup label="Archived" id={archivedId}>
            {archivedRows.map(row)}
          </RecordSwitcherGroup>
        )}
      </RecordSwitcher>
      <NewProjectSheet open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** The mark of All projects: four tiles, where a project shows its status dot. */
function AllProjectsGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="currentColor"
      aria-hidden="true"
      className="text-ink-dim"
    >
      <rect x="0" y="0" width="5" height="5" rx="1" />
      <rect x="7" y="0" width="5" height="5" rx="1" />
      <rect x="0" y="7" width="5" height="5" rx="1" />
      <rect x="7" y="7" width="5" height="5" rx="1" />
    </svg>
  );
}

const SEARCH_LABEL = 'Find a project';
