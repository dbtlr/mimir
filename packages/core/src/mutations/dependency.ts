import { deriveSet, lineageIds, writeIntroducesDerivationCycle } from '../derive';
import { validation } from '../errors';
import type { Node } from '../model';
import { refuseWrongKind } from '../record-refusal';
import type { Store, StoreWriter } from '../store';
import { logTransition, reloadNode, renderNodeRef, requireNode, stamp } from './common';

/**
 * Dependency-edge verbs (output contract). Edges produce the derived
 * `awaiting`/`blocking` — they are **not** the `block` hold. `depend` keeps the
 * graph acyclic; `undepend` removes edges. Both append `dependency`
 * transition-log rows.
 */

/** Can `startId` reach `targetId` by following `depends_on` edges? */
async function reaches(w: StoreWriter, startId: string, targetId: string): Promise<boolean> {
  const seen = new Set<string>();
  const stack: string[] = [startId];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const prereqId of await w.listPrereqsOf(current)) {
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
    // One snapshot serves every lineage guard — depend never rewires parents.
    const set = deriveSet(await w.loadWorkingSet());
    // Edges accepted earlier in this call, so each simulation sees them too.
    const edges = [...set.ws.edges];
    for (const onId of onIds) {
      if (onId === id) {
        throw validation('a task cannot depend on itself');
      }
      const prereq = await requireNode(w, onId);
      // same-lineage guard: a dependency may not cross the parent/child line —
      // an inherited dep would make the descendant await its own ancestor (or a
      // container await a task it contains), a deadlock the raw-cycle check below
      // can't see (ADR 0001 Refinement — inherited dependencies).
      const depLineage = lineageIds(set, id);
      const prereqLineage = lineageIds(set, onId);
      if (depLineage.includes(onId) || prereqLineage.includes(id)) {
        const from = (await renderNodeRef(w, id)) ?? 'it';
        const to = (await renderNodeRef(w, onId)) ?? 'it';
        throw validation(
          `${from} and ${to} are in the same lineage — a dependency can't cross the parent/child line (it would deadlock)`,
        );
      }
      // adding id → onId closes a cycle iff onId already reaches id
      if (await reaches(w, onId, id)) {
        const from = (await renderNodeRef(w, id)) ?? 'it';
        const to = (await renderNodeRef(w, onId)) ?? 'it';
        throw validation(`dependency would create a cycle (${from} → ${to})`);
      }
      const candidate = { depends_on_node_id: onId, node_id: id };
      // A container prerequisite folds into derivation — settled(container) is
      // its rollup — so the edge can close a loop across container rollups that
      // the raw-cycle walk above (dependency edges only) can't see (MMR-140).
      // Simulate the edge over the snapshot and reuse the runtime detection.
      // A task prerequisite is settled by its lifecycle alone and can't recurse.
      if (
        prereq.type !== 'task' &&
        writeIntroducesDerivationCycle(
          { ...set.ws, edges },
          { ...set.ws, edges: [...edges, candidate] },
          id,
        )
      ) {
        const from = (await renderNodeRef(w, id)) ?? 'it';
        const to = (await renderNodeRef(w, onId)) ?? 'it';
        throw validation(
          `dependency would close a derivation cycle through container rollups (${from} → ${to})`,
        );
      }
      const exists = (await w.listPrereqsOf(id)).includes(onId);
      if (!exists) {
        await w.insertDependency(candidate);
        edges.push(candidate);
        await logTransition(w, {
          from_value: null,
          kind: 'dependency',
          node_id: id,
          to_value: await renderNodeRef(w, onId),
        });
      }
    }
    await stamp(w, id);
    return reloadNode(w, id);
  });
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
