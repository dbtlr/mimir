import type { StatusWord } from '@mimir/contract';

import { isDeliveryMember } from './deliveries/membership';
import { MimirError, invariant } from './errors';
import { standingOf } from './guidance/task-standing';
import type { Standing } from './guidance/task-standing';
import { parseId } from './ids';
import type { Node, Project } from './model';
import { interpret, tally, taskStatus } from './status';
import type { Distribution } from './status';
import type { WorkingSet } from './store';

/**
 * The live-derivation layer: a node's Status word, the rollup distribution, and
 * the completeness notion the dependency predicates rest on. Everything here is
 * computed on read — never stored — as **pure
 * functions over one working-set snapshot**: callers load
 * the set once per view and derive in memory, never per-node queries.
 */

/**
 * A working set indexed for derivation, with a per-snapshot status-word memo —
 * the set is an immutable snapshot, so each node's word is computed once and
 * whole-board derivation is O(N). Build one per view via {@link deriveSet};
 * after a mutation, derive from a fresh set.
 */
export type DerivationSet = {
  readonly ws: WorkingSet;
  readonly nodeById: ReadonlyMap<string, Node>;
  /** Project key → its Project — the by-key index {@link findProjectInSet} resolves
   * against, so a project lookup is O(1) rather than a linear `projects.find` scan
   * (the seed resolving seam does one per view; MMR-251). */
  readonly projectByKey: ReadonlyMap<string, Project>;
  readonly childrenByParent: ReadonlyMap<string, readonly Node[]>;
  readonly nodesByProject: ReadonlyMap<string, readonly Node[]>;
  /** node id → its own prerequisite node ids (`depends_on`). */
  readonly prereqsByNode: ReadonlyMap<string, readonly string[]>;
  /** node id → the node ids that depend on it. */
  readonly dependentsByNode: ReadonlyMap<string, readonly string[]>;
  /** Archived project ids — their nodes read as absent / settled. */
  readonly archivedProjects: ReadonlySet<string>;
  /** Per-snapshot memo + recursion guard — internal to this module. */
  readonly memo: Map<string, StatusWord>;
  /** Per-snapshot memo for the *raw* container word (pre open-ended coercion) —
   * feeds the transparency test without paying the child walk twice (MMR-204). */
  readonly rawMemo: Map<string, StatusWord>;
  /** The nodes being derived now, for the loop guard and the depth limit. */
  readonly inFlight: Set<string>;
  /**
   * Visit every prerequisite, past the first unsettled one. A word needs only the
   * first, but a loop behind a later one breaks reads once the first settles.
   */
  readonly visitsEveryPrereq?: true;
};

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

/** Index a working set for derivation. */
export function deriveSet(ws: WorkingSet): DerivationSet {
  const childrenByParent = new Map<string, Node[]>();
  const nodesByProject = new Map<string, Node[]>();
  for (const node of ws.nodes) {
    if (node.parent_id !== null) {
      push(childrenByParent, node.parent_id, node);
    }
    push(nodesByProject, node.project_id, node);
  }
  const prereqsByNode = new Map<string, string[]>();
  const dependentsByNode = new Map<string, string[]>();
  for (const edge of ws.edges) {
    push(prereqsByNode, edge.node_id, edge.depends_on_node_id);
    push(dependentsByNode, edge.depends_on_node_id, edge.node_id);
  }
  // Preserve numeric node ordering even though identity is the canonical stem.
  for (const list of prereqsByNode.values()) {
    list.sort(compareNodeIds);
  }
  return {
    archivedProjects: new Set(ws.projects.filter((p) => p.archived_at !== null).map((p) => p.key)),
    childrenByParent,
    dependentsByNode,
    inFlight: new Set(),
    memo: new Map(),
    nodeById: new Map(ws.nodes.map((n) => [n.id, n])),
    nodesByProject,
    prereqsByNode,
    projectByKey: new Map(ws.projects.map((p) => [p.key, p])),
    rawMemo: new Map(),
    ws,
  };
}

/**
 * The derivation-cycle invariant: container dependencies can close a loop the
 * same-lineage and dependency-cycle guards don't see (a task awaiting a
 * container whose rollup depends back on the task's own container). Reads
 * surface it as a diagnosable `invariant`; the depend/move guards catch it by
 * type to reject the write that would close the loop (MMR-140).
 */
export class DerivationCycleError extends MimirError {
  constructor(nodeId: string) {
    super('invariant', `derivation cycle through container dependencies at node ${nodeId}`);
    this.name = 'DerivationCycleError';
  }
}

