import { afterEach, beforeEach, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { deriveSet, nodeStatusWord } from '../derive';
import { MimirError } from '../errors';
import { parseIdentity } from '../ids';
import { getArtifact } from '../intent';
import { RANK_STEP } from '../rank';
import { resolveEntityTokenInSet } from '../resolve-set';
import type { Store } from '../store';
import { expectMimirError } from '../testing/errors';
import { nodeIdOf, projectIdOf, createTestStore, rawDep } from '../testing/store';
import {
  abandonTask,
  annotate,
  archiveProject,
  attachArtifact,
  blockTask,
  completeTask,
  depend,
  inapplicableUpdateFields,
  moveNode,
  parkTask,
  reorder,
  resolveAttachTargets,
  startTask,
  tagEntities,
  unblockTask,
  unparkTask,
  undepend,
  untagEntities,
  updateArtifact,
  updateNode,
  updateProject,
} from './index';

let store: Store;
let closeStore: () => Promise<void>;
// Fixture identities are threaded as their canonical `KEY-seq` stems. The
// project/initiative/phase helpers resolve those stems at the point of use.
let mmrInitSeq: number;
let mmrPhaseSeq: number;
const projectId = () => projectIdOf(store, 'MMR');
const initId = () => nodeIdOf(store, `MMR-${String(mmrInitSeq)}`);
const phaseId = () => nodeIdOf(store, `MMR-${String(mmrPhaseSeq)}`);

beforeEach(async () => {
  ({ close: closeStore, store } = await createTestStore());
  await createProject(store, { key: 'MMR', name: 'm' });
  const init = await createInitiative(store, { projectId: await projectId(), title: 'i' });
  mmrInitSeq = init.seq;
  const phase = await createPhase(store, { parentId: await initId(), title: 'ph' });
  mmrPhaseSeq = phase.seq;
});
afterEach(async () => {
  await closeStore();
});

async function task(title = 't'): Promise<string> {
  const t = await createTask(store, { parentId: await phaseId(), title });
  return nodeIdOf(store, `MMR-${String(t.seq)}`);
}
async function reload(id: string) {
  const node = await store.transact((w) => w.loadNode(id));
  if (node === undefined) {
    throw new Error(`node ${id} vanished`);
  }
  return node;
}
/** The canonical `KEY-seq` stem used by the transitions feed and link assertions. */
async function stemOf(id: string): Promise<string> {
  const set = deriveSet(await store.loadWorkingSet());
  const node = set.nodeById.get(id);
  if (node === undefined) {
    throw new Error(`node ${id} vanished`);
  }
  return node.id;
}
async function logs(id: string) {
  const ref = await stemOf(id);
  const { items } = await store.transitions.list();
  return items
    .filter((entry) => entry.node === ref)
    .map((entry) => ({
      from_value: entry.from,
      kind: entry.kind,
      reason: entry.reason,
      to_value: entry.to,
    }));
}

test('start keeps rank and logs a lifecycle transition', async () => {
  const id = await task();
  const before = await reload(id);
  expect(before.rank).toBe(RANK_STEP);
  const echoed = await startTask(store, id);
  expect(echoed.lifecycle).toBe('in_progress');
  expect(echoed.rank).toBe(RANK_STEP); // todo->in_progress stays in the rankable set
  expect(await logs(id)).toEqual([
    { from_value: 'todo', kind: 'lifecycle', reason: null, to_value: 'in_progress' },
  ]);
  await expectMimirError('validation', () => startTask(store, id)); // not a todo anymore
});

test('complete is terminal: stamps completed_at and clears rank', async () => {
  const id = await task();
  await startTask(store, id);
  const done = await completeTask(store, id);
  expect(done.lifecycle).toBe('done');
  expect(done.completed_at).not.toBeNull();
  expect(done.rank).toBeNull();
  await expectMimirError('validation', () => completeTask(store, id)); // already terminal
});

test('abandon clears rank and records its reason on the log row', async () => {
  const id = await task();
  const gone = await abandonTask(store, id, 'scope cut');
  expect(gone.lifecycle).toBe('abandoned');
  expect(gone.rank).toBeNull();
  expect(gone.completed_at).toBeNull(); // only complete stamps it
  expect((await logs(id)).at(-1)).toEqual({
    from_value: 'todo',
    kind: 'lifecycle',
    reason: 'scope cut',
    to_value: 'abandoned',
  });
});

test('unblock records the reply as the reason of the transition that clears the block', async () => {
  const id = await task();
  await blockTask(store, id, 'Can we discard the old cache?', 'you');
  const unblocked = await unblockTask(store, id, 'Yes, discard it');
  expect(unblocked).toMatchObject({ block_owner: null, hold: 'none', hold_reason: null });
  expect((await logs(id)).slice(-2)).toEqual([
    {
      from_value: 'none',
      kind: 'hold',
      reason: 'Can we discard the old cache?',
      to_value: 'blocked',
    },
    { from_value: 'blocked', kind: 'hold', reason: 'Yes, discard it', to_value: 'none' },
  ]);
});

test('unblock without a reply, or with a blank one, records no reason', async () => {
  const id = await task();
  for (const reply of [undefined, '  \n ']) {
    await blockTask(store, id, 'waiting');
    await unblockTask(store, id, reply);
    expect((await logs(id)).at(-1)?.reason).toBeNull();
  }
});

test('releasing a hold the task does not have says which one it has, if any', async () => {
  const id = await task();
  const free = await unblockTask(store, id, 'Use SQLite').catch((error: unknown) => error);
  expect(free).toMatchObject({ message: 'task is not blocked' });
  await parkTask(store, id);
  const parked = await unblockTask(store, id).catch((error: unknown) => error);
  expect(parked).toMatchObject({ message: 'task is not blocked (is parked)' });
});

test('park/unpark and block/unblock leave and re-enter the rankable set', async () => {
  const id = await task();
  const parked = await parkTask(store, id, 'later');
  expect(parked.hold).toBe('parked');
  expect(parked.hold_reason).toBe('later');
  expect(parked.rank).toBeNull();
  await expectMimirError('validation', () => parkTask(store, id)); // already held

  const unparked = await unparkTask(store, id);
  expect(unparked.hold).toBe('none');
  expect(unparked.hold_reason).toBeNull();
  expect(unparked.rank).toBe(RANK_STEP); // re-appended to bottom (only task)

  const blocked = await blockTask(store, id, 'waiting on API');
  expect(blocked.hold).toBe('blocked');
  expect(blocked.rank).toBeNull();
  const unblocked = await unblockTask(store, id);
  expect(unblocked.hold).toBe('none');
  expect(unblocked.rank).toBe(RANK_STEP);

  expect((await logs(id)).map((l) => `${String(l.from_value)}>${String(l.to_value)}`)).toEqual([
    'none>parked',
    'parked>none',
    'none>blocked',
    'blocked>none',
  ]);
});

test('depend builds acyclic edges and rejects cycles and self-deps', async () => {
  const a = await task('a');
  const b = await task('b');
  const c = await task('c');
  await depend(store, b, [a]); // b depends on a
  await depend(store, c, [b]); // c depends on b
  await expectMimirError('validation', () => depend(store, a, [c])); // a->c would close a->c->b->a
  await expectMimirError('validation', () => depend(store, a, [a])); // self

  const edges = (await store.loadWorkingSet()).edges.filter((e) => e.node_id === b);
  expect(edges).toHaveLength(1);
  expect((await logs(b)).at(-1)?.kind).toBe('dependency');

  await undepend(store, b, [a]);
  expect((await store.loadWorkingSet()).edges.filter((e) => e.node_id === b)).toHaveLength(0);
});

test('depend rejects same-lineage edges (ancestor/descendant) and allows cross-lineage', async () => {
  const t = await task('t'); // under phaseId → initId → project
  // depend on your own descendant: the phase would await a task it contains
  await expectMimirError('validation', async () => depend(store, await phaseId(), [t]));
  // depend on your own ancestor (parent phase, and grandparent initiative)
  await expectMimirError('validation', async () => depend(store, t, [await phaseId()]));
  await expectMimirError('validation', async () => depend(store, t, [await initId()]));

  // a sibling branch is fine — neither node contains the other
  const phase2 = await createPhase(store, { parentId: await initId(), title: 'ph2' });
  const phase2Id = await nodeIdOf(store, `MMR-${String(phase2.seq)}`);
  const t2 = await createTask(store, { parentId: phase2Id, title: 't2' });
  const t2Id = await nodeIdOf(store, `MMR-${String(t2.seq)}`);
  await depend(store, t, [t2Id]); // task → task in another phase
  await depend(store, await phaseId(), [phase2Id]); // sibling phase → sibling phase
  expect((await store.loadWorkingSet()).edges.filter((e) => e.node_id === t)).toHaveLength(1);
});

test('depend rejects an edge that closes a derivation cycle through container rollups', async () => {
  // task b under initiative A (via phaseId); initiative C with task d
  const b = await task('b');
  const initC = await createInitiative(store, { projectId: await projectId(), title: 'C' });
  const initCId = await nodeIdOf(store, `MMR-${String(initC.seq)}`);
  const d = await createTask(store, { parentId: initCId, title: 'd' });
  const dId = await nodeIdOf(store, `MMR-${String(d.seq)}`);
  await depend(store, b, [initCId]); // b awaits C's rollup — fine on its own

  // d → A closes the loop: word(b) ← settled(C) ← word(d) ← settled(A) ← word(b)
  await expectMimirError('validation', async () => depend(store, dId, [await initId()]));
  expect((await store.loadWorkingSet()).edges.filter((e) => e.node_id === dId)).toHaveLength(0);
});

test('depend rejects a multi-hop derivation cycle across three containers', async () => {
  const b = await task('b'); // under A (initId)
  const initC = await createInitiative(store, { projectId: await projectId(), title: 'C' });
  const initCId = await nodeIdOf(store, `MMR-${String(initC.seq)}`);
  const d = await createTask(store, { parentId: initCId, title: 'd' });
  const dId = await nodeIdOf(store, `MMR-${String(d.seq)}`);
  const initE = await createInitiative(store, { projectId: await projectId(), title: 'E' });
  const initEId = await nodeIdOf(store, `MMR-${String(initE.seq)}`);
  const f = await createTask(store, { parentId: initEId, title: 'f' });
  const fId = await nodeIdOf(store, `MMR-${String(f.seq)}`);
  await depend(store, b, [initCId]); // A's task awaits C
  await depend(store, dId, [initEId]); // C's task awaits E

  // E's task awaiting A closes the three-container loop
  await expectMimirError('validation', async () => depend(store, fId, [await initId()]));
});

test('move is rejected when re-parenting closes a derivation cycle', async () => {
  const b = await task('b'); // under A (initId)
  const initC = await createInitiative(store, { projectId: await projectId(), title: 'C' });
  const initCId = await nodeIdOf(store, `MMR-${String(initC.seq)}`);
  const initE = await createInitiative(store, { projectId: await projectId(), title: 'E' });
  const initEId = await nodeIdOf(store, `MMR-${String(initE.seq)}`);
  const d = await createTask(store, { parentId: initEId, title: 'd' });
  const dId = await nodeIdOf(store, `MMR-${String(d.seq)}`);
  await depend(store, b, [initCId]); // b awaits C
  await depend(store, dId, [await initId()]); // d awaits A — acyclic while d lives in E

  // moving d into C makes C's rollup depend on d → the loop closes
  await expectMimirError('validation', () => moveNode(store, dId, initCId));
  expect((await reload(dId)).parent_id).toBe(initEId);

  // a neutral destination still works
  const initN = await createInitiative(store, { projectId: await projectId(), title: 'N' });
  const initNId = await nodeIdOf(store, `MMR-${String(initN.seq)}`);
  const moved = await moveNode(store, dId, initNId);
  expect(moved.parent_id).toBe(initNId);
});

test('create refuses a first task that closes a derivation cycle through its container', async () => {
  const b = await task('b'); // under A (initId)
  const empty = await createInitiative(store, { projectId: await projectId(), title: 'Empty' });
  const emptyId = await nodeIdOf(store, `MMR-${String(empty.seq)}`);
  await depend(store, b, [emptyId]); // b awaits an empty container
  await depend(store, emptyId, [await initId()]); // which awaits A: no loop while it is empty

  await expectMimirError('validation', () => createTask(store, { parentId: emptyId, title: 'x' }));
  const { nodes } = await store.loadWorkingSet();
  expect(nodes.filter((node) => node.parent_id === emptyId)).toHaveLength(0);
});

test('a loop behind another open prerequisite is refused, by create and by depend', async () => {
  const other = await task('other'); // under A (initId)
  const initC = await createInitiative(store, { projectId: await projectId(), title: 'C' });
  const cId = await nodeIdOf(store, `MMR-${String(initC.seq)}`);
  const initY = await createInitiative(store, { projectId: await projectId(), title: 'Y' });
  const yId = await nodeIdOf(store, `MMR-${String(initY.seq)}`);
  const y = await createTask(store, { parentId: yId, title: 'y' });
  const yTask = await nodeIdOf(store, `MMR-${String(y.seq)}`);
  await depend(store, yTask, [cId]); // Y's task awaits the empty C

  // C awaits an open task first, which settles C's word before Y is looked at.
  await depend(store, cId, [other, yId]);
  await expectMimirError('validation', () => createTask(store, { parentId: cId, title: 'x' }));

  // The same edge, added to a container that already holds a task.
  await undepend(store, cId, [yId]);
  await createTask(store, { parentId: cId, title: 'x' });
  await expectMimirError('validation', () => depend(store, cId, [yId]));
});

test('the refusal names the container whose dependency closes the loop', async () => {
  const b = await task('b'); // under A (initId)
  const initC = await createInitiative(store, { projectId: await projectId(), title: 'C' });
  const cId = await nodeIdOf(store, `MMR-${String(initC.seq)}`);
  const phase = await createPhase(store, { parentId: cId, title: 'Empty phase' });
  const phaseIdInC = await nodeIdOf(store, `MMR-${String(phase.seq)}`);
  await depend(store, b, [cId]);
  await depend(store, cId, [await initId()]);

  const refused = await createTask(store, { parentId: phaseIdInC, title: 'x' }).catch(
    (error: unknown) => error,
  );
  expect(refused).toMatchObject({
    hint: `remove the dependency of ${cId} on ${await initId()} first`,
  });
  await undepend(store, cId, [await initId()]);
  expect((await createTask(store, { parentId: phaseIdInC, title: 'x' })).parent_id).toBe(
    phaseIdInC,
  );
});

/** Two phases with a task each, where `second` waits on `first`: a task of `first` can then close a loop. */
async function waitingPhases() {
  const at = async (title: string) => {
    const { id } = await createPhase(store, { parentId: await initId(), title });
    return { id, task: (await createTask(store, { parentId: id, title: `${title} work` })).id };
  };
  const first = await at('First');
  const second = await at('Second');
  await depend(store, second.id, [first.id]);
  return { first, second };
}

test('depend refuses two tasks that would wait on each other through their phases', async () => {
  const { first, second } = await waitingPhases();
  const refused = await depend(store, first.task, [second.task]).catch((error: unknown) => error);
  expect(refused).toMatchObject({
    code: 'validation',
    hint: `remove the dependency of ${second.id} on ${first.id} first`,
    message: `dependency would make a loop: ${first.task} waits on ${second.task}, which waits on ${first.id} through ${second.id}, which holds ${first.task}`,
    // The console tells a refusal from a host fault by this name.
    name: 'MimirError',
  });
  const { edges } = await store.loadWorkingSet();
  expect(edges.filter((edge) => edge.node_id === first.task)).toHaveLength(0);
});

test('move refuses to put a task where it would wait on itself through its phase', async () => {
  const { first, second } = await waitingPhases();
  const moved = await task('moved');
  await depend(store, moved, [second.task]);
  const refused = await moveNode(store, moved, first.id).catch((error: unknown) => error);
  expect(refused).toMatchObject({
    code: 'validation',
    hint: `remove the dependency of ${moved} on ${second.task} first`,
    message: `move would make a loop: ${moved} waits on ${second.task}, which waits on ${first.id} through ${second.id}, which holds ${moved}`,
  });
  expect((await reload(moved)).parent_id).toBe(await phaseId());
});

test('create refuses the first task of a phase that waits on work the phase holds up', async () => {
  const { second } = await waitingPhases();
  const empty = await createPhase(store, { parentId: await initId(), title: 'Empty' });
  await depend(store, second.id, [empty.id]);
  await depend(store, empty.id, [second.task]);
  const refused = await createTask(store, { parentId: empty.id, title: 'x' }).catch(
    (error: unknown) => error,
  );
  expect(refused).toMatchObject({
    code: 'validation',
    hint: `remove the dependency of ${empty.id} on ${second.task} first`,
    message: `a task under ${empty.id} would make a loop: it waits on ${second.task} through ${empty.id}, which waits on ${empty.id} through ${second.id}, which holds it`,
  });
  const { nodes } = await store.loadWorkingSet();
  expect(nodes.filter((node) => node.parent_id === empty.id)).toHaveLength(0);
});

/** An empty phase, and another whose one task is done and waits on it: a loop here holds up no task, but breaks reads. */
async function finishedBehind() {
  const phase = async (title: string) =>
    (await createPhase(store, { parentId: await initId(), title })).id;
  const [empty, finished] = [await phase('Empty'), await phase('Finished')];
  const { id } = await createTask(store, { parentId: finished, title: 'finished work' });
  await depend(store, id, [empty]);
  await completeTask(store, id);
  return { empty, finished };
}
const BREAKS_READS = expect.stringContaining('derivation cycle through container rollups');

test('depend refuses a loop through finished work, which would break reads', async () => {
  const { empty, finished } = await finishedBehind();
  await createTask(store, { parentId: empty, title: 'open' });
  const refused = await depend(store, empty, [finished]).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: 'validation', message: BREAKS_READS });
});

