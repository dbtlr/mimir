import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import type { Node } from '../model';
import {
  abandonTask,
  attachArtifact,
  blockTask,
  completeTask,
  depend,
  startTask,
} from '../mutations';
import type { Store } from '../store';
import { expectMimirError } from '../testing/errors';
import { createTestStore, nodeIdOf, projectIdOf } from '../testing/store';
import { getArtifact, getNode, listNodes, nextTasks, statusOfNode } from './index';

let store: Store;
let closeStore: () => Promise<void>;
let phaseId: string;
let phaseSeq: number;
let initId: string;
let key: string;
beforeEach(async () => {
  ({ close: closeStore, store } = await createTestStore());
  const p = await createProject(store, { key: 'MMR', name: 'm' });
  key = p.key;
  const init = await createInitiative(store, {
    projectId: await projectIdOf(store, key),
    title: 'i',
  });
  initId = await nodeIdOf(store, `${key}-${String(init.seq)}`);
  const phase = await createPhase(store, { parentId: initId, title: 'ph' });
  phaseId = await nodeIdOf(store, `${key}-${String(phase.seq)}`);
  phaseSeq = phase.seq;
});
afterEach(async () => {
  await closeStore();
});

const idOf = (n: { seq: number }) => `${key}-${n.seq}`;

test('list orders within a project by numeric seq, not the lexical stem', async () => {
  // Enough tasks to reach a two-digit seq; abandon a low- and a high-seq one at
  // the same instant so both fall to the seq tiebreak — the exact path a
  // lexical KEY-seq compare mis-ordered ("MMR-10" < "MMR-2").
  const tasks: Node[] = [];
  for (let i = 0; i < 10; i += 1) {
    tasks.push(await createTask(store, { parentId: phaseId, title: `t${String(i)}` }));
  }
  const bySeq = [...tasks].toSorted((a, b) => a.seq - b.seq);
  const low = bySeq[0];
  const high = bySeq[bySeq.length - 1];
  if (low === undefined || high === undefined) {
    throw new Error('expected created tasks');
  }
  expect(high.seq).toBeGreaterThanOrEqual(10); // ensure the lexical/numeric divergence is in play
  const lowId = await nodeIdOf(store, idOf(low));
  const highId = await nodeIdOf(store, idOf(high));
  setSystemTime(new Date('2099-01-01T00:00:00.000Z'));
  try {
    await abandonTask(store, lowId);
    await abandonTask(store, highId);
  } finally {
    setSystemTime();
  }

  const res = await listNodes(store, { facets: [], scope: key, status: 'abandoned' });
  const ids = res.items.map((v) => v.id);
  expect(ids.indexOf(idOf(low))).toBeLessThan(ids.indexOf(idOf(high)));
});

test('next returns ready tasks in rank order, excluding awaiting/held', async () => {
  const a = await createTask(store, { parentId: phaseId, title: 'a' });
  const b = await createTask(store, { parentId: phaseId, title: 'b' });
  const c = await createTask(store, { parentId: phaseId, title: 'c' });
  const aId = await nodeIdOf(store, idOf(a));
  const bId = await nodeIdOf(store, idOf(b));
  const cId = await nodeIdOf(store, idOf(c));
  // b awaits a; c is blocked → only a and (later) others are ready
  await depend(store, bId, [aId]);
  await blockTask(store, cId, 'later');

  const res = await nextTasks(store, { scope: key });
  expect(res.items.map((n) => n.id)).toEqual([idOf(a)]);
  expect(res.total).toBe(1);
  expect(res.items[0]?.status).toBe('ready');

  // completing a unblocks b
  await completeTask(store, aId);
  const res2 = await nextTasks(store, { scope: key });
  expect(res2.items.map((n) => n.id)).toEqual([idOf(b)]);
});