/** How far a derivation looks: to the first open prerequisite, as reads do, or at every one. */
type PrereqWalk = 'every' | 'first';
const WALKS: readonly PrereqWalk[] = ['first', 'every'];

/**
 * Does deriving `nodeId`'s word over this snapshot hit a container-dependency
 * cycle? Archived projects are treated as **live** here: the read path skips an
 * archived prerequisite, so a loop threaded through an
 * archived container would lie dormant and detonate on unarchive — prevention
 * counts it as real.
 */
function nodeHitsDerivationCycle(ws: WorkingSet, nodeId: string, walk: PrereqWalk): boolean {
  const live = deriveSet({
    ...ws,
    projects: ws.projects.map((p) => (p.archived_at === null ? p : { ...p, archived_at: null })),
  });
  const set: DerivationSet = walk === 'every' ? { ...live, visitsEveryPrereq: true } : live;
  const node = set.nodeById.get(nodeId);
  if (node === undefined) {
    return false;
  }
  try {
    nodeStatusWord(set, node);
    return false;
  } catch (error) {
    if (error instanceof DerivationCycleError) {
      return true;
    }
    throw error;
  }
}

/**
 * Would applying a write turn `nodeId`'s word underivable with a
 * container-dependency cycle? The guards on depend, on move, and on a new task
 * call this with the snapshot as loaded (`before`) and with the write applied
 * (`after`), so prevention reuses the runtime detection in {@link nodeStatusWord},
 * and no parallel graph walk can drift from it.
 *
 * Only the written node's word is derived: any cycle the write introduces
 * passes through it (a new edge gates the dependent's own subtree; a re-parent
 * rewires only the moved subtree's lineage), so the traversal stays local to
 * the affected subgraph. Both walks are compared, each with itself: the full one
 * finds a loop hidden behind an open prerequisite, and the one reads make still
 * finds an open loop on a board that already hides another. The `before` baseline
 * keeps a pre-existing cycle in legacy data from rejecting writes that don't make
 * anything worse.
 */
export function writeIntroducesDerivationCycle(
  before: WorkingSet,
  after: WorkingSet,
  nodeId: string,
): boolean {
  return WALKS.some(
    (walk) =>
      nodeHitsDerivationCycle(after, nodeId, walk) &&
      !nodeHitsDerivationCycle(before, nodeId, walk),
  );
}

/**
 * Resolve an external `KEY-seq` id to its node against the working-set
 * snapshot. Returns `undefined` for a malformed id or an
 * unknown key/seq; a node in an archived project still resolves (the caller
 * applies the hiding).
 */
export function findNodeInSet(set: DerivationSet, id: string): Node | undefined {
  return parseId(id) === null ? undefined : set.nodeById.get(id);
}

/** Resolve a project `KEY` to its Project against the working-set snapshot — the
 * in-memory twin of a `project`-by-key row read; `undefined` for an unknown key.
 * The by-key sibling of {@link findNodeInSet}. */
export function findProjectInSet(set: DerivationSet, key: string): Project | undefined {
  return set.projectByKey.get(key);
}

/** How a task stands against its project's rules, off the same snapshot as its status. */
export function taskStanding({ ws }: DerivationSet, task: Node): Standing {
  return standingOf(ws.settledRules.get(task.project_id) ?? [], ws.taskChecks.get(task.id));
}

/** Terminal = a decided end state. `abandoned` counts as terminal (and never freezes a parent). */
export function isTerminalWord(word: StatusWord): boolean {
  return word === 'done' || word === 'abandoned';
}

/**
 * In flight = reserved, under way, or at its review gate, furthest along first. The
 * overview's in-flight list and the
 * work page's Now share this one rule, so their counts agree.
 */
export const IN_FLIGHT_WORDS = [
  'in_progress',
  'under_review',
  'staged',
  'queued',
] as const satisfies readonly StatusWord[];

export function isInFlightWord(word: StatusWord): boolean {
  return IN_FLIGHT_WORDS.some((inFlight) => inFlight === word);
}

/** Idle = no live work under the node: an all-terminal rollup, or empty (`new`). */
function isIdleWord(word: StatusWord): boolean {
  return isTerminalWord(word) || word === 'new';
}

/**
 * A container's *raw* rollup word — `interpret` over its contributing children,
 * **before** the open-ended coercion {@link nodeStatusWord} applies. The
 * transparency test needs the uncoerced word (an idle open-ended container reads
 * `ready`, which would otherwise look live), so it is memoized separately. Tasks
 * have no rollup — callers only pass containers. (MMR-204)
 */
function rawContainerWord(set: DerivationSet, node: Node): StatusWord {
  const cached = set.rawMemo.get(node.id);
  if (cached !== undefined) {
    return cached;
  }
  const raw = interpret(childDistribution(set, node.id));
  set.rawMemo.set(node.id, raw);
  return raw;
}

