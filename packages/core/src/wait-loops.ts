import type { Dependency, Node } from './model';

/**
 * Loops of waits: tasks that would hold each other up for good. A task waits on
 * its own prerequisites and on those of every container above it, and a
 * container waits on the tasks under it. Such a loop never breaks a read, so
 * nothing else reports it: its tasks read `awaiting` and never become ready.
 *
 * Each check asks whether the write's own new wait leads back to where it
 * starts. A loop a board already holds is left alone, so a write beside it works.
 */

/** What a check reads: the board with the write's nodes in place. Archived projects count as live. */
export type WaitBoard = {
  readonly nodes: readonly Pick<Node, 'id' | 'lifecycle' | 'parent_id' | 'type'>[];
  readonly edges: readonly Dependency[];
};

/** One wait of a loop: `task` waits on `on`, by the dependency that `via`, itself or a container above it, declares. */
type Wait = { readonly task: string; readonly via: string; readonly on: string };

/** The waits of a loop in order: each one's `on` is, or holds, the next one's task, and the last leads to the first. */
export type WaitLoop = readonly Wait[];

/** A node settling, or work under it starting. A task settles once it starts, and starts once what it waits on settles. */
type Point = { readonly id: string; readonly at: 'settle' | 'start' };

const settle = (id: string): Point => ({ at: 'settle', id });
const start = (id: string): Point => ({ at: 'start', id });
const keyOf = ({ at, id }: Point) => `${at} ${id}`;

/** The loop that `id` waiting on `onId` would close. */
export function loopByDependency(board: WaitBoard, id: string, onId: string): WaitLoop | undefined {
  return loopOf(board, pathBetween(board, settle(onId), start(id)));
}

/**
 * The loop that `id` closes where it now stands, moved from under `fromId`. Only
 * the containers it was not in before count: a loop through one it was already
 * in is the board's own.
 */
export function loopByMove(
  board: WaitBoard,
  id: string,
  fromId: string | null,
): WaitLoop | undefined {
  const parents = new Map(board.nodes.map((node) => [node.id, node.parent_id]));
  const lineage = (from: string | null): string[] => {
    const ids: string[] = [];
    for (let at = from; at !== null; at = parents.get(at) ?? null) {
      ids.push(at);
    }
    return ids;
  };
  const before = new Set(lineage(fromId));
  const now = lineage(parents.get(id) ?? null);
  const joined = now.filter((container) => !before.has(container));
  const [parent] = joined;
  if (parent === undefined) {
    return undefined;
  }
  // Each container it joined now waits on it. The one above them already did, so the way
  // from there down to it is not new; every other way through that one is.
  const top = joined.at(-1) ?? parent;
  const above = parents.get(top) ?? null;
  const known = above === null ? undefined : { from: settle(above), to: settle(top) };
  const held = pathBetween(board, settle(id), settle(parent), known);
  if (held !== undefined) {
    return loopOf(board, held);
  }
  // And it now waits on what each of them waits on.
  for (const [at, container] of joined.entries()) {
    for (const edge of board.edges.filter(({ node_id }) => node_id === container)) {
      const path = pathBetween(board, settle(edge.depends_on_node_id), start(id));
      if (path !== undefined) {
        return loopOf(board, [...joined.slice(0, at + 1).map(start), ...path]);
      }
    }
  }
  return undefined;
}

/** The loop that the new task `id` closes. */
export function loopByTask(board: WaitBoard, id: string): WaitLoop | undefined {
  return loopOf(board, pathBetween(board, start(id), settle(id)));
}

/**
 * The shortest way from one point to another, both included, that does not take
 * the step `without`. A list and no recursion, so a long chain fits.
 */
