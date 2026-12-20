import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { Hold, Lifecycle } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { deriveSet } from './derive';
import { LocalEngine } from './engine';
import { archiveProject } from './mutations';
import {
  isAwaiting,
  isBlocked,
  isBlocking,
  isNextCandidate,
  isOrphaned,
  isReady,
  isStale,
} from './predicates';
import type { Store } from './store';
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

async function patch(
  key: string,
  seq: number,
  fields: { lifecycle?: Lifecycle; hold?: Hold },
): Promise<void> {
  await rawPatchNode(store, await nodeIdOf(store, `${key}-${String(seq)}`), fields);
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

async function fixture(key = 'MMR') {
  const p = await createProject(store, { key, name: 'm' });
  const projectId = await projectIdOf(store, key);
  const init = await createInitiative(store, { projectId, title: 'i' });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `${key}-${String(init.seq)}`),
    title: 'ph',
  });
  return { init, key, p, phase };
}

test('ready vs awaiting hinge on prerequisite settledness', async () => {
  const { key, phase } = await fixture();
  const phaseId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  const a = await createTask(store, { parentId: phaseId, title: 'a' });
  const b = await createTask(store, { parentId: phaseId, title: 'b' });
  expect(isReady(await setOf(), a)).toBe(true);
  expect(isAwaiting(await setOf(), a)).toBe(false);

  await dep(key, b.seq, a.seq);
  expect(isReady(await setOf(), await reload(key, b.seq))).toBe(false);
  expect(isAwaiting(await setOf(), await reload(key, b.seq))).toBe(true);

  await patch(key, a.seq, { lifecycle: 'done' });
  expect(isReady(await setOf(), await reload(key, b.seq))).toBe(true);
  expect(isAwaiting(await setOf(), await reload(key, b.seq))).toBe(false);
});

test('a task inherits its ancestor phase prerequisite (reads awaiting, clears to ready)', async () => {
  const { init, key, phase } = await fixture();
  // a sibling "phase 1" with a live task → unsettled prerequisite
  const initId = await nodeIdOf(store, `${key}-${String(init.seq)}`);
  const phase1 = await createPhase(store, { parentId: initId, title: 'phase 1' });
  const p1task = await createTask(store, {
    parentId: await nodeIdOf(store, `${key}-${String(phase1.seq)}`),
    title: 'p1 work',
  });
  // "phase 2" (the fixture phase) depends on phase 1, and holds a task
  await dep(key, phase.seq, phase1.seq);
  const t = await createTask(store, {
    parentId: await nodeIdOf(store, `${key}-${String(phase.seq)}`),
    title: 't',
  });

  // t declares no edge of its own, yet inherits phase 2's gate
  expect(isReady(await setOf(), await reload(key, t.seq))).toBe(false);
  expect(isAwaiting(await setOf(), await reload(key, t.seq))).toBe(true);

  // phase 1 settles (its only task done) → t clears to ready
  await patch(key, p1task.seq, { lifecycle: 'done' });
  expect(isReady(await setOf(), await reload(key, t.seq))).toBe(true);
  expect(isAwaiting(await setOf(), await reload(key, t.seq))).toBe(false);
});

test('next takes a ranked ready task that no live delivery reserves, or a member of the named one', async () => {
  const { key, phase } = await fixture();
  const phaseId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  const free = await createTask(store, { parentId: phaseId, title: 'free' });
  const unranked = await createTask(store, { parentId: phaseId, title: 'unranked' });
  await rawPatchNode(store, unranked.id, { rank: null });
  const member = await createTask(store, { parentId: phaseId, title: 'member' });
  const delivery = await new LocalEngine(store).deliveryCreate({
    phase: phaseId,
    tasks: [member.id],
    title: 'run',
  });
  const set = await setOf();
  const node = (id: string) => set.nodeById.get(id)!;
  expect(isNextCandidate(set, node(free.id))).toBe(true);
  expect(isNextCandidate(set, node(unranked.id))).toBe(false);
  expect(isNextCandidate(set, node(member.id))).toBe(false);
  expect(isNextCandidate(set, node(member.id), delivery.id)).toBe(true);
  expect(isNextCandidate(set, node(free.id), delivery.id)).toBe(false);
});