test('next respects priority filter and the limit', async () => {
  await createTask(store, { parentId: phaseId, priority: 'p2', title: 'p2' });
  const hi = await createTask(store, { parentId: phaseId, priority: 'p0', title: 'p0' });
  const onlyP0 = await nextTasks(store, { priority: 'p0', scope: key });
  expect(onlyP0.items.map((n) => n.id)).toEqual([idOf(hi)]);

  const limited = await nextTasks(store, { limit: 1, scope: key });
  expect(limited.returned).toBe(1);
  expect(limited.total).toBe(2); // total reflects the full ready set
});

test('a direct prerequisite surfaces in awaitingOn (no via) and clears when settled', async () => {
  const x = await createTask(store, { parentId: phaseId, title: 'x' });
  const y = await createTask(store, { parentId: phaseId, title: 'y' });
  const xId = await nodeIdOf(store, idOf(x));
  const yId = await nodeIdOf(store, idOf(y));
  await depend(store, yId, [xId]);

  const view = await getNode(store, idOf(y));
  expect(view.deps?.dependsOn.map((r) => r.id)).toEqual([idOf(x)]);
  expect(view.deps?.awaitingOn.map((r) => ({ id: r.id, via: r.via }))).toEqual([
    { id: idOf(x), via: undefined },
  ]);

  await completeTask(store, xId); // prerequisite terminal → gate clears
  expect((await getNode(store, idOf(y))).deps?.awaitingOn).toEqual([]);
});

test('an inherited prerequisite surfaces in awaitingOn, tagged via the ancestor', async () => {
  const phase1 = await createPhase(store, { parentId: initId, title: 'phase 1' });
  const phase2 = await createPhase(store, { parentId: initId, title: 'phase 2' });
  const phase1Id = await nodeIdOf(store, idOf(phase1));
  const phase2Id = await nodeIdOf(store, idOf(phase2));
  await depend(store, phase2Id, [phase1Id]); // edge on the ancestor phase
  const t = await createTask(store, { parentId: phase2Id, title: 't' });

  const view = await getNode(store, idOf(t));
  expect(view.deps?.dependsOn).toEqual([]); // t declares nothing of its own
  expect(view.deps?.awaitingOn.map((r) => ({ id: r.id, via: r.via }))).toEqual([
    { id: idOf(phase1), via: idOf(phase2) }, // inherited from phase 2
  ]);
});

test('awaitingOn lists a prereq reachable both directly and via an ancestor only once', async () => {
  const prereq = await createPhase(store, { parentId: initId, title: 'prereq phase' }); // empty → unsettled
  const prereqId = await nodeIdOf(store, idOf(prereq));
  const t = await createTask(store, { parentId: phaseId, title: 't' });
  const tId = await nodeIdOf(store, idOf(t));
  await depend(store, tId, [prereqId]); // direct edge
  await depend(store, phaseId, [prereqId]); // same prereq, now also inherited via the phase

  const awaitingOn = (await getNode(store, idOf(t))).deps?.awaitingOn ?? [];
  expect(awaitingOn.map((r) => ({ id: r.id, via: r.via }))).toEqual([
    { id: idOf(prereq), via: undefined }, // listed once, the direct entry wins
  ]);
});

test('blocking lists a dependent awaiting the task’s phase, tagged via it, while the task is unsettled', async () => {
  const phase1 = await createPhase(store, { parentId: initId, title: 'phase 1' });
  const phase2 = await createPhase(store, { parentId: initId, title: 'phase 2' });
  const phase1Id = await nodeIdOf(store, idOf(phase1));
  const phase2Id = await nodeIdOf(store, idOf(phase2));
  await depend(store, phase2Id, [phase1Id]);
  const t = await createTask(store, { parentId: phase1Id, title: 't' });
  const s = await createTask(store, { parentId: phase1Id, title: 's' });
  await createTask(store, { parentId: phase2Id, title: 'u' });

  const blockingOf = async (n: { seq: number }) =>
    ((await getNode(store, idOf(n))).deps?.blocking ?? []).map((r) => ({ id: r.id, via: r.via }));
  expect(await blockingOf(t)).toEqual([{ id: idOf(phase2), via: idOf(phase1) }]);

  await completeTask(store, await nodeIdOf(store, idOf(t))); // t settles; s holds phase 1 open
  expect(await blockingOf(t)).toEqual([]);
  expect(await blockingOf(s)).toEqual([{ id: idOf(phase2), via: idOf(phase1) }]);
});