test('create refuses a loop through finished work, which would break reads', async () => {
  const { empty, finished } = await finishedBehind();
  await depend(store, empty, [finished]);
  const refused = await createTask(store, { parentId: empty, title: 'x' }).catch(
    (error: unknown) => error,
  );
  expect(refused).toMatchObject({ code: 'validation', message: BREAKS_READS });
});

test('move refuses a loop through finished work, which would break reads', async () => {
  const { empty, finished } = await finishedBehind();
  await depend(store, empty, [finished]);
  const refused = await moveNode(store, await task('moved'), empty).catch(
    (error: unknown) => error,
  );
  expect(refused).toMatchObject({ code: 'validation', message: BREAKS_READS });
});

test('a loop of waits through an archived project is refused, so unarchiving brings none back', async () => {
  const { id: held } = await createPhase(store, { parentId: await initId(), title: 'Held' });
  await createProject(store, { key: 'PTW', name: 'p2' });
  const { id: away } = await createInitiative(store, { projectId: 'PTW', title: 'Away' });
  const { id: inside } = await createTask(store, { parentId: away, title: 'inside' });
  const moved = await task('moved');
  await depend(store, away, [held]);
  await depend(store, moved, [inside]);
  await archiveProject(store, 'PTW');
  const refused = await moveNode(store, moved, held).catch((error: unknown) => error);
  expect(refused).toMatchObject({
    message: `move would make a loop: ${moved} waits on ${inside}, which waits on ${held} through ${away}, which holds ${moved}`,
  });
});