test('a held task is neither ready nor awaiting', async () => {
  const { key, phase } = await fixture();
  const t = await createTask(store, {
    parentId: await nodeIdOf(store, `${key}-${String(phase.seq)}`),
    title: 't',
  });
  await patch(key, t.seq, { hold: 'blocked' });
  expect(isReady(await setOf(), await reload(key, t.seq))).toBe(false);
  expect(isAwaiting(await setOf(), await reload(key, t.seq))).toBe(false);
  expect(isBlocked(await reload(key, t.seq))).toBe(true);
});

test('blocking is true while an unsettled dependent exists', async () => {
  const { key, phase } = await fixture();
  const phaseId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  const prereq = await createTask(store, { parentId: phaseId, title: 'prereq' });
  const dependent = await createTask(store, { parentId: phaseId, title: 'dependent' });
  await dep(key, dependent.seq, prereq.seq);

  expect(isBlocking(await setOf(), await reload(key, prereq.seq))).toBe(true);
  await patch(key, dependent.seq, { lifecycle: 'done' });
  expect(isBlocking(await setOf(), await reload(key, prereq.seq))).toBe(false);
});

test('done and abandoned prerequisites no longer block a live direct dependent', async () => {
  const { key, phase } = await fixture();
  const dependent = await createTask(store, { parentId: phase.id, title: 'dependent' });
  for (const lifecycle of ['done', 'abandoned'] as const) {
    const prereq = await createTask(store, { parentId: phase.id, title: lifecycle });
    await dep(key, dependent.seq, prereq.seq);
    await patch(key, prereq.seq, { lifecycle });
    expect(isBlocking(await setOf(), await reload(key, prereq.seq))).toBe(false);
  }
});

test('a cross-project dependent stops counting toward blocking when its project is archived', async () => {
  const { phase } = await fixture();
  const other = await fixture('OTH');
  const prereq = await createTask(store, { parentId: phase.id, title: 'prereq' });
  const dependent = await createTask(store, { parentId: other.phase.id, title: 'dependent' });
  await rawDep(store, dependent.id, prereq.id);
  expect(isBlocking(await setOf(), prereq)).toBe(true);

  await archiveProject(store, other.key);
  expect(isBlocking(await setOf(), prereq)).toBe(false);
});

test('an unsettled task in a depended-on phase is blocking while the dependent awaits that phase', async () => {
  const { init, key } = await fixture();
  const initId = await nodeIdOf(store, `${key}-${String(init.seq)}`);
  const first = await createPhase(store, { parentId: initId, title: 'first' });
  const second = await createPhase(store, { parentId: initId, title: 'second' });
  const inFirst = await nodeIdOf(store, `${key}-${String(first.seq)}`);
  const inSecond = await nodeIdOf(store, `${key}-${String(second.seq)}`);
  const open = await createTask(store, { parentId: inFirst, title: 'open' });
  const finished = await createTask(store, { parentId: inFirst, title: 'finished' });
  const dropped = await createTask(store, { parentId: inFirst, title: 'dropped' });
  const later = await createTask(store, { parentId: inSecond, title: 'later' });
  await patch(key, finished.seq, { lifecycle: 'done' });
  await patch(key, dropped.seq, { lifecycle: 'abandoned' });
  await dep(key, second.seq, first.seq);

  const set = await setOf();
  expect(isBlocking(set, await reload(key, open.seq))).toBe(true);
  expect(isBlocking(set, await reload(key, finished.seq))).toBe(false);
  expect(isBlocking(set, await reload(key, dropped.seq))).toBe(false);
  expect(isBlocking(set, await reload(key, later.seq))).toBe(false);

  await patch(key, later.seq, { lifecycle: 'done' }); // the dependent phase settles
  expect(isBlocking(await setOf(), await reload(key, open.seq))).toBe(false);
});

