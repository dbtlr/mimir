import type { EngineNode, EngineTree, StatusWord } from '@mimir/contract';

import type { NowTask, ShippedTask, WorkReport } from '../api/view-queries';
import type { NeedsYouCard } from '../components/needs-you-deck-model';
import type { ShippedDay } from '../components/patterns/feed/shipped-summary';
import { subtreeOf } from './ancestry';
import { lastSevenDays, shippedDays, statusSince } from './home';
import type { MinuteRow } from './home';
import { taskContainer } from './task-list';
import { childTally, dayOf, isFinishedStatus } from './work-page';

/*
 * The pure derivations behind a project's, initiative's, or phase's Work tab
 * on Home's pattern (ADR 0013, MMR-727 refinement): the Needs you deck kept to
 * the scope, Now's order, Up next and its one unlocks row, Shipped this week
 * split one level down, the spare-minute rows per scope, the parts and their
 * finished fold, the quiet sentence, and when an initiative or phase has Work.
 */

/** What a Work tab is scoped to, as the work read names it. */
export type WorkScope = WorkReport['scope'];

/**
 * The deck's cards that hold a record in the scope's needs-you set (`ids`,
 * the work read's `needsYou` by record ID), in the set's one order. A bundle
 * shows whole, with its full count, when any of its decisions is in scope.
 */
export function scopeCards(cards: readonly NeedsYouCard[], ids: readonly string[]): NeedsYouCard[] {
  const inScope = new Set(ids);
  return cards.filter((card) => card.members.some((id) => inScope.has(id)));
}

/**
 * Now's rows most recent move first, as Home orders them, a row with no time last;
 * the work read lists them by rank. Home's own order, from the review report, still
 * ranks a submitted row with no readable submit time by its start (MMR-s299).
 */
export function latestMoveFirst<Row extends NowTask>(rows: readonly Row[]): Row[] {
  const movedAt = (row: Row) => statusSince(row)?.getTime() ?? 0;
  return rows.toSorted((a, b) => movedAt(b) - movedAt(a));
}

/** How many tasks that can start Up next shows as cards. */
const UP_NEXT_CAP = 3;

type Frontier = WorkReport['frontier'];

/** Up next: the cards that can start, how many can, and the one row for what unlocks next. */
export type UpNext = {
  cards: Frontier['runnable'];
  /** Every task that can start, the head's "N can start". */
  total: number;
  /** The prerequisite whose landing unlocks `count` tasks that wait on it alone. */
  unlocks?: { id: string; count: number };
};

/**
 * Up next from the Frontier: three of the tasks that can start now, and the
 * first next-to-unlock group, in the read's board order, that holds a task
 * waiting on that prerequisite alone, with the count of such tasks. The cards
 * leave out the tasks in `shown`, which a section above already holds, before
 * the cap; the total still counts every task that can start, as the Tasks
 * list's Ready to start, which See all opens, does.
 */
export function upNext(frontier: Frontier, shown: ReadonlySet<string> = new Set()): UpNext {
  const unlocks = frontier.nextToUnlock
    .map(({ prerequisite, tasks }) => ({
      count: tasks.filter(
        (row) => row.awaitingOn.length === 1 && row.awaitingOn[0] === prerequisite.id,
      ).length,
      id: prerequisite.id,
    }))
    .find((group) => group.count > 0);
  return {
    cards: frontier.runnable.filter((row) => !shown.has(row.task.id)).slice(0, UP_NEXT_CAP),
    total: frontier.runnable.length,
    ...(unlocks === undefined ? {} : { unlocks }),
  };
}

/**
 * The tasks the Needs you cards hold: a question's or a blocked task's own
 * card. A bundle holds decisions and a stopped delivery is a delivery, so
 * neither claims a task, though work may be built on them.
 */
export function needsYouTasks(cards: readonly NeedsYouCard[]): Set<string> {
  return new Set(cards.filter((card) => card.preview.open.kind === 'task').map((card) => card.key));
}

/** Now and Up next with each task once, and whether the run rides on its task's Needs you card. */
export type WorkOnce<Row extends NowTask> = { now: Row[]; runInNeedsYou: boolean; next: UpNext };