test('a stored loop of waits still reads, and a write beside it still works', async () => {
  const { first, second } = await waitingPhases();
  await rawDep(store, first.task, second.task); // an earlier version accepted this edge
  const set = deriveSet(await store.loadWorkingSet());
  const word = async (id: string) => nodeStatusWord(set, await reload(id));
  expect([await word(first.task), await word(second.task)]).toEqual(['awaiting', 'awaiting']);

  await depend(store, first.task, [second.task]); // already there, so it adds no loop
  const beside = await task('beside');
  await depend(store, beside, [second.task]);
  expect((await store.loadWorkingSet()).edges).toContainEqual({
    depends_on_node_id: second.task,
    node_id: beside,
  });
});

test('a hidden loop already on the board does not let a write close an open one', async () => {
  const at = async (title: string) => {
    const node = await createInitiative(store, { projectId: await projectId(), title });
    const id = await nodeIdOf(store, `MMR-${String(node.seq)}`);
    const child = await createTask(store, { parentId: id, title: `${title} work` });
    return { id, work: await nodeIdOf(store, `MMR-${String(child.seq)}`) };
  };
  const [release, setup, build] = [await at('Release'), await at('Setup'), await at('Build')];
  await depend(store, build.work, [release.id]);
  await depend(store, release.id, [setup.id]);
  // An earlier version stored this edge: the loop hides behind the open wait on Setup.
  await rawDep(store, release.id, build.id);

  await expectMimirError('validation', () => depend(store, release.work, [build.id]));
  const { edges } = await store.loadWorkingSet();
  expect(edges.filter((edge) => edge.node_id === release.work)).toHaveLength(0);
});