test('an initiative-level edge makes a task two levels down blocking, but not its phase', async () => {
  const { init, key, phase } = await fixture();
  const other = await createInitiative(store, {
    projectId: await projectIdOf(store, key),
    title: 'other',
  });
  const deep = await createTask(store, {
    parentId: await nodeIdOf(store, `${key}-${String(phase.seq)}`),
    title: 'deep',
  });
  await createTask(store, {
    parentId: await nodeIdOf(store, `${key}-${String(other.seq)}`),
    title: 'waits',
  });
  await dep(key, other.seq, init.seq);

  const set = await setOf();
  expect(isBlocking(set, await reload(key, deep.seq))).toBe(true);
  // A container keeps its own-edge rule: the phase declares no dependent.
  expect(isBlocking(set, await reload(key, phase.seq))).toBe(false);
});

test('stale chases in_progress/blocked, mutes parked/awaiting, respects the threshold', async () => {
  const { key, phase } = await fixture();
  const t = await createTask(store, {
    parentId: await nodeIdOf(store, `${key}-${String(phase.seq)}`),
    title: 't',
  });
  await patch(key, t.seq, { lifecycle: 'in_progress' });
  // backdate updated_at well past the threshold
  const id = await nodeIdOf(store, `${key}-${String(t.seq)}`);
  await store.transact((w) => w.updateNode(id, { updated_at: '2000-01-01T00:00:00.000Z' }));
  const asOf = '2026-06-05T00:00:00.000Z';

  expect(isStale(await setOf(), await reload(key, t.seq), { asOf })).toBe(true);

  // parked is muted even when ancient
  await patch(key, t.seq, { hold: 'parked' });
  expect(isStale(await setOf(), await reload(key, t.seq), { asOf })).toBe(false);

  // fresh in_progress is not stale
  await patch(key, t.seq, { hold: 'none' });
  const id2 = await nodeIdOf(store, `${key}-${String(t.seq)}`);
  await store.transact((w) => w.updateNode(id2, { updated_at: asOf }));
  expect(isStale(await setOf(), await reload(key, t.seq), { asOf })).toBe(false);
});

test('orphaned: a live task stranded among all-terminal siblings', async () => {
  const { key, phase } = await fixture();
  const phaseId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  const live = await createTask(store, { parentId: phaseId, title: 'live' });
  const sib = await createTask(store, { parentId: phaseId, title: 'sib' });

  // two live siblings → not orphaned
  expect(isOrphaned(await setOf(), await reload(key, live.seq))).toBe(false);

  // sibling done → the live one is now stranded
  await patch(key, sib.seq, { lifecycle: 'done' });
  expect(isOrphaned(await setOf(), await reload(key, live.seq))).toBe(true);

  // a sole child is never orphaned
  const { key: soloKey, phase: solo } = await fixture('SOL');
  const only = await createTask(store, {
    parentId: await nodeIdOf(store, `${soloKey}-${String(solo.seq)}`),
    title: 'only',
  });
  expect(isOrphaned(await setOf(), await reload(soloKey, only.seq))).toBe(false);
});

test('orphaned: muted for a live task inside an open-ended container', async () => {
  const { key, phase } = await fixture();
  const phaseId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  const live = await createTask(store, { parentId: phaseId, title: 'live' });
  const sib = await createTask(store, { parentId: phaseId, title: 'sib' });
  await patch(key, sib.seq, { lifecycle: 'done' });

  // normal container: every-other-sibling-terminal → orphaned
  expect(isOrphaned(await setOf(), await reload(key, live.seq))).toBe(true);

  // open-ended container: every-sibling-terminal is structurally meaningless → muted
  const openId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  await rawPatchNode(store, openId, { open_ended: true });
  expect(isOrphaned(await setOf(), await reload(key, live.seq))).toBe(false);
});
