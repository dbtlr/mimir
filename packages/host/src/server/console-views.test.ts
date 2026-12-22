import { afterAll, beforeAll, expect, test } from 'bun:test';

import type { ConsoleEngine, ConsoleInput } from '@mimir/contract';
import {
  annotate,
  blockTask,
  completeTask,
  createInitiative,
  createPhase,
  createProject,
  createTask,
  depend,
  emptyDoctorFacet,
  fileSeed,
  groomTasks,
  parkTask,
  findingsProviderOf,
  LocalEngine,
  startTask,
  submitTask,
} from '@mimir/core';
import type { DoctorFacet } from '@mimir/core';
import { createTestStore, errorOf, pairTestDevice, WINDOW_VERSION } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';
import { RemoteEngine } from '@mimir/wire/client';
import { createEngineHandler } from '@mimir/wire/server';

/**
 * Each `console.*` method answers the same through the local Engine and the
 * remote one over tRPC, and refuses bad input the same way.
 */

let fixture: TestStore;
let authorization: string;
let local: LocalEngine;
let remote: RemoteEngine;
let ids: { blocked: string; initiative: string; phase: string; submitted: string };

const doctor = async (): Promise<DoctorFacet> => ({
  ...emptyDoctorFacet(),
  finding_total: 2,
  groups: [{ finding_count: 2, project: 'ENG', records: [] }],
});

beforeAll(async () => {
  fixture = await createTestStore();
  authorization = `Bearer ${await pairTestDevice(fixture.tokens, 'wire-fixture')}`;
  const { store } = fixture;
  await createProject(store, { key: 'ENG', name: 'Engine' });
  await createProject(store, { key: 'OTH', name: 'Other' });
  const initiative = await createInitiative(store, { projectId: 'ENG', title: 'Console' });
  const phase = await createPhase(store, { parentId: initiative.id, title: 'Views' });
  const submitted = await createTask(store, { parentId: phase.id, title: 'Under review' });
  const started = await createTask(store, { parentId: phase.id, title: 'Started' });
  const ready = await createTask(store, { parentId: phase.id, title: 'Ready' });
  const awaiting = await createTask(store, { parentId: phase.id, title: 'Awaiting' });
  const blocked = await createTask(store, { parentId: phase.id, title: 'Blocked' });
  const done = await createTask(store, { parentId: phase.id, title: 'Done' });
  await depend(store, awaiting.id, [ready.id]);
  await startTask(store, submitted.id);
  await submitTask(store, submitted.id);
  await annotate(store, started.id, 'A note');
  await startTask(store, started.id, { session: 'console-test' });
  await blockTask(store, blocked.id, 'waiting on a key', 'you');
  await startTask(store, done.id);
  await completeTask(store, done.id);
  const elsewhere = await createInitiative(store, { projectId: 'OTH', title: 'Elsewhere' });
  await createTask(store, { parentId: elsewhere.id, title: 'Ready elsewhere' });
  const idea = await fileSeed(store, { kind: 'idea', project: 'OTH', title: 'Untriaged idea' });
  // Work on two boards names the idea as its upstream, one task already settled.
  await createTask(store, { parentId: phase.id, title: 'Waits on the idea', upstream: idea.id });
  const settled = await createTask(store, {
    parentId: elsewhere.id,
    title: 'Settled on the idea',
    upstream: idea.id,
  });
  await startTask(store, settled.id);
  await completeTask(store, settled.id);
  ids = {
    blocked: blocked.id,
    initiative: initiative.id,
    phase: phase.id,
    submitted: submitted.id,
  };
  local = new LocalEngine(store, { findings: findingsProviderOf(doctor) });
  await local.deliveryCreate({ phase: phase.id, tasks: [ready.id], title: 'Delivery view' });
  await local.deliveryBlock({ id: 'ENG-d1', reason: 'Need access' });
  await local.decide({
    class: 'product',
    delivery: 'ENG-d1',
    options: ['Yes', 'No'],
    project: 'ENG',
    question: 'Proceed?',
    recommended: 1,
    tasks: [blocked.id],
  });
  const handle = createEngineHandler(() => local, {
    verifyToken: fixture.tokens.verify,
    version: WINDOW_VERSION,
  });
  remote = new RemoteEngine({
    fetch: async (input, init) => {
      const response = await handle(new Request(input, init));
      return { json: () => response.json(), ok: response.ok };
    },
    headers: { authorization },
    url: 'http://engine.test/trpc',
    version: WINDOW_VERSION,
  });
});