test('blocking lists a dependent once: the direct entry beats an inherited one', async () => {
  const phase1 = await createPhase(store, { parentId: initId, title: 'phase 1' });
  const phase2 = await createPhase(store, { parentId: initId, title: 'phase 2' });
  const phase1Id = await nodeIdOf(store, idOf(phase1));
  const t = await createTask(store, { parentId: phase1Id, title: 't' });
  await depend(store, await nodeIdOf(store, idOf(phase2)), [
    phase1Id,
    await nodeIdOf(store, idOf(t)),
  ]);

  const blocking = (await getNode(store, idOf(t))).deps?.blocking ?? [];
  expect(blocking.map((r) => ({ id: r.id, via: r.via }))).toEqual([
    { id: idOf(phase2), via: undefined },
  ]);
});

test('blocking tags a dependent reached through several ancestors via the nearest', async () => {
  const projectId = await projectIdOf(store, key);
  const other = await createInitiative(store, { projectId, title: 'other' });
  await depend(store, await nodeIdOf(store, idOf(other)), [initId, phaseId]);
  const t = await createTask(store, { parentId: phaseId, title: 't' });

  const blocking = (await getNode(store, idOf(t))).deps?.blocking ?? [];
  expect(blocking.map((r) => ({ id: r.id, via: r.via }))).toEqual([
    { id: idOf(other), via: idOf({ seq: phaseSeq }) },
  ]);
});

test('get returns a full record with cheap facets and resolves KEY-seq', async () => {
  const a = await createTask(store, { parentId: phaseId, title: 'a' });
  const b = await createTask(store, { parentId: phaseId, title: 'b' });
  const aId = await nodeIdOf(store, idOf(a));
  const bId = await nodeIdOf(store, idOf(b));
  await depend(store, bId, [aId]);

  const view = await getNode(store, idOf(b));
  expect(view.id).toBe(idOf(b));
  expect(view.title).toBe('b');
  expect(view.lifecycle).toBe('todo');
  expect(view.deps?.dependsOn.map((r) => r.id)).toEqual([idOf(a)]);
  expect(view.tags).toEqual([]); // cheap facet present, empty
  expect(view.history).toBeUndefined(); // heavy facet opt-in
});

test('get throws on a missing or malformed id', async () => {
  await expectMimirError('not_found', () => getNode(store, 'MMR-999'));
  await expectMimirError('not_found', () => getNode(store, 'not-an-id'));
});

test('status_of returns label + distribution for a non-leaf', async () => {
  const t1 = await createTask(store, { parentId: phaseId, title: 't1' });
  await createTask(store, { parentId: phaseId, title: 't2' });
  const t1Id = await nodeIdOf(store, idOf(t1));
  await startTask(store, t1Id);

  const status = await statusOfNode(store, `${key}-${String(phaseSeq)}`);
  expect(status.status).toBe('in_progress');
  expect(status.distribution).toEqual({ in_progress: 1, ready: 1 });
});

// addressability (MMR-32): the full grammar on get/status

test('get on a bare KEY returns the whole-project view', async () => {
  const t = await createTask(store, { parentId: phaseId, title: 't' });
  const tId = await nodeIdOf(store, idOf(t));
  await startTask(store, tId);

  const view = await getNode(store, key);
  expect(view.id).toBe(key);
  expect(view.type).toBe('project');
  expect(view.title).toBe('m');
  expect(view.status).toBe('in_progress'); // interpret over the root initiative
  expect(view.children?.length).toBe(1); // the root initiative
  expect(view.distribution).toEqual({ in_progress: 1 });
});

