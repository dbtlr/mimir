import type {
  AnnotationView,
  NodeRef,
  NodeView,
  WorkFrontierTask,
  WorkNeedsYouReason,
  WorkNeedsYouTask,
  WorkNowTask,
  WorkReport,
  WorkScope,
  WorkShippedTask,
  WorkUnlockGroup,
  WorkWaitingTask,
} from '@mimir/contract';

import type { ShownHistoryEntry } from '../body-sections/store';
import type { InstantWindow } from '../dates';
import { recentDaysWindow, withinWindow } from '../dates';
import type { DerivationSet } from '../derive';
import {
  deriveSet,
  findNodeInSet,
  hasUnsettledPrereq,
  isInFlightWord,
  nodeStatusWord,
} from '../derive';
import { notFound, projectNotFound, validation } from '../errors';
import { parseIdentity } from '../ids';
import type { Node } from '../model';
import { isStale } from '../predicates';
import { refuseGuidanceInput } from '../record-refusal';
import type { Store } from '../store';
import { now } from '../time';
import type { LatestLifecycle } from '../transitions/store';
import { recordNeedsYou, byNeedsYouRowOrder } from './needs-you';
import { byRankOrder } from './queries';
import { abandonedOf, buildAwaitingOn, buildNodeView, finishedAtOf } from './view';

/**
 * The work page (MMR-469): the console's per-scope derivation. A scope is a
 * project, or an initiative or phase and its whole subtree; a task has no work
 * page. Rows are tasks, and no section is capped (the page is a working surface, not the
 * orientation digest {@link import('./queries').overviewOf} is).
 */

export type WorkOptions = {
  /** Reference time (ISO-ms-Z) for the shipped window and staleness; defaults to now. */
  asOf?: string;
  /** The caller's IANA zone, which decides where the shipped days begin and end. Required: there is no fallback zone. */
  timeZone: string;
};

/** The shipped window spans this many caller-local calendar days, today included. */
export const SHIPPED_WINDOW_DAYS = 7;

/** The scope's identity, every task beneath it, and every container beneath it (the scope itself excluded). */
type ScopedTasks = { scope: WorkScope; projectKey: string; tasks: Node[]; containers: Node[] };

/** Resolve the scope id to its identity and every task beneath it. */
function resolveWorkScope(set: DerivationSet, id: string): ScopedTasks {
  refuseGuidanceInput({ id });
  const identity = parseIdentity(id);
  if (identity?.kind === 'artifact') {
    throw validation(`${id} is an artifact, not a project, initiative, or phase`);
  }
  if (identity?.kind === 'delivery') {
    throw validation(`${id} is a delivery, not a project, initiative, or phase`);
  }
  if (identity?.kind === 'seed') {
    throw validation(`${id} is a seed, not a project, initiative, or phase`);
  }
  if (identity?.kind === 'project') {
    const project = set.projectByKey.get(identity.key);
    // An archived project reads as absent, like every other view.
    if (project === undefined || project.archived_at !== null) {
      throw projectNotFound(identity.key);
    }
    const nodes = set.nodesByProject.get(project.key) ?? [];
    return {
      containers: nodes.filter((n) => n.type !== 'task'),
      projectKey: project.key,
      scope: { id: project.key, kind: 'project', title: project.name },
      tasks: nodes.filter((n) => n.type === 'task'),
    };
  }
  const root = findNodeInSet(set, id);
  if (root === undefined || set.archivedProjects.has(root.project_id)) {
    throw notFound(`${id} doesn't exist`);
  }
  if (root.type === 'task') {
    throw validation(
      `${id} is a task, not a project, initiative, or phase`,
      'a work page covers a project or a container',
    );
  }
  const tasks: Node[] = [];
  const containers: Node[] = [];
  const pending: Node[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const child of set.childrenByParent.get(node.id) ?? []) {
      if (child.type === 'task') {
        tasks.push(child);
      } else {
        containers.push(child);
        pending.push(child);
      }
    }
  }
  return {
    containers,
    projectKey: root.project_id,
    scope: { id: root.id, kind: root.type, title: root.title },
    tasks,
  };
}