afterAll(async () => fixture.close());

type Case = { name: string; engine: (engine: ConsoleEngine) => Promise<unknown> };

const cases: Case[] = [
  { engine: (engine) => engine.deliveryPage({ id: 'ENG-d1' }), name: 'deliveryPage' },
  { engine: (engine) => engine.deliveryJournal({ id: 'ENG-d1' }), name: 'deliveryJournal' },
  { engine: (engine) => engine.phaseDeliveries({ id: ids.phase }), name: 'phaseDeliveries' },
  { engine: (engine) => engine.review({ timeZone: 'UTC' }), name: 'review' },
  {
    engine: (engine) => engine.projectWork({ project: 'ENG', timeZone: 'UTC' }),
    name: 'projectWork',
  },
  {
    engine: (engine) => engine.nodeWork({ id: 'ENG-1', timeZone: 'UTC' }),
    name: 'nodeWork on an initiative',
  },
  { engine: (engine) => engine.overview({ project: 'ENG' }), name: 'overview' },
  { engine: (engine) => engine.search({ query: 'Ready' }), name: 'search across every project' },
  {
    engine: (engine) => engine.upstreamTasks({ seed: 'OTH-s1' }),
    name: 'upstreamTasks across every board',
  },
  {
    engine: (engine) => engine.openTasks({ q: 'ready' }),
    name: 'openTasks by title across every board',
  },
];

test.each(cases)('console.$name answers the same locally and remotely', async (c) => {
  expect(await c.engine(remote.console)).toEqual(await c.engine(local.console));
});

test('the fixture reaches every section the pages show', async () => {
  const review = await remote.console.review({ timeZone: 'UTC' });
  expect(review.needsYou.map((group) => group.project.key)).toEqual(['ENG']);
  expect(review.queue).toEqual([
    { id: 'ENG-d1', kind: 'delivery' },
    { id: 'ENG-q1', kind: 'decision' },
    { id: ids.blocked, kind: 'task' },
  ]);
  const rows = review.needsYou[0]!.rows;
  expect(rows[0]?.kind === 'delivery' && rows[0].delivery.updated_at).toBeInstanceOf(Date);
  expect(rows[1]?.kind === 'decision' && rows[1].decision.created_at).toBeInstanceOf(Date);
  expect(review.now.map((row) => row.task.id)).toContain(ids.submitted);
  expect(review.now[0]?.startedAt).toBeInstanceOf(Date);
  expect(review.shipped[0]?.finishedAt).toBeInstanceOf(Date);
  expect(
    review.projects
      .filter((project) => project.triage > 0)
      .map((project) => project.key)
      .toSorted(),
  ).toEqual(['ENG', 'OTH']);
  const work = await remote.console.projectWork({ project: 'ENG', timeZone: 'UTC' });
  expect(work.now[0]?.latestNote?.createdAt).toBeInstanceOf(Date);
  expect(work.frontier.toGroom.length).toBeGreaterThan(0);
  const open = await remote.console.openTasks({ q: 'ready' });
  expect(open.items.map((task) => task.title).toSorted()).toEqual(['Ready', 'Ready elsewhere']);
  expect((await remote.console.openTasks({ q: 'done' })).items).toEqual([]);
  const upstream = await remote.console.upstreamTasks({ seed: 'OTH-s1' });
  expect(upstream.items.map((task) => task.title).toSorted()).toEqual([
    'Settled on the idea',
    'Waits on the idea',
  ]);
});