test('a pre-existing derivation cycle in legacy data does not reject unrelated writes', async () => {
  // raw-write a container cycle the guards would now refuse (pre-guard data):
  // bypass the `depend` verb entirely via the writer primitive, which — like
  // the old raw `insertInto('dependency')` — performs no cycle validation.
  const initX = await createInitiative(store, { projectId: await projectId(), title: 'X' });
  const initXId = await nodeIdOf(store, `MMR-${String(initX.seq)}`);
  const x = await createTask(store, { parentId: initXId, title: 'x' });
  const xId = await nodeIdOf(store, `MMR-${String(x.seq)}`);
  const initY = await createInitiative(store, { projectId: await projectId(), title: 'Y' });
  const initYId = await nodeIdOf(store, `MMR-${String(initY.seq)}`);
  const y = await createTask(store, { parentId: initYId, title: 'y' });
  const yId = await nodeIdOf(store, `MMR-${String(y.seq)}`);
  await rawDep(store, xId, initYId);
  await rawDep(store, yId, initXId);

  // an unrelated depend-on-container and an unrelated move both still work
  const initP = await createInitiative(store, { projectId: await projectId(), title: 'P' });
  const initPId = await nodeIdOf(store, `MMR-${String(initP.seq)}`);
  const p = await createTask(store, { parentId: initPId, title: 'p' });
  const pId = await nodeIdOf(store, `MMR-${String(p.seq)}`);
  const initQ = await createInitiative(store, { projectId: await projectId(), title: 'Q' });
  const initQId = await nodeIdOf(store, `MMR-${String(initQ.seq)}`);
  await depend(store, pId, [initQId]);
  const moved = await moveNode(store, pId, initXId);
  expect(moved.parent_id).toBe(initXId);
});

