import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { Lifecycle } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from './create';
import {
  DerivationCycleError,
  childDistribution,
  deriveSet,
  nodeStatusWord,
  statusOf,
} from './derive';
import type { Store, WorkingSet } from './store';
import { createTestStore, nodeIdOf, projectIdOf, rawDep, rawPatchNode } from './testing/store';

let store: Store;
let closeStore: () => Promise<void>;
beforeEach(async () => {
  ({ close: closeStore, store } = await createTestStore());
});
afterEach(async () => {
  await closeStore();
});

const setOf = async () => deriveSet(await store.loadWorkingSet());

async function setLifecycle(key: string, seq: number, lifecycle: Lifecycle): Promise<void> {
  await rawPatchNode(store, await nodeIdOf(store, `${key}-${String(seq)}`), { lifecycle });
}

async function reload(key: string, seq: number) {
  const id = await nodeIdOf(store, `${key}-${String(seq)}`);
  const node = await store.transact((w) => w.loadNode(id));
  if (node === undefined) {
    throw new Error(`node ${key}-${String(seq)} vanished`);
  }
  return node;
}

async function dep(key: string, nodeSeq: number, dependsOnSeq: number): Promise<void> {
  const nodeId = await nodeIdOf(store, `${key}-${String(nodeSeq)}`);
  const dependsOnId = await nodeIdOf(store, `${key}-${String(dependsOnSeq)}`);
  await rawDep(store, nodeId, dependsOnId);
}

test('an initiative-level prerequisite gates a deep task and rolls the phase up to awaiting', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'dependent init' });
  const prereqInit = await createInitiative(store, { projectId, title: 'prereq init' });
  const prereqTask = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(prereqInit.seq)}`),
    title: 'prereq work',
  });
  await dep('MMR', init.seq, prereqInit.seq); // edge two levels above the leaf

  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'ph',
  });
  const deep = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(phase.seq)}`),
    title: 'deep',
  });

  // inherited across two levels (deep → phase → init), and the phase rolls up awaiting
  expect(nodeStatusWord(await setOf(), await reload('MMR', deep.seq))).toBe('awaiting');
  expect(nodeStatusWord(await setOf(), await reload('MMR', phase.seq))).toBe('awaiting');

  // the prerequisite initiative settles → the gate clears, top to bottom
  await setLifecycle('MMR', prereqTask.seq, 'done');
  expect(nodeStatusWord(await setOf(), await reload('MMR', deep.seq))).toBe('ready');
  expect(nodeStatusWord(await setOf(), await reload('MMR', phase.seq))).toBe('ready');
});

test('an inherited gate is advisory: a started descendant stays in_progress', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const initId = await nodeIdOf(store, `MMR-${String(init.seq)}`);
  const phase1 = await createPhase(store, { parentId: initId, title: 'phase 1' });
  await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(phase1.seq)}`),
    title: 'p1 work',
  }); // keeps phase 1 unsettled
  const phase2 = await createPhase(store, { parentId: initId, title: 'phase 2' });
  await dep('MMR', phase2.seq, phase1.seq);
  const started = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(phase2.seq)}`),
    title: 'started early',
  });

  // gate governs picking up new work, not retroactively un-starting active work
  await setLifecycle('MMR', started.seq, 'in_progress');
  expect(nodeStatusWord(await setOf(), await reload('MMR', started.seq))).toBe('in_progress');
  // and the phase reads in_progress (live work beats the gate) — honest
  expect(nodeStatusWord(await setOf(), await reload('MMR', phase2.seq))).toBe('in_progress');
});

test('a fresh phase of todo tasks rolls up to ready', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'ph',
  });
  const phaseId = await nodeIdOf(store, `MMR-${String(phase.seq)}`);
  await createTask(store, { parentId: phaseId, title: 't1' });
  await createTask(store, { parentId: phaseId, title: 't2' });

  expect(childDistribution(await setOf(), phaseId)).toEqual({ ready: 2 });
  expect(statusOf(await setOf(), await reload('MMR', phase.seq)).status).toBe('ready');
  // initiative tallies the phase's word
  expect(statusOf(await setOf(), await reload('MMR', init.seq)).status).toBe('ready');
});