test("status_of on a bare KEY rolls up the project's roots", async () => {
  const t = await createTask(store, { parentId: phaseId, title: 't' });
  const tId = await nodeIdOf(store, idOf(t));
  await startTask(store, tId);

  const status = await statusOfNode(store, key);
  expect(status.id).toBe(key);
  expect(status.status).toBe('in_progress');
  expect(status.distribution).toEqual({ in_progress: 1 });
});

test('get on KEY-aN returns the artifact detail with rendered links', async () => {
  const t = await createTask(store, { parentId: phaseId, title: 't' });
  const tId = await nodeIdOf(store, idOf(t));
  const projectId = await projectIdOf(store, key);
  const { renderedId } = await attachArtifact(store, {
    content: '# frozen\n',
    linkNodeIds: [tId],
    projectId,
    title: 'frozen plan',
  });
  expect(renderedId).toBe(`${key}-a1`);

  const detail = await getArtifact(store, renderedId);
  expect(detail.id).toBe(`${key}-a1`);
  expect(detail.project).toBe(key);
  expect(detail.links).toEqual([idOf(t)]);
});

test('status_of rejects an artifact id as a behavioral error', async () => {
  await expectMimirError('validation', () => statusOfNode(store, `${key}-a1`));
});

test('the node artifacts facet speaks KEY-aN', async () => {
  const t = await createTask(store, { parentId: phaseId, title: 't' });
  const tId = await nodeIdOf(store, idOf(t));
  const projectId = await projectIdOf(store, key);
  await attachArtifact(store, {
    content: 'x',
    linkNodeIds: [tId],
    projectId,
    title: 'x',
  });

  const view = await getNode(store, idOf(t));
  expect(view.artifacts?.map((a) => a.id)).toEqual([`${key}-a1`]);

  const projectView = await getNode(store, key, { facets: ['artifacts'] });
  expect(projectView.artifacts?.map((a) => a.id)).toEqual([`${key}-a1`]);
});

test('the seedCounts facet tallies every seed and the open ones, only when asked (MMR-787)', async () => {
  const lifecycles = ['new', 'parked', 'promoted', 'resolved', 'rejected', 'new'] as const;
  for (const [index, lifecycle] of lifecycles.entries()) {
    const seed = await store.seeds.create({
      description: null,
      key,
      kind: 'idea',
      requester: null,
      title: `seed ${String(index)}`,
    });
    if (lifecycle !== 'new') {
      await store.seeds.transition(seed.key, seed.seq, lifecycle, 'settled by the test');
    }
  }

  const counted = await getNode(store, key, { facets: ['seedCounts'] });
  expect(counted.seedCounts).toEqual({ open: 4, total: 6 });
  expect((await getNode(store, key, { facets: ['leafCounts'] })).seedCounts).toBeUndefined();
});

test('the artifacts facet carries the summary lede only when set (MMR-319)', async () => {
  const t = await createTask(store, { parentId: phaseId, title: 't' });
  const tId = await nodeIdOf(store, idOf(t));
  const projectId = await projectIdOf(store, key);
  await attachArtifact(store, { content: 'x', linkNodeIds: [tId], projectId, title: 'bare' });
  await attachArtifact(store, {
    content: 'y',
    linkNodeIds: [tId],
    projectId,
    summary: 'the lede',
    title: 'led',
  });

  const view = await getNode(store, idOf(t));
  expect(view.artifacts?.map((a) => a.summary)).toEqual([undefined, 'the lede']);
  expect((await getArtifact(store, `${key}-a2`)).summary).toBe('the lede');
  expect((await getArtifact(store, `${key}-a1`)).summary).toBeUndefined();
});

