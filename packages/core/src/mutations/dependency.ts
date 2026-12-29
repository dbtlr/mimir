import { deriveSet, lineageIds, writeIntroducesDerivationCycle } from '../derive';
import type { DerivationSet } from '../derive';
import { RecordsRefusalError, validation } from '../errors';
import type { Dependency, Node } from '../model';
import { refuseWrongKind } from '../record-refusal';
import type { Store, StoreWriter, WorkingSet } from '../store';
import { loopByDependency, loopByTask, wordLoop } from '../wait-loops';
import type { WaitLoop } from '../wait-loops';
import { logTransition, reloadNode, renderNodeRef, requireNode, stamp } from './common';

/**
 * Dependency-edge verbs (output contract). Edges produce the derived
 * `awaiting`/`blocking` — they are **not** the `block` hold. `depend` keeps the
 * graph acyclic; `undepend` removes edges. Both append `dependency`
 * transition-log rows.
 */

/**
 * The dependency graph a write checks its new edges against: one snapshot, and
 * every edge the write has added since. One graph serves a whole write as long
 * as it moves no node and adds none after the snapshot.
 */
export type DependencyGraph = { readonly set: DerivationSet; edges: readonly Dependency[] };

export async function loadDependencyGraph(w: StoreWriter): Promise<DependencyGraph> {
  const set = deriveSet(await w.loadWorkingSet());
  return { edges: set.ws.edges, set };
}

/**
 * Refuse a write that closes `loop`. `stored` is the first of its waits that the
 * board already holds, whose dependency the hint names.
 */
export function refuseWaitLoop(
  write: string,
  loop: WaitLoop | undefined,
  { nameOf = (id) => id, stored = 0 }: { nameOf?: (id: string) => string; stored?: number } = {},
): void {
  if (loop === undefined) {
    return;
  }
  const wait = loop[stored];
  throw new RecordsRefusalError('validation', (see) => {
    // An outline's entry goes by the name it was sent with, whoever reads it.
    const named = (id: string) => (nameOf(id) === id ? see(id) : nameOf(id));
    const hides = (id: string) => nameOf(id) === id && see(id) !== id;
    const hidden = wait !== undefined && (hides(wait.via) || hides(wait.on));
    return {
      hint: hidden
        ? 'the loop runs through a record outside this project; the operator, a paired device, or a manage grant can remove the dependency'
        : wait && `remove the dependency of ${named(wait.via)} on ${named(wait.on)} first`,
      message: `${write} would make a loop: ${wordLoop(loop, named)}`,
    };
  });
}

/** Can `startId` reach `targetId` by following `depends_on` edges? */
function reaches(edges: readonly Dependency[], startId: string, targetId: string): boolean {
  const prereqs = Map.groupBy(edges, (edge) => edge.node_id);
  const seen = new Set<string>();
  const stack: string[] = [startId];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const { depends_on_node_id: prereqId } of prereqs.get(current) ?? []) {
      if (prereqId === targetId) {
        return true;
      }
      stack.push(prereqId);
    }
  }
  return false;
}