test('move rejects a loop threaded through an archived project (dormant until unarchive)', async () => {
  // live shape, acyclic: b under N awaits C (project P2); d under C awaits A
  const initN = await createInitiative(store, { projectId: await projectId(), title: 'N' });
  const initNId = await nodeIdOf(store, `MMR-${String(initN.seq)}`);
  const b = await createTask(store, { parentId: initNId, title: 'b' });
  const bId = await nodeIdOf(store, `MMR-${String(b.seq)}`);
  await createProject(store, { key: 'PTW', name: 'p2' });
  const p2Id = await projectIdOf(store, 'PTW');
  const initC = await createInitiative(store, { projectId: p2Id, title: 'C' });
  const initCId = await nodeIdOf(store, `PTW-${String(initC.seq)}`);
  const d = await createTask(store, { parentId: initCId, title: 'd' });
  const dId = await nodeIdOf(store, `PTW-${String(d.seq)}`);
  await depend(store, bId, [initCId]);
  await depend(store, dId, [await initId()]);

  // archived, C reads as settled at runtime — but moving b under A would close
  // the loop the moment P2 is unarchived, so the guard counts it as real
  await archiveProject(store, p2Id);
  await expectMimirError('validation', async () => moveNode(store, bId, await initId()));
  expect((await reload(bId)).parent_id).toBe(initNId);
});

test('move is rejected when it would create a same-lineage dependency edge', async () => {
  const phase2 = await createPhase(store, { parentId: await initId(), title: 'ph2' });
  const phase2Id = await nodeIdOf(store, `MMR-${String(phase2.seq)}`);
  const a = await task('a'); // under phaseId
  await depend(store, a, [phase2Id]); // cross-lineage at depend-time → allowed

  // moving a under phase2 would make a depend on its own (new) ancestor → reject
  await expectMimirError('validation', () => moveNode(store, a, phase2Id));
  // the edge and parent are untouched
  expect((await reload(a)).parent_id).toBe(await phaseId());

  // a benign move to a sibling with no conflicting edge still works
  const phase3 = await createPhase(store, { parentId: await initId(), title: 'ph3' });
  const phase3Id = await nodeIdOf(store, `MMR-${String(phase3.seq)}`);
  await moveNode(store, a, phase3Id);
  expect((await reload(a)).parent_id).toBe(phase3Id);
});