function pathBetween(
  board: WaitBoard,
  from: Point,
  to: Point,
  without?: { readonly from: Point; readonly to: Point },
): Point[] | undefined {
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  const children = Map.groupBy(board.nodes, (node) => node.parent_id);
  const prereqs = Map.groupBy(board.edges, (edge) => edge.node_id);

  const needs = ({ at, id }: Point): Point[] => {
    const node = nodes.get(id);
    if (node === undefined) {
      return [];
    }
    if (at === 'start') {
      const own = (prereqs.get(id) ?? []).map((edge) => settle(edge.depends_on_node_id));
      return node.parent_id === null ? own : [...own, start(node.parent_id)];
    }
    if (node.type !== 'task') {
      return (children.get(id) ?? []).map((child) => settle(child.id));
    }
    // A finished task holds nothing up.
    return node.lifecycle === 'done' || node.lifecycle === 'abandoned' ? [] : [start(id)];
  };

  const cameFrom = new Map<string, Point | undefined>([[keyOf(from), undefined]]);
  const reached = [from];
  // The loop reads what it pushes, so it ends once nothing new is reached.
  for (const point of reached) {
    if (keyOf(point) === keyOf(to)) {
      const path: Point[] = [];
      for (let step: Point | undefined = point; step; step = cameFrom.get(keyOf(step))) {
        path.push(step);
      }
      return path.toReversed();
    }
    for (const next of needs(point)) {
      const left =
        without !== undefined &&
        keyOf(point) === keyOf(without.from) &&
        keyOf(next) === keyOf(without.to);
      if (!left && !cameFrom.has(keyOf(next))) {
        cameFrom.set(keyOf(next), point);
        reached.push(next);
      }
    }
  }
  return undefined;
}

/** The waits along a closed path, from the wait the write adds or, when it adds none, from the first task on the path. */
function loopOf(board: WaitBoard, path: readonly Point[] | undefined): WaitLoop | undefined {
  if (path === undefined) {
    return undefined;
  }
  const tasks = new Set(board.nodes.filter((node) => node.type === 'task').map((node) => node.id));
  // Only a task goes from settling to starting, so each wait begins at one starting.
  const begins = ({ at, id }: Point) => at === 'start' && tasks.has(id);
  // A path that ends on a start ends inside the wait the write adds: begin with that one.
  const first = path.at(-1)?.at === 'start' ? path.findLastIndex(begins) : path.findIndex(begins);
  const waits: Wait[] = [];
  let task = '';
  let via = '';
  for (const point of [...path.slice(first), ...path.slice(0, first)]) {
    if (begins(point)) {
      task = point.id;
    }
    if (point.at === 'start') {
      via = point.id;
    } else if (via !== '') {
      waits.push({ on: point.id, task, via });
      via = '';
    }
  }
  return waits;
}

/** How many records a refusal names before it counts the rest. */
const NAMED = 5;

/** The loop in words: `MMR-4 waits on MMR-5, which waits on MMR-2 through MMR-3, which holds MMR-4`. */
export function wordLoop(loop: WaitLoop, nameOf: (id: string) => string): string {
  const [first] = loop;
  if (first === undefined) {
    return '';
  }
  const steps = loop.flatMap(({ on, task, via }, at) => {
    const next = loop[at + 1]?.task ?? first.task;
    return [
      { id: on, words: `${at === 0 ? '' : ', which'} waits on ${nameOf(on)}` },
      ...(via === task ? [] : [{ id: via, words: ` through ${nameOf(via)}` }]),
      ...(next === on ? [] : [{ id: next, words: `, which holds ${nameOf(next)}` }]),
    ];
  });
  const all = new Set([first.task, ...steps.map(({ id }) => id)]);
  if (all.size <= NAMED + 1) {
    return `${nameOf(first.task)}${steps.map(({ words }) => words).join('')}`;
  }
  const named = new Set([first.task]);
  let text = nameOf(first.task);
  for (const { id, words } of steps) {
    if (!named.has(id) && named.size === NAMED) {
      break;
    }
    named.add(id);
    text += words;
  }
  return `${text}, and so on through ${String(all.size - named.size)} more back to ${nameOf(first.task)}`;
}