/**
 * Desktop Work with each task once (ADR 0050, MMR-977 refinement): Needs you
 * claims its tasks first (`needsYou`, its cards' tasks), then Now the rest of
 * what is in flight and the agent's run (`run`, the task it grooms), then Up
 * next what is left that can start, each before its display cap. Until the
 * Needs you read lands (`needsYou` undefined) it claims nothing, so a task
 * keeps its other section rather than vanish. The work read already puts a
 * task in one section; the run is what repeats one, as its row in Now beside
 * its task's question, or once answered beside its task in Up next.
 */
export function workOnce<Row extends NowTask>({
  needsYou,
  firstPage,
  now,
  run,
  frontier,
}: {
  needsYou: ReadonlySet<string> | undefined;
  /** The tasks whose Needs you cards the deck shows on its first page: the run rides only on one of those. */
  firstPage?: ReadonlySet<string> | undefined;
  now: readonly Row[];
  run: string | undefined;
  frontier: Frontier;
}): WorkOnce<Row> {
  const claimed = needsYou ?? new Set<string>();
  const nowRows = now.filter((row) => !claimed.has(row.task.id));
  const shown = new Set([
    ...claimed,
    ...nowRows.map((row) => row.task.id),
    ...(run === undefined ? [] : [run]),
  ]);
  return {
    next: upNext(frontier, shown),
    now: nowRows,
    // The run's row stays in Now until its task's card is shown (ADR 0050, MMR-977 refinement).
    runInNeedsYou: run !== undefined && claimed.has(run) && (firstPage?.has(run) ?? true),
  };
}

/**
 * One container's shipped count on a project's or initiative's Shipped split.
 * A `phase` row opens that phase's Shipped this week (MMR-801); an
 * initiative's direct tasks, or the scope's own, stay plain.
 */
export type ShippedPart = { id: string; name: string; count: number; phase: boolean };

/** How many done tasks a phase's Shipped lists. */
const SHIPPED_TASKS_CAP = 3;

/**
 * Shipped one level down: the containers that hold what shipped, most first,
 * or, on a phase, which has nothing below its tasks, the done tasks themselves.
 */
export type ShippedBreakdown =
  | { kind: 'parts'; rows: ShippedPart[] }
  | { kind: 'tasks'; rows: ShippedTask[] };

export type ShippedSplit = { days: ShippedDay[]; total: number; breakdown: ShippedBreakdown };

/** A container's place in tree order, its title and type, and the container that holds it. */
type Container = { index: number; title: string; type: EngineTree['type']; parent?: string };

/** The containers of `tree` in tree order (each before what it holds), by ID. */
function containerOrder(tree: EngineTree | undefined): Map<string, Container> {
  const order = new Map<string, Container>();
  const walk = (node: EngineTree, parent?: string) => {
    if (node.type !== 'task') {
      order.set(node.id, { index: order.size, parent, title: node.title, type: node.type });
    }
    for (const child of node.children) {
      walk(child, node.id);
    }
  };
  if (tree !== undefined) {
    walk(tree);
  }
  return order;
}

/**
 * The Shipped split's row names. A name two rows share takes the title of the
 * container that holds each, below the scope ("Phase 1 · Console"), so the
 * rows read apart; a unique name stays bare.
 */
function partNames(
  parts: ShippedPart[],
  order: Map<string, Container>,
  scope: string,
): ShippedPart[] {
  const seen = new Map<string, number>();
  for (const part of parts) {
    seen.set(part.name, (seen.get(part.name) ?? 0) + 1);
  }
  return parts.map((part) => {
    const parent = order.get(part.id)?.parent;
    const holder = parent === undefined || parent === scope ? undefined : order.get(parent);
    return (seen.get(part.name) ?? 0) > 1 && holder !== undefined
      ? { ...part, name: `${part.name} · ${holder.title}` }
      : part;
  });
}

/**
 * What the scope shipped in the seven days ending today in `zone`, split one
 * level down. A task's parent is a phase or an initiative, so on a project the
 * split is by phase, a task directly under an initiative counted under that
 * initiative; on an initiative it is by phase, its direct tasks under its own
 * title. A phase lists its done tasks, most recent first, three at most. As on
 * Home, an abandoned task did not ship. Ties keep tree order. Two rows that
 * share a title name what holds each.
 */
