import { afterAll, beforeAll, expect, test } from 'bun:test';

import { engineSchemas } from '@mimir/contract';
import type { Engine, EngineInput, EngineMethods } from '@mimir/contract';
import {
  annotate,
  archiveProject,
  attachArtifact,
  createInitiative,
  createPhase,
  createProject,
  createScratchpadService,
  createTask,
  depend,
  fileSeed,
  LocalEngine,
  startTask,
  updateProject,
} from '@mimir/core';
import {
  createTestStore,
  errorOf,
  pairTestDevice,
  saveWorkflowAsRead,
  approveGuidanceChange,
  checkTaskAsRead,
  WINDOW_VERSION,
} from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { RemoteEngine } from './client';
import { createEngineHandler } from './server';

let fixture: TestStore;
let authorization: string;
let local: LocalEngine;
let remote: RemoteEngine;
let ids: {
  archivedPad: string;
  artifact: string;
  checked: string;
  initiative: string;
  ready: string;
  scratchpad: string;
  seed: string;
};

beforeAll(async () => {
  fixture = await createTestStore();
  authorization = `Bearer ${await pairTestDevice(fixture.tokens, 'wire-fixture')}`;
  const { store } = fixture;
  await createProject(store, {
    key: 'ENG',
    name: 'Engine',
    remote: 'git@github.com:dbtlr/engine.git',
  });
  await createProject(store, { key: 'OTH', name: 'Other' });
  const initiative = await createInitiative(store, { projectId: 'ENG', title: 'Reads' });
  const ready = await createTask(store, {
    parentId: initiative.id,
    tags: ['engine'],
    title: 'Ready read',
  });
  const started = await createTask(store, { parentId: initiative.id, title: 'Started read' });
  const awaiting = await createTask(store, { parentId: initiative.id, title: 'Awaiting read' });
  await depend(store, awaiting.id, [ready.id]);
  await annotate(store, started.id, 'Evidence');
  await startTask(store, started.id, { session: 'reads-test' });
  const elsewhere = await createInitiative(store, { projectId: 'OTH', title: 'Elsewhere' });
  const checked = await createTask(store, {
    parentId: elsewhere.id,
    title: 'Ready read elsewhere',
  });
  const artifact = await attachArtifact(store, {
    content: 'Frozen body',
    linkNodeIds: [started.id],
    projectId: 'ENG',
    summary: 'Proof of reads',
    tags: ['session_summary'],
    title: 'Read proof',
  });
  const seed = await fileSeed(store, {
    description: 'A rough idea',
    kind: 'idea',
    project: 'ENG',
    requester: 'OTH',
    title: 'Read seeds remotely',
  });
  const scratch = createScratchpadService(store.scratchpads, store.artifacts, store);
  const pad = await scratch.create({ anchors: [started.id], project: 'ENG', title: 'Read pad' });
  await scratch.checkpoint(pad.id, { content: 'First entry', expectedUpdatedAt: pad.updatedAt });
  await createProject(store, { key: 'ARC', name: 'Archived' });
  const archivedPad = await scratch.create({ project: 'ARC', title: 'Archived pad' });
  await archiveProject(store, 'ARC');
  ids = {
    archivedPad: archivedPad.id,
    artifact: artifact.renderedId,
    checked: checked.id,
    initiative: initiative.id,
    ready: ready.id,
    scratchpad: pad.id,
    seed: seed.id,
  };
  local = new LocalEngine(store);
  await local.seedPark({ id: seed.id, reason: 'Wait for planning' });
  await local.seedUnpark({ id: seed.id });
  const deliveryPhase = await createPhase(store, {
    parentId: elsewhere.id,
    title: 'Delivery phase',
  });
  await local.deliveryCreate({ phase: deliveryPhase.id, title: 'Read attempt' });
  await local.decide({
    class: 'other',
    options: ['Here', 'There'],
    project: 'OTH',
    question: 'Where?',
    recommended: 1,
  });
  await local.guidanceOpen({
    drafts: [
      {
        action: 'add',
        applies_to: 'Every read',
        kind: 'principle',
        title: 'Read the same',
        why: 'Clients differ',
        wording: 'Answer alike.',
      },
    ],
    project: 'OTH',
    reason: 'Reads need a rule',
    session: 'reads-test',
    title: 'Rule on reads',
  });
  await approveGuidanceChange(fixture, 'OTH-c1');
  await checkTaskAsRead(local, checked.id);
  await saveWorkflowAsRead(new LocalEngine(store.withCaller('console')), 'OTH');
  await updateProject(store, 'OTH', { briefed: true });
  await local.saveBrief({
    brief: {
      pieces: [
        {
          action_prompt: null,
          action_statement: null,
          brief: 'The decision is open.',
          related_records: ['OTH-q1'],
          theme: 'urgent',
          title: 'A question waits',
        },
      ],
      project: 'OTH',
    },
    model: 'writer-1',
    page_read_at: new Date('2020-01-01T00:00:00.000Z'),
    project: 'OTH',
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

type ReadMethod = Exclude<
  {
    [K in keyof EngineMethods]: (typeof engineSchemas)[K]['kind'] extends 'query' ? K : never;
  }[keyof EngineMethods],
  'getNode'
>;
type ReadCase<K extends ReadMethod> = {
  input: () => EngineInput<K>;
  /** Proves the fixture reached the method, so equality is not two empty results. */
  check: (output: Awaited<ReturnType<Engine[K]>>) => void;
};

const reads: { [K in ReadMethod]: ReadCase<K> } = {
  agreement: {
    check: (view) => expect(view.members[0]?.id).toBe(ids.checked),
    input: () => ({ id: ids.checked }),
  },
  artifacts: {
    check: (set) => {
      expect(set.items.map((item) => item.id)).toEqual([ids.artifact]);
      expect(set.items[0]?.createdAt).toBeInstanceOf(Date);
    },
    input: () => ({
      dates: [{ field: 'created_at', op: 'after', value: '2000-01-01' }],
      project: 'ENG',
      timeZone: 'UTC',
    }),
  },
  decisions: {
    check: (rows) => {
      expect(rows.map((row) => row.id)).toEqual(['OTH-q1']);
      expect(rows[0]?.created_at).toBeInstanceOf(Date);
    },
    input: () => ({ project: 'OTH' }),
  },
  deliveries: {
    check: (rows) => {
      expect(rows[0]?.title).toBe('Read attempt');
    },
    input: () => ({ project: 'OTH' }),
  },
  deliverySince: {
    check: (read) => {
      expect(read.since).toBeInstanceOf(Date);
      expect(read.as_of).toBeInstanceOf(Date);
      expect(read.delivery.id).toBe('OTH-d1');
    },
    // A cursor ahead of the clock pins as_of to it, so the two reads agree.
    input: () => ({ id: 'OTH-d1', since: new Date('2099-01-01T00:00:00.000Z') }),
  },
  getArtifact: {
    check: (artifact) => {
      expect(artifact.content).toBe('Frozen body');
      expect(artifact.createdAt).toBeInstanceOf(Date);
    },
    input: () => ({ content: true, id: ids.artifact }),
  },
  getBrief: {
    check: (brief) => {
      expect(brief.id).toBe('OTH-b1');
      expect(brief.saved_at).toBeInstanceOf(Date);
      expect(brief.page_read_at).toBeInstanceOf(Date);
    },
    input: () => ({ id: 'OTH-b1' }),
  },
  getDecision: {
    check: (row) => {
      expect(row.question).toBe('Where?');
    },
    input: () => ({ id: 'OTH-q1' }),
  },
  getDelivery: {
    check: (row) => {
      expect(row.created_at).toBeInstanceOf(Date);
    },
    input: () => ({ id: 'OTH-d1' }),
  },
  getGuidanceChange: {
    check: (change) => {
      expect(change.lifecycle).toBe('approved');
      expect(change.drafts[0]?.created_at).toBeInstanceOf(Date);
      expect(change.history?.[0]?.at).toBeInstanceOf(Date);
    },
    input: () => ({ history: true, id: 'OTH-c1' }),
  },
  getGuidanceRule: {
    check: (rule) => {
      expect(rule.version?.settled_at).toBeInstanceOf(Date);
      expect(rule.versions).toHaveLength(1);
      expect(rule.draft).toBeNull();
    },
    input: () => ({ draft: true, history: true, id: 'OTH-g1' }),
  },
  getSeed: {
    check: (seed) => {
      expect(seed.description).toBe('A rough idea');
      expect(seed.history).toEqual([
        {
          at: expect.any(Date),
          caller: null,
          from: 'new',
          reason: 'Wait for planning',
          to: 'parked',
        },
        { at: expect.any(Date), caller: null, from: 'parked', reason: null, to: 'new' },
      ]);
      expect(seed.updatedAt).toBeInstanceOf(Date);
    },
    input: () => ({ content: true, id: ids.seed }),
  },
  guidanceChanges: {
    check: (rows) => {
      expect(rows[0]).toMatchObject({ id: 'OTH-c1', rules: ['OTH-g1'] });
      expect(rows[0]?.updated_at).toBeInstanceOf(Date);
    },
    input: () => ({ lifecycle: 'all', project: 'OTH' }),
  },
  guidanceRules: {
    check: ({ rules }) => {
      expect(rules[0]?.title).toBe('Read the same');
      expect(rules[0]?.settled_at).toBeInstanceOf(Date);
    },
    input: () => ({ project: 'OTH' }),
  },
  guidanceSearch: {
    check: ({ hits }) => {
      expect(hits.map(({ rule }) => rule)).toEqual(['OTH-g1']);
    },
    input: () => ({ project: 'OTH', query: 'same' }),
  },
  latestBrief: {
    check: (brief) => {
      expect(brief?.id).toBe('OTH-b1');
      expect(brief?.read_at).toBeNull();
    },
    input: () => ({ project: 'OTH' }),
  },
  list: {
    check: (set) => {
      expect(set.items.map((item) => item.title)).toEqual([
        'Ready read',
        'Started read',
        'Awaiting read',
      ]);
      expect(set.items[0]?.tags?.[0]?.createdAt).toBeInstanceOf(Date);
    },
    input: () => ({ facets: ['tags', 'verdicts'], project: 'ENG', status: ['live'] }),
  },
  next: {
    check: (set) => {
      expect(set.items.map((item) => item.id)).toEqual([ids.ready]);
      expect(set.items[0]?.updatedAt).toBeInstanceOf(Date);
    },
    input: () => ({ filters: [{ field: 'title', op: 'has', value: null }], project: 'ENG' }),
  },
  overview: {
    check: (report) => {
      expect(report.inFlight.count).toBe(1);
      expect(report.awaiting.count).toBe(1);
      expect(report.scratchpads.scratchpads[0]?.updatedAt).toBeInstanceOf(Date);
      expect(report.sessions.entries[0]?.from).toBeInstanceOf(Date);
    },
    input: () => ({ asOf: new Date('2100-01-01T00:00:00.000Z'), project: 'ENG' }),
  },
  packedPage: {
    check: (page) => {
      expect(page.project).toBe('ENG');
      expect(page.markdown).toContain(`#1 ${ids.ready} Ready read`);
      expect(page.bytes).toBe(Buffer.byteLength(page.markdown));
    },
    input: () => ({ project: 'ENG', timeZone: 'America/New_York' }),
  },
  progress: {
    check: (view) => expect(view.history).toEqual([]),
    input: () => ({ history: true, id: ids.checked }),
  },
  projects: {
    check: (projects) => {
      expect(projects.map((project) => project.id)).toEqual(['ENG', 'OTH']);
      expect(projects[0]?.createdAt).toBeInstanceOf(Date);
    },
    input: () => ({}),
  },
  projectsByRemote: {
    check: (projects) => {
      expect(projects.map((project) => [project.id, project.remote])).toEqual([
        ['ENG', 'github.com/dbtlr/engine'],
      ]);
      expect(projects[0]?.createdAt).toBeInstanceOf(Date);
    },
    // The https form of the ssh remote the project was created with.
    input: () => ({ remote: 'https://GitHub.com/dbtlr/engine' }),
  },
  scratchGet: {
    check: (pad) => {
      expect(pad.journal[0]?.at).toBeInstanceOf(Date);
      expect(pad.freezingAt).toBeNull();
    },
    input: () => ({ id: ids.scratchpad }),
  },
  scratchList: {
    check: (rows) => {
      expect(rows.map((row) => row.id)).toEqual([ids.scratchpad]);
      expect(rows[0]?.updatedAt).toBeInstanceOf(Date);
    },
    input: () => ({ project: 'ENG' }),
  },
  search: {
    check: (set) => {
      expect(set.items.map((hit) => hit.title)).toContain('Ready read');
      expect(set.items[0]?.updatedAt).toBeInstanceOf(Date);
    },
    input: () => ({ project: 'ENG', query: 'read' }),
  },
  seeds: {
    check: (seeds) => {
      expect(seeds.map((seed) => seed.id)).toEqual([ids.seed]);
      expect(seeds[0]?.createdAt).toBeInstanceOf(Date);
    },
    input: () => ({ project: 'ENG', requester: 'OTH', timeZone: 'UTC' }),
  },
  status: {
    check: (status) =>
      expect(status.distribution).toEqual({ awaiting: 1, in_progress: 1, ready: 1 }),
    input: () => ({ id: ids.initiative }),
  },
  taskGuidance: {
    check: (standing) => {
      expect(standing).toMatchObject({ check: { number: 1 }, state: 'current' });
      expect(standing.history?.[0]?.at).toBeInstanceOf(Date);
    },
    input: () => ({ history: true, id: ids.checked }),
  },
  tree: {
    check: (tree) => {
      expect(tree.children.map((child) => child.title)).toEqual(['Reads']);
      expect(tree.children[0]?.children[0]?.createdAt).toBeInstanceOf(Date);
    },
    input: () => ({ id: 'ENG' }),
  },
  workflow: {
    check: (workflow) => {
      expect(workflow).toMatchObject({ enabled: false, revision: 1 });
      expect(workflow.history?.[0]?.saved_at).toBeInstanceOf(Date);
    },
    input: () => ({ history: true, project: 'OTH' }),
  },
};

test('remote getSeed can skip history and still return the description', async () => {
  const seed = await remote.getSeed({ content: true, history: false, id: ids.seed });
  expect(seed).toMatchObject({ description: 'A rough idea', history: [], id: ids.seed });
});

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Every string anywhere in an output that still looks like an ISO instant. */
function isoStrings(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') {
    return ISO_INSTANT.test(value) ? [path] : [];
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.entries(value).flatMap(([key, item]) => isoStrings(item, `${path}.${key}`));
  }
  return [];
}

/** Calls a read by name; the table's typing already ties each input to its method. */
function call(engine: Engine, method: ReadMethod, input: unknown = reads[method].input()) {
  return (Reflect.get(engine, method) as (input: unknown) => Promise<unknown>).call(engine, input);
}

test('the read table names every query method except the wedge-proven getNode', () => {
  const queries = Object.entries(engineSchemas)
    .filter(([, schema]) => schema.kind === 'query')
    .map(([name]) => name)
    .filter((name) => name !== 'getNode');
  expect(Object.keys(reads).toSorted()).toEqual(queries.toSorted());
});

test.each(Object.keys(reads) as ReadMethod[])(
  '%s returns the same values, with Date instants, locally and remotely',
  async (method) => {
    const expected = await call(local, method);
    const actual = await call(remote, method);
    expect(actual).toStrictEqual(expected);
    expect(isoStrings(actual)).toEqual([]);
    (reads[method].check as (output: unknown) => void)(actual);
  },
);

// One zod project-key rule serves every board read (packages/contract/src/engine.ts), so the
// wire needs only the missing key and the `all` literal to prove the refusal crosses it.
const unscoped = [
  ['no project', 'next', undefined],
  ['the all-projects literal', 'next', 'all'],
] as const;

test.each(unscoped)('with %s, %s is refused on both Engines', async (_label, method, scope) => {
  const { project: _project, ...rest } = reads[method].input() as { project?: string };
  const input = scope === undefined ? rest : { ...rest, project: scope };
  const run = (engine: Engine) => errorOf(call(engine, method, input));
  const [localError, remoteError] = [await run(local), await run(remote)];
  expect(localError.code).toBe('validation');
  expect(remoteError.code).toBe('validation');
  expect(remoteError.message).toBe(localError.message);
});

test('board reads stay inside the named project', async () => {
  const next = await remote.next({ project: 'OTH' });
  expect(next.items.map((item) => item.title)).toEqual(['Ready read elsewhere']);
  expect((await remote.seeds({ project: 'OTH' })).length).toBe(0);
  expect((await remote.scratchList({ project: 'OTH' })).length).toBe(0);
  expect((await remote.artifacts({ project: 'OTH' })).total).toBe(0);
  const text = await remote.search({ project: 'OTH', query: 'read' });
  expect(text.items.map((hit) => hit.id)).toEqual(['OTH-2']);
  expect((await remote.search({ project: 'ENG', query: 'OTH-2' })).items[0]?.id).toBe('OTH-2');
});

test('scratchGet keeps the not_found refusal across the wire for an archived project', async () => {
  const input = { id: ids.archivedPad };
  const run = (engine: Engine) => errorOf(call(engine, 'scratchGet', input));
  const [localError, remoteError] = [await run(local), await run(remote)];
  expect(localError.code).toBe('not_found');
  expect(remoteError.code).toBe('not_found');
  expect(remoteError.message).toBe(localError.message);
  expect(remoteError.hint).toBe(localError.hint);
});

test('next transports delivery selection', async () => {
  const phase = await createPhase(fixture.store, {
    parentId: ids.initiative,
    title: 'Attempt phase',
  });
  const task = await createTask(fixture.store, { parentId: phase.id, title: 'Member' });
  const delivery = await local.deliveryCreate({ phase: phase.id, title: 'Selected attempt' });
  expect(
    (await remote.next({ delivery: delivery.id, project: 'ENG' })).items.map((n) => n.id),
  ).toEqual([task.id]);
  expect((await remote.next({ project: 'ENG' })).items.map((n) => n.id)).not.toContain(task.id);
});

test('a project read carries its seed tally across the wire (MMR-787)', async () => {
  const input = { facets: ['seedCounts' as const], id: 'ENG' };
  const read = await remote.getNode(input);
  expect(read.seedCounts).toEqual({ open: 1, total: 1 });
  expect(read).toEqual(await local.getNode(input));
});