/**
 * A "transparent" container (MMR-204): an open-ended phase/initiative with no
 * live children (idle rollup or empty). It drops out of its parent's rollup
 * distribution entirely, so a standing home (Bugs, Polish, Ideas) never strands
 * a normal ancestor from auto-closing. With live children it is not transparent
 * and tallies its word normally.
 */
function isTransparentOpenEnded(set: DerivationSet, node: Node): boolean {
  return (
    node.type !== 'task' && node.open_ended === true && isIdleWord(rawContainerWord(set, node))
  );
}

/**
 * Is a node "settled" for dependency purposes — i.e. it no longer holds up work
 * that depends on it? A task is settled iff its lifecycle is terminal; a
 * non-leaf iff its **derived word** is terminal.
 *
 * A dependency is satisfied when its prerequisite is **terminal**, so an
 * abandoned prerequisite cannot strand a dependent forever.
 *
 * The container branch routes through {@link nodeStatusWord} (not the raw
 * `interpret`) so settledness tracks the *displayed* word: an **open-ended**
 * container's word is never terminal (MMR-204), so a standing home never
 * satisfies a dependency — the honest reading, matching the non-terminal `ready`
 * it shows rather than the all-terminal rollup underneath. For a normal container
 * the two are identical.
 */
export function isNodeSettled(
  set: DerivationSet,
  node: Pick<Node, 'id' | 'type' | 'lifecycle'>,
): boolean {
  if (node.type === 'task') {
    return node.lifecycle === 'done' || node.lifecycle === 'abandoned';
  }
  const full = set.nodeById.get(node.id);
  return full !== undefined && isTerminalWord(nodeStatusWord(set, full));
}

/** A staged prerequisite counts only for a direct edge within one delivery. */
export function countsBySameDelivery(
  set: DerivationSet,
  prerequisite: Node,
  dependentId: string,
): boolean {
  const dependent = set.nodeById.get(dependentId);
  return (
    prerequisite.type === 'task' &&
    (prerequisite.lifecycle === 'under_review' || prerequisite.lifecycle === 'staged') &&
    dependent?.type === 'task' &&
    prerequisite.delivery === dependent.delivery &&
    isDeliveryMember(prerequisite, set.ws.deliveries.get(prerequisite.delivery ?? '')) &&
    isDeliveryMember(dependent, set.ws.deliveries.get(dependent.delivery ?? ''))
  );
}

/** Relative settledness for a declared edge; container edges keep their node-only rule. */
export function isPrereqSettled(
  set: DerivationSet,
  prerequisite: Node,
  dependentId: string,
): boolean {
  return isNodeSettled(set, prerequisite) || countsBySameDelivery(set, prerequisite, dependentId);
}

/** A node and all of its ancestors (walking `parent_id` to the root). */
export function lineageIds(set: DerivationSet, nodeId: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = nodeId;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    ids.push(cur);
    cur = set.nodeById.get(cur)?.parent_id ?? null;
  }
  return ids;
}

/** Direct dependents still waiting on this prerequisite, excluding archived projects. */
export function* walkWaitingDependents(set: DerivationSet, prerequisite: Node): Generator<Node> {
  for (const dependentId of set.dependentsByNode.get(prerequisite.id) ?? []) {
    const dependent = set.nodeById.get(dependentId);
    if (
      dependent !== undefined &&
      !set.archivedProjects.has(dependent.project_id) &&
      !isNodeSettled(set, dependent) &&
      !isPrereqSettled(set, prerequisite, dependentId)
    ) {
      yield dependent;
    }
  }
}

/**
 * The mirror of inherited prerequisites: the unsettled dependents still
 * awaiting one of an unsettled task's ancestors, each with the ancestor (`via`)
 * that carries the edge, nearest ancestor first, possibly repeating a
 * dependent reached through two ancestors. A dependent awaits the ancestor by
 * the same {@link isPrereqSettled} rule that gates it, so this task is part of
 * what that dependent waits on. Nothing for a settled task or a container: a
 * container keeps its own-edge rule. A dependent in an archived project reads
 * as absent, as it does in the `deps` facet and in `awaiting`.
 */
export function* walkInheritedDependents(
  set: DerivationSet,
  node: Node,
): Generator<{ dependent: Node; via: string }> {
  if (node.type !== 'task' || isNodeSettled(set, node)) {
    return;
  }
  for (const ancestorId of lineageIds(set, node.id).slice(1)) {
    const ancestor = set.nodeById.get(ancestorId);
    if (ancestor === undefined) {
      continue;
    }
    for (const dependent of walkWaitingDependents(set, ancestor)) {
      yield { dependent, via: ancestorId };
    }
  }
}