test('list selects by status universe (MMR-33)', async () => {
  const a = await createTask(store, { parentId: phaseId, title: 'a' });
  const b = await createTask(store, { parentId: phaseId, title: 'b' });
  const aId = await nodeIdOf(store, idOf(a));
  const bId = await nodeIdOf(store, idOf(b));
  await blockTask(store, bId, 'x');

  const blocked = await listNodes(store, { scope: key, status: 'blocked' });
  expect(blocked.items.map((n) => n.id)).toEqual([idOf(b)]);

  const ready = await listNodes(store, { scope: key, status: 'ready' });
  expect(ready.items.map((n) => n.id)).toEqual([idOf(a)]);

  const live = await listNodes(store, { scope: key });
  expect(live.total).toBe(2); // live is the default universe

  await completeTask(store, aId);
  const terminal = await listNodes(store, { scope: key, status: 'terminal' });
  expect(terminal.items.map((n) => n.id)).toEqual([idOf(a)]);
  const all = await listNodes(store, { scope: key, status: 'all' });
  expect(all.total).toBe(2);
});

/** One `limit`/`offset` window of the project's terminal list: its ids and the whole total. */
async function terminalWindow(limit: number | undefined, offset: number | undefined) {
  const res = await listNodes(store, { limit, offset, scope: key, status: 'terminal' });
  return { ids: res.items.map((n) => n.id), total: res.total };
}

test('list windows the matched set with limit and offset, total staying whole (MMR-460)', async () => {
  for (const title of ['a', 'b', 'c']) {
    const t = await createTask(store, { parentId: phaseId, title });
    await completeTask(store, await nodeIdOf(store, idOf(t)));
  }
  const whole = await listNodes(store, { scope: key, status: 'terminal' });
  const wholeIds = whole.items.map((n) => n.id);
  expect(wholeIds).toHaveLength(3);

  expect(await terminalWindow(2, undefined)).toEqual({ ids: wholeIds.slice(0, 2), total: 3 });
  expect(await terminalWindow(2, 2)).toEqual({ ids: wholeIds.slice(2), total: 3 });
  expect(await terminalWindow(undefined, 1)).toEqual({ ids: wholeIds.slice(1), total: 3 });
  expect(await terminalWindow(2, 3)).toEqual({ ids: [], total: 3 });
});

test('list filters by q — case-insensitive substring over title (MMR-78)', async () => {
  const auth = await createTask(store, { parentId: phaseId, title: 'Wire up AUTH gate' });
  await createTask(store, { parentId: phaseId, title: 'Polish the board' });

  const hit = await listNodes(store, { q: 'auth', scope: key });
  expect(hit.items.map((n) => n.id)).toEqual([idOf(auth)]);

  expect((await listNodes(store, { q: 'zzz', scope: key })).total).toBe(0);
  // an empty q is a no-op, not a match-nothing
  expect((await listNodes(store, { q: '', scope: key })).total).toBe(2);

  // `%` is a wildcard and a regex special is literal; `_` is pinned by the astral test below.
  expect((await listNodes(store, { q: 'wire%gate', scope: key })).total).toBe(1);
  expect((await listNodes(store, { q: 'auth.', scope: key })).total).toBe(0);
});

test('list q also matches the rendered id (MMR-454)', async () => {
  const a = await createTask(store, { parentId: phaseId, title: 'Wire up AUTH gate' });
  const b = await createTask(store, { parentId: phaseId, title: 'Polish the board' });

  // A lowercase id substring selects by id; the title still matches.
  const byId = await listNodes(store, { q: idOf(b).toLowerCase(), scope: key });
  expect(byId.items.map((n) => n.id)).toEqual([idOf(b)]);
  expect((await listNodes(store, { q: 'auth', scope: key })).items.map((n) => n.id)).toEqual([
    idOf(a),
  ]);
  // `next` shares the title-or-id semantic.
  const next = await nextTasks(store, { q: idOf(a), scope: key });
  expect(next.items.map((n) => n.id)).toEqual([idOf(a)]);
});

test('list carries no lede key unless the lede facet is requested (MMR-454)', async () => {
  await createTask(store, { description: 'some prose', parentId: phaseId, title: 'plain' });
  const res = await listNodes(store, { scope: key });
  expect(res.items.length).toBe(1);
  for (const item of res.items) {
    expect('lede' in item).toBe(false);
  }
});