/** Newest `updated_at` first, then lowest seq — a deterministic recency order. */
export const byRecency = (a: Node, b: Node): number =>
  cmpStr(b.updated_at, a.updated_at) || a.seq - b.seq;

/** Ordinal string comparison — the canonical timestamps sort chronologically as text. */
export function cmpStr(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** The needs-you reasons in page order: a block on the operator, then a question. */
export const NEEDS_YOU_REASON_ORDER: readonly WorkNeedsYouReason[] = ['blocked', 'needs_answers'];

/** Needs-you order, shared by the work page, the review page's groups, and its focus queue: reason, then newest first. */
export const byNeedsYouOrder = (
  a: { node: Node; reason: WorkNeedsYouReason },
  b: { node: Node; reason: WorkNeedsYouReason },
): number =>
  NEEDS_YOU_REASON_ORDER.indexOf(a.reason) - NEEDS_YOU_REASON_ORDER.indexOf(b.reason) ||
  byRecency(a.node, b.node);

/**
 * Why a task waits on the operator, or `undefined` when it does not: blocked
 * with an owner of `you`, or a `todo` with no hold whose grooming state is
 * needs-answers. A task under review is work in flight, not waiting on you. The one
 * membership rule for the task rows of the
 * needs-you set that the work page and the review page share. `word` is the task's
 * {@link nodeStatusWord}.
 */
export function needsYouReasonOf(
  node: Node,
  word: ReturnType<typeof nodeStatusWord>,
): WorkNeedsYouReason | undefined {
  if (word === 'blocked' && node.block_owner === 'you') {
    return 'blocked';
  }
  if (node.lifecycle === 'todo' && node.hold === 'none' && node.grooming === 'needs_answers') {
    return 'needs_answers';
  }
  return undefined;
}

/** The statuses a prerequisite can hold and still be "one step away" from done. */
const ONE_STEP_STATUSES = new Set(['in_progress', 'under_review', 'staged', 'ready']);

/**
 * Is this todo task on the frontier — ready, or
 * awaiting only prerequisites that are themselves in flight or ready (at most
 * one step from startable)? A
 * prerequisite that is blocked, parked, or itself awaiting puts the task two or
 * more steps away. Own and ancestor-inherited edges both count, and a
 * prerequisite outside the scope still gates.
 */
function frontierPrereqs(set: DerivationSet, node: Node): NodeRef[] | undefined {
  if (!hasUnsettledPrereq(set, node.id)) {
    return [];
  }
  const awaitingOn = buildAwaitingOn(set, node.id);
  return awaitingOn.every((ref) => ONE_STEP_STATUSES.has(ref.status ?? ''))
    ? awaitingOn
    : undefined;
}

export const latestOf = <T>(items: readonly T[] | undefined): T | undefined => items?.at(-1);

/** What each waiting task asks: its latest note's text, or null without one. */
export async function questionsOf(
  store: Store,
  ids: string[],
): Promise<(id: string) => string | null> {
  const sections = await store.bodySections.readSectionsMany(ids, { annotations: true });
  return (id) => latestOf(sections.get(id)?.annotations)?.content ?? null;
}

/**
 * When the task was reserved or last started: its latest move into in_progress that did not come
 * back from review or staging. A queue, start, and reopen count; a return continues the same
 * run of work.
 */
function startedAtOf(task: Node, history: readonly ShownHistoryEntry[]): string {
  const start = latestOf(
    history.filter(
      (h) =>
        h.kind === 'lifecycle' &&
        (task.lifecycle === 'queued'
          ? h.to === 'queued'
          : h.to === 'in_progress' && h.from !== 'under_review' && h.from !== 'staged'),
    ),
  );
  // The field is required: a start the log holds as no instant falls back to the row's stamp.
  return start?.at ?? task.updated_at;
}

/**
 * When an under-review or staged task last entered review, so a resubmit counts from the latest
 * submit; null for any other status. Falls back to the row's stamp when the log is silent.
 */
function submittedAtOf(task: Node, history: readonly ShownHistoryEntry[]): string | null {
  if (task.lifecycle !== 'under_review' && task.lifecycle !== 'staged') {
    return null;
  }
  const submit = latestOf(history.filter((h) => h.kind === 'lifecycle' && h.to === 'under_review'));
  // A submit the log holds as no instant shows no time, not the row's stamp.
  return submit === undefined ? task.updated_at : submit.at;
}

/**
 * The work page for a project key, or an initiative/phase id (its whole subtree).
 *
 * Sections:
 * - `now`: queued, in-progress, under-review, and staged tasks, with when they were
 *   reserved or started, the latest note, and any linked Scratchpads
 *   (harness/branch/host/session/externalRef ride the task).
 * - `needsYou`: the shared needs-you set, in its one order (`byNeedsYouRowOrder`):
 *   deliveries stopped on you, decisions with work built on them, tasks blocked on
 *   `you`, guidance changes that await a ruling, needs-answers todos (the latest note is the question), then the
 *   remaining provisional decisions; newest first within each kind.
 * - `frontier`: what to start, groom, or wait on. Groomed todo tasks at most
 *   one step from startable: ready ones are `runnable` (`next` order), awaiting
 *   ones are `nextToUnlock`, and a ready one with no rank has no row, as `next`
 *   omits it. `toGroom` is every ungroomed, un-held todo task in scope that is
 *   ready or awaiting, at any distance from startable, in rank order. A
 *   needs-answers task is in `needsYou`, not here. `waitingOnOthers` holds the
 *   tasks blocked with an owner of `others`, oldest update first (blocking
 *   clears rank, so rank order is not available).
 * - `shipped`: done or abandoned during the last 7 caller-local calendar days
 *   (today included, in `timeZone`), newest first.
 * - `goingCold`: every stale task in scope, oldest first. It is the one section
 *   that repeats tasks other sections show; the other sections flag them `stale`.
 *
 * Elsewhere a task appears in one section only, in page order. Parked tasks
 * have no row.
 *
 * The section rules live in {@link classifyWork} and the row builders below, so
 * the review page builds the same rows across projects (MMR-504).
 */
export async function workPageOf(store: Store, id: string, opts: WorkOptions): Promise<WorkReport> {
  const set = deriveSet(await store.loadWorkingSet());
  const { scope, projectKey, tasks, containers } = resolveWorkScope(set, id);
  const asOf = opts.asOf ?? now();
  const shippedWindow = recentDaysWindow(asOf, SHIPPED_WINDOW_DAYS, opts.timeZone);
  const buckets = classifyWork(set, tasks, { asOf, shippedWindow });
  const source = workRowSource(store, set, buckets);

  const needsAnswers = buckets.needsYou
    .filter((n) => n.reason === 'needs_answers')
    .map((n) => n.node.id);
  const [nowRows, questionSections, runnable, shipped, goingCold] = await Promise.all([
    nowRowsOf(source, projectKey),
    store.bodySections.readSectionsMany(needsAnswers, { annotations: true }),
    runnableRowsOf(source),
    shippedRowsOf(source, shippedWindow),
    goingColdRowsOf(source),
  ]);

  const needsYouRows: WorkNeedsYouTask[] = await Promise.all(
    buckets.needsYou.toSorted(byNeedsYouOrder).map(async ({ node, reason }) => ({
      kind: 'task',
      question:
        reason === 'needs_answers'
          ? (latestOf(questionSections.get(node.id)?.annotations)?.content ?? null)
          : null,
      reason,
      stale: buckets.staleIds.has(node.id),
      task: await source.viewOf(node),
    })),
  );

  const toGroom = await Promise.all(
    buckets.toGroom.map((node) =>
      frontierRowOf(source, { awaitingOn: buildAwaitingOn(set, node.id), node }),
    ),
  );
  const waiting: WorkWaitingTask[] = await Promise.all(
    buckets.waitingOnOthers
      .toSorted((a, b) => cmpStr(a.updated_at, b.updated_at) || a.seq - b.seq)
      .map(async (node) => {
        const task = await source.viewOf(node);
        return { blockReason: task.holdReason ?? null, stale: buckets.staleIds.has(node.id), task };
      }),
  );
  const nextToUnlock = await groupByPrerequisite(
    set,
    buckets.frontier.filter((e) => e.awaitingOn.length > 0),
    (entry) => frontierRowOf(source, entry),
  );

  return {
    frontier: { nextToUnlock, runnable, toGroom, waitingOnOthers: waiting },
    goingCold,
    needsYou: [
      ...needsYouRows,
      ...(await recordNeedsYou(store, set, {
        all: scope.kind === 'project',
        phases: new Set([scope.id, ...containers.map((n) => n.id)]),
        project: projectKey,
        tasks: new Set(tasks.map((n) => n.id)),
      })),
    ].toSorted(byNeedsYouRowOrder),
    now: nowRows,
    scope,
    shipped,
  };
}

/** A frontier candidate: a todo task and the prerequisites it awaits. */
type FrontierEntry = { node: Node; awaitingOn: NodeRef[] };

/**
 * A set of tasks sorted into the work page's sections. The one place the
 * section rules live: the work page applies it to one scope's tasks and the
 * review page to every active project's, and a section's rows then follow the
 * same order in both (project key breaks the ties across projects).
 */
export type WorkBuckets = {
  /** Queued, in progress, or under review: the work in flight. */
  now: Node[];
  needsYou: { node: Node; reason: WorkNeedsYouReason }[];
  /** Groomed, todo, un-held tasks at most one step from startable. */
  frontier: FrontierEntry[];
  /** Ungroomed, un-held todo tasks that are ready or awaiting, at any distance from startable. */
  toGroom: Node[];
  /** Blocked with an owner of `others`. */
  waitingOnOthers: Node[];
  /** Done or abandoned at or after the window's start; the exact finish time is settled when rows are built. */
  shippedCandidates: Node[];
  /** Past the stale threshold. */
  stale: Node[];
  staleIds: ReadonlySet<string>;
};

/**
 * Sort `tasks` into sections, in rank order. Each task lands in the first
 * section that claims it (now, needs you, waiting on others, frontier, shipped);
 * a stale task also lands in `stale`. A `shippedWindow` of `undefined` (the
 * caller gave no zone) claims no shipped candidates. Pure: no store reads.
 */
export function classifyWork(
  set: DerivationSet,
  tasks: readonly Node[],
  opts: { asOf: string; shippedWindow: InstantWindow | undefined },
): WorkBuckets {
  const staleIds = new Set<string>();
  const buckets: WorkBuckets = {
    frontier: [],
    needsYou: [],
    now: [],
    shippedCandidates: [],
    stale: [],
    staleIds,
    toGroom: [],
    waitingOnOthers: [],
  };
  for (const node of tasks.toSorted(byRankOrder(set))) {
    const word = nodeStatusWord(set, node);
    const needsYouReason = needsYouReasonOf(node, word);
    if (isInFlightWord(word)) {
      buckets.now.push(node);
    } else if (needsYouReason !== undefined) {
      buckets.needsYou.push({ node, reason: needsYouReason });
    } else if (word === 'blocked' && node.block_owner === 'others') {
      buckets.waitingOnOthers.push(node);
    } else if (node.lifecycle === 'todo' && node.hold === 'none') {
      if (node.grooming === 'groomed') {
        const awaitingOn = frontierPrereqs(set, node);
        if (awaitingOn !== undefined) {
          buckets.frontier.push({ awaitingOn, node });
        }
      } else if (word === 'ready' || word === 'awaiting') {
        buckets.toGroom.push(node);
      }
    } else if (
      opts.shippedWindow !== undefined &&
      (node.lifecycle === 'done' || node.lifecycle === 'abandoned')
    ) {
      // Prefilter on the stamp that moves at (or after) the finish; the exact
      // time is settled when the rows are built. `completed_at` is the done
      // stamp; an abandon only touches `updated_at`.
      const stamp =
        node.lifecycle === 'done' ? (node.completed_at ?? node.updated_at) : node.updated_at;
      if (stamp >= (opts.shippedWindow.from?.at ?? '')) {
        buckets.shippedCandidates.push(node);
      }
    }
    if (isStale(set, node, { asOf: opts.asOf })) {
      buckets.stale.push(node);
      staleIds.add(node.id);
    }
  }
  return buckets;
}

/** What the row builders read: the store, the derivation, the buckets, and a per-call view cache. */
export type WorkRowSource = {
  store: Store;
  set: DerivationSet;
  buckets: WorkBuckets;
  /** The node's view, built once per call: a task can sit in several rows. */
  viewOf: (node: Node) => Promise<NodeView>;
};

export function workRowSource(
  store: Store,
  set: DerivationSet,
  buckets: WorkBuckets,
): WorkRowSource {
  const views = new Map<string, Promise<NodeView>>();
  const viewOf = (node: Node): Promise<NodeView> => {
    const cached = views.get(node.id);
    if (cached !== undefined) {
      return cached;
    }
    const view = buildNodeView(store.bodySections, store.artifacts, set, node);
    views.set(node.id, view);
    return view;
  };
  return { buckets, set, store, viewOf };
}

/**
 * The `now` rows, in rank order: start time, latest note, and linked
 * Scratchpads. `scratchpadProject` narrows the Scratchpad read to one project;
 * omit it to read every project's in one query.
 */
export async function nowRowsOf(
  source: WorkRowSource,
  scratchpadProject?: string,
): Promise<WorkNowTask[]> {
  const { store, buckets } = source;
  const [sections, scratchpads] = await Promise.all([
    store.bodySections.readSectionsMany(
      buckets.now.map((n) => n.id),
      { annotations: true, shownHistory: true },
    ),
    buckets.now.length === 0 ? Promise.resolve([]) : store.scratchpads.list(scratchpadProject),
  ]);
  return Promise.all(
    buckets.now.map(async (node) => {
      const nodeSections = sections.get(node.id);
      const note: AnnotationView | undefined = latestOf(nodeSections?.annotations);
      return {
        latestNote: note ?? null,
        scratchpads: scratchpads
          .filter((pad) => pad.anchors.includes(node.id))
          .map((pad) => ({ id: pad.id, title: pad.title })),
        stale: buckets.staleIds.has(node.id),
        startedAt: startedAtOf(node, nodeSections?.shownHistory ?? []),
        submittedAt: submittedAtOf(node, nodeSections?.shownHistory ?? []),
        task: await source.viewOf(node),
      };
    }),
  );
}

/** A frontier row for a candidate task. */
export async function frontierRowOf(
  source: WorkRowSource,
  entry: FrontierEntry,
): Promise<WorkFrontierTask> {
  return {
    awaitingOn: entry.awaitingOn.map((ref) => ref.id),
    stale: source.buckets.staleIds.has(entry.node.id),
    task: await source.viewOf(entry.node),
  };
}

/** Whether a frontier entry is runnable: groomed, ready, and ranked, `next`'s selection. */
export const isRunnable = (e: FrontierEntry): boolean =>
  e.node.grooming === 'groomed' && e.awaitingOn.length === 0 && e.node.rank !== null;

/** `frontier.runnable`: the runnable entries, in rank order. */
function runnableRowsOf(source: WorkRowSource): Promise<WorkFrontierTask[]> {
  return Promise.all(
    source.buckets.frontier.filter(isRunnable).map((entry) => frontierRowOf(source, entry)),
  );
}

/** A task that finished inside the shipped window: when, and for an abandon, why. */
export type Finish = { node: Node; finishedAt: string; abandonReason: string | null };

/**
 * The shipped candidates that finished inside `window`, newest first. An
 * abandoned task finished at its abandon ({@link abandonedOf} over `latest`,
 * its latest lifecycle transition); a done task at `completed_at`. The higher
 * seq (created later, so most likely finished later) breaks a same-millisecond
 * tie, then the project key, so the order is total across projects.
 */
export function finishesIn(
  candidates: readonly Node[],
  latest: ReadonlyMap<string, LatestLifecycle>,
  window: InstantWindow,
): Finish[] {
  const finishes: Finish[] = [];
  for (const node of candidates) {
    const abandoned =
      node.lifecycle === 'abandoned' ? abandonedOf(node, latest.get(node.id)) : undefined;
    const finishedAt = finishedAtOf(node, latest.get(node.id));
    if (withinWindow(window, finishedAt)) {
      finishes.push({ abandonReason: abandoned?.reason ?? null, finishedAt, node });
    }
  }
  return finishes.toSorted(
    (a, b) =>
      cmpStr(b.finishedAt, a.finishedAt) ||
      b.node.seq - a.node.seq ||
      cmpStr(a.node.project_id, b.node.project_id),
  );
}

/** The `shipped` rows inside `window`, in {@link finishesIn} order. */
export async function shippedRowsOf(
  source: WorkRowSource,
  window: InstantWindow | undefined,
): Promise<WorkShippedTask[]> {
  const { store, buckets } = source;
  if (window === undefined) {
    return [];
  }
  const latest = await store.transitions.latestLifecycle(
    buckets.shippedCandidates.filter((n) => n.lifecycle === 'abandoned').map((n) => n.id),
  );
  return Promise.all(
    finishesIn(buckets.shippedCandidates, latest, window).map(
      async ({ abandonReason, finishedAt, node }) => ({
        abandonReason,
        finishedAt,
        stale: buckets.staleIds.has(node.id),
        task: await source.viewOf(node),
      }),
    ),
  );
}

/**
 * The `going_cold` views: every stale task, oldest `updated_at` first, then
 * lowest seq (one work page reads one project, so the seq is unique). They
 * repeat tasks other sections show; those rows carry `stale` too.
 */
function goingColdRowsOf(source: WorkRowSource): Promise<NodeView[]> {
  return Promise.all(
    source.buckets.stale
      .toSorted((a, b) => cmpStr(a.updated_at, b.updated_at) || a.seq - b.seq)
      .map(source.viewOf),
  );
}

/** The project key of a `KEY-seq` node id. */
export const projectKeyOf = (id: string): string => id.slice(0, id.lastIndexOf('-'));

/**
 * Group groomed-and-awaiting tasks by the prerequisite each waits on. A task
 * waiting on several in-frontier prerequisites appears under EACH of them, so
 * whichever prerequisite lands first shows what it is holding up. Groups follow
 * the prerequisites' board order; tasks inside a group keep rank order.
 */
async function groupByPrerequisite(
  set: DerivationSet,
  entries: readonly { node: Node; awaitingOn: NodeRef[] }[],
  rowOf: (entry: { node: Node; awaitingOn: NodeRef[] }) => Promise<WorkFrontierTask>,
): Promise<WorkUnlockGroup[]> {
  const groups = new Map<string, { prerequisite: NodeRef; entries: (typeof entries)[number][] }>();
  for (const entry of entries) {
    for (const prerequisite of entry.awaitingOn) {
      const group = groups.get(prerequisite.id);
      if (group === undefined) {
        groups.set(prerequisite.id, { entries: [entry], prerequisite });
      } else {
        group.entries.push(entry);
      }
    }
  }
  const rankOrder = byRankOrder(set);
  const ordered = [...groups.values()].toSorted((a, b) => {
    const left = set.nodeById.get(a.prerequisite.id);
    const right = set.nodeById.get(b.prerequisite.id);
    return left === undefined || right === undefined ? 0 : rankOrder(left, right);
  });
  return Promise.all(
    ordered.map(async (group) => ({
      prerequisite: {
        id: group.prerequisite.id,
        status: group.prerequisite.status,
        title: group.prerequisite.title,
      },
      tasks: await Promise.all(group.entries.map(rowOf)),
    })),
  );
}