test('live work beats ready in the rollup', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'ph',
  });
  const phaseId = await nodeIdOf(store, `MMR-${String(phase.seq)}`);
  const t1 = await createTask(store, { parentId: phaseId, title: 't1' });
  await createTask(store, { parentId: phaseId, title: 't2' });

  await setLifecycle('MMR', t1.seq, 'in_progress');
  expect(childDistribution(await setOf(), phaseId)).toEqual({ in_progress: 1, ready: 1 });
  expect(statusOf(await setOf(), await reload('MMR', phase.seq)).status).toBe('in_progress');
});

test('a queued child tallies as queued, and queued beats ready in the rollup', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'ph',
  });
  const phaseId = await nodeIdOf(store, `MMR-${String(phase.seq)}`);
  const t1 = await createTask(store, { parentId: phaseId, title: 't1' });
  await createTask(store, { parentId: phaseId, title: 't2' });

  await setLifecycle('MMR', t1.seq, 'queued');
  expect(childDistribution(await setOf(), phaseId)).toEqual({ queued: 1, ready: 1 });
  expect(statusOf(await setOf(), await reload('MMR', phase.seq)).status).toBe('queued');
});

test('all-done rolls up to done; an empty phase is new', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const initId = await nodeIdOf(store, `MMR-${String(init.seq)}`);
  const phase = await createPhase(store, { parentId: initId, title: 'ph' });
  const t1 = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(phase.seq)}`),
    title: 't1',
  });
  await setLifecycle('MMR', t1.seq, 'done');
  expect(statusOf(await setOf(), await reload('MMR', phase.seq)).status).toBe('done');

  const empty = await createPhase(store, { parentId: initId, title: 'empty' });
  expect(statusOf(await setOf(), await reload('MMR', empty.seq)).status).toBe('new');

  // initiative over [done phase, new phase] → new (only undefined chunks remain after terminal)
  expect(statusOf(await setOf(), await reload('MMR', init.seq)).status).toBe('new');
});

test('a task awaits an unsettled prerequisite and becomes ready once it settles', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'ph',
  });
  const phaseId = await nodeIdOf(store, `MMR-${String(phase.seq)}`);
  const prereq = await createTask(store, { parentId: phaseId, title: 'prereq' });
  const dependent = await createTask(store, { parentId: phaseId, title: 'dependent' });
  await dep('MMR', dependent.seq, prereq.seq);

  expect(nodeStatusWord(await setOf(), await reload('MMR', dependent.seq))).toBe('awaiting');

  await setLifecycle('MMR', prereq.seq, 'done');
  expect(nodeStatusWord(await setOf(), await reload('MMR', dependent.seq))).toBe('ready');

  // an abandoned prerequisite also settles the dependent (abandoned never freezes)
  const prereq2 = await createTask(store, { parentId: phaseId, title: 'prereq2' });
  await dep('MMR', dependent.seq, prereq2.seq);
  expect(nodeStatusWord(await setOf(), await reload('MMR', dependent.seq))).toBe('awaiting');
  await setLifecycle('MMR', prereq2.seq, 'abandoned');
  expect(nodeStatusWord(await setOf(), await reload('MMR', dependent.seq))).toBe('ready');
});

test('a container-dependency loop written behind the verbs throws the cycle invariant', async () => {
  // The depend/move guards reject this shape at write time (MMR-140); write the
  // raw edge to pin the read-side detection for data that predates the guards.
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const initA = await createInitiative(store, { projectId, title: 'A' });
  const b = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(initA.seq)}`),
    title: 'b',
  });
  const initC = await createInitiative(store, { projectId, title: 'C' });
  const d = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(initC.seq)}`),
    title: 'd',
  });
  await dep('MMR', b.seq, initC.seq); // A's task awaits C's rollup
  await dep('MMR', d.seq, initA.seq); // C's task awaits A's rollup — the loop

  const set = await setOf();
  const node = await reload('MMR', b.seq);
  expect(() => nodeStatusWord(set, node)).toThrow(/derivation cycle/);
});

// ── Open-ended containers (MMR-204) ──────────────────────────────────────────

async function setOpenEnded(key: string, seq: number, value: boolean): Promise<void> {
  await rawPatchNode(store, await nodeIdOf(store, `${key}-${String(seq)}`), { open_ended: value });
}

test('open-ended: a container with all children terminal reads ready, not done', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'bugs',
  });
  const t = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(phase.seq)}`),
    title: 't',
  });
  await setLifecycle('MMR', t.seq, 'done');
  await setOpenEnded('MMR', phase.seq, true);

  // a normal phase would read `done` here; open-ended stays open for filing
  expect(nodeStatusWord(await setOf(), await reload('MMR', phase.seq))).toBe('ready');
});