test('lede facet: stored summary wins, else the derived description lede, else null (MMR-454)', async () => {
  const withSummary = await createTask(store, {
    description: 'the description is ignored',
    parentId: phaseId,
    summary: 'stored summary wins',
    title: 'has summary',
  });
  const withDescription = await createTask(store, {
    description: '# Heading\n\nSome **bold** prose\nover two lines.',
    parentId: phaseId,
    title: 'has description',
  });
  const bare = await createTask(store, { parentId: phaseId, title: 'bare' });
  const long = await createTask(store, {
    description: 'word '.repeat(100),
    parentId: phaseId,
    title: 'long',
  });

  const res = await listNodes(store, { facets: ['lede'], scope: key });
  const lede = new Map(res.items.map((n) => [n.id, n.lede] as const));
  expect(lede.get(idOf(withSummary))).toBe('stored summary wins');
  expect(lede.get(idOf(withDescription))).toBe('Heading Some bold prose over two lines.');
  expect(lede.get(idOf(bare))).toBeNull();
  const longLede = lede.get(idOf(long));
  expect(longLede?.length).toBeLessThanOrEqual(240);
  expect(longLede?.endsWith('…')).toBe(true);
});

test('lede facet applies to terminal rows too (MMR-454)', async () => {
  const done = await createTask(store, {
    description: 'finished work prose',
    parentId: phaseId,
    title: 'done one',
  });
  await completeTask(store, await nodeIdOf(store, idOf(done)));
  const res = await listNodes(store, { facets: ['lede'], scope: key, status: 'terminal' });
  expect(res.items.map((n) => [n.id, n.lede])).toEqual([[idOf(done), 'finished work prose']]);
});

test('lede facet reads descriptions in ONE batch, only for returned rows without a summary (MMR-454)', async () => {
  await createTask(store, { description: 'first', parentId: phaseId, title: 'one' });
  await createTask(store, {
    description: 'second',
    parentId: phaseId,
    summary: 'has summary',
    title: 'two',
  });
  const cut = await createTask(store, { description: 'third', parentId: phaseId, title: 'three' });

  const original = store.bodySections.readSectionsMany.bind(store.bodySections);
  const calls: string[][] = [];
  store.bodySections.readSectionsMany = (stems, want) => {
    calls.push([...stems]);
    return original(stems, want);
  };
  try {
    const res = await listNodes(store, { facets: ['lede'], limit: 2, scope: key });
    expect(res.returned).toBe(2);
    expect(calls.length).toBe(1);
    // limit cut the third row; the summary row needs no read.
    expect(calls[0]).not.toContain(idOf(cut));
    expect(calls[0]?.length).toBe(1);
  } finally {
    store.bodySections.readSectionsMany = original;
  }
});

test('a rejected lede batch read degrades rows to lede null and the list still returns (MMR-454)', async () => {
  await createTask(store, { description: 'would lede', parentId: phaseId, title: 'one' });
  await createTask(store, { description: 'would lede', parentId: phaseId, title: 'two' });

  const original = store.bodySections.readSectionsMany;
  const originalError = console.error;
  const notes: string[] = [];
  console.error = (...args: unknown[]) => notes.push(args.map(String).join(' '));
  try {
    store.bodySections.readSectionsMany = () => Promise.reject(new Error('transport down'));
    const res = await listNodes(store, { facets: ['lede'], scope: key });
    expect(res.items.map((n) => n.lede)).toEqual([null, null]);
    expect(notes.some((n) => /lede read failed/.test(n))).toBe(true);
  } finally {
    store.bodySections.readSectionsMany = original;
    console.error = originalError;
  }
});