export function shippedSplit({
  rows,
  scope,
  tree,
  zone,
  now = Date.now(),
}: {
  rows: readonly ShippedTask[];
  scope: WorkScope;
  tree: EngineTree | undefined;
  zone: string;
  now?: number;
}): ShippedSplit {
  const { days: window } = lastSevenDays(zone, now);
  const inWindow = new Set(window);
  const shipped = rows
    .filter(
      (row) => row.task.status === 'done' && inWindow.has(dayOf(row.finishedAt.getTime(), zone)),
    )
    .toSorted((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime());
  const days = shippedDays(
    shipped.map((row) => row.finishedAt),
    zone,
    now,
  );
  if (scope.kind === 'phase') {
    return {
      breakdown: { kind: 'tasks', rows: shipped.slice(0, SHIPPED_TASKS_CAP) },
      days,
      total: shipped.length,
    };
  }
  const order = containerOrder(tree);
  const counts = new Map<string, number>();
  for (const row of shipped) {
    const part = row.task.parent ?? scope.id;
    counts.set(part, (counts.get(part) ?? 0) + 1);
  }
  const parts = [...counts.entries()]
    .map(([id, count]) => ({
      count,
      id,
      name: id === scope.id ? scope.title : (order.get(id)?.title ?? id),
      phase: order.get(id)?.type === 'phase',
    }))
    .toSorted(
      (a, b) =>
        b.count - a.count ||
        (order.get(a.id)?.index ?? Infinity) - (order.get(b.id)?.index ?? Infinity) ||
        a.id.localeCompare(b.id),
    );
  return {
    breakdown: { kind: 'parts', rows: partNames(parts, order, scope.id) },
    days,
    total: shipped.length,
  };
}

/**
 * When you have a minute, per scope: To groom, Seeds to triage (a project's
 * only, since a seed belongs to a project), Going cold, Waiting on others, and
 * Record health findings (a project's only). Every row opens its list: a
 * project's Seeds to triage and Record health their own, the rest the Tasks
 * list, and an initiative's or phase's rows the Tasks list in that container
 * (MMR-801).
 */
export function scopedMinuteRows({
  work,
  scope,
  project,
  untriaged,
  findings,
}: {
  work: Pick<WorkReport, 'frontier' | 'goingCold'>;
  scope: Pick<WorkScope, 'id' | 'kind'>;
  project: string;
  untriaged: number;
  findings: number;
}): MinuteRow[] {
  const cold = work.goingCold.length;
  const tasksDoor = (show: 'to-groom' | 'waiting-on-others' | 'going-cold') =>
    scope.kind === 'project'
      ? ({ list: 'tasks', project, show } as const)
      : ({ in: scope.id, list: 'tasks', project, show } as const);
  const toGroom = {
    count: work.frontier.toGroom.length,
    door: tasksDoor('to-groom'),
    name: 'To groom',
  };
  const waiting = {
    count: work.frontier.waitingOnOthers.length,
    door: tasksDoor('waiting-on-others'),
    name: 'Waiting on others',
  };
  if (scope.kind !== 'project') {
    return [toGroom, { count: cold, door: tasksDoor('going-cold'), name: 'Going cold' }, waiting];
  }
  return [
    toGroom,
    {
      count: untriaged,
      door: { list: 'seeds', project, show: 'to-triage' },
      name: 'Seeds to triage',
    },
    { count: cold, door: tasksDoor('going-cold'), name: 'Going cold' },
    waiting,
    { count: findings, door: { list: 'doctor', project }, name: 'Record health findings' },
  ];
}

/** One part of a project or initiative: its status, title, and done over total. */
export type Part = { id: string; title: string; status: StatusWord; done: number; total: number };

/** A scope's parts, the live ones in tree order, the finished ones set apart for their fold. */
export type Parts = { noun: 'initiatives' | 'phases'; open: Part[]; finished: Part[] };

/**
 * A part with done over total across its direct children, from `childTally`,
 * the count the sidebar's `tallyOf` shares.
 */
function partOf(node: EngineTree): Part {
  return { id: node.id, status: node.status, title: node.title, ...childTally(node) };
}

/**
 * A project's initiatives or an initiative's phases, in tree order. An
 * initiative's direct tasks are not parts: they already appear above, and a
 * task appears once on a page. A phase, an initiative with no phases, and a
 * scope the tree does not hold (or has not read yet) have no parts.
 */
export function partsOf(tree: EngineTree | undefined, scope: string): Parts | undefined {
  const node = tree === undefined ? undefined : subtreeOf(tree, scope);
  if (node === undefined || (node.type !== 'project' && node.type !== 'initiative')) {
    return undefined;
  }
  const children = node.children.filter((child) => child.type !== 'task').map(partOf);
  if (children.length === 0) {
    return undefined;
  }
  return {
    finished: children.filter((part) => isFinishedStatus(part.status)),
    noun: node.type === 'project' ? 'initiatives' : 'phases',
    open: children.filter((part) => !isFinishedStatus(part.status)),
  };
}

/** The latest finish of a done task in the scope's subtree, or none when no task there was done. */
export function lastFinishedAt(tree: EngineTree | undefined, scope: string): Date | undefined {
  const node = tree === undefined ? undefined : subtreeOf(tree, scope);
  let latest: Date | undefined;
  const walk = (each: EngineTree) => {
    const at = each.completedAt;
    if (each.type === 'task' && each.status === 'done' && at != null) {
      latest = latest === undefined || at > latest ? at : latest;
    }
    for (const child of each.children) {
      walk(child);
    }
  };
  if (node !== undefined) {
    walk(node);
  }
  return latest;
}

/**
 * How many tasks are under `scope` in the tree at any depth, any status: an
 * initiative's or phase's closing "All N tasks" (MMR-801). It counts the tasks
 * sitting directly in the containers the Tasks list's `in` filter reads
 * (`taskContainer`), so the count and the list it opens agree. None for a
 * scope that is no initiative or phase of the tree, or a tree not read yet.
 */
export function tasksUnder(tree: EngineTree | undefined, scope: string): number {
  const container = taskContainer(tree, scope);
  const root = tree === undefined ? undefined : subtreeOf(tree, scope);
  if (container === undefined || root === undefined) {
    return 0;
  }
  const parents = new Set(container.parents);
  let count = 0;
  const walk = (node: EngineTree) => {
    for (const child of node.children) {
      if (child.type === 'task') {
        count += parents.has(node.id) ? 1 : 0;
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return count;
}

/** Whole calendar days in `zone` from `from`'s day to `now`'s. */
function daysBetween(from: Date, now: number, zone: string): number {
  const day = (at: number) => Date.parse(`${dayOf(at, zone)}T00:00:00.000Z`);
  return Math.round((day(now) - day(from.getTime())) / 86_400_000);
}

/**
 * The one sentence that replaces Needs you, Now, Up next, and Shipped when all
 * four are empty, with when the last task in the scope finished, if one ever
 * did.
 */
export function quietSentence({
  lastFinished,
  zone,
  now = Date.now(),
}: {
  lastFinished: Date | undefined;
  zone: string;
  now?: number;
}): string {
  const quiet = 'Nothing is running, ready to start, or waiting on you.';
  if (lastFinished === undefined) {
    return quiet;
  }
  // A finish in the last seven days ships, so a quiet scope's last one is a week or more ago.
  const days = daysBetween(lastFinished, now, zone);
  return `${quiet} The last task finished ${days.toLocaleString('en-US')} ${days === 1 ? 'day' : 'days'} ago.`;
}

/**
 * An initiative or phase has Work when a task is under it (its rollup counts
 * one) or it has parts in the tree. Its rollup leaves out an idle open-ended
 * phase, so the parts are read from the tree.
 */
export function containerHasWork(record: EngineNode, tree: EngineTree | undefined): boolean {
  const tasks = Object.values(record.distribution ?? {}).some((count) => count > 0);
  return tasks || partsOf(tree, record.id) !== undefined;
}