test('move lineage guard covers the moved subtree, not just the moved node', async () => {
  const init2 = await createInitiative(store, { projectId: await projectId(), title: 'i2' });
  const init2Id = await nodeIdOf(store, `MMR-${String(init2.seq)}`);
  const child = await task('child'); // under phaseId, which is under initId
  await depend(store, child, [init2Id]); // child depends on init2 (cross-lineage)

  // moving phaseId under init2 makes child a descendant of init2 it depends on → reject
  await expectMimirError('validation', async () => moveNode(store, await phaseId(), init2Id));
});

test('move re-parents with type + cycle validation', async () => {
  const phase2 = await createPhase(store, { parentId: await initId(), title: 'ph2' });
  const phase2Id = await nodeIdOf(store, `MMR-${String(phase2.seq)}`);
  const t = await task('t');
  const moved = await moveNode(store, t, phase2Id);
  expect(moved.parent_id).toBe(phase2Id);
  expect((await logs(t)).at(-1)?.kind).toBe('move');

  // a task cannot parent to another task
  const other = await task('other');
  await expectMimirError('validation', () => moveNode(store, t, other));
  // a phase cannot move under its own descendant task... use node cycle: move init under its phase
  await expectMimirError('validation', async () =>
    moveNode(store, await initId(), await phaseId()),
  );
  // an initiative may go top-level
  const reparented = await moveNode(store, await initId(), null);
  expect(reparented.parent_id).toBeNull();
});

test('update is a dumb scalar patch with type-applicability checks', async () => {
  const id = await task();
  const patched = await updateNode(store, id, { priority: 'p0', title: 'renamed' });
  expect(patched.title).toBe('renamed');
  expect(patched.priority).toBe('p0');

  // target is phase-only; priority is task-only
  await expectMimirError('validation', () => updateNode(store, id, { target: 'x' }));
  await expectMimirError('validation', async () =>
    updateNode(store, await phaseId(), { priority: 'p1' }),
  );

  // status is not reachable through update (lifecycle unchanged)
  expect((await reload(id)).lifecycle).toBe('todo');
});

test('update stores summary (all-node), strips newlines, and hard-rejects over 256 chars (MMR-162)', async () => {
  const id = await task();
  const patched = await updateNode(store, id, { summary: 'short lede' });
  expect(patched.summary).toBe('short lede');
  expect((await reload(id)).summary).toBe('short lede');

  const stripped = await updateNode(store, id, { summary: 'line one\nline two\r\nline three' });
  expect(stripped.summary).toBe('line one line two line three');

  const cleared = await updateNode(store, id, { summary: '   ' });
  expect(cleared.summary).toBeNull();

  await expectMimirError('validation', () => updateNode(store, id, { summary: 'x'.repeat(257) }));

  // all-node (unlike external_ref, which is task-only): an initiative accepts it too
  const initPatched = await updateNode(store, await initId(), { summary: 'initiative lede' });
  expect(initPatched.summary).toBe('initiative lede');
});

test('annotate and attachArtifact persist and link', async () => {
  const id = await task();
  await annotate(store, id, 'realized X');
  const stem = await stemOf(id);
  const notes = await store.bodySections.readAnnotations(stem);
  expect(notes.map((n) => n.content)).toEqual(['realized X']);

  const { renderedId } = await attachArtifact(store, {
    content: '# session log',
    linkNodeIds: [id],
    projectId: await projectId(),
    title: 'session log',
  });
  const detail = await getArtifact(store, renderedId);
  expect(detail.links).toEqual([stem]);
});

test('tag/untag an artifact route through the seam by external identity (MMR-143)', async () => {
  const { renderedId } = await attachArtifact(store, {
    content: 'x',
    projectId: await projectId(),
    title: 'doc',
  });
  // The verb path: resolve the token, then tag — an artifact target carries
  // (key, seq), so it needs no separate row-level identity.
  const target = resolveEntityTokenInSet(deriveSet(await store.loadWorkingSet()), renderedId);
  expect(target.entityType).toBe('artifact');
  await tagEntities(store, [target], ['urgent']);
  expect((await getArtifact(store, renderedId)).tags).toEqual(['urgent']);

  const removed = await untagEntities(store, [target], ['urgent', 'absent']);
  expect(removed).toBe(1);
  expect((await getArtifact(store, renderedId)).tags).toEqual([]);
});

test('updateArtifact retitles; content frozen; blank title and unknown id refused (MMR-40)', async () => {
  const id = await task();
  const { renderedId } = await attachArtifact(store, {
    content: '# body',
    linkNodeIds: [id],
    projectId: await projectId(),
    title: 'first title',
  });
  const parsed = parseIdentity(renderedId);
  if (parsed?.kind !== 'artifact') {
    throw new Error('expected an artifact id');
  }
  const ref = { key: parsed.key, seq: parsed.seq };
  await updateArtifact(store, ref, { title: 'fixed title' });
  const record = await store.artifacts.load(ref.key, ref.seq, { content: true });
  expect(record?.title).toBe('fixed title');
  expect(record?.content).toBe('# body'); // content is never touched
  await expectMimirError('validation', () => updateArtifact(store, ref, { title: '  ' }));
  await expectMimirError('not_found', () =>
    updateArtifact(store, { key: 'MMR', seq: 9999 }, { title: 'x' }),
  );
});