test('deps facet lists prerequisites in ascending id order regardless of edge insertion order', async () => {
  const older = await createTask(store, { parentId: phaseId, title: 'older prereq' });
  const newer = await createTask(store, { parentId: phaseId, title: 'newer prereq' });
  const dependent = await createTask(store, { parentId: phaseId, title: 'dependent' });
  const olderId = await nodeIdOf(store, idOf(older));
  const newerId = await nodeIdOf(store, idOf(newer));
  const dependentId = await nodeIdOf(store, idOf(dependent));
  // insert edges newest-first — the read path re-derives them id-ascending
  await depend(store, dependentId, [newerId, olderId]);

  const view = await getNode(store, idOf(dependent), { facets: ['deps'] });
  expect(view.deps?.dependsOn.map((r) => r.id)).toEqual([idOf(older), idOf(newer)]);
  expect(view.deps?.awaitingOn.map((r) => r.id)).toEqual([idOf(older), idOf(newer)]);
});

test('list q lowercasing is ASCII-only (non-ASCII case left untouched)', async () => {
  await createTask(store, { parentId: phaseId, title: 'Über refactor' });
  await createTask(store, { parentId: phaseId, title: 'über cleanup' });

  // ASCII case folds both ways; non-ASCII stays case-sensitive — LIKE parity.
  expect((await listNodes(store, { q: 'über', scope: key })).total).toBe(1);
  expect((await listNodes(store, { q: 'ÜBER', scope: key })).total).toBe(1);
  expect((await listNodes(store, { q: 'REFACTOR', scope: key })).total).toBe(1);
});

test('list q: the _ wildcard consumes one full code point, astral included (LIKE parity)', async () => {
  await createTask(store, { parentId: phaseId, title: 'a😀b' });

  expect((await listNodes(store, { q: 'a_b', scope: key })).total).toBe(1);
  expect((await listNodes(store, { q: 'a__b', scope: key })).total).toBe(0);
});

test('list applies verdicts and field operators within the universe', async () => {
  const a = await createTask(store, { parentId: phaseId, priority: 'p1', title: 'a' });
  const b = await createTask(store, { parentId: phaseId, priority: 'p2', title: 'b' });
  const aId = await nodeIdOf(store, idOf(a));
  const bId = await nodeIdOf(store, idOf(b));
  await depend(store, bId, [aId]); // a blocks b

  const blocking = await listNodes(store, {
    scope: key,
    verdicts: [{ negate: false, verdict: 'blocking' }],
  });
  expect(blocking.items.map((n) => n.id)).toEqual([idOf(a)]);

  const notBlocking = await listNodes(store, {
    scope: key,
    verdicts: [{ negate: true, verdict: 'blocking' }],
  });
  expect(notBlocking.items.map((n) => n.id)).toEqual([idOf(b)]);

  const p2 = await listNodes(store, {
    filters: [{ field: 'priority', op: 'eq', value: 'p2' }],
    scope: key,
  });
  expect(p2.items.map((n) => n.id)).toEqual([idOf(b)]);
});

test('a value fault returns an empty set with warnings, not an error', async () => {
  await createTask(store, { parentId: phaseId, priority: 'p1', title: 'a' });
  const res = await listNodes(store, {
    filters: [{ field: 'priority', op: 'eq', value: 'p9' }],
    scope: key,
  });
  expect(res.total).toBe(0);
  expect(res.items).toEqual([]);
  expect(res.warnings?.[0]?.code).toBe('no_match_value');
  expect(res.warnings?.[0]?.expected).toEqual(['p0', 'p1', 'p2', 'p3']);
});

test('grooming filters list and next, and the node view carries it for tasks only', async () => {
  const born = await createTask(store, { groomed: true, parentId: phaseId, title: 'born groomed' });
  const plain = await createTask(store, { parentId: phaseId, title: 'plain' });

  const filters = [{ field: 'grooming', op: 'eq' as const, value: 'groomed' }];
  expect((await listNodes(store, { filters, scope: key })).items.map((n) => n.id)).toEqual([
    idOf(born),
  ]);
  expect((await nextTasks(store, { filters, scope: key })).items.map((n) => n.id)).toEqual([
    idOf(born),
  ]);

  expect((await getNode(store, idOf(plain))).grooming).toBe('not_groomed');
  expect((await getNode(store, phaseId)).grooming).toBeUndefined();
});