test('console.openTasks finds an old open task that newer matching records crowd out of a search', async () => {
  const crowded = await createTestStore();
  try {
    const { store } = crowded;
    await createProject(store, { key: 'CRW', name: 'Crowded' });
    await createProject(store, { key: 'AAA', name: 'Ideas' });
    const home = await createInitiative(store, { projectId: 'CRW', title: 'Home' });
    const old = await createTask(store, { parentId: home.id, title: 'Old review chore' });
    // Every newer record also matches. The search ranks them ahead of the task:
    // newer first, and by id when the instants tie.
    for (let n = 0; n < 101; n++) {
      await fileSeed(store, { kind: 'idea', project: 'AAA', title: `Review idea ${n}` });
    }
    const engine = new LocalEngine(store).console;
    const hits = await engine.search({ limit: 100, query: 'review' });
    expect(hits.items.map((hit) => hit.id)).not.toContain(old.id);
    expect((await engine.openTasks({ q: 'review' })).items.map((task) => task.id)).toEqual([
      old.id,
    ]);
  } finally {
    await crowded.close();
  }
});

test('the review report counts the findings the host supplies, and none without a provider', async () => {
  const withFindings = await remote.console.review({ timeZone: 'UTC' });
  expect(withFindings.projects.find((project) => project.key === 'ENG')?.findings).toBe(2);
  const bare = await new LocalEngine(fixture.store).console.review({ timeZone: 'UTC' });
  expect(bare.projects.find((project) => project.key === 'ENG')?.findings).toBe(0);
});

test('a failing findings provider counts no findings instead of failing the page', async () => {
  const failing = new LocalEngine(fixture.store, {
    findings: () => Promise.reject(new Error('scan failed')),
  });
  const original = console.error;
  console.error = () => {};
  try {
    expect((await failing.console.review({ timeZone: 'UTC' })).projects.length).toBe(2);
  } finally {
    console.error = original;
  }
});

type Refusal = [name: string, run: (engine: ConsoleEngine) => Promise<unknown>, code: string];
const refusals: Refusal[] = [
  ['review without a time zone', (e) => e.review({}), 'validation'],
  ['overview on an unknown project', (e) => e.overview({ project: 'NOPE' }), 'not_found'],
  [
    'search ranking an unknown project',
    (e) => e.search({ project: 'NOPE', query: 'Ready' }),
    'not_found',
  ],
];

test.each(refusals)(
  '%s is refused with the same domain error locally and remotely',
  async (_name, run, code) => {
    const [localError, remoteError] = [
      await errorOf(run(local.console)),
      await errorOf(run(remote.console)),
    ];
    expect<string>(localError.code).toBe(code);
    expect(remoteError.code).toBe(localError.code);
    expect(remoteError.message).toBe(localError.message);
  },
);

const code = async (run: Promise<unknown>) => (await errorOf(run)).code as string;

// The wire proves a refusal crosses unchanged. The wrong-kind checks live in
// core's page functions, which no core test reaches, so one local pass guards
// them. The unknown-id refusals come from workPageOf, which core's work tests
// own; they are repeated here only to show the console entry points reach it.
test('the work pages and overview refuse the wrong kind of id and an unknown id', async () => {
  expect(await code(local.console.projectWork({ project: 'ENG-3', timeZone: 'UTC' }))).toBe(
    'validation',
  );
  expect(await code(local.console.nodeWork({ id: 'ENG', timeZone: 'UTC' }))).toBe('validation');
  expect(await code(local.console.overview({ project: 'ENG-3' }))).toBe('validation');
  expect(await code(local.console.projectWork({ project: 'NOPE', timeZone: 'UTC' }))).toBe(
    'not_found',
  );
  expect(await code(local.console.nodeWork({ id: 'ENG-99', timeZone: 'UTC' }))).toBe('not_found');
});

test('console.search refuses an empty or "all" project instead of reading it as unset', async () => {
  for (const project of ['', 'all']) {
    const refusal = await errorOf(remote.console.search({ project, query: 'Ready' }));
    expect<string>(refusal.code).toBe('not_found');
  }
});

test('the as-of input places staleness far in the future', async () => {
  const input: ConsoleInput<'review'> = {
    asOf: new Date('2100-01-01T00:00:00.000Z'),
    timeZone: 'UTC',
  };
  const later = await remote.console.review(input);
  expect(later.projects.some((project) => project.goingCold > 0)).toBe(true);
});

