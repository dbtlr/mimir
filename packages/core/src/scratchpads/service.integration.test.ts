import { expect, test } from 'bun:test';

import { createInitiative, createProject } from '../create';
import { validation } from '../errors';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { errorOf, sqliteOnly } from '../testing/conformance';
import { checkFreezeRetries } from '../testing/freeze-retries';
import { documentSource } from '../transfer-source';
import { createScratchpadService } from './service';

async function rejection(promise: Promise<unknown>, message: RegExp): Promise<void> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    expect(error.message).toMatch(message);
    return;
  }
  throw new Error('expected the operation to reject');
}

// Anchor checking is resolveAttachTargetsInSet, whose wrong kinds mutations.test.ts unit-tests;
// this proves the service runs it on both writes and passes the pad's own project, so one
// backend, two wrong kinds, and one foreign-project anchor are enough.
const sqlite = sqliteOnly[0]!;

test('sqlite: scratchpad links must name existing work in its project', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    await createProject(store, { key: 'NRN', name: 'Norn' });
    const local = await createInitiative(store, { projectId: 'MMR', title: 'Local work' });
    const foreign = await createInitiative(store, { projectId: 'NRN', title: 'Foreign work' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({
      anchors: [local.id, local.id],
      project: 'MMR',
      title: 'Valid',
    });
    expect(pad.anchors).toEqual([local.id]);
    for (const [anchor, message] of [
      ['MMR-999', /doesn't exist/],
      ['MMR-s1', /is a seed/],
      [foreign.id, /project disagrees/],
    ] as const) {
      await rejection(
        service.create({ anchors: [anchor], project: 'MMR', title: 'Invalid' }),
        message,
      );
      await rejection(
        service.updateMetadata(pad.id, {
          anchors: [anchor],
          expectedUpdatedAt: pad.updatedAt,
          title: 'Must not persist',
        }),
        message,
      );
      expect(await service.get(pad.id)).toEqual(pad);
      expect(await service.list()).toHaveLength(1);
    }
    const artifact = await service.freeze(pad.id, {
      expectedUpdatedAt: pad.updatedAt,
      summary: 'Valid links freeze',
    });
    expect(artifact.links).toEqual([local.id]);
  } finally {
    await fixture.close();
  }
});

// Legacy SQL rows can retain invalid anchors.
test('freeze refuses legacy invalid links before staging or allocating an artifact', async () => {
  const fixture = await createSqliteTestStore();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ project: 'MMR', title: 'Legacy' });
    const legacy = { ...pad, anchors: ['MMR-999'], updatedAt: '2099-01-01T00:00:00.000Z' };
    await store.scratchpads.replace(legacy, pad.updatedAt);
    await rejection(
      service.freeze(pad.id, { expectedUpdatedAt: legacy.updatedAt, summary: 'Must not stage' }),
      /MMR-999 doesn't exist/,
    );
    expect(await service.get(pad.id)).toEqual(legacy);
    expect(await store.artifacts.findBySourceScratch(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('a stranded pad can repair its invalid links without losing episode content', async () => {
  const fixture = await createSqliteTestStore();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    const local = await createInitiative(store, { projectId: 'MMR', title: 'Linked work' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ project: 'MMR', title: 'Stranded' });
    const checkpoint = await service.checkpoint(pad.id, {
      content: 'Keep this finding',
      expectedUpdatedAt: pad.updatedAt,
    });
    const agenda = await service.agendaAdd(pad.id, {
      content: 'Unresolved question',
      expectedUpdatedAt: checkpoint.updatedAt,
    });
    const stranded = {
      ...agenda,
      anchors: ['MMR-999'],
      freezingAt: '2099-01-01T00:00:00.000Z',
      updatedAt: '2099-01-01T00:00:00.000Z',
    };
    await store.scratchpads.replace(stranded, agenda.updatedAt);
    await rejection(
      service.updateMetadata(pad.id, { anchors: [], expectedUpdatedAt: agenda.updatedAt }),
      /changed concurrently/,
    );
    await rejection(
      service.updateMetadata(pad.id, {
        anchors: ['MMR-998'],
        expectedUpdatedAt: stranded.updatedAt,
      }),
      /MMR-998 doesn't exist/,
    );
    expect(await service.get(pad.id)).toEqual(stranded);
    const repaired = await service.updateMetadata(pad.id, {
      anchors: [local.id],
      expectedUpdatedAt: stranded.updatedAt,
    });
    expect(repaired.freezingAt).toBeNull();
    expect(repaired.updatedAt > stranded.updatedAt).toBe(true);
    expect(repaired.journal).toEqual(agenda.journal);
    expect(repaired.agenda).toEqual(agenda.agenda);
    const artifact = await service.freeze(pad.id, {
      expectedUpdatedAt: repaired.updatedAt,
      summary: 'Recovered',
    });
    expect(artifact.links).toEqual([local.id]);
    expect(artifact.content).toContain('Keep this finding');
    expect(artifact.content).toContain('Unresolved question');
    expect(await store.artifacts.findBySourceScratch(pad.id)).toEqual(artifact);
    expect(await store.scratchpads.load(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('clearing stranded links preserves discard safeguards for open Agenda items', async () => {
  const fixture = await createSqliteTestStore();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ project: 'MMR', title: 'Stranded' });
    const agenda = await service.agendaAdd(pad.id, {
      content: 'Unresolved question',
      expectedUpdatedAt: pad.updatedAt,
    });
    const stranded = {
      ...agenda,
      anchors: ['MMR-1,MMR-2'],
      freezingAt: '2099-01-01T00:00:00.000Z',
      updatedAt: '2099-01-01T00:00:00.000Z',
    };
    await store.scratchpads.replace(stranded, agenda.updatedAt);
    const repaired = await service.updateMetadata(pad.id, {
      anchors: [],
      expectedUpdatedAt: stranded.updatedAt,
    });
    expect(repaired.freezingAt).toBeNull();
    expect(repaired.anchors).toEqual([]);
    await rejection(
      service.discard(pad.id, { expectedUpdatedAt: repaired.updatedAt }),
      /open Agenda/,
    );
    await rejection(
      service.discard(pad.id, { expectedUpdatedAt: repaired.updatedAt, force: true }),
      /requires a reason/,
    );
    await service.discard(pad.id, {
      expectedUpdatedAt: repaired.updatedAt,
      force: true,
      reason: 'Episode abandoned',
    });
    expect((await store.scratchpads.load(pad.id))?.discardReason).toBe('Episode abandoned');
    expect(await store.artifacts.findBySourceScratch(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('an existing source artifact prevents repair and remains authoritative on freeze retry', async () => {
  const fixture = await createSqliteTestStore();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    const local = await createInitiative(store, { projectId: 'MMR', title: 'Linked work' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ anchors: [local.id], project: 'MMR', title: 'Committed' });
    const artifact = await service.freeze(pad.id, {
      expectedUpdatedAt: pad.updatedAt,
      summary: 'Original summary',
    });
    // Model an old staged document left behind after its artifact was committed.
    const stranded = {
      ...pad,
      anchors: ['MMR-999'],
      freezingAt: '2099-01-01T00:00:00.000Z',
      updatedAt: '2099-01-01T00:00:00.000Z',
    };
    await store.scratchpads.create(stranded);
    await rejection(
      service.updateMetadata(pad.id, { anchors: [], expectedUpdatedAt: stranded.updatedAt }),
      /already has a frozen artifact/,
    );
    expect(await service.get(pad.id)).toEqual(stranded);
    expect(
      await service.freeze(pad.id, { expectedUpdatedAt: stranded.updatedAt, summary: 'Ignored' }),
    ).toEqual(artifact);
    expect(await store.artifacts.findBySourceScratch(pad.id)).toEqual(artifact);
    expect(await store.scratchpads.load(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('sqlite: every text the service accepts survives a store export and import', async () => {
  const source = await sqlite.make();
  const target = await sqlite.make();
  try {
    const { store } = source;
    await createProject(store, { key: 'MMR', name: 'Mimir' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    let pad = await service.create({ project: 'MMR', title: 'Findings' });
    const guard = () => ({ expectedUpdatedAt: pad.updatedAt });
    for (const content of ['build log:\n```\nerror: boom', 'one\r\ntwo', '## Agenda']) {
      pad = await service.checkpoint(pad.id, { ...guard(), content });
    }
    for (const content of ['check the cache\n2. [ ] and the retry path', 'first', 'second']) {
      pad = await service.agendaAdd(pad.id, { ...guard(), content });
    }
    pad = await service.agendaSupersede(pad.id, { ...guard(), number: 2, reason: 'one\ntwo' });
    pad = await service.agendaSupersede(pad.id, { ...guard(), number: 3, reason: 'a — reason: b' });

    await target.store.import(documentSource(await store.export()), {
      dryRun: false,
      mode: 'fresh',
    });
    expect(await target.store.scratchpads.load(pad.id)).toEqual(pad);
  } finally {
    await target.close();
    await source.close();
  }
});

test('overlapping retries of a staged freeze share one Artifact on SQLite', async () => {
  const fixture = await sqlite.make();
  try {
    await checkFreezeRetries(fixture.store);
  } finally {
    await fixture.close();
  }
});

test('a retry cannot allocate from a version another refused freeze released', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const { scratchpads, artifacts } = store;
    const refused = createScratchpadService(
      scratchpads,
      {
        ...artifacts,
        async create() {
          throw validation('refused');
        },
      },
      store,
    );
    const pad = await refused.create({ project: 'PAD', title: 'Race' });
    const first = createScratchpadService(
      scratchpads,
      {
        ...artifacts,
        async create(input) {
          const staged = await refused.get(pad.id);
          await rejection(
            refused.freeze(pad.id, {
              expectedUpdatedAt: staged.updatedAt,
              summary: 'Refused',
            }),
            /refused/,
          );
          return artifacts.create(input);
        },
      },
      store,
    );
    await rejection(
      first.freeze(pad.id, {
        expectedUpdatedAt: pad.updatedAt,
        summary: 'Stale',
      }),
      /changed concurrently/,
    );
    expect((await first.get(pad.id)).freezingAt).toBeNull();
    expect(await artifacts.findBySourceScratch(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('an Artifact arriving before staging leaves the active pad and later checkpoints editable', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    const { scratchpads, artifacts } = store;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const service = createScratchpadService(scratchpads, artifacts, store);
    const pad = await service.create({ project: 'PAD', title: 'Work' });
    // Resume can bring back a frozen copy without touching the active row.
    const racing = createScratchpadService(
      {
        ...scratchpads,
        async replace(next, token) {
          await artifacts.create({
            content: '## Journal\n\n## Agenda\n\n',
            key: pad.project,
            links: [],
            sourceScratch: pad.id,
            tags: [],
            title: pad.title,
          });
          await scratchpads.replace(next, token);
        },
      },
      artifacts,
      store,
    );
    const refusal = await errorOf(
      racing.freeze(pad.id, {
        expectedUpdatedAt: pad.updatedAt,
        summary: 'Race',
      }),
    );
    expect(refusal.code).toBe('conflict');
    expect(refusal.message).toContain('PAD-a1');
    expect(await service.get(pad.id)).toEqual(pad);
    const newer = await service.checkpoint(pad.id, {
      content: 'New note',
      expectedUpdatedAt: pad.updatedAt,
    });
    await rejection(
      service.freeze(pad.id, {
        expectedUpdatedAt: newer.updatedAt,
        summary: 'Retry',
      }),
      /PAD-a1/,
    );
    expect(await service.get(pad.id)).toEqual(newer);
    expect((await artifacts.findBySourceScratch(pad.id))?.content).toBe(
      '## Journal\n\n## Agenda\n',
    );
  } finally {
    await fixture.close();
  }
});

test('a second source Artifact arriving during cleanup prevents deletion', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const { scratchpads, artifacts } = store;
    const service = createScratchpadService(
      {
        ...scratchpads,
        async delete(...args) {
          await artifacts.create({
            content: 'Older',
            key: 'PAD',
            links: [],
            sourceScratch: args[0],
            tags: [],
            title: 'Imported',
          });
          await scratchpads.delete(...args);
        },
      },
      artifacts,
      store,
    );
    const pad = await service.create({ project: 'PAD', title: 'Race' });
    const error = await errorOf(
      service.freeze(pad.id, {
        expectedUpdatedAt: pad.updatedAt,
        summary: 'Current',
      }),
    );
    expect(error.code).toBe('invariant');
    expect((await service.get(pad.id)).freezingAt).not.toBeNull();
  } finally {
    await fixture.close();
  }
});

test('recovery unlocks the pad and preserves both copies when the saved Journal is older', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ project: 'PAD', title: 'Work' });
    const older = await service.freeze(pad.id, {
      expectedUpdatedAt: pad.updatedAt,
      summary: 'Old',
    });
    const stamp = new Date(Date.parse(pad.updatedAt) + 1).toISOString();
    await store.scratchpads.create({
      ...pad,
      freezingAt: stamp,
      journal: [{ at: stamp, content: 'Latest', number: 1 }],
      updatedAt: stamp,
    });
    const refusal = await errorOf(
      service.freeze(pad.id, { expectedUpdatedAt: stamp, summary: 'Recover' }),
    );
    expect(refusal.code).toBe('conflict');
    const active = await service.get(pad.id);
    expect(active.freezingAt).toBeNull();
    expect(active.updatedAt > stamp).toBe(true);
    expect(active.journal[0]?.content).toBe('Latest');
    await service.discard(pad.id, { expectedUpdatedAt: active.updatedAt });
    expect(await store.artifacts.findBySourceScratch(pad.id)).toEqual(older);
  } finally {
    await fixture.close();
  }
});

test('cleanup recognizes an interrupted freeze written before multiline Agenda indentation', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ project: 'PAD', title: 'Older format' });
    const stamp = new Date(Date.parse(pad.updatedAt) + 1).toISOString();
    await store.scratchpads.replace(
      {
        ...pad,
        agenda: [{ content: 'one\ntwo', number: 1, reason: null, state: 'open' }],
        freezingAt: stamp,
        journal: [{ at: stamp, content: '## Log\n~~~\n## Literal', number: 1 }],
        updatedAt: stamp,
      },
      pad.updatedAt,
    );
    const original = await store.artifacts.create({
      content: `## Journal\n\n### 1 — ${stamp}\n\n\\## Log\n~~~\n## Literal\n\n## Agenda\n\n1. [ ] one\ntwo\n`,
      key: 'PAD',
      links: [],
      sourceScratch: pad.id,
      tags: [],
      title: pad.title,
    });
    expect(await service.freeze(pad.id, { expectedUpdatedAt: stamp, summary: 'Retry' })).toEqual(
      original,
    );
    expect(await store.scratchpads.load(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('a competing first freeze that committed after the pad read is a stale write', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const { scratchpads, artifacts } = store;
    const winner = createScratchpadService(scratchpads, artifacts, store);
    const pad = await winner.create({ project: 'PAD', title: 'Race' });
    const guard = { expectedUpdatedAt: pad.updatedAt, summary: 'Save' };
    const late = createScratchpadService(
      scratchpads,
      {
        ...artifacts,
        async findBySourceScratch(id) {
          await winner.freeze(id, guard);
          return artifacts.findBySourceScratch(id);
        },
      },
      store,
    );
    expect((await errorOf(late.freeze(pad.id, guard))).code).toBe('validation');
    expect(await scratchpads.load(pad.id)).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('a retry keeps the original note when SQLite replaces a broken character on insert', async () => {
  const fixture = await sqlite.make();
  try {
    const { store } = fixture;
    await createProject(store, { key: 'PAD', name: 'Notes' });
    const service = createScratchpadService(store.scratchpads, store.artifacts, store);
    const pad = await service.create({ project: 'PAD', title: 'Interrupted' });
    // Journal JSON preserves a lone surrogate, but SQLite text stores a replacement character.
    const content = 'Party 🎉'.slice(0, 7);
    const stamp = new Date(Date.parse(pad.updatedAt) + 1).toISOString();
    await store.scratchpads.replace(
      {
        ...pad,
        freezingAt: stamp,
        journal: [{ at: stamp, content, number: 1 }],
        updatedAt: stamp,
      },
      pad.updatedAt,
    );

    const refusal = await errorOf(
      service.freeze(pad.id, { expectedUpdatedAt: stamp, summary: 'Retry' }),
    );
    expect(refusal.code).toBe('conflict');
    const active = await service.get(pad.id);
    expect(active.freezingAt).toBeNull();
    expect(active.updatedAt > stamp).toBe(true);
    expect(active.journal[0]?.content).toBe(content);
    expect((await store.artifacts.findBySourceScratch(pad.id))?.content).toContain('Party \uFFFD');
  } finally {
    await fixture.close();
  }
});