export async function depend(store: Store, id: string, onIds: string[]): Promise<Node> {
  return store.transact(async (w) => {
    await requireNode(w, id);
    const graph = await loadDependencyGraph(w);
    for (const onId of onIds) {
      await addDependency(w, graph, id, onId);
    }
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

/**
 * Add one edge, `id` waits on `onId`, inside a write scope the caller holds; an
 * edge already there is left alone. The caller has loaded `id` and stamps it
 * once its edges are in. `nameOf` names a record in a refusal, for a caller
 * whose own records have no lasting id yet.
 */
export async function addDependency(
  w: StoreWriter,
  graph: DependencyGraph,
  id: string,
  onId: string,
  nameOf: (id: string) => string = (record) => record,
): Promise<void> {
  if (onId === id) {
    throw validation('a task cannot depend on itself');
  }
  const prereq = await requireNode(w, onId);
  const { edges, set } = graph;
  // same-lineage guard: a dependency may not cross the parent/child line —
  // an inherited dep would make the descendant await its own ancestor (or a
  // container await a task it contains), a deadlock the raw-cycle check below
  // can't see.
  if (lineageIds(set, id).includes(onId) || lineageIds(set, onId).includes(id)) {
    throw validation(
      `${nameOf(id)} and ${nameOf(onId)} are in the same lineage — a dependency can't cross the parent/child line (it would deadlock)`,
    );
  }
  // adding id → onId closes a cycle iff onId already reaches id
  if (reaches(edges, onId, id)) {
    throw validation(`dependency would create a cycle (${nameOf(id)} → ${nameOf(onId)})`);
  }
  const exists = edges.some((edge) => edge.node_id === id && edge.depends_on_node_id === onId);
  if (!exists) {
    // The loop's first wait is the one this edge adds.
    refuseWaitLoop('dependency', loopByDependency({ edges, nodes: set.ws.nodes }, id, onId), {
      nameOf,
      stored: 1,
    });
  }
  const candidate = { depends_on_node_id: onId, node_id: id };
  // A container prerequisite folds into derivation — settled(container) is
  // its rollup — so the edge can close a loop across container rollups that
  // the raw-cycle walk above (dependency edges only) can't see (MMR-140).
  // Finished work counts here, unlike above, because a loop through it fails
  // every read. Simulate the edge over the snapshot and reuse the runtime detection.
  // A task prerequisite is settled by its lifecycle alone and can't recurse.
  if (
    prereq.type !== 'task' &&
    writeIntroducesDerivationCycle(
      { ...set.ws, edges },
      { ...set.ws, edges: [...edges, candidate] },
      id,
    )
  ) {
    throw validation(
      `dependency would close a derivation cycle through container rollups (${nameOf(id)} → ${nameOf(onId)})`,
    );
  }
  if (!exists) {
    await w.insertDependency(candidate);
    graph.edges = [...edges, candidate];
    await logTransition(w, {
      from_value: null,
      kind: 'dependency',
      node_id: id,
      to_value: onId,
    });
  }
}

/**
 * Refuse new tasks under `parentId` that close a container loop: work outside
 * waits on the container, and the container waits on that work, which stays
 * harmless until the container holds a task (MMR-140). `after` holds the new
 * nodes, `added`, and any edge they take is checked by {@link addDependency}.
 */
export function refuseContainerLoop(
  after: WorkingSet,
  parentId: string,
  added: ReadonlySet<string>,
): void {
  // One new task shows any loop: each takes the same waits from the container and holds it up alike.
  const task = after.nodes.find((node) => node.type === 'task' && added.has(node.id));
  if (task !== undefined) {
    refuseWaitLoop(`a task under ${parentId}`, loopByTask(after, task.id), {
      nameOf: (id) => (id === task.id ? 'it' : id),
    });
  }
  const before = { ...after, nodes: after.nodes.filter((node) => !added.has(node.id)) };
  if (writeIntroducesDerivationCycle(before, after, parentId)) {
    const holder = loopHolder(before, after, parentId);
    throw validation(
      `a task under ${parentId} would close a derivation cycle through container rollups`,
      `${holder} waits on work that this task would hold up; remove that dependency of ${holder} first`,
    );
  }
}

/**
 * Which of `parentId` and the containers above it holds the dependency that closes
 * the loop: the one whose edge, taken away, leaves no loop. With several loops no
 * single edge does, so the nearest container that waits on anything is named.
 */
function loopHolder(before: WorkingSet, after: WorkingSet, parentId: string): string {
  const lineage = lineageIds(deriveSet(after), parentId);
  const held = lineage.flatMap((id) => after.edges.filter((edge) => edge.node_id === id));
  const closing = held.find((edge) => {
    const without = after.edges.filter((other) => other !== edge);
    return !writeIntroducesDerivationCycle(before, { ...after, edges: without }, parentId);
  });
  return (closing ?? held[0])?.node_id ?? parentId;
}

export async function undepend(store: Store, id: string, onIds: string[]): Promise<Node> {
  return store.transact(async (w) => {
    await requireNode(w, id);
    // Every kind is checked before the first delete, so a wrong kind writes nothing.
    for (const onId of onIds) {
      refuseWrongKind(onId, 'node');
    }
    for (const onId of onIds) {
      const deleted = await w.deleteDependency({ depends_on_node_id: onId, node_id: id });
      if (deleted) {
        await logTransition(w, {
          from_value: await renderNodeRef(w, onId),
          kind: 'dependency',
          node_id: id,
          to_value: null,
        });
      }
    }
    await stamp(w, id);
    return reloadNode(w, id);
  });
}