/**
 * The prerequisite an edge names, or `undefined` when it gates nothing: the
 * node is gone, or its project is archived. Archiving is a stronger "this is
 * over" than abandoning, so it no longer gates downstream work. Without this, a
 * live task depending into a newly-archived project would await a frozen, hidden
 * prerequisite forever.
 */
function gatingPrereq(set: DerivationSet, prereqId: string): Node | undefined {
  const prereq = set.nodeById.get(prereqId);
  return prereq === undefined || set.archivedProjects.has(prereq.project_id) ? undefined : prereq;
}

/**
 * Walk a task's unsettled **effective** prerequisites — its own edges *and any
 * inherited from an ancestor* — lazily, in lineage order,
 * possibly repeating one reached through two ancestors. A dependency declared
 * on a container gates every descendant, so the actionable set is computed over
 * the lineage's edges, not just the node's own. Lazy so that
 * {@link hasUnsettledPrereq}, on every status derivation, stops at the first.
 */
function* walkUnsettledPrereqs(set: DerivationSet, taskId: string): Generator<Node> {
  for (const ancestorId of lineageIds(set, taskId)) {
    for (const prereqId of set.prereqsByNode.get(ancestorId) ?? []) {
      const prereq = gatingPrereq(set, prereqId);
      if (prereq !== undefined && !isPrereqSettled(set, prereq, ancestorId)) {
        yield prereq;
      }
    }
  }
}

/**
 * A task's unsettled effective prerequisites, each once, in project-key then
 * numeric-sequence order.
 */
export function unsettledPrereqs(set: DerivationSet, taskId: string): Node[] {
  const found = new Map<string, Node>();
  for (const prereq of walkUnsettledPrereqs(set, taskId)) {
    found.set(prereq.id, prereq);
  }
  return [...found.values()].toSorted((a, b) => compareNodeIds(a.id, b.id));
}

/** Does this task have ≥1 unsettled effective prerequisite? Stops at the first, unless the set visits them all. */
export function hasUnsettledPrereq(set: DerivationSet, taskId: string): boolean {
  if (set.visitsEveryPrereq === true) {
    return [...walkUnsettledPrereqs(set, taskId)].length > 0;
  }
  return !walkUnsettledPrereqs(set, taskId).next().done;
}

/** How many nodes a derivation nests on the call stack, which holds several times as many. */
const MAX_NESTED = 500;

/**
 * Project any node to its Status word: a task via its axes + readiness, a non-leaf via `interpret`.
 *
 * A chain of waits can be longer than the call stack is deep (MMR-1152), so past
 * {@link MAX_NESTED} nodes the rest of it is derived by {@link deriveOnOwnStack}.
 */
export function nodeStatusWord(set: DerivationSet, node: Node): StatusWord {
  const cached = set.memo.get(node.id);
  if (cached !== undefined) {
    return cached;
  }
  if (set.inFlight.has(node.id)) {
    // The old per-node query path recursed forever on this shape; the guard
    // makes it a diagnosable error (see DerivationCycleError).
    throw new DerivationCycleError(node.id);
  }
  return set.inFlight.size < MAX_NESTED ? deriveWord(set, node) : deriveOnOwnStack(set, node);
}

/**
 * The nodes whose words {@link deriveWord} rests on for `node`: a container's
 * children, an idle open-ended one included though the rollup leaves it out, and
 * a task's container prerequisites as far as its walk goes. Ask for the next only
 * once the last one's word is in the memo: whether the walk goes on past a
 * prerequisite depends on it.
 */
function* wordsRead(set: DerivationSet, node: Node): Generator<Node> {
  if (node.type !== 'task') {
    yield* set.childrenByParent.get(node.id) ?? [];
    return;
  }
  for (const via of lineageIds(set, node.id)) {
    for (const prereqId of set.prereqsByNode.get(via) ?? []) {
      const prereq = gatingPrereq(set, prereqId);
      if (prereq === undefined) {
        continue;
      }
      if (prereq.type !== 'task') {
        yield prereq;
      }
      if (set.visitsEveryPrereq !== true && !isPrereqSettled(set, prereq, via)) {
        return;
      }
    }
  }
}

/**
 * {@link deriveWord} for a node any depth down: each word it rests on is derived
 * first, from a list and not by recursion. Slower than recursion, so only a
 * chain past the limit takes it.
 */