test('the as-of input reaches the work pages and the overview', async () => {
  const asOf = new Date('2100-01-01T00:00:00.000Z');
  const now = [
    await remote.console.projectWork({ project: 'ENG', timeZone: 'UTC' }),
    await remote.console.nodeWork({ id: 'ENG-1', timeZone: 'UTC' }),
    await remote.console.overview({ project: 'ENG' }),
  ];
  const later = [
    await remote.console.projectWork({ asOf, project: 'ENG', timeZone: 'UTC' }),
    await remote.console.nodeWork({ asOf, id: 'ENG-1', timeZone: 'UTC' }),
    await remote.console.overview({ asOf, project: 'ENG' }),
  ];
  for (const [index, view] of now.entries()) {
    expect(JSON.stringify(later[index])).not.toBe(JSON.stringify(view));
  }
});

/**
 * The host's Tasks list code, for the preset reads. It reads the vite-defined
 * `MIMIR_BUILD_VERSION` when it loads, so the global is set before the import.
 */
async function tasksListCode() {
  Object.assign(globalThis, { MIMIR_BUILD_VERSION: 'test' });
  const [{ taskContainer, taskListFilters }, { listInput }] = await Promise.all([
    import('../lib/task-list'),
    import('../api/browse-queries'),
  ]);
  return { listInput, taskContainer, taskListFilters };
}

// A "When you have a minute" row opens a Tasks preset, so the row's count and
// the preset's list total must agree on one board, at the project and in a
// phase, and on Home, whose rows count the review report's per-project numbers.
test('the To groom and Waiting on others rows count what their Tasks presets list', async () => {
  const parity = await createTestStore();
  try {
    const { store } = parity;
    await createProject(store, { key: 'PAR', name: 'Parity' });
    const init = await createInitiative(store, { projectId: 'PAR', title: 'Arc' });
    const phaseA = await createPhase(store, { parentId: init.id, title: 'A' });
    const phaseB = await createPhase(store, { parentId: init.id, title: 'B' });
    await createPhase(store, { parentId: init.id, title: 'Empty' });
    const make = async (parent: string, title: string) =>
      (await createTask(store, { parentId: parent, title })).id;
    const ready = await make(phaseA.id, 'ready');
    const awaiting = await make(phaseA.id, 'awaiting');
    const twoSteps = await make(phaseA.id, 'two steps away');
    await depend(store, awaiting, [ready]);
    await depend(store, twoSteps, [awaiting]);
    await make(phaseB.id, 'ungroomed in B');
    const groomed = await make(phaseA.id, 'groomed');
    const asked = await make(phaseA.id, 'asked');
    const parked = await make(phaseB.id, 'parked');
    await groomTasks(store, [groomed], 'groomed');
    await groomTasks(store, [asked], 'needs_answers', 'why?');
    await parkTask(store, parked);
    await blockTask(store, await make(phaseA.id, 'waits in A'), 'vendor', 'others');
    await blockTask(store, await make(phaseB.id, 'waits in B'), 'vendor', 'others');
    await blockTask(store, await make(phaseB.id, 'waits on me'), 'my call', 'you');

    const { listInput, taskContainer, taskListFilters } = await tasksListCode();
    const engine = new LocalEngine(store);
    const tree = await engine.tree({ id: 'PAR' });
    const scopes = [
      {
        scope: undefined,
        work: await engine.console.projectWork({ project: 'PAR', timeZone: 'UTC' }),
      },
      { scope: phaseA.id, work: await engine.console.nodeWork({ id: phaseA.id, timeZone: 'UTC' }) },
    ];
    const counted = [];
    for (const { scope, work } of scopes) {
      const container = taskContainer(tree, scope);
      const rows = {
        'to-groom': work.frontier.toGroom,
        'waiting-on-others': work.frontier.waitingOnOthers,
      } as const;
      for (const show of ['to-groom', 'waiting-on-others'] as const) {
        const read = listInput(
          taskListFilters({ show }, { container, project: 'PAR', zone: 'UTC' }),
        );
        if (read === undefined) {
          throw new Error(`the ${show} preset names no status selector`);
        }
        const listed = await engine.list(read);
        expect(listed.total).toBe(rows[show].length);
        counted.push(rows[show].length);
      }
    }
    // The board is not vacuous: every row has something to count, and the phase narrows it.
    expect(counted).toEqual([4, 2, 3, 1]);
    // Home (MMR-753): the review report's counts equal the project's preset totals.
    const { projects } = await engine.console.review({ timeZone: 'UTC' });
    const home = projects.find((project) => project.key === 'PAR');
    expect([home?.toGroom, home?.waitingOnOthers]).toEqual(counted.slice(0, 2));
  } finally {
    await parity.close();
  }
});