test('block_owner filters list, and the node view carries it only for a blocked task (MMR-465)', async () => {
  const mine = await createTask(store, { parentId: phaseId, title: 'mine' });
  const theirs = await createTask(store, { parentId: phaseId, title: 'theirs' });
  const open = await createTask(store, { parentId: phaseId, title: 'open' });
  await blockTask(store, idOf(mine), 'need a call', 'you');
  await blockTask(store, idOf(theirs), 'vendor', 'others');

  const owned = async (value: string) => {
    const res = await listNodes(store, {
      filters: [{ field: 'block_owner', op: 'eq' as const, value }],
      scope: key,
    });
    return res.items.map((n) => n.id);
  };
  expect(await owned('you')).toEqual([idOf(mine)]);
  expect(await owned('others')).toEqual([idOf(theirs)]);

  expect((await getNode(store, idOf(mine))).blockOwner).toBe('you');
  expect((await getNode(store, idOf(theirs))).blockOwner).toBe('others');
  expect((await getNode(store, idOf(open))).blockOwner).toBeNull();
  expect((await getNode(store, phaseId)).blockOwner).toBeUndefined();
});

test('upstream filters at parity with external_ref (MMR-265)', async () => {
  const a = await createTask(store, { parentId: phaseId, title: 'a', upstream: 'MMR-s6' });
  await createTask(store, { parentId: phaseId, title: 'b' });

  const match = await listNodes(store, {
    filters: [{ field: 'upstream', op: 'eq', value: 'MMR-s6' }],
    scope: key,
  });
  expect(match.items.map((n) => n.id)).toEqual([idOf(a)]);

  const noMatch = await listNodes(store, {
    filters: [{ field: 'upstream', op: 'eq', value: 'MMR-s7' }],
    scope: key,
  });
  expect(noMatch.items).toEqual([]);
});

test('a type filter widens list beyond tasks', async () => {
  await createTask(store, { parentId: phaseId, title: 'a' });
  const phases = await listNodes(store, {
    filters: [{ field: 'type', op: 'eq', value: 'phase' }],
    scope: key,
  });
  expect(phases.items.map((n) => n.type)).toEqual(['phase']);
});

test('terminal universe orders by completed_at desc', async () => {
  const a = await createTask(store, { parentId: phaseId, title: 'a' });
  const b = await createTask(store, { parentId: phaseId, title: 'b' });
  const aId = await nodeIdOf(store, idOf(a));
  const bId = await nodeIdOf(store, idOf(b));
  await completeTask(store, aId);
  await completeTask(store, bId);
  // pin distinct completion instants (same-ms completions would tie)
  await store.transact(async (w) => {
    await w.updateNode(aId, { completed_at: '2026-06-01T00:00:00.000Z' });
    await w.updateNode(bId, { completed_at: '2026-06-02T00:00:00.000Z' });
  });
  const done = await listNodes(store, { scope: key, status: 'done' });
  expect(done.items.map((n) => n.id)).toEqual([idOf(b), idOf(a)]);
});

test("the tag pseudo-field filters via the node's tag set", async () => {
  const a = await createTask(store, { parentId: phaseId, tags: ['spec'], title: 'a' });
  await createTask(store, { parentId: phaseId, title: 'b' });
  const tagged = await listNodes(store, {
    filters: [{ field: 'tag', op: 'eq', value: 'spec' }],
    scope: key,
  });
  expect(tagged.items.map((n) => n.id)).toEqual([idOf(a)]);
  const untagged = await listNodes(store, {
    filters: [{ field: 'tag', op: 'missing', value: null }],
    scope: key,
  });
  expect(untagged.items.map((n) => n.title)).toEqual(['b']);
});
