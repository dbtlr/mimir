import type { EngineNode, EngineTree, NodeRef } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';

import { agentActivityQuery } from '../api/agent-queries';
import { HostFaultError, isEngineRefusal } from '../api/errors';
import type { DirectionTarget } from '../api/node-mutations';
import { nodeQuery, projectQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import { useArchivePending, useArchiveProject, useUnarchiveProject } from '../api/shell-mutations';
import { treeQuery } from '../api/shell-queries';
import { phaseDeliveriesQuery, reviewQuery, workQuery } from '../api/view-queries';
import { scopedRun } from '../lib/agent-card';
import { kindName, splitKindTags } from '../lib/artifacts';
import { cn } from '../lib/cn';
import { foldByDay } from '../lib/day-folds';
import { PAGE_COLUMN } from '../lib/page-column';
import { trimBlankLines } from '../lib/preview-text';
import { projectKeyOf } from '../lib/project-key';
import { sidebarContextOf } from '../lib/project-sidebar';
import { artifactLink, nodeLink } from '../lib/record-url';
import { containerHasWork } from '../lib/scoped-work';
import { statusMark } from '../lib/state-marks';
import type { StateMark as StateMarkValue } from '../lib/state-marks';
import { STATUS_META } from '../lib/status';
import { absoluteTime } from '../lib/time';
import { useRecordEditGate } from '../lib/use-record-edit';
import { newestArtifacts, shippedTime } from '../lib/work-page';
import type { RecordArtifact } from '../lib/work-page';
import { archivedUndoToast } from './archive-undo-toast';
import { AuthoringSheet } from './authoring-sheet';
import { ContainerEditSheet } from './container-edit-sheet';
import { PhaseDeliveries } from './delivery-summary';
import { DirectionProse, DirectionSheet } from './direction-sheet';
import { MarkdownBody } from './markdown-body';
import { NewTaskButton } from './new-task-button';
import { SignalBadges, hasSignals, prerequisiteRows } from './node-record';
import type { ActionMenuAction } from './patterns/action-menu';
import { Fact, Facts } from './patterns/facts';
import { DayFolds, FinishedRow } from './patterns/feed/day-fold';
import { FEED_FOCUS_RING } from './patterns/feed/link';
import type { FeedLink } from './patterns/feed/link';
import { FeedStatusLine } from './patterns/feed/status-line';
import { RecordHeader } from './patterns/record-header';
import { RecordTabs } from './patterns/record-tabs';
import type { RecordTab } from './patterns/record-tabs';
import { ProjectEditSheet } from './project-edit-sheet';
import {
  ProjectKeyLine,
  RECORD_TYPE_LABEL,
  RecordMore,
  moreEntries,
  recordTrail,
} from './record-head';
import { ScopedWork } from './scoped-work';
import { Skeleton } from './ui/skeleton';
import { StateMark } from './ui/state-mark';
import { StatusBadge, StatusWord } from './ui/status-badge';

/*
 * The work page: a project, initiative, or phase opens under the record header
 * with its tabs. Work, first, is Home's page with the record as its scope
 * (scoped-work.tsx); Details holds the Direction, the description, what the
 * record depends on and blocks, and its dates. An initiative or phase adds
 * Timeline and Artifacts, and a phase Deliveries; a project's other tabs are
 * its browsers. A tab with nothing in it is hidden. The project's structure
 * is navigated in the shell's sidebar container list.
 */

/**
 * The centred record column caps at 900px. A working list lifts that cap from
 * `md` when `workspace` says so: the project Tasks tab, and desktop
 * Seeds and Artifacts once the sidebar sits beside the page (MMR-978, MMR-979).
 */
export function RecordColumn({
  offline,
  workspace,
  ref,
  children,
}: {
  offline: boolean;
  workspace?: boolean;
  /** The page's scroller, for a bar under it that shows the scroll cue. */
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    // tabIndex -1: a focus fallback for a control that unmounts itself, such
    // as a row's button once its action moves the row out of the list. The
    // scroller runs under a notched phone's side insets (frame-bleed), so a
    // list group's band and its hairline reach the screen's edges.
    <main
      ref={ref}
      tabIndex={-1}
      data-testid="record-scroll"
      className={cn(
        'min-h-0 flex-1 overflow-y-auto frame-bleed-mx-0 frame-bleed-px-0',
        offline && 'offline-demoted',
      )}
    >
      <div
        className={cn(
          PAGE_COLUMN,
          workspace && 'md:max-w-none',
          'px-3.5 pt-4 pb-10 md:px-5 md:pt-6',
        )}
      >
        {children}
      </div>
    </main>
  );
}

/**
 * Archive a project from its More: no confirm, since the
 * Notice's Undo is the safety; and since the archived project 404s, the
 * console returns to Home if the operator is still on that project's pages
 * when the archive lands. The Notice shows wherever they are, and an operator
 * who has left the project stays where they went (MMR-916).
 */
function useArchiveFromMore(project: EngineNode) {
  const navigate = useNavigate();
  const router = useRouter();
  const archive = useArchiveProject(project.id);
  const unarchive = useUnarchiveProject(project.id);
  // Read across pages: one opened again mid-archive holds Archive as well.
  const pending = useArchivePending(project.id);
  // Pending shows only after a render; this holds a second activation in the same task.
  const sent = useRef(false);
  const run = async () => {
    try {
      // Awaited, not a per-call onSuccess: TanStack Query skips those once the
      // caller unmounts, and the Notice must outlive the page.
      await archive.mutateAsync();
    } catch {
      // The mutation's own onError raises the refusal.
      return;
    } finally {
      sent.current = false;
    }
    // The Notice holds for 10s, past the 5s default: with no confirm, its Undo
    // may be the nearest unarchive at the moment of archive. The archived
    // project's page is the durable path.
    archivedUndoToast(project.title, () => unarchive.mutate(), { duration: 10_000 });
    // Where the operator is now, not whether this header is still mounted: each
    // of the project's routes has its own header, and its frame swaps the
    // header for the archived notice once a read sees the archive.
    const here = sidebarContextOf(router.state.location.pathname);
    if (here.kind === 'project' && here.key === project.id) {
      void navigate({ to: '/' });
    }
  };
  return {
    pending,
    run: () => {
      if (sent.current) {
        return;
      }
      sent.current = true;
      void run();
    },
  };
}

/**
 * A project's header: ContainerHead, with Archive project below a separator
 * in its More. `view` names the project view under a view heading in place
 * of the record header, from 1024.
 */
export function ProjectHead({
  record,
  offline,
  view,
  newTaskOutline = false,
  newTaskHome,
  viewAction,
}: {
  record: EngineNode;
  offline: boolean;
  view?: string;
  /** New task takes the page outline: while the Tasks inspector holds the primary action, and on desktop Artifacts, which has no action of its own (MMR-979). */
  newTaskOutline?: boolean;
  /** The container the view is narrowed to, which New task suggests as the parent (MMR-975). */
  newTaskHome?: string | undefined;
  /** The view's own main action in New task's place, which moves to More (desktop Seeds' File a seed, MMR-978). */
  viewAction?: ReactNode;
}) {
  const archive = useArchiveFromMore(record);
  return (
    <ContainerHead
      record={record}
      offline={offline}
      view={view}
      newTaskOutline={newTaskOutline}
      newTaskHome={newTaskHome}
      main={viewAction}
      holdEdit={archive.pending}
      lifecycle={[
        {
          disabled: offline || archive.pending,
          key: 'archive',
          kind: 'action',
          label: 'Archive project',
          onSelect: archive.run,
        },
      ]}
    />
  );
}

/**
 * A project's, initiative's, or phase's header: its trail, status, type, and
 * summary, New task as its main action, and More with what else it offers:
 * Edit, which opens the record's edit sheet, Edit direction…, and the
 * `lifecycle` rows (a project's Archive project, from ProjectHead). A project
 * has no summary of its own, so its description stands in for one. `holdEdit`
 * disables Edit while a lifecycle write is in flight: an archive leaves the
 * page, and would take an edit sheet's refusal with it. A view with its own
 * `main` action takes New task's place with it, and New task leads More
 * (desktop Seeds' File a seed).
 */
export function ContainerHead({
  record,
  tree,
  offline,
  holdEdit = false,
  lifecycle,
  view,
  newTaskOutline = false,
  newTaskHome,
  main,
}: {
  record: EngineNode;
  tree?: EngineTree;
  offline: boolean;
  holdEdit?: boolean;
  lifecycle?: ActionMenuAction[];
  /** New task takes the page outline while another surface holds the primary action. */
  newTaskOutline?: boolean;
  /** A project's New task parent suggestion; a container's own page always suggests itself. */
  newTaskHome?: string | undefined;
  /** A view's name, heading the page with the same actions in place of the record header. */
  view?: string | undefined;
  /** A main action in New task's place; New task then leads More, above Edit (MMR-978). */
  main?: ReactNode;
}) {
  const isProject = record.type === 'project';
  const projectKey = projectKeyOf(record.id);
  const [editing, setEditing] = useState<'record' | 'direction' | 'task' | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const home = isProject ? newTaskHome : record.id;
  const gate = useRecordEditGate(
    isProject ? projectQuery(record.id).queryKey : nodeQuery(record.id).queryKey,
  );
  const subject: DirectionTarget = isProject
    ? { key: record.id, kind: 'project' }
    : { id: record.id, kind: 'node' };
  const edit: ActionMenuAction[] = [
    {
      disabled: offline || holdEdit || gate.disabled,
      key: 'edit',
      kind: 'action',
      label: 'Edit',
      onSelect: () => {
        if (gate.ready()) {
          setEditing('record');
        }
      },
    },
    {
      disabled: offline,
      key: 'direction',
      kind: 'action',
      label: 'Edit direction…',
      onSelect: () => {
        setEditing('direction');
      },
    },
  ];
  const closeEditing = () => {
    setEditing(null);
  };
  const newTask: ActionMenuAction[] =
    main === undefined
      ? []
      : [
          {
            disabled: offline,
            key: 'new-task',
            kind: 'action',
            label: 'New task',
            onSelect: () => {
              setEditing('task');
            },
          },
        ];
  const actions = (
    <>
      {main ?? (
        <NewTaskButton
          main
          outline={newTaskOutline}
          projectKey={projectKey}
          offline={offline}
          home={home}
        />
      )}
      <RecordMore
        title={record.title}
        recordId={record.id}
        idLine={isProject ? <ProjectKeyLine projectKey={record.id} /> : undefined}
        entries={moreEntries([newTask, edit, lifecycle ?? []])}
        triggerRef={more}
      />
    </>
  );
  return (
    <>
      <RecordHeader
        trail={isProject ? [] : recordTrail(projectKey, tree, record.id)}
        title={record.title}
        status={<StatusBadge status={record.status} />}
        type={RECORD_TYPE_LABEL[isProject ? 'project' : record.type]}
        recordId={record.id}
        summary={isProject ? record.description : record.summary}
        actions={actions}
        view={view}
      />
      {isProject ? (
        <ProjectEditSheet
          project={record}
          open={editing === 'record'}
          offline={offline}
          finalFocus={() => more.current}
          onClose={closeEditing}
        />
      ) : (
        <ContainerEditSheet
          node={record}
          tree={tree}
          open={editing === 'record'}
          offline={offline}
          finalFocus={() => more.current}
          onClose={closeEditing}
        />
      )}
      {main !== undefined && (
        <AuthoringSheet
          open={editing === 'task'}
          onOpenChange={(open) => {
            setEditing(open ? 'task' : null);
          }}
          projectKey={projectKey}
          offline={offline}
          prefill={home === undefined ? undefined : { home }}
          finalFocus={() => more.current}
        />
      )}
      <DirectionSheet
        subject={subject}
        title={record.title}
        next={record.next}
        open={editing === 'direction'}
        finalFocus={() => more.current}
        onClose={closeEditing}
      />
    </>
  );
}

/** The Work tab's body: the scoped sections, a skeleton while the work read is pending, or the failure. */
function WorkBody({
  record,
  projectKey,
  isProject,
  offline,
  findings,
}: {
  record: EngineNode;
  projectKey: string;
  isProject: boolean;
  offline: boolean;
  findings: number;
}) {
  const work = useQuery(
    workQuery(
      isProject ? { key: record.id, kind: 'project' } : { id: record.id, kind: 'container' },
    ),
  );
  // The tree names the parts and the Shipped split's containers; the node page
  // reads the same entry. It is the whole board, so it is read once, not polled.
  const tree = useQuery({ ...treeQuery(projectKey), refetchInterval: false });
  const review = useQuery(reviewQuery());
  // A quick rejection can skip the query's fetching render. Give the live
  // status a loading state even when the failure message will be identical.
  const [retrying, setRetrying] = useState(false);
  const retryReview = async () => {
    setRetrying(true);
    try {
      // A work read that failed to refresh may list a task the review read no longer has.
      await Promise.all([review.refetch(), work.isError && work.refetch()]);
    } finally {
      setRetrying(false);
    }
  };
  const activity = useQuery(agentActivityQuery);
  if (work.data === undefined) {
    return work.isError ? (
      <p className="text-xs text-state-red">
        {/* An answered failure (an Engine refusal or a host fault) says no more than that; only a request that never got an answer asks about the server. */}
        {isEngineRefusal(work.error) || work.error instanceof HostFaultError
          ? 'Couldn’t load the work page.'
          : 'Couldn’t load the work page, and nothing is cached yet — is the Mimir host running?'}
      </p>
    ) : (
      <div className="flex flex-col gap-3" aria-busy>
        <Skeleton className="h-6 w-1/4" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-6 w-1/4" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  return (
    <ScopedWork
      work={work.data}
      projectKey={projectKey}
      zone={browserTimeZone()}
      offline={offline}
      reads={{
        agentRun: scopedRun(
          activity.data,
          projectKey,
          isProject ? undefined : { id: record.id, tree: tree.data },
        ),
        findings,
        retryReview: () => {
          void retryReview();
        },
        review: review.data,
        reviewFailed: review.isError,
        reviewFetching: retrying || review.isFetching || (work.isError && work.isFetching),
        tree: tree.data,
        workFailed: work.isError,
      }}
    />
  );
}

/**
 * The Work tab: Home's page with the record as
 * its scope. A project's Record health findings are one of its spare-minute
 * rows.
 */
export function WorkTab({
  record,
  findings = 0,
  offline,
}: {
  record: EngineNode;
  findings?: number;
  offline: boolean;
}) {
  const isProject = record.type === 'project';
  return (
    <WorkBody
      record={record}
      projectKey={projectKeyOf(record.id)}
      isProject={isProject}
      offline={offline}
      findings={isProject ? findings : 0}
    />
  );
}

/**
 * One titled part of a record's tab, divided from the next by a hairline, as
 * Details' sections are. `ruled={false}` leaves out the hairline and its
 * padding, for sections the caller spaces itself (a task's Depends on and
 * Blocks on Work).
 */
export function DetailsSection({
  title,
  count,
  ruled = true,
  children,
}: {
  title: string;
  count?: number;
  ruled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(ruled && 'border-b border-line py-6 first:pt-0 last:border-b-0 last:pb-0')}
    >
      {/* A flex row, so the gap before the count is 8 and the space only keeps the name readable. */}
      <h2
        id={id}
        className="mb-2 flex items-baseline gap-2 text-base font-semibold text-ink-bright"
      >
        {title}{' '}
        {count !== undefined && <span className="text-meta font-normal text-ink-dim">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

/**
 * A link to a related record: its ID in mono at the line's size, its title,
 * then its status at the right in the header's idiom, the state mark right before a
 * bright word. Its hairline above runs straight to the column's edges.
 *
 * `margin` is the stacked form in a record's 240 margin (MMR-979): the
 * title 14 / 20 at two lines at most, wrapping pretty, the row 36 at least
 * with 8 above and below, and no hairline over the first row.
 *
 * `stacked` is a task's form on Work (MMR-728): the state mark in a 16
 * column, the title in `text-title` `ink-bright` (two lines at most on a
 * phone, one from `md`), and under it the ID in mono and the status word,
 * 8 apart around a "·". A record with no title shows its ID once, in the
 * title's place. A delivery's follow-up that is a seed passes its page as
 * `to`, its lane's word as `word`, and its lane's `mark`, with no status. A stacked row
 * that sits in a list of mixed relations names its own as `relation`, last on
 * the ID line ("waits on it").
 */
export function RelationRow({
  refNode,
  stacked = false,
  margin = false,
  to,
  word,
  mark,
  relation,
}: {
  refNode: NodeRef;
  stacked?: boolean;
  /** The stacked form in a record's 240 margin (MMR-979); implies `stacked`. */
  margin?: boolean;
  to?: FeedLink;
  word?: string;
  mark?: StateMarkValue;
  relation?: string;
}) {
  const shown = refNode.status === undefined ? mark : statusMark(refNode.status);
  const status = refNode.status === undefined ? word : STATUS_META[refNode.status].label;
  if (stacked || margin) {
    const titled = refNode.title !== undefined;
    return (
      <Link
        {...(to ?? nodeLink(refNode.id))}
        className={cn(
          'grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 border-t border-line transition-colors hover:bg-well-800',
          // In the margin the section's head sets the list apart, so the first row takes no hairline.
          margin ? 'min-h-9 py-2 first:border-t-0' : 'min-h-11 py-[11px] md:min-h-9 md:py-[7px]',
          FEED_FOCUS_RING,
        )}
      >
        {/* The 10 mark centred on the title's first line: 22 tall in a column, 20 in the margin. */}
        <span aria-hidden className={cn('flex justify-center', margin ? 'pt-[5px]' : 'pt-1.5')}>
          {shown !== undefined && <StateMark mark={shown} />}
        </span>
        <span className="min-w-0">
          <span
            data-slot="relation-title"
            className={cn(
              'block font-medium text-ink-bright line-clamp-2 wrap-anywhere',
              margin ? 'text-label text-pretty' : 'text-title md:line-clamp-1',
            )}
          >
            {refNode.title ?? refNode.id}
          </span>{' '}
          <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-meta text-ink-dim">
            {titled && <span className="font-mono">{refNode.id}</span>}
            {status !== undefined && (
              <>
                {titled && <span aria-hidden>·</span>}
                <StatusWord>{status}</StatusWord>
              </>
            )}
            {relation !== undefined && (
              <>
                <span aria-hidden>·</span>
                <span>{relation}</span>
              </>
            )}
          </span>
        </span>
      </Link>
    );
  }
  return (
    <Link
      {...(to ?? nodeLink(refNode.id))}
      className={cn(
        'flex min-h-11 min-w-0 items-center gap-2 border-t border-line text-label text-ink transition-colors hover:bg-well-800 md:min-h-9',
        FEED_FOCUS_RING,
      )}
    >
      <span className="shrink-0 font-mono text-ink-dim [font-size-adjust:var(--mono-adjust)]">
        {refNode.id}
      </span>{' '}
      <span className="min-w-0 flex-1 truncate">{refNode.title ?? ''}</span>{' '}
      {refNode.status !== undefined && (
        <StatusBadge status={refNode.status} className="shrink-0 pl-2" />
      )}
    </Link>
  );
}

/**
 * The Details tab: the Direction, in full (More's Edit direction… rewrites
 * it); the description, in full (a project's also stands in for the summary its header clamps); what
 * it depends on and blocks; its signals; and its dates. With `rollup`, a
 * project's Details opens with its status line, which the view heading that
 * replaces its header from 1024 does not carry.
 */
export function ContainerDetails({
  record,
  rollup = false,
  children,
}: {
  record: EngineNode;
  rollup?: boolean;
  /** Sections of the record's own, before its facts: a project's Workflow. */
  children?: ReactNode;
}) {
  const description = trimBlankLines(record.description ?? '');
  const prerequisites = record.deps === undefined ? [] : prerequisiteRows(record.deps);
  const blocking = record.deps?.blocking ?? [];
  return (
    <div className="flex flex-col">
      {rollup && (
        <DetailsSection title="Status">
          <FeedStatusLine
            lead={<StatusBadge status={record.status} />}
            type={RECORD_TYPE_LABEL[record.type === 'project' ? 'project' : record.type]}
            recordId={record.id}
          />
        </DetailsSection>
      )}
      <DetailsSection title="Direction">
        <DirectionProse text={record.next ?? ''} />
      </DetailsSection>
      {description !== '' && (
        <DetailsSection title="Description">
          <MarkdownBody breaks className="max-w-[70ch]">
            {description}
          </MarkdownBody>
        </DetailsSection>
      )}
      {prerequisites.length > 0 && (
        <DetailsSection title="Depends on" count={prerequisites.length}>
          <div>
            {prerequisites.map((r) => (
              <RelationRow key={r.id} refNode={r} />
            ))}
          </div>
        </DetailsSection>
      )}
      {blocking.length > 0 && (
        <DetailsSection title="Blocking" count={blocking.length}>
          <div>
            {blocking.map((r) => (
              <RelationRow key={r.id} refNode={r} />
            ))}
          </div>
        </DetailsSection>
      )}
      {children}
      <section aria-label="Facts" className="py-6 last:pb-0">
        {hasSignals(record) && (
          <div className="mb-4">
            <SignalBadges node={record} />
          </div>
        )}
        <Facts>
          <Fact label="Created">{absoluteTime(record.createdAt)}</Fact>
          <Fact label="Updated">{absoluteTime(record.updatedAt)}</Fact>
          {record.target != null && <Fact label="Target">{record.target}</Fact>}
        </Facts>
      </section>
    </div>
  );
}

/** One attached artifact as the Artifacts list's row; every one is on this record, so its second line names only its kind. */
function artifactRow(artifact: RecordArtifact, zone: string) {
  const { kind } = splitKindTags(artifact.tags);
  return (
    <FinishedRow
      key={artifact.id}
      variant="artifact"
      to={artifactLink(artifact.id)}
      title={artifact.title}
      meta={
        // A long kind truncates within the row, as the records list beside a kind does elsewhere.
        kind === undefined ? undefined : (
          <span className="min-w-0 truncate text-ink">{kindName(kind)}</span>
        )
      }
      time={shippedTime(artifact.createdAt, zone)}
    />
  );
}

/** A record page's Artifacts tab: what is attached, newest first, folded by the day it was frozen. */
export function ArtifactsTab({ record }: { record: EngineNode }) {
  const zone = browserTimeZone();
  const artifacts = record.artifacts ?? [];
  const days = foldByDay(newestArtifacts(artifacts, artifacts.length), {
    at: (artifact) => artifact.createdAt,
    row: (artifact) => artifactRow(artifact, zone),
    zone,
  });
  return <DayFolds days={days} cap={Number.POSITIVE_INFINITY} />;
}

/** The tabs of an initiative, a phase, or a task, in their order; only a phase has Deliveries. */
export type RecordPageTab = 'work' | 'deliveries' | 'details' | 'timeline' | 'artifacts';

/** Open `tab`; `replace` swaps the URL's entry rather than pushing one. */
export type OpenTab = (tab: RecordPageTab, options?: { replace: boolean }) => void;

/** What the page adds to a record's tabs: the selected one, and the Timeline. */
export type RecordPageTabs = {
  tab: RecordPageTab | undefined;
  onTab: OpenTab;
  /** The Timeline tab's body — the record's timeline. */
  timeline: ReactNode;
  timelineCount: number;
  /**
   * When the record's page mounted, and when its record was last read: a read
   * from before then may be a cached one that predates what fills a tab.
   */
  since: number;
  recordReadAt: number;
  /** When the project tree was last read, which says whether an initiative or phase has parts. */
  treeReadAt: number;
};

/**
 * The tabs a record page shows, in order, hidden when empty: Work when
 * `work` says it holds something, Deliveries when a phase has `deliveries`,
 * Details and Timeline always (a record always has its dates and its
 * creation), Artifacts once one is attached.
 */
export function recordTabs(
  record: EngineNode,
  timelineCount: number,
  work: boolean,
  // A phase's live deliveries, or 'failed' when the read failed with nothing cached:
  // the tab then stays, with no count, so it can say the read failed.
  deliveries: number | 'failed' = 0,
) {
  const artifacts = record.artifacts?.length ?? 0;
  const tabs: RecordTab<RecordPageTab>[] = [
    ...(work ? [{ label: 'Work', value: 'work' as const }] : []),
    ...(deliveries === 'failed' ? [{ label: 'Deliveries', value: 'deliveries' as const }] : []),
    ...(typeof deliveries === 'number' && deliveries > 0
      ? [{ count: deliveries, label: 'Deliveries', value: 'deliveries' as const }]
      : []),
    { label: 'Details', value: 'details' },
    { count: timelineCount, label: 'Timeline', value: 'timeline' },
    ...(artifacts > 0
      ? [{ count: artifacts, label: 'Artifacts', value: 'artifacts' as const }]
      : []),
  ];
  return tabs;
}

/**
 * The tab a record page shows. The URL names it (`asked`; none is Work); when
 * that one is hidden, the page shows the first tab that has something in it
 * and, once `current` (the reads that decide the tabs are from since the page
 * mounted), replaces the URL with it, so the page stays on it when the hidden
 * one fills, and it reads as chosen.
 */
export function useShownTab(
  tabs: readonly RecordTab<RecordPageTab>[],
  asked: RecordPageTab | undefined,
  current: boolean,
  onTab: OpenTab,
): RecordPageTab {
  const wanted = asked ?? 'work';
  const tab = tabs.find((t) => t.value === wanted)?.value ?? tabs[0]?.value ?? 'details';
  const settle = useEffectEvent(() => {
    onTab(tab, { replace: true });
  });
  useEffect(() => {
    if (tab !== wanted && current) {
      settle();
    }
  }, [tab, wanted, current]);
  return tab;
}

/**
 * An initiative's or phase's page: its header, then its tabs, the shown one
 * as `useShownTab` picks it. Work shows while a task is under it or it has
 * parts; a phase's Deliveries while it has a
 * live delivery. The URL settles on a shown tab only once the reads that
 * decide the tabs are current: the record, a phase's deliveries, and, for a
 * record whose rollup counts no task, the tree that holds its parts (read
 * since the page mounted, not a cached tree from before a part was added).
 */
export function ContainerPage({
  record,
  tree,
  offline,
  container,
}: {
  record: EngineNode;
  tree?: EngineTree;
  offline: boolean;
  container: RecordPageTabs;
}) {
  const phase = record.type === 'phase';
  const deliveries = useQuery({ ...phaseDeliveriesQuery(record.id), enabled: phase });
  const work = containerHasWork(record, tree);
  const tabs = recordTabs(
    record,
    container.timelineCount,
    work,
    // errorUpdateCount, not isError: a retry with nothing cached resets the read to
    // pending, which would hide the tab whose mount started the retry, in a loop.
    deliveries.data === undefined && deliveries.errorUpdateCount > 0
      ? 'failed'
      : (deliveries.data?.length ?? 0),
  );
  const tab = useShownTab(
    tabs,
    container.tab,
    container.recordReadAt >= container.since &&
      (!phase || deliveries.dataUpdatedAt >= container.since) &&
      (work || container.treeReadAt >= container.since),
    container.onTab,
  );
  return (
    <RecordColumn offline={offline}>
      <ContainerHead record={record} tree={tree} offline={offline} />
      <RecordTabs
        tabs={tabs}
        value={tab}
        onSelect={(next) => {
          container.onTab(next);
        }}
      >
        {tab === 'work' && <WorkTab record={record} offline={offline} />}
        {tab === 'deliveries' && <PhaseDeliveries id={record.id} />}
        {tab === 'details' && <ContainerDetails record={record} />}
        {tab === 'timeline' && container.timeline}
        {tab === 'artifacts' && <ArtifactsTab record={record} />}
      </RecordTabs>
    </RecordColumn>
  );
}