test('open-ended: an empty container reads ready, not new', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'standing',
  });
  await setOpenEnded('MMR', phase.seq, true);

  expect(nodeStatusWord(await setOf(), await reload('MMR', phase.seq))).toBe('ready');
});

test('open-ended: a container with live children derives its normal word', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `MMR-${String(init.seq)}`),
    title: 'bugs',
  });
  const t = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(phase.seq)}`),
    title: 't',
  });
  await setLifecycle('MMR', t.seq, 'in_progress');
  await setOpenEnded('MMR', phase.seq, true);

  expect(nodeStatusWord(await setOf(), await reload('MMR', phase.seq))).toBe('in_progress');
});

test('open-ended: an idle container is excluded from its parent rollup so the parent can close', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const initId = await nodeIdOf(store, `MMR-${String(init.seq)}`);
  const donePhase = await createPhase(store, { parentId: initId, title: 'done work' });
  const dt = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(donePhase.seq)}`),
    title: 'dt',
  });
  await setLifecycle('MMR', dt.seq, 'done');
  const standing = await createPhase(store, { parentId: initId, title: 'bugs' });
  await setOpenEnded('MMR', standing.seq, true); // empty + open-ended → idle

  // the idle open-ended phase drops out of the tally; only the done phase remains
  expect(childDistribution(await setOf(), initId)).toEqual({ done: 1 });
  expect(nodeStatusWord(await setOf(), await reload('MMR', init.seq))).toBe('done');
});

test('open-ended: a container with live children contributes its word to the parent', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const initId = await nodeIdOf(store, `MMR-${String(init.seq)}`);
  const donePhase = await createPhase(store, { parentId: initId, title: 'done work' });
  const dt = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(donePhase.seq)}`),
    title: 'dt',
  });
  await setLifecycle('MMR', dt.seq, 'done');
  const standing = await createPhase(store, { parentId: initId, title: 'bugs' });
  const live = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(standing.seq)}`),
    title: 'bug',
  });
  await setLifecycle('MMR', live.seq, 'in_progress');
  await setOpenEnded('MMR', standing.seq, true);

  // live children → contributes in_progress; parent stays open
  expect(childDistribution(await setOf(), initId)).toEqual({ done: 1, in_progress: 1 });
  expect(nodeStatusWord(await setOf(), await reload('MMR', init.seq))).toBe('in_progress');
});