/** A summary one character past the cap, and the message a refusal carries —
 * the pair the artifact/node refusal-parity assertion below is built from. */
const LONG = 'x'.repeat(257);

async function messageOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof MimirError)) {
      throw new Error(`expected a MimirError, got ${String(error)}`, { cause: error });
    }
    expect(error.code).toBe('validation');
    return error.message;
  }
  throw new Error('expected a MimirError, but nothing was thrown');
}

test('attach and updateArtifact carry the summary lede, normalized and capped exactly like a node summary (MMR-319)', async () => {
  const projectKey = await projectId();
  const { record } = await attachArtifact(store, {
    content: '# body',
    projectId: projectKey,
    summary: 'line one\nline two',
    title: 'led',
  });
  // The node normalizer's newline collapse applies verbatim.
  expect(record.summary).toBe('line one line two');
  const ref = { key: record.key, seq: record.seq };
  expect((await store.artifacts.load(ref.key, ref.seq))?.summary).toBe('line one line two');

  await updateArtifact(store, ref, { summary: 'a better lede' });
  expect((await store.artifacts.load(ref.key, ref.seq))?.summary).toBe('a better lede');

  // Blank clears, content stays frozen throughout.
  await updateArtifact(store, ref, { summary: '   ' });
  const cleared = await store.artifacts.load(ref.key, ref.seq, { content: true });
  expect(cleared?.summary).toBeNull();
  expect(cleared?.content).toBe('# body');

  // One cap, one refusal voice: the artifact message is byte-identical to the
  // node one, because both run `normalizeSummary` (MMR-162).
  const taskId = await task();
  const nodeRefusal = await messageOf(() => updateNode(store, taskId, { summary: LONG }));
  expect(await messageOf(() => updateArtifact(store, ref, { summary: LONG }))).toBe(nodeRefusal);
  expect(
    await messageOf(() =>
      attachArtifact(store, {
        content: 'x',
        projectId: projectKey,
        summary: LONG,
        title: 'too long',
      }),
    ),
  ).toBe(nodeRefusal);
});

test('updateProject patches name and description; key is immutable (MMR-88)', async () => {
  const updated = await updateProject(store, await projectId(), {
    description: 'details',
    name: 'New Name',
  });
  expect(updated.name).toBe('New Name');
  expect(updated.description).toBe('details');

  // Patch only description — name untouched
  const again = await updateProject(store, await projectId(), { description: 'updated desc' });
  expect(again.name).toBe('New Name');
  expect(again.description).toBe('updated desc');

  // Clear description with explicit null
  const cleared = await updateProject(store, await projectId(), { description: null });
  expect(cleared.description).toBeNull();

  // Blank name is rejected
  await expectMimirError('validation', async () =>
    updateProject(store, await projectId(), { name: '  ' }),
  );

  // Missing project
  await expectMimirError('not_found', () => updateProject(store, 'ZZZ', { name: 'x' }));
});

test('reorder moves within the rankable set and refuses terminal/held tasks', async () => {
  const a = await task('a');
  const b = await task('b');
  await reorder(store, b, 'top');
  const pid = await projectId();
  const ranked = (await store.loadWorkingSet()).nodes
    .filter((n) => n.project_id === pid && n.rank !== null)
    .toSorted((n1, n2) => (n1.rank ?? 0) - (n2.rank ?? 0))
    .map((n) => n.id);
  expect(ranked).toEqual([b, a]);

  await completeTask(store, a);
  await expectMimirError('validation', () => reorder(store, a, 'top')); // terminal -> no rank
});

test('reorder refuses a before/after ref from another project', async () => {
  const a = await task('a');
  const other = await nodeIdOf(store, await otherProjectTask());
  const before = (await store.loadWorkingSet()).nodes.find((n) => n.id === a)?.rank;
  await expectMimirError('validation', () => reorder(store, a, 'before', other));
  await expectMimirError('validation', () => reorder(store, a, 'after', other));
  const after = (await store.loadWorkingSet()).nodes.find((n) => n.id === a)?.rank;
  expect(after).toBe(before);
});

test('reorder on a container refuses with a reorder-specific hint', async () => {
  const a = await task('a');
  let refused: unknown;
  try {
    await reorder(store, await phaseId(), 'top');
  } catch (error) {
    refused = error;
  }
  expect(refused).toMatchObject({
    code: 'validation',
    message: `MMR-${String(mmrPhaseSeq)} is a phase, not a task`,
  });
  const { hint } = refused as MimirError;
  expect(hint).toContain('only tasks carry rank');
  expect(hint).toContain(await stemOf(a));
  expect(hint).not.toContain("aren't started");
});

// ─── resolveAttachTargets: the shared attach link-resolution (MMR-305) ────────

