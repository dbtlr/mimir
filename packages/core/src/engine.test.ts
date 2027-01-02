import { afterEach, beforeEach, expect, test } from 'bun:test';

import { createInitiative, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { getNode } from './intent';
import { archiveProject, startTask } from './mutations';
import { OP_SPECS } from './ops';
import { createScratchpadService } from './scratchpads';
import { errorOf } from './testing/conformance';
import { createTestStore } from './testing/store';
import type { TestStore } from './testing/store';

let fixture: TestStore;
let engine: LocalEngine;
let id: string;

beforeEach(async () => {
  fixture = await createTestStore();
  await createProject(fixture.store, { key: 'ENG', name: 'Engine' });
  const parent = await createInitiative(fixture.store, { projectId: 'ENG', title: 'Engine' });
  const task = await createTask(fixture.store, { parentId: parent.id, title: 'Prove the Engine' });
  id = task.id;
  engine = new LocalEngine(fixture.store);
});

afterEach(async () => fixture.close());

test('the Engine reads Date timestamps while the existing projection keeps strings', async () => {
  const result = await engine.getNode({ id });
  const projection = await getNode(fixture.store, id);
  expect(result.id).toBe(id);
  expect(result.createdAt).toBeInstanceOf(Date);
  expect(result.createdAt.toISOString()).toBe(projection.createdAt);
  expect(result.updatedAt.toISOString()).toBe(projection.updatedAt);
  expect(result.completedAt).toBeNull();
});

test('done returns the completed task and refuses a second completion', async () => {
  const result = await engine.done({ id });
  expect(result.lifecycle).toBe('done');
  expect(result.completedAt).toBeInstanceOf(Date);
  const read = await engine.getNode({
    facets: ['description', 'next', 'children', 'distribution'],
    id,
  });
  expect(read).toEqual({
    ...result,
    agreement_version: (await engine.agreement({ id })).version,
    decisions: [],
    items: [],
  });
  expect((await errorOf(engine.done({ id }))).code).toBe('validation');
});

test('scratchList puts a staged freeze first, then the newest Scratchpad', async () => {
  let clock = '2026-01-01T00:00:00.000Z';
  const scratch = createScratchpadService(
    fixture.store.scratchpads,
    fixture.store.artifacts,
    fixture.store,
    { clock: () => clock },
  );
  const freezing = await scratch.create({ project: 'ENG', title: 'Freezing' });
  const stamp = '2026-01-01T00:00:01.000Z';
  await fixture.store.scratchpads.replace(
    { ...freezing, freezingAt: stamp, updatedAt: stamp },
    freezing.updatedAt,
  );
  clock = '2026-01-02T00:00:00.000Z';
  const older = await scratch.create({ project: 'ENG', title: 'Older' });
  clock = '2026-01-03T00:00:00.000Z';
  const newer = await scratch.create({ project: 'ENG', title: 'Newer' });
  const rows = await engine.scratchList({ project: 'ENG' });
  expect(rows.map((row) => row.id)).toEqual([freezing.id, newer.id, older.id]);
  expect(rows[0]?.state).toBe('freezing');
  expect(rows[1]?.updatedAt).toEqual(new Date(clock));
});

test('overview judges staleness at the Date the caller passes', async () => {
  await startTask(fixture.store, id);
  expect((await engine.overview({ project: 'ENG' })).hygiene.stale).toBe(0);
  const later = await engine.overview({
    asOf: new Date('2100-01-01T00:00:00.000Z'),
    project: 'ENG',
  });
  expect(later.hygiene.stale).toBe(1);
});

test('artifacts refuses a bare date with an unknown time zone as a validation error', async () => {
  const error = await errorOf(
    engine.artifacts({
      dates: [{ field: 'created_at', op: 'after', value: '2026-01-01' }],
      project: 'ENG',
      timeZone: 'Invalid/Zone',
    }),
  );
  expect(error.code).toBe('validation');
  expect(error.message).toBe('unknown timezone: Invalid/Zone');
});

test('malformed input reads as a sentence naming the field, not an issue dump', async () => {
  const refusal = await errorOf(engine.next({} as Parameters<LocalEngine['next']>[0]));
  expect(refusal.code).toBe('validation');
  expect(refusal.message).toContain('project');
  expect(refusal.message).not.toContain('"code"');
});

test('only list accepts the list-only abandonReason facet (MMR-849)', async () => {
  // Untyped, as a wire call arrives: only `list`'s input type admits the facet.
  const facets = ['abandonReason'] as never[];
  expect((await engine.list({ facets, project: 'ENG' })).total).toBe(1);
  for (const refused of [
    engine.getNode({ facets, id }),
    engine.next({ facets, project: 'ENG' }),
    engine.tree({ facets, id }),
    engine.projects({ facets }),
    engine.projectsByRemote({ facets, remote: 'github.com/a/b' }),
  ]) {
    expect((await errorOf(refused)).code).toBe('validation');
  }
});

test('every operation-registry verb is a LocalEngine method taking its fact arguments', async () => {
  for (const spec of OP_SPECS) {
    expect(typeof Reflect.get(engine, spec.verb)).toBe('function');
  }
  const started = await engine.start({ id, session: 'engine-test' });
  expect(started.lifecycle).toBe('in_progress');
  expect(started.session).toBe('engine-test');
  const refusal = await errorOf(
    engine.done({ id, reason: 'no such argument' } as Parameters<LocalEngine['done']>[0]),
  );
  expect(refusal.code).toBe('validation');
});

test('a node write echoes the written record with Date instants', async () => {
  const created = await engine.create({ parent: 'ENG-1', title: 'Nested', type: 'task' });
  expect(created.id).not.toBe(id);
  expect(created.createdAt).toBeInstanceOf(Date);
  const project = await engine.updateProject({ id: 'ENG', next: 'Direction', pinned: true });
  expect(project.pinned).toBe(true);
  expect(project.next).toBe('Direction');
});

test('projectsByRemote finds every active project of one repository, whatever the URL form', async () => {
  await engine.create({
    key: 'AAA',
    name: 'Alpha',
    remote: 'git@GitHub.com:dbtlr/mimir.git',
    type: 'project',
  });
  await engine.create({
    key: 'BBB',
    name: 'Beta',
    remote: 'https://github.com/dbtlr/mimir',
    type: 'project',
  });
  await engine.create({
    key: 'CCC',
    name: 'Gamma',
    remote: 'git@github.com:other/repo',
    type: 'project',
  });
  await engine.create({
    key: 'DDD',
    name: 'Delta',
    remote: 'git@github.com:dbtlr/mimir.git',
    type: 'project',
  });
  await archiveProject(fixture.store, 'DDD');

  const found = await engine.projectsByRemote({ remote: 'ssh://git@github.com/dbtlr/mimir.git' });
  expect(found.map((project) => [project.id, project.remote])).toEqual([
    ['AAA', 'github.com/dbtlr/mimir'],
    ['BBB', 'github.com/dbtlr/mimir'],
  ]);
  expect(await engine.projectsByRemote({ remote: 'https://github.com/nobody/nothing' })).toEqual(
    [],
  );
  // Input that is not a network remote (a local-path origin) matches nothing.
  for (const remote of ['not a remote', '/srv/git/r.git', 'file:///srv/git/r.git']) {
    expect(await engine.projectsByRemote({ remote })).toEqual([]);
  }
});

test('a project remote round-trips through create, update, and get', async () => {
  await engine.create({
    key: 'REM',
    name: 'Remote',
    remote: 'git@github.com:o/r.git',
    type: 'project',
  });
  expect((await engine.getNode({ id: 'REM' })).remote).toBe('github.com/o/r');
  const moved = await engine.updateProject({ id: 'REM', remote: 'https://github.com/o/moved.git' });
  expect(moved.remote).toBe('github.com/o/moved');
  expect((await engine.updateProject({ id: 'REM', remote: null })).remote).toBeNull();
  expect((await engine.getNode({ id: 'REM' })).remote).toBeNull();
  // A blank string clears the remote, as it does on create and every other transport.
  await engine.updateProject({ id: 'REM', remote: 'git@github.com:o/r.git' });
  expect((await engine.updateProject({ id: 'REM', remote: '  ' })).remote).toBeNull();
});

test('archive echoes the project and only the out-of-project tasks it freed', async () => {
  await createProject(fixture.store, { key: 'OTH', name: 'Other' });
  const initiative = await createInitiative(fixture.store, { projectId: 'OTH', title: 'Other' });
  const freed = await createTask(fixture.store, { parentId: initiative.id, title: 'freed' });
  const waiting = await createTask(fixture.store, { parentId: initiative.id, title: 'waiting' });
  const live = await createTask(fixture.store, { parentId: initiative.id, title: 'live' });
  await engine.depend({ id: freed.id, on: [id] });
  await engine.depend({ id: waiting.id, on: [id, live.id] });

  const archived = await engine.archive({ id: 'ENG' });

  expect(archived.id).toBe('ENG');
  expect(archived.archivedAt).toBeInstanceOf(Date);
  expect(archived.released).toEqual([freed.id]);
});

// Clearing long prose is explicit: a blank is a refusal, `null` is the clear.
const BLANK = '\n\t ';

test('update refuses a blank direction and keeps the narrative', async () => {
  const phase = await engine.create({ parent: 'ENG-1', title: 'Phase', type: 'phase' });
  await engine.update({ id: phase.id, next: 'Ship the store.' });
  const refusal = await errorOf(engine.update({ id: phase.id, next: BLANK }));
  expect(refusal.code).toBe('validation');
  expect((await engine.getNode({ facets: ['next'], id: phase.id })).next).toBe('Ship the store.');
});

test('update refuses a blank description and keeps it', async () => {
  await engine.update({ description: 'Open the store once.', id });
  const refusal = await errorOf(engine.update({ description: BLANK, id }));
  expect(refusal.code).toBe('validation');
  expect((await engine.getNode({ facets: ['description'], id })).description).toBe(
    'Open the store once.',
  );
});

test('updateProject refuses a blank direction and description', async () => {
  await engine.updateProject({ description: 'About.', id: 'ENG', next: 'Direction' });
  expect((await errorOf(engine.updateProject({ id: 'ENG', next: BLANK }))).code).toBe('validation');
  expect((await errorOf(engine.updateProject({ description: BLANK, id: 'ENG' }))).code).toBe(
    'validation',
  );
  const project = await engine.getNode({ facets: ['description', 'next'], id: 'ENG' });
  expect(project.next).toBe('Direction');
  expect(project.description).toBe('About.');
});

test('seedUpdate refuses a blank description and keeps it', async () => {
  const seed = await engine.seedCreate({
    description: 'Why it matters.',
    kind: 'idea',
    project: 'ENG',
    title: 'S',
  });
  const refusal = await errorOf(engine.seedUpdate({ description: BLANK, id: seed.id }));
  expect(refusal.code).toBe('validation');
  expect((await engine.getSeed({ content: true, id: seed.id })).description).toBe(
    'Why it matters.',
  );
});

// A create still accepts a blank description (nothing exists to lose), but a
// project projects it as none, as a task and a seed already do (MMR-607).
test('a project created with a blank description has none', async () => {
  const created = await engine.create({
    description: BLANK,
    key: 'BLK',
    name: 'Blank',
    type: 'project',
  });
  expect(created.description).toBeNull();
  expect((await engine.getNode({ facets: ['description'], id: 'BLK' })).description).toBeNull();
});

test('a project already stored with a blank description reads as none everywhere', async () => {
  await fixture.store.transact(async (w) => w.updateProject('ENG', { description: ' \n\t ' }));
  expect((await engine.getNode({ facets: ['description'], id: 'ENG' })).description).toBeNull();
  const listed = await engine.projects({});
  expect(listed.find((project) => project.id === 'ENG')?.description).toBeNull();
});

test('a project description reads back trimmed, as a task description does', async () => {
  const created = await engine.create({
    description: '  The work-state store.\n',
    key: 'TRM',
    name: 'Trimmed',
    type: 'project',
  });
  expect(created.description).toBe('The work-state store.');
  expect((await engine.getNode({ facets: ['description'], id: 'TRM' })).description).toBe(
    'The work-state store.',
  );
});

test('null clears a container direction, a project direction, and every description', async () => {
  const phase = await engine.create({ parent: 'ENG-1', title: 'Phase', type: 'phase' });
  await engine.update({ description: 'Phase prose.', id: phase.id, next: 'Go.' });
  await engine.update({ description: null, id: phase.id, next: null });
  const cleared = await engine.getNode({ facets: ['description', 'next'], id: phase.id });
  expect(cleared.description).toBeNull();
  expect(cleared.next).toBeUndefined();

  await engine.updateProject({ description: 'About.', id: 'ENG', next: 'Direction' });
  await engine.updateProject({ description: null, id: 'ENG', next: null });
  const project = await engine.getNode({ facets: ['description', 'next'], id: 'ENG' });
  expect(project.description).toBeNull();
  expect(project.next).toBeUndefined();

  const seed = await engine.seedCreate({
    description: 'Why.',
    kind: 'idea',
    project: 'ENG',
    title: 'S',
  });
  expect((await engine.seedUpdate({ description: null, id: seed.id })).description).toBeNull();
});

test('clearing a direction that is absent writes nothing', async () => {
  const phase = await engine.create({ parent: 'ENG-1', title: 'Phase', type: 'phase' });
  await fixture.store.transact(async (w) =>
    w.updateNode(phase.id, { updated_at: '2026-09-02T12:00:00.000Z' }),
  );
  const before = (await engine.getNode({ id: phase.id })).updatedAt;
  await engine.update({ id: phase.id, next: null });
  expect((await engine.getNode({ id: phase.id })).updatedAt).toEqual(before);
});

test('a task refuses a direction clear as it refuses direction text', async () => {
  expect((await errorOf(engine.update({ id, next: null }))).code).toBe('validation');
});

test('a blank direction on a task gets the applicability error, not the blank refusal', async () => {
  const refusal = await errorOf(engine.update({ id, next: '  ' }));
  expect(refusal.code).toBe('validation');
  expect(refusal.message).toContain('next applies only to phases and initiatives');
});

test('a blank description on a missing node, project, or seed is not found', async () => {
  expect((await errorOf(engine.update({ description: '', id: 'ENG-999' }))).code).toBe('not_found');
  expect((await errorOf(engine.updateProject({ description: ' ', id: 'NOPE' }))).code).toBe(
    'not_found',
  );
  const seed = await errorOf(engine.seedUpdate({ description: '', id: 'ENG-s99' }));
  expect([seed.code, seed.message]).toEqual(['not_found', "ENG-s99 doesn't exist"]);
});

test('a blank description on a terminal seed gets the frozen error, not the blank refusal', async () => {
  const seed = await engine.seedCreate({ kind: 'idea', project: 'ENG', title: 'S' });
  await engine.seedReject({ id: seed.id, reason: 'no' });
  const refusal = await errorOf(engine.seedUpdate({ description: '', id: seed.id }));
  expect(refusal.message).toContain('frozen');
});

test('clearing a present-but-empty direction removes the section and stamps updated_at', async () => {
  const phase = await engine.create({ parent: 'ENG-1', title: 'Phase', type: 'phase' });
  await fixture.store.transact(async (w) => {
    await w.setNextSection('node', phase.id, { text: '' });
    await w.updateNode(phase.id, { updated_at: '2026-09-02T12:00:00.000Z' });
  });
  await fixture.store.transact(async (w) => {
    expect((await w.readNextSection('node', phase.id)).present).toBe(true);
  });
  const cleared = await engine.update({ id: phase.id, next: null });
  expect(cleared.updatedAt.getTime()).toBeGreaterThan(Date.parse('2026-09-02T12:00:00.000Z'));
  await fixture.store.transact(async (w) => {
    expect((await w.readNextSection('node', phase.id)).present).toBe(false);
  });
});

test('every write that sets tags refuses a comma in a tag as one validation error (MMR-951)', async () => {
  const refusals = [
    engine.tag({ ids: [id], tags: ['ok', 'a,b'] }),
    engine.create({ parent: id, tags: ['a,b'], title: 'Child', type: 'task' }),
    engine.create({ key: 'TGS', name: 'Tags', tags: ['a,b'], type: 'project' }),
    engine.create({ parent: 'ENG', tags: ['a,b'], title: 'Init', type: 'initiative' }),
    engine.attach({ content: 'body', tags: ['a,b'], title: 'Note' }),
    engine.seedPromote({ id: 'ENG-s1', tags: ['a,b'] }),
    engine.scratchFreeze({ id: 'ENG-p1', summary: 's', tags: ['a,b'] } as never),
  ];
  for (const refusal of refusals) {
    const error = await errorOf(refusal);
    expect(error.code).toBe('validation');
    expect(error.message).toContain('a,b');
    expect(error.message).toContain('comma');
  }
  expect((await getNode(fixture.store, id)).tags ?? []).not.toContain('a,b');
});