test('open-ended: a container never satisfies a dependency, even when it displays ready (MMR-204)', async () => {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  const init = await createInitiative(store, { projectId, title: 'i' });
  const initId = await nodeIdOf(store, `MMR-${String(init.seq)}`);
  // prerequisite: an idle open-ended phase (one done child → displays ready)
  const prereq = await createPhase(store, { parentId: initId, title: 'bugs' });
  const bug = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(prereq.seq)}`),
    title: 'bug',
  });
  await setLifecycle('MMR', bug.seq, 'done');
  await setOpenEnded('MMR', prereq.seq, true);
  // a dependent in a sibling phase depends on the standing container
  const work = await createPhase(store, { parentId: initId, title: 'work' });
  const after = await createTask(store, {
    parentId: await nodeIdOf(store, `MMR-${String(work.seq)}`),
    title: 'after bugs',
  });
  await dep('MMR', after.seq, prereq.seq);

  // the prereq shows `ready`, but a standing home never settles → the dependent awaits
  expect(nodeStatusWord(await setOf(), await reload('MMR', prereq.seq))).toBe('ready');
  expect(nodeStatusWord(await setOf(), await reload('MMR', after.seq))).toBe('awaiting');
});

// ── Long chains of waits (MMR-1152) ──────────────────────────────────────────

const CHAIN = 10_000;

/** A board of phases with one task each, where every phase waits on the one before it. */
async function chainOf(length: number, lifecycle: Lifecycle): Promise<WorkingSet> {
  await createProject(store, { key: 'MMR', name: 'm' });
  const projectId = await projectIdOf(store, 'MMR');
  await createInitiative(store, { projectId, title: 'i' });
  await createPhase(store, { parentId: 'MMR-1', title: 'p' });
  await createTask(store, { parentId: 'MMR-2', title: 't' });
  const ws = await store.loadWorkingSet();
  const [phase, task] = ['MMR-2', 'MMR-3'].map((id) => ws.nodes.find((node) => node.id === id));
  if (phase === undefined || task === undefined) {
    throw new Error('the board has no phase to copy');
  }
  const links = Array.from({ length }, (_, index) => index);
  return {
    ...ws,
    edges: links
      .slice(1)
      .map((link) => ({ depends_on_node_id: phaseAt(link - 1), node_id: phaseAt(link) })),
    nodes: [
      ...ws.nodes.filter((node) => node.type === 'initiative'),
      ...links.flatMap((link) => [
        { ...phase, id: phaseAt(link), seq: seqAt(link) },
        { ...task, id: taskAt(link), lifecycle, parent_id: phaseAt(link), seq: seqAt(link) + 1 },
      ]),
    ],
  };
}
const seqAt = (link: number) => 2 * link + 2;
const phaseAt = (link: number) => `MMR-${String(seqAt(link))}`;
const taskAt = (link: number) => `MMR-${String(seqAt(link) + 1)}`;

function wordAt(set: ReturnType<typeof deriveSet>, id: string) {
  const node = set.nodeById.get(id);
  if (node === undefined) {
    throw new Error(`${id} is not on the board`);
  }
  return nodeStatusWord(set, node);
}

test('a chain of 10,000 waits derives from its far end', async () => {
  const ws = await chainOf(CHAIN, 'done');
  expect(wordAt(deriveSet(ws), phaseAt(CHAIN - 1))).toBe('done');

  const reopened = ws.nodes.map((node) =>
    node.id === taskAt(0) || node.id === taskAt(1) ? { ...node, lifecycle: 'todo' as const } : node,
  );
  const set = deriveSet({ ...ws, nodes: reopened });
  expect(wordAt(set, phaseAt(CHAIN - 1))).toBe('done');
  expect([0, 1, 2].map((link) => wordAt(set, taskAt(link)))).toEqual(['ready', 'awaiting', 'done']);
});

test('a loop of 10,000 waits is still found, from any node on it or leading to it', async () => {
  const ws = await chainOf(CHAIN, 'todo');
  // The loop closes on the second phase, so the first task on the path is not on it.
  const loop = { depends_on_node_id: phaseAt(CHAIN - 1), node_id: phaseAt(1) };
  const edges = [loop, ...ws.edges.filter((edge) => edge.node_id !== phaseAt(1))];
  const everyPrereq = { ...deriveSet({ ...ws, edges }), visitsEveryPrereq: true } as const;
  for (const link of [CHAIN - 1, 7, 1]) {
    expect(() => wordAt(everyPrereq, taskAt(link))).toThrow(DerivationCycleError);
  }
  expect(wordAt(everyPrereq, taskAt(0))).toBe('ready');
});

test('a wide set of waits past the nesting limit derives once each', async () => {
  // 600 links deep, the last phase waits on 5,000 finished ones as well.
  const ws = await chainOf(5600, 'done');
  const edges = ws.edges.filter((edge) => Number(edge.node_id.slice(4)) <= seqAt(599));
  const wide = Array.from({ length: 5000 }, (_, index) => ({
    depends_on_node_id: phaseAt(600 + index),
    node_id: phaseAt(0),
  }));
  let reads = 0;
  const set = deriveSet({ ...ws, edges: [...edges, ...wide] });
  const nodeById = new Proxy(set.nodeById, {
    get: (target, key) => {
      reads += key === 'get' ? 1 : 0;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  expect(wordAt({ ...set, nodeById }, phaseAt(599))).toBe('done');
  expect(reads).toBeLessThan(20 * ws.nodes.length);
});