function deriveOnOwnStack(set: DerivationSet, node: Node): StatusWord {
  const frames = [{ node, reads: wordsRead(set, node) }];
  set.inFlight.add(node.id);
  try {
    for (;;) {
      const top = frames.at(-1);
      if (top === undefined) {
        throw invariant(`${node.id} was left underived`);
      }
      const read = top.reads.next();
      if (read.done === true) {
        const word = deriveWord(set, top.node);
        frames.pop();
        if (frames.length === 0) {
          return word;
        }
      } else if (!set.memo.has(read.value.id)) {
        if (set.inFlight.has(read.value.id)) {
          throw new DerivationCycleError(read.value.id);
        }
        set.inFlight.add(read.value.id);
        frames.push({ node: read.value, reads: wordsRead(set, read.value) });
      }
    }
  } finally {
    for (const frame of frames) {
      set.inFlight.delete(frame.node.id);
    }
  }
}

/** One node's word, reading the words it rests on through {@link nodeStatusWord}. */
function deriveWord(set: DerivationSet, node: Node): StatusWord {
  set.inFlight.add(node.id);
  try {
    let word: StatusWord;
    if (node.type === 'task') {
      if (node.lifecycle === null || node.hold === null) {
        throw invariant(`${node.id} is missing a status axis`);
      }
      const awaiting = hasUnsettledPrereq(set, node.id);
      word = taskStatus({ awaiting, hold: node.hold, lifecycle: node.lifecycle });
    } else {
      // Open-ended (MMR-204): a *transparent* container (idle open-ended) reads
      // `ready` ("open for filing") — the very condition that also drops it from a
      // parent's rollup, single-sourced through `isTransparentOpenEnded`. A live or
      // normal container passes its raw rollup word through unchanged.
      word = isTransparentOpenEnded(set, node) ? 'ready' : rawContainerWord(set, node);
    }
    set.memo.set(node.id, word);
    return word;
  } finally {
    set.inFlight.delete(node.id);
  }
}

/**
 * The rollup distribution over a node's **direct** children (their Status words
 * tallied). A transparent open-ended child (idle standing container) is excluded
 * entirely, so it can't keep its parent from auto-closing (MMR-204).
 */
export function childDistribution(set: DerivationSet, nodeId: string): Distribution {
  const children = set.childrenByParent.get(nodeId) ?? [];
  const contributing = children.filter((child) => !isTransparentOpenEnded(set, child));
  return tally(contributing.map((child) => nodeStatusWord(set, child)));
}

/**
 * The status tally over a project's **leaf tasks** — every `type = "task"` node
 * in the project (any depth), its derived status word counted (MMR-105). The
 * leaf-level sibling of {@link childDistribution} (direct children) and
 * {@link rootDistribution} (project roots); backs the project card's vitals panel.
 */
export function leafDistribution(set: DerivationSet, projectId: string): Distribution {
  const tasks = (set.nodesByProject.get(projectId) ?? []).filter((n) => n.type === 'task');
  return tally(tasks.map((task) => nodeStatusWord(set, task)));
}

/** The rollup distribution over a project's **root** nodes (the cascade's top
 * step, MMR-32). A transparent open-ended root is excluded, mirroring
 * {@link childDistribution} — a standing root never strands the project (MMR-204). */
export function rootDistribution(set: DerivationSet, projectId: string): Distribution {
  const roots = (set.nodesByProject.get(projectId) ?? []).filter(
    (n) => n.parent_id === null && !isTransparentOpenEnded(set, n),
  );
  return tally(roots.map((root) => nodeStatusWord(set, root)));
}

/** `status_of` — a node's distribution and its single `interpret` label together (label = what, distribution = why). */
export function statusOf(
  set: DerivationSet,
  node: Node,
): { status: StatusWord; distribution: Distribution } {
  if (node.type === 'task') {
    return { distribution: {}, status: nodeStatusWord(set, node) };
  }
  // `status` routes through nodeStatusWord so the open-ended coercion (MMR-204)
  // applies; `distribution` is the contributing-children tally (the "why").
  return { distribution: childDistribution(set, node.id), status: nodeStatusWord(set, node) };
}

/** `status_of` for a whole project — `interpret` over its root nodes. */
export function statusOfProject(
  set: DerivationSet,
  projectId: string,
): { status: StatusWord; distribution: Distribution } {
  const distribution = rootDistribution(set, projectId);
  return { distribution, status: interpret(distribution) };
}

/** Project-key, then numeric-sequence order (`MMR-2` before `MMR-10`). */
export function compareNodeIds(a: string, b: string): number {
  const left = parseId(a);
  const right = parseId(b);
  if (left === null || right === null || left.key !== right.key) {
    return a.localeCompare(b);
  }
  return left.seq - right.seq;
}