/** A list page's task IDs, sorted. */
const listedIds = (page: { items: readonly { id: string }[] }) =>
  page.items.map((task) => task.id).toSorted();

// Ready to start (MMR-792): Home's row and a scoped page's Up next count the
// runnable tasks, and their door is the Tasks list's `ready` preset, so the
// preset lists exactly those, and none of them is also under To groom.
test('the Ready to start preset lists what Home and Up next count, apart from To groom', async () => {
  const parity = await createTestStore();
  try {
    const { store } = parity;
    await createProject(store, { key: 'RDY', name: 'Ready' });
    const init = await createInitiative(store, { projectId: 'RDY', title: 'Arc' });
    const phaseA = await createPhase(store, { parentId: init.id, title: 'A' });
    const phaseB = await createPhase(store, { parentId: init.id, title: 'B' });
    const make = async (parent: string, title: string) =>
      (await createTask(store, { parentId: parent, title })).id;
    const groomedA = await make(phaseA.id, 'groomed in A');
    const groomedB = await make(phaseB.id, 'groomed in B');
    const groomedAwaiting = await make(phaseA.id, 'groomed, awaiting');
    const asked = await make(phaseA.id, 'asked');
    const parkedGroomed = await make(phaseB.id, 'groomed, parked');
    await make(phaseA.id, 'ungroomed in A');
    await make(phaseB.id, 'ungroomed in B');
    await make(init.id, 'ungroomed under the initiative');
    await depend(store, groomedAwaiting, [groomedA]);
    await groomTasks(store, [groomedA, groomedB, groomedAwaiting, parkedGroomed], 'groomed');
    await groomTasks(store, [asked], 'needs_answers', 'why?');
    await parkTask(store, parkedGroomed);

    const { listInput, taskContainer, taskListFilters } = await tasksListCode();
    const engine = new LocalEngine(store);
    const tree = await engine.tree({ id: 'RDY' });
    const listed = async (show: 'ready' | 'to-groom', scope?: string) => {
      const container = taskContainer(tree, scope);
      const read = listInput(taskListFilters({ show }, { container, project: 'RDY', zone: 'UTC' }));
      if (read === undefined) {
        throw new Error(`the ${show} preset names no status selector`);
      }
      return engine.list(read);
    };
    const project = await engine.console.projectWork({ project: 'RDY', timeZone: 'UTC' });
    const phase = await engine.console.nodeWork({ id: phaseA.id, timeZone: 'UTC' });
    const ready = await listed('ready');
    const readyInA = await listed('ready', phaseA.id);
    expect(listedIds(ready)).toEqual([groomedA, groomedB].toSorted());
    expect(ready.total).toBe(project.frontier.runnable.length);
    expect(listedIds(readyInA)).toEqual([groomedA]);
    expect(readyInA.total).toBe(phase.frontier.runnable.length);
    const { projects } = await engine.console.review({ timeZone: 'UTC' });
    expect(projects.find((each) => each.key === 'RDY')?.runnable).toBe(ready.total);

    const toGroom = listedIds(await listed('to-groom'));
    expect(toGroom).toHaveLength(3);
    expect(toGroom.filter((id) => listedIds(ready).includes(id))).toEqual([]);
  } finally {
    await parity.close();
  }
});
