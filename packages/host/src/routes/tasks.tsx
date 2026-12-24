import type { EngineNode, StatusSelector, TaskStatusWord } from '@mimir/contract';
import { STATUS_SELECTOR_VALUES } from '@mimir/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';

import { FINISHED_PAGE_SIZE, isFinishedSelection, tasksBrowserQuery } from '../api/browse-queries';
import { nodeQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import { BrowserSearch } from '../components/browser-list';
import { GroomingChip } from '../components/grooming-chip';
import { blockedReason } from '../components/needs-you-cards';
import { mainVerbs } from '../components/node-record';
import { ActionMenu } from '../components/patterns/action-menu';
import { FeedCard } from '../components/patterns/feed/card';
import { CardGrid } from '../components/patterns/feed/card-grid';
import { DayFolds, FinishedRow } from '../components/patterns/feed/day-fold';
import type { FoldDay } from '../components/patterns/feed/day-fold';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import {
  useFeedReturn,
  useFoldReturn,
  useRestoreFeedReturn,
} from '../components/patterns/feed/inspection-return';
import type { FeedReturnView } from '../components/patterns/feed/inspection-return';
import {
  FeedInspectionRows,
  FeedInspectorPanel,
  InspectorToggle,
  useFeedInspection,
} from '../components/patterns/feed/inspector';
import { openName, PreviewRelation } from '../components/patterns/feed/preview-panel';
import type { Preview, PreviewFact } from '../components/patterns/feed/preview-panel';
import { Quiet } from '../components/patterns/feed/quiet';
import { FeedTable, FeedTableRow, useFeedTable } from '../components/patterns/feed/table';
import type { FeedTableParent } from '../components/patterns/feed/table';
import {
  FilterChip,
  ListGroup,
  ListPage,
  ListShowMore,
  PresetChip,
} from '../components/patterns/list-page';
import { ProjectFrame, useFrameOffline } from '../components/project-frame';
import { SizeBadge, StaleBadge } from '../components/signal-badges';
import { StandingChip } from '../components/standing-chip';
import { TaskInspectorActions } from '../components/task-actions';
import { TaskFilterSheet } from '../components/task-filter-sheet';
import { taskRecord } from '../components/task-preview-record';
import { TaskReplyField, useTaskReply } from '../components/task-reply';
import type { ShownReply } from '../components/task-reply';
import { IconButton } from '../components/ui/icon-button';
import { SortIcon } from '../components/ui/icons';
import { Skeleton } from '../components/ui/skeleton';
import { StatusBadge } from '../components/ui/status-badge';
import { dateBoundChips } from '../lib/date-bound-chips';
import { foldByDay } from '../lib/day-folds';
import { byFinishedOrder, finishedAtOf } from '../lib/finished-order';
import { visibleGrooming } from '../lib/grooming';
import { nodeLink } from '../lib/record-url';
import { hasUnsentReply, useUnsentReplies } from '../lib/reply-drafts';
import { STATUS_META, TASK_STATUS_ORDER } from '../lib/status';
import {
  PRESET_LABEL,
  SORT_LABEL,
  TASK_SORTS,
  bySort,
  carriedSelector,
  countLine,
  defaultSort,
  extraFilterCount,
  isTaskSort,
  sortOf,
  taskListFilters,
} from '../lib/task-list';
import type { TaskSort } from '../lib/task-list';
import { openStanding } from '../lib/task-standing';
import { relativeTime } from '../lib/time';
import { useListWindow } from '../lib/use-list-window';
import { useSearchText } from '../lib/use-search-text';
import { useTaskContainer } from '../lib/use-task-container';
import { askWhyHeld } from '../lib/why-held';
import { shippedTime } from '../lib/work-page';
import { tasksRoute } from '../router';
import type { TasksSearch } from '../router';

/** Finished rows a day shows before its Show N more. */
const FINISHED_DAY_CAP = 5;

// The chip vocabulary is the task-closed set (TASK_STATUS_ORDER, 8 words) —
// `new` is container-only, a task never carries it, and the status selector
// rejects it outright (one bad token voids the whole selection server-side).
const isTaskStatusWord = (v: string): v is TaskStatusWord =>
  (TASK_STATUS_ORDER as readonly string[]).includes(v);

/** The union universe selectors (`live`, `terminal`, `all`), which a link can carry. */
type UnionSelector = Exclude<StatusSelector, TaskStatusWord>;

const UNION_LABEL: Record<UnionSelector, string> = {
  all: 'All',
  live: 'Live',
  terminal: 'Finished',
};

const isUnionSelector = (v: string): v is UnionSelector =>
  (STATUS_SELECTOR_VALUES as readonly string[]).includes(v) && !isTaskStatusWord(v);

/** The chip's label for a status a link carries without a preset: its words and unions. */
function statusFilterLabel(status: string): string {
  const labels: string[] = [];
  for (const token of status.split(',').map((t) => t.trim())) {
    let label: string | undefined;
    if (isTaskStatusWord(token)) {
      label = STATUS_META[token].label;
    } else if (isUnionSelector(token)) {
      label = UNION_LABEL[token];
    }
    if (label !== undefined && !labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels.length > 0 ? labels.join(', ') : status;
}

const isFinished = (n: EngineNode) => n.status === 'done' || n.status === 'abandoned';

type TaskGroup = { key: string; label: string; items: EngineNode[] };

/** Live tasks in the list's groups: one per status present, in display order. */
function groupLive(
  items: readonly EngineNode[],
  order: (a: EngineNode, b: EngineNode) => number,
): TaskGroup[] {
  return TASK_STATUS_ORDER.map((word) => ({
    items: items.filter((n) => n.status === word).toSorted(order),
    key: word,
    label: STATUS_META[word].label,
  })).filter((g) => g.items.length > 0);
}

/** The abandon reason a row shows: none when the stored reason is absent or blank. */
function shownReason(node: EngineNode): string | undefined {
  const reason = node.abandonReason?.trim();
  return reason === undefined || reason === '' ? undefined : reason;
}

/** One finished task as a fold's row: its dot, title, and time; an abandoned one says so. */
function finishedRow(node: EngineNode, zone: string): ReactElement {
  return (
    <FinishedRow
      key={node.id}
      to={nodeLink(node.id)}
      status={node.status}
      title={node.title}
      time={shippedTime(finishedAtOf(node), zone)}
      reason={shownReason(node)}
    />
  );
}

/**
 * Finished tasks folded by the day they finished in `zone`, newest day first,
 * rows within a day by finish time. An abandoned task's day
 * can be newer than a done one's, which `foldByDay` sorts out.
 */
function foldDays(items: readonly EngineNode[], zone: string): FoldDay[] {
  return foldByDay(items.toSorted(byFinishedOrder), {
    at: finishedAtOf,
    row: (node) => finishedRow(node, zone),
    zone,
  });
}

/** A task's facts after where it sits: its priority, harness and branch, each when set. */
function taskFacts(node: EngineNode): PreviewFact[] {
  return [
    ...(node.priority == null ? [] : [{ label: 'Priority', value: node.priority }]),
    ...(node.harness == null ? [] : [{ label: 'Harness', value: node.harness }]),
    ...(node.branch == null
      ? []
      : [{ label: 'Branch', value: <span className="font-mono">{node.branch}</span> }]),
  ];
}

/**
 * A live task's desktop inspection: its
 * preview's status, record and facts, with where it sits on its own line under
 * the title (`inspectionContext`) rather than as a fact. The status line gives
 * no age; the record's newest note carries its own. A task blocked on you leads
 * with the block's reason, as its card's preview does, and takes a reply.
 */
function taskInspection(node: EngineNode, reply: ShownReply | undefined): Preview {
  return {
    facts: taskFacts(node),
    id: node.id,
    lead: <StatusBadge status={node.status} />,
    open: nodeLink(node.id),
    ...(reply === undefined
      ? { record: taskRecord(node.id) }
      : {
          reason: blockedReason(reply.task, reply.answers),
          record: taskRecord(node.id, { text: reply.task.reason }),
          // The button sits with the panel's actions.
          reply: { button: null, field: <TaskReplyField {...reply} />, kept: !reply.answers },
        }),
    title: node.title,
  };
}

/** Where a task sits, under its title in the inspector ("In Push Notifications"). */
function inspectionContext(node: EngineNode): string | undefined {
  const parent = node.home?.parentTitle ?? node.home?.parentId;
  return parent == null ? undefined : `In ${parent}`;
}

/** The inspected task's actions, held by the frame's offline decision, which also reads the project. */
function InspectedTaskActions({
  node,
  leaveTo,
  onReplying,
  onWhyHeld,
  reply,
  sent,
}: {
  node: EngineNode;
  reply: ShownReply | undefined;
  leaveTo: RefObject<HTMLElement | null>;
  onReplying: (id: string | null) => void;
  onWhyHeld: (from: HTMLElement) => void;
  sent: (key: string) => (succeeded: boolean) => void;
}) {
  return (
    <TaskInspectorActions
      node={node}
      offline={useFrameOffline()}
      leaveTo={leaveTo}
      {...(reply === undefined ? {} : { reply })}
      onReplying={onReplying}
      onWhyHeld={onWhyHeld}
      sent={sent}
    />
  );
}

/**
 * A live task's card preview: its status line, its record, and where it sits.
 * It has no reason, since the card waits on nobody and the status line gives
 * the status and its age.
 */
function taskPreview(node: EngineNode): Preview {
  const parent =
    node.home?.parentId == null
      ? []
      : [
          {
            label: 'Parent',
            value: (
              <PreviewRelation
                id={node.home.parentId}
                {...(node.home.parentTitle == null ? {} : { title: node.home.parentTitle })}
              />
            ),
          },
        ];
  return {
    ...taskInspection(node, undefined),
    age: relativeTime(node.updatedAt),
    chips: standingChip(node),
    facts: [...parent, ...taskFacts(node)],
  };
}

/** Whether a task reads as going cold: the list read sends no verdicts, so the going-cold preset says what it holds. */
const isCold = (node: EngineNode, goingCold: boolean) => goingCold || node.verdicts?.stale === true;

/** The chip for how a task stands against the rules, or none (`StandingChip`). */
const standingChip = (node: EngineNode) =>
  openStanding(node) === undefined ? undefined : <StandingChip node={node} />;

/** A live task's row chips: its size and grooming, how it stands against the rules, and stale when it is going cold. */
function taskChips(node: EngineNode, cold: boolean): ReactElement | false {
  const size = node.size == null ? null : <SizeBadge size={node.size} />;
  const standing = standingChip(node);
  const hasChips =
    size !== null || cold || visibleGrooming(node) !== undefined || standing !== undefined;
  return (
    hasChips && (
      <>
        {size}
        <GroomingChip node={node} />
        {standing}
        {cold && <StaleBadge />}
      </>
    )
  );
}

/**
 * A live task as a feed card: status, ID, and age, the title, and its size and
 * grooming chips. A task going cold demotes its title and adds the stale chip.
 */
function TaskCard({ node, goingCold }: { node: EngineNode; goingCold: boolean }) {
  const cold = isCold(node, goingCold);
  return (
    <FeedCard
      previewKey={node.id}
      lead={<StatusBadge status={node.status} />}
      id={node.id}
      age={relativeTime(node.updatedAt)}
      title={node.title}
      cold={cold}
      chips={taskChips(node, cold)}
    />
  );
}

/** Link to the task's initiative or phase. Leave the cell empty when the read omits the parent. */
function taskParent(node: EngineNode): FeedTableParent | undefined {
  const parentId = node.home?.parentId;
  if (parentId == null) {
    return undefined;
  }
  const title = node.home?.parentTitle ?? parentId;
  return parentId.includes('-') ? { title, to: nodeLink(parentId) } : { title };
}

/**
 * A live task as a desktop table row: the card's parts in columns, with where it sits in its own.
 * A press on it inspects it.
 */
function TaskRow({ node, goingCold }: { node: EngineNode; goingCold: boolean }) {
  const cold = isCold(node, goingCold);
  return (
    <FeedTableRow
      previewKey={node.id}
      lead={<StatusBadge status={node.status} />}
      id={node.id}
      link={{ name: openName({ id: node.id }), to: nodeLink(node.id) }}
      age={relativeTime(node.updatedAt)}
      title={node.title}
      parent={taskParent(node)}
      cold={cold}
      chips={taskChips(node, cold)}
    />
  );
}

/**
 * The desktop toolbar's Sort: a 36 outline
 * square that opens the list's sorts, the Filter sheet's own, as one choice
 * that applies at once, with the highlight on the sort in force (MMR-944).
 * Its name says that sort.
 */
function SortControl({ sort, onChange }: { sort: TaskSort; onChange: (sort: TaskSort) => void }) {
  return (
    <ActionMenu
      title="Sort"
      openOnChecked
      trigger={
        <IconButton variant="pageOutline" aria-label={`Sort: ${SORT_LABEL[sort]}`}>
          <SortIcon className="size-4.5" />
        </IconButton>
      }
      entries={[
        {
          key: 'sort',
          kind: 'choice',
          label: 'Sort',
          onChange: (value) => {
            if (isTaskSort(value)) {
              onChange(value);
            }
          },
          options: TASK_SORTS.map((value) => ({
            label: SORT_LABEL[value],
            value,
          })),
          value: sort,
        },
      ]}
    />
  );
}

/**
 * `/p/KEY/tasks` — the Tasks list: the count line, the search, the preset as a removable chip and
 * Filter, then the tasks. On a phone live tasks are feed cards grouped by
 * status under headings that pin while their group scrolls, each opening the
 * preview sheet. From 768 they are one table in the groups' order under a
 * compact toolbar, and a row opens the inspector beside it. Finished tasks
 * are rows folded by the day they finished. Every filter is in the URL (`show`, `status`,
 * `q`, `priority`, `size`, `tag`, `sort`), so a link opens the same list; a
 * status a link carries that no Show option holds (`?status=terminal`) still
 * filters, as its own chip. `in` narrows the list to an initiative's or a
 * phase's tasks (MMR-801), as a chip after Filter, once the project tree says
 * what the container holds.
 *
 * On desktop, ↑ and ↓ move the selection, and a double press, Enter on a row
 * or the inspector's Open task opens the full record. Leaving for a record
 * keeps the selection, the inspector, the scroll and focus in this list's
 * history entry, which Back restores. Each
 * project's list starts afresh.
 */
export function TasksPage() {
  const { key: project } = tasksRoute.useParams();
  return <TasksList key={project} project={project} />;
}

function TasksList({ project }: { project: string }) {
  const navigate = useNavigate();
  const search = tasksRoute.useSearch();
  const zone = browserTimeZone();
  const { container, tree, waiting, failed: treeFailed } = useTaskContainer(project, search.in);
  const filters = taskListFilters(search, { container, project, zone });
  const finishedOnly = isFinishedSelection(filters.status);
  // From 768 the live tasks are a table under a compact toolbar; a phone keeps the card stack.
  const table = useFeedTable();
  // What this list's history entry kept for Back; a phone keeps and restores nothing.
  const { kept: entryKept, keep } = useFeedReturn();
  const kept = table ? entryKept : undefined;

  const {
    read: tasks,
    shown,
    hasMore,
    loadingMore,
    loadMoreFailed,
    loadMore,
    windows,
  } = useListWindow(
    filters,
    (count) => ({
      ...tasksBrowserQuery(filters, count),
      enabled: !waiting,
    }),
    kept?.windows,
  );
  // While the tree loads the read's key is the unnarrowed list's, so its cached rows are not this list's.
  const loadedTasks = waiting ? undefined : shown?.items;
  const totalTasks = shown?.total;
  // While the tree loads, the list's read is the unnarrowed one's, so its state is not this list's.
  const frameReads = [...(waiting ? [] : [tasks]), ...(search.in === undefined ? [] : [tree])];
  const searchRef = useRef<HTMLDivElement>(null);
  const filterChip = useRef<HTMLButtonElement>(null);
  const [filtering, setFiltering] = useState(false);

  const setFilter = (partial: Partial<TasksSearch>) =>
    void navigate({
      params: { key: project },
      replace: true,
      search: (prev) => {
        const next = { ...prev, ...partial };
        for (const [k, v] of Object.entries(partial)) {
          if (v === '' || v === undefined) {
            delete (next as Record<string, unknown>)[k];
          }
        }
        return next;
      },
      to: '/p/$key/tasks',
    });

  const [q, setQ] = useSearchText(search.q, (value) => {
    setFilter({ q: value });
  });

  const sort = sortOf(search);
  const { groups, finished, byId } = useMemo(() => {
    const items = loadedTasks ?? [];
    return {
      byId: new Map(items.map((node) => [node.id, node])),
      finished: items.filter(isFinished),
      groups: groupLive(
        items.filter((n) => !isFinished(n)),
        bySort(sort, items),
      ),
    };
  }, [loadedTasks, sort]);
  const days = useMemo(() => foldDays(finished, zone), [finished, zone]);
  const cards = useRef<HTMLDivElement>(null);
  // The table's rows: the groups' order, each sorted within its status.
  const live = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  // One open per visit: a second gesture before the record shows must not push it again.
  const leaving = useRef(false);
  const qc = useQueryClient();
  const listKey = tasksBrowserQuery(filters, windows).queryKey;
  // The day folds' view as it stands, kept with the rest when the list is left (MMR-1017).
  const scope = JSON.stringify([filters, sort]);
  const { foldProps, snapshot } = useFoldReturn(kept);
  const keepList = (view: Pick<FeedReturnView, 'selected' | 'open'>, from: Element | null) => {
    keep(
      {
        ...view,
        windows,
        ...snapshot(),
      },
      from,
    );
  };
  useUnsentReplies();
  // The task whose reply is being typed in More, which the inspector keeps as it does unsent words.
  const [replying, setReplying] = useState<string | null>(null);
  const inspection = useFeedInspection(
    useMemo(() => live.map((node) => node.id), [live]),
    table,
    {
      ...(kept === undefined ? {} : { initial: kept }),
      // A write from the inspector waits for the list's read before it keeps or moves the selection (MMR-976).
      freshAt: () => qc.getQueryState(listKey)?.dataUpdatedAt ?? 0,
      keeps: (key) => key === replying || hasUnsentReply(key),
      listedAt: tasks.dataUpdatedAt,
      onLeave: (from, view) => {
        keepList(view, from);
      },
      onOpen: (key, from, view) => {
        if (leaving.current) {
          return;
        }
        leaving.current = true;
        keepList(view, from);
        void navigate(nodeLink(key));
      },
      scope,
    },
  );
  useRestoreFeedReturn(kept, loadedTasks !== undefined);
  // While a write from the inspector is pending, it keeps showing its task after the task left the list.
  const listedTask = inspection.shown === null ? undefined : byId.get(inspection.shown);
  const [heldTask, setHeldTask] = useState<EngineNode>();
  if (listedTask !== undefined && listedTask !== heldTask) {
    setHeldTask(listedTask);
  }
  const held =
    listedTask === undefined && heldTask !== undefined && heldTask.id === inspection.shown
      ? heldTask
      : undefined;
  // Kept for its unsent reply, the task is read on its own: its block may be gone.
  const { data: away } = useQuery({
    ...nodeQuery(held?.id ?? ''),
    enabled: held !== undefined && hasUnsentReply(held.id),
  });
  const inspected = listedTask ?? (held === undefined ? undefined : { ...held, ...away });
  // While the inspector offers Stage, Start or Unblock, New task steps back to an outline (MMR-974).
  const reply = useTaskReply(inspected);
  const inspectorLeads =
    table &&
    inspected !== undefined &&
    (reply?.answers === true || mainVerbs(inspected, true).length > 0);

  // The chip for the view: the preset, or a status a link carries that no Show option holds.
  // Removing it returns to live tasks, which have no finish time, so the finish-time bounds go too.
  const carried = carriedSelector(search);
  const unbounded = { atOrAfter: undefined, atOrBefore: undefined };
  let chip: { label: string; remove: Partial<TasksSearch> } | undefined;
  if (search.show !== undefined) {
    chip = {
      label: PRESET_LABEL[search.show],
      remove: { ...unbounded, show: undefined, status: undefined },
    };
  } else if (carried !== undefined) {
    chip = { label: statusFilterLabel(carried), remove: { ...unbounded, status: undefined } };
  }

  // On desktop a finished row's plain press keeps the list for Back, as a table row's does (MMR-1017).
  const folds = days.length > 0 && (
    <DayFolds
      key={scope}
      days={days}
      cap={FINISHED_DAY_CAP}
      {...foldProps}
      {...(table ? { onLeave: inspection.leave } : {})}
    />
  );
  const focusSearch = () => searchRef.current?.querySelector('input')?.focus();
  const presetChip =
    chip === undefined ? undefined : (
      <PresetChip
        key="preset"
        label={chip.label}
        onRemove={() => {
          focusSearch();
          setFilter(chip.remove);
        }}
      />
    );
  // The filters a link carried that the Filter sheet does not hold: the container and the date bounds.
  const carriedChips = [
    ...(container === undefined
      ? []
      : [
          <PresetChip
            key="in"
            label={`In ${container.title}`}
            onRemove={() => {
              focusSearch();
              setFilter({ in: undefined });
            }}
          />,
        ]),
    ...dateBoundChips(search, { zone }).map((bound) => (
      <PresetChip
        key={bound.key}
        label={`${bound.lead} ${bound.value}`}
        onRemove={() => {
          focusSearch();
          setFilter({ [bound.key]: undefined });
        }}
      />
    )),
  ];
  // The desktop toolbar keeps Filter whole on its own and strips only the chips that remove a filter.
  const removable = presetChip === undefined ? carriedChips : [presetChip, ...carriedChips];
  const filterButton = (
    <FilterChip
      ref={filterChip}
      open={filtering}
      applied={extraFilterCount(search)}
      onClick={() => {
        setFiltering(true);
      }}
    />
  );
  // A phone's chip row: the preset, Filter, then the carried chips. The desktop toolbar has Filter of its own.
  let chips: ReactNode = (
    <>
      {presetChip}
      {filterButton}
      {carriedChips}
    </>
  );
  if (table) {
    chips = removable.length === 0 ? undefined : removable;
  }

  return (
    <ProjectFrame
      projectKey={project}
      tab="tasks"
      reads={frameReads}
      newTaskOutline={inspectorLeads}
      // Only a container the tree confirms in this project: the sheet takes its project from the parent.
      newTaskHome={container?.id}
    >
      <ListPage
        label="Tasks"
        toolbar={table}
        toolbarEnd={
          <>
            {!finishedOnly && (
              <SortControl
                sort={sort}
                onChange={(next) => {
                  setFilter({ sort: next === defaultSort(search.show) ? undefined : next });
                }}
              />
            )}
            <InspectorToggle inspection={inspection} disabled={live.length === 0} />
          </>
        }
        inspector={
          table &&
          inspected !== undefined && (
            <FeedInspectorPanel
              preview={taskInspection(inspected, reply)}
              shownKey={inspected.id}
              toggleRef={inspection.toggleRef}
              chips={standingChip(inspected)}
              actions={
                <InspectedTaskActions
                  key={inspected.id}
                  node={inspected}
                  leaveTo={inspection.toggleRef}
                  reply={reply}
                  onReplying={setReplying}
                  onWhyHeld={(from) => {
                    askWhyHeld(inspected.id);
                    inspection.open(inspected.id, from, false);
                  }}
                  sent={inspection.sent}
                />
              }
              {...(inspectionContext(inspected) === undefined
                ? {}
                : { context: inspectionContext(inspected) })}
              onClose={() => {
                inspection.close(true);
              }}
              onLeave={(from) => {
                inspection.leave(from);
              }}
            />
          )
        }
        count={
          loadedTasks !== undefined &&
          totalTasks !== undefined &&
          countLine({ show: search.show, status: search.status }, loadedTasks.length, totalTasks)
        }
        search={
          <div ref={searchRef}>
            <BrowserSearch
              compact={table}
              value={q}
              onChange={setQ}
              label="Search tasks"
              placeholder="Search titles and IDs"
            />
          </div>
        }
        filter={table && filterButton}
        chips={chips}
      >
        {(tasks.isPending || waiting) && !treeFailed && loadedTasks === undefined && (
          <Skeleton className="h-40" />
        )}
        {((tasks.isError && !waiting) || treeFailed) && loadedTasks === undefined && (
          <p className="text-meta text-state-red">Unreachable — is the Mimir host running?</p>
        )}
        {loadedTasks !== undefined && loadedTasks.length === 0 && <Quiet>No tasks match.</Quiet>}
        {groups.length > 0 &&
          (table ? (
            <FeedInspectionRows inspection={inspection}>
              <FeedTable captions>
                {live.map((node) => (
                  <TaskRow key={node.id} node={node} goingCold={search.show === 'going-cold'} />
                ))}
              </FeedTable>
            </FeedInspectionRows>
          ) : (
            <FeedPreview
              // When a refetch drops the card that opened the preview, focus a shown card.
              fallbackFocus={() =>
                cards.current?.querySelector<HTMLElement>('[data-slot="feed-card-target"]') ?? null
              }
              preview={(key) => {
                const node = byId.get(key);
                return node === undefined || isFinished(node) ? undefined : taskPreview(node);
              }}
            >
              <div ref={cards}>
                {groups.map((group) => (
                  <ListGroup key={group.key} title={group.label} count={group.items.length}>
                    <CardGrid>
                      {group.items.map((node) => (
                        <TaskCard
                          key={node.id}
                          node={node}
                          goingCold={search.show === 'going-cold'}
                        />
                      ))}
                    </CardGrid>
                  </ListGroup>
                ))}
              </div>
            </FeedPreview>
          ))}
        {/* A finished-only view folds straight under the chips; a mixed one heads them as a group. */}
        {folds !== false &&
          (finishedOnly ? (
            folds
          ) : (
            <ListGroup title="Finished" count={finished.length}>
              {folds}
            </ListGroup>
          ))}
        {hasMore && totalTasks !== undefined && loadedTasks !== undefined && (
          <ListShowMore
            count={Math.min(FINISHED_PAGE_SIZE, totalTasks - loadedTasks.length)}
            noun={finishedOnly ? 'finished tasks' : 'tasks'}
            loading={loadingMore}
            failed={loadMoreFailed}
            onClick={loadMore}
          />
        )}
      </ListPage>
      <TaskFilterSheet
        open={filtering}
        onClose={() => {
          setFiltering(false);
        }}
        project={project}
        search={search}
        container={container}
        waiting={waiting}
        finalFocus={() => filterChip.current}
        onApply={(next) => {
          void navigate({
            params: { key: project },
            replace: true,
            search: next,
            to: '/p/$key/tasks',
          });
        }}
      />
    </ProjectFrame>
  );
}