/** Build a second project OTH with one task; return its `KEY-seq` ref. */
async function otherProjectTask(): Promise<string> {
  await createProject(store, { key: 'OTH', name: 'o' });
  const oi = await createInitiative(store, {
    projectId: await projectIdOf(store, 'OTH'),
    title: 'i',
  });
  const op = await createPhase(store, {
    parentId: await nodeIdOf(store, `OTH-${String(oi.seq)}`),
    title: 'p',
  });
  const ot = await createTask(store, {
    parentId: await nodeIdOf(store, `OTH-${String(op.seq)}`),
    title: 't',
  });
  return `OTH-${String(ot.seq)}`;
}

test('resolveAttachTargets resolves links and infers the project', async () => {
  const a = await task('a');
  const b = await task('b');
  const pid = await projectId();
  const out = await resolveAttachTargets(store, [a, b]);
  expect(out.projectId).toBe(pid);
  expect(out.linkNodeIds).toEqual([a, b]);
});

test('resolveAttachTargets dedupes repeated tokens and a link equal to the anchor', async () => {
  const a = await task('a');
  const b = await task('b');
  // anchor a, then a again (link==anchor), then b, then b again (repeat)
  const out = await resolveAttachTargets(store, [a, a, b, b]);
  expect(out.linkNodeIds).toEqual([a, b]); // first-occurrence order, deduped
});

test('resolveAttachTargets rejects cross-project links', async () => {
  const a = await task('a');
  const other = await otherProjectTask();
  await expectMimirError('validation', () => resolveAttachTargets(store, [a, other]));
});

test('resolveAttachTargets reports a missing token as not_found', async () => {
  await expectMimirError('not_found', () => resolveAttachTargets(store, ['MMR-9999']));
});

test('resolveAttachTargets names a wrong-kind token and carries the transport hint (MMR-304 parity)', async () => {
  const a = await task('a');
  // A project key where a link is expected — kind-aware, not a fake "doesn't exist".
  let wrongProject: unknown;
  try {
    await resolveAttachTargets(store, ['MMR']);
  } catch (error) {
    wrongProject = error;
  }
  expect(wrongProject).toMatchObject({
    code: 'validation',
    message: 'MMR is a project, not a task, phase, or initiative',
  });
  // An artifact id is likewise named by kind.
  const { renderedId } = await attachArtifact(store, {
    content: 'x',
    linkNodeIds: [a],
    projectId: await projectId(),
    title: 'doc',
  });
  let wrongArtifact: unknown;
  try {
    await resolveAttachTargets(store, [renderedId]);
  } catch (error) {
    wrongArtifact = error;
  }
  expect(wrongArtifact).toMatchObject({
    code: 'validation',
    message: `${renderedId} is an artifact, not a task, phase, or initiative`,
  });
  // A genuine node miss keeps "doesn't exist" and carries the notFound hint.
  let missing: unknown;
  try {
    await resolveAttachTargets(store, ['MMR-9999'], undefined, { notFound: 'try mimir list' });
  } catch (error) {
    missing = error;
  }
  expect(missing).toMatchObject({
    code: 'not_found',
    hint: 'try mimir list',
    message: "MMR-9999 doesn't exist",
  });
});

test('resolveAttachTargets honors an agreeing explicit project', async () => {
  const a = await task('a');
  const out = await resolveAttachTargets(store, [a], 'MMR');
  expect(out.projectId).toBe(await projectId());
  expect(out.linkNodeIds).toEqual([a]);
});

test('resolveAttachTargets rejects a disagreeing explicit project', async () => {
  const a = await task('a');
  await otherProjectTask(); // makes OTH a real, resolvable key
  let disagree: unknown;
  try {
    await resolveAttachTargets(store, [a], 'OTH');
  } catch (error) {
    disagree = error;
  }
  expect(disagree).toMatchObject({
    code: 'validation',
    message: "the project disagrees with the links' project",
  });
});

test('resolveAttachTargets resolves an explicit project with no links, and rejects an unknown key', async () => {
  const out = await resolveAttachTargets(store, [], 'MMR');
  expect(out.projectId).toBe(await projectId());
  expect(out.linkNodeIds).toEqual([]);
  await expectMimirError('not_found', () => resolveAttachTargets(store, [], 'ZZZ'));
});

// ---------------------------------------------------------------------------
// inapplicableUpdateFields (MMR-306) — the shared per-kind table the CLI and
// MCP transports both sweep over instead of hand-typing their own list. A
// pure lookup, no store needed.
// ---------------------------------------------------------------------------

test('inapplicableUpdateFields lists what each kind rejects and omits what it owns', () => {
  const project = inapplicableUpdateFields('project');
  expect(project).toContain('title');
  expect(project).toContain('priority');
  expect(project).not.toContain('description');
  expect(project).not.toContain('next');

  const artifact = inapplicableUpdateFields('artifact');
  expect(artifact).toContain('description');
  expect(artifact).toContain('next');
  expect(artifact).not.toContain('title');
  expect(artifact).not.toContain('summary');

  const seed = inapplicableUpdateFields('seed');
  expect(seed).toContain('summary');
  expect(seed).toContain('next');
  expect(seed).not.toContain('title');
  expect(seed).not.toContain('description');
});
