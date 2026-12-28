import { afterEach, describe, expect, test } from 'bun:test';

import type { Scratchpad } from '@mimir/contract';

import type { ArtifactCreate, ArtifactRecord, ArtifactStore } from '../artifacts/store';
import { stripTrailingNewline } from '../content';
import { createInitiative, createProject } from '../create';
import { conflict, notFound, validation } from '../errors';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { createScratchpadService } from './service';
import type { ScratchpadStore } from './store';

const ID = '123e4567-e89b-42d3-a456-426614174000';
const T0 = '2026-08-03T12:00:00.000Z';

async function rejection(run: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  let error: unknown;
  try {
    await run();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toMatch(pattern);
}

const fixtures: Awaited<ReturnType<typeof createSqliteTestStore>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.close();
  }
});

async function harness() {
  const fixture = await createSqliteTestStore();
  fixtures.push(fixture);
  await createProject(fixture.store, { key: 'MMR', name: 'Mimir' });
  await createInitiative(fixture.store, { projectId: 'MMR', title: 'First' });
  await createInitiative(fixture.store, { projectId: 'MMR', title: 'Second' });
  const pads = new Map<string, Scratchpad>();
  const frozen = new Map<string, ArtifactRecord & { content: string }>();
  const creates: ArtifactCreate[] = [];
  let nextCreateFailure: Error | undefined;
  let failDeleteOnce = false;
  let tick = 0;
  const projects = {
    deliveries: fixture.store.deliveries,
    loadProjects: () =>
      Promise.resolve([
        {
          archived_at: null,
          briefed: false,
          created_at: T0,
          description: null,
          key: 'MMR',
          name: 'Mimir',
          pinned: false,
          remote: null,
          updated_at: T0,
        },
      ]),
    loadWorkingSet: fixture.store.loadWorkingSet,
  };
  const scratchpads: ScratchpadStore = {
    async create(pad) {
      pads.set(pad.id, structuredClone(pad));
    },
    async delete(id, expected) {
      const pad = pads.get(id);
      if (pad !== undefined && pad.updatedAt !== expected) {
        throw new Error('CAS delete');
      }
      if (failDeleteOnce) {
        failDeleteOnce = false;
        throw new Error('injected delete failure');
      }
      pads.delete(id);
    },
    forDelivery(delivery) {
      return Promise.resolve(
        [...pads.values()].find((pad) => pad.delivery === delivery && pad.discardedAt === null),
      );
    },
    async list(project) {
      return [...pads.values()].filter(
        (pad) => pad.discardedAt === null && (project === undefined || pad.project === project),
      );
    },
    async load(id) {
      const pad = pads.get(id);
      return pad === undefined ? undefined : structuredClone(pad);
    },
    async replace(pad, expected) {
      if (pads.get(pad.id)?.updatedAt !== expected) {
        throw new Error('CAS replace');
      }
      pads.set(pad.id, structuredClone(pad));
    },
  };
  const artifacts: ArtifactStore = {
    async applyTag() {},
    async create(input) {
      if (nextCreateFailure !== undefined) {
        const failure = nextCreateFailure;
        nextCreateFailure = undefined;
        throw failure;
      }
      creates.push(structuredClone(input));
      const record = {
        content: stripTrailingNewline(input.content),
        created_at: T0,
        delivery: input.delivery ?? null,
        key: input.key,
        links: input.links,
        seq: creates.length,
        summary: input.summary ?? null,
        tags: input.tags,
        title: input.title,
        updated_at: T0,
      };
      if (input.sourceScratch !== undefined) {
        frozen.set(input.sourceScratch, record);
      }
      return record;
    },
    async findBySourceScratch(id) {
      return frozen.get(id);
    },
    async list() {
      return { items: [], total: 0 };
    },
    async listForDelivery() {
      return [];
    },
    async listForNode() {
      return [];
    },
    async listForProject() {
      return [];
    },
    async load() {
      return undefined;
    },
    async removeTags() {
      return 0;
    },
    async updateMetadata() {
      return false;
    },
  };
  const service = createScratchpadService(scratchpads, artifacts, projects, {
    clock: () => new Date(new Date(T0).valueOf() + tick++ * 1000).toISOString(),
    uuid: () => ID,
  });
  return {
    artifacts,
    creates,
    failNextCreate: (failure = new Error('injected artifact failure')) => {
      nextCreateFailure = failure;
    },
    failNextDelete: () => {
      failDeleteOnce = true;
    },
    frozen,
    pads,
    service,
    serviceStore: scratchpads,
  };
}

describe('ScratchpadService', () => {
  test('create rejects missing and archived projects before persistence', async () => {
    const h = await harness();
    await rejection(
      () => h.service.create({ project: 'NOPE', title: 'Missing' }),
      /project NOPE doesn't exist/,
    );
    const archivedProjects = {
      deliveries: {} as never,
      loadProjects: async () => [
        {
          archived_at: T0,
          briefed: false,
          created_at: T0,
          description: null,
          key: 'ARC',
          name: 'Archived',
          pinned: false,
          remote: null,
          updated_at: T0,
        },
      ],
      loadWorkingSet: async () => {
        throw new Error('archived project must fail before loading links');
      },
    };
    const archivedService = createScratchpadService(h.serviceStore, h.artifacts, archivedProjects);
    await rejection(
      () => archivedService.create({ project: 'ARC', title: 'Archived' }),
      /project ARC is archived/,
    );
    expect(h.pads.size).toBe(0);
  });
  test('create loads no working set when it links no node (finding 3)', async () => {
    const h = await harness();
    const loads: string[] = [];
    const counting = {
      deliveries: {} as never,
      loadProjects: async () => [
        {
          archived_at: null,
          briefed: false,
          created_at: T0,
          description: null,
          key: 'MMR',
          name: 'Mimir',
          pinned: false,
          remote: null,
          updated_at: T0,
        },
      ],
      loadWorkingSet: async () => {
        loads.push('load');
        throw new Error('no node token, so no working set');
      },
    };
    const service = createScratchpadService(h.serviceStore, h.artifacts, counting);
    await service.create({ project: 'MMR', title: 'Loose' });
    expect(loads).toEqual([]);
  });
  test('owns create, checkpoint, Agenda transitions, metadata, reads, and CAS', async () => {
    const h = await harness();
    const created = await h.service.create({
      anchors: ['MMR-1'],
      project: 'MMR',
      title: ' Shape ',
    });
    expect(created).toMatchObject({ id: ID, project: 'MMR', title: 'Shape' });
    expect(await h.service.list('MMR')).toHaveLength(1);
    const checkpointed = await h.service.checkpoint(ID, {
      content: 'First finding',
      expectedUpdatedAt: created.updatedAt,
    });
    expect(checkpointed.journal).toEqual([
      { at: '2026-08-03T12:00:01.000Z', content: 'First finding', number: 1 },
    ]);
    const added = await h.service.agendaAdd(ID, {
      content: 'Settle API',
      expectedUpdatedAt: checkpointed.updatedAt,
    });
    const done = await h.service.agendaComplete(ID, {
      expectedUpdatedAt: added.updatedAt,
      number: 1,
    });
    expect(done.agenda[0]?.state).toBe('done');
    const second = await h.service.agendaAdd(ID, {
      content: 'Old direction',
      expectedUpdatedAt: done.updatedAt,
    });
    const superseded = await h.service.agendaSupersede(ID, {
      expectedUpdatedAt: second.updatedAt,
      number: 2,
      reason: 'replaced',
    });
    expect(superseded.agenda[1]).toMatchObject({
      reason: 'replaced',
      state: 'superseded',
    });
    const renamed = await h.service.updateMetadata(ID, {
      anchors: ['MMR-2', 'MMR-2'],
      expectedUpdatedAt: superseded.updatedAt,
      title: 'Final shape',
    });
    expect(renamed).toMatchObject({ anchors: ['MMR-2'], title: 'Final shape' });
    await rejection(
      () =>
        h.service.checkpoint(ID, {
          content: 'stale',
          expectedUpdatedAt: created.updatedAt,
        }),
      /changed concurrently/,
    );
  });

  test('freeze stages, creates one self-contained provenance artifact, and recovers deletion', async () => {
    const h = await harness();
    const created = await h.service.create({
      anchors: ['MMR-1'],
      project: 'MMR',
      title: 'Shape',
    });
    const checkpointed = await h.service.checkpoint(ID, {
      content: 'The complete body',
      expectedUpdatedAt: created.updatedAt,
    });
    h.failNextDelete();
    await rejection(
      () =>
        h.service.freeze(ID, {
          expectedUpdatedAt: checkpointed.updatedAt,
          summary: ' Durable\nsummary ',
          tags: ['spec', 'scratchpad'],
        }),
      /injected/,
    );
    const staged = await h.service.get(ID);
    expect(staged.freezingAt).not.toBeNull();
    await rejection(
      () =>
        h.service.checkpoint(ID, {
          content: 'stale content',
          expectedUpdatedAt: staged.updatedAt,
        }),
      /freezing/,
    );

    const artifact = await h.service.freeze(ID, {
      expectedUpdatedAt: staged.updatedAt,
      summary: 'ignored on artifact recovery',
      tags: ['different'],
    });
    expect(h.creates).toHaveLength(1);
    expect(h.creates[0]).toMatchObject({
      key: 'MMR',
      links: ['MMR-1'],
      sourceScratch: ID,
      summary: 'Durable summary',
      tags: ['scratchpad', 'spec'],
      title: 'Shape',
    });
    expect(artifact.content).toContain('The complete body');
    expect(artifact.content).not.toContain('stale content');
    await rejection(() => h.service.get(ID), /doesn't exist/);

    const retried = await h.service.freeze(ID, {
      expectedUpdatedAt: staged.updatedAt,
      summary: 'anything',
    });
    expect(retried).toEqual(artifact);
    expect(h.creates).toHaveLength(1);
  });

  test('freeze requires a summary and discard guards unresolved Agenda', async () => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    await rejection(
      () =>
        h.service.freeze(ID, {
          expectedUpdatedAt: created.updatedAt,
          summary: ' \n ',
        }),
      /requires a summary/,
    );
    const added = await h.service.agendaAdd(ID, {
      content: 'Still open',
      expectedUpdatedAt: created.updatedAt,
    });
    await rejection(
      () => h.service.discard(ID, { expectedUpdatedAt: added.updatedAt }),
      /1\. Still open/,
    );
    await rejection(
      () =>
        h.service.discard(ID, {
          expectedUpdatedAt: added.updatedAt,
          force: true,
        }),
      /requires a reason/,
    );
    await h.service.discard(ID, {
      expectedUpdatedAt: added.updatedAt,
      force: true,
      reason: 'exploration abandoned',
    });
    expect(await h.service.get(ID)).toMatchObject({
      agenda: added.agenda,
      discardReason: 'exploration abandoned',
    });
  });

  test.each([
    { reason: ' superseded by a task ', stored: 'superseded by a task' },
    { reason: ' \n ', stored: null },
    { reason: undefined, stored: null },
  ])('an unforced discard stores the reason $reason as $stored', async ({ reason, stored }) => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    await h.service.discard(ID, { expectedUpdatedAt: created.updatedAt, reason });
    const discarded = await h.service.get(ID);
    expect(discarded.discardReason).toBe(stored);
    expect(discarded.discardedAt).toBe(discarded.updatedAt);
    expect(discarded.updatedAt > created.updatedAt).toBe(true);
    expect(await h.service.list('MMR')).toEqual([]);
  });

  test('a discarded pad refuses every later write, saying it was discarded', async () => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    await h.service.discard(ID, { expectedUpdatedAt: created.updatedAt });
    const discarded = await h.service.get(ID);
    // The stale token too: the discard is the answer, not a concurrency retry.
    for (const expectedUpdatedAt of [discarded.updatedAt, created.updatedAt]) {
      const guard = { expectedUpdatedAt };
      const writes = [
        () => h.service.checkpoint(ID, { ...guard, content: 'more' }),
        () => h.service.agendaAdd(ID, { ...guard, content: 'more' }),
        () => h.service.agendaComplete(ID, { ...guard, number: 1 }),
        () => h.service.agendaSupersede(ID, { ...guard, number: 1, reason: 'no' }),
        () => h.service.updateMetadata(ID, { ...guard, title: 'Again' }),
        () => h.service.updateMetadata(ID, { ...guard, anchors: [] }),
        () => h.service.freeze(ID, { ...guard, summary: 'Keep it' }),
        () => h.service.discard(ID, guard),
      ];
      for (const write of writes) {
        await rejection(write, /was discarded/);
      }
    }
    expect(await h.service.get(ID)).toEqual(discarded);
    expect(h.creates).toHaveLength(0);
  });

  test('freeze recovers a persisted marker when artifact creation failed', async () => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    h.failNextCreate();
    await rejection(
      () =>
        h.service.freeze(ID, {
          expectedUpdatedAt: created.updatedAt,
          summary: 'Durable summary',
        }),
      /artifact failure/,
    );
    const staged = await h.service.get(ID);
    expect(staged.freezingAt).not.toBeNull();
    expect(h.creates).toHaveLength(0);
    await rejection(
      () =>
        h.service.updateMetadata(ID, {
          anchors: [],
          expectedUpdatedAt: staged.updatedAt,
        }),
      /freezing/,
    );
    await rejection(
      () =>
        h.service.updateMetadata(ID, {
          expectedUpdatedAt: staged.updatedAt,
          title: 'Still locked',
        }),
      /freezing/,
    );
    await rejection(
      () =>
        h.service.discard(ID, {
          expectedUpdatedAt: staged.updatedAt,
          force: true,
          reason: 'Cannot cancel an uncertain freeze',
        }),
      /freezing/,
    );
    expect(await h.service.get(ID)).toEqual(staged);

    await h.service.freeze(ID, {
      expectedUpdatedAt: staged.updatedAt,
      summary: 'Durable summary',
    });
    expect(h.creates).toHaveLength(1);
    expect(h.pads.has(ID)).toBe(false);
  });

  test('a refused freeze returns the pad to active, so it can be edited, frozen or discarded', async () => {
    const h = await harness();
    const refusal = validation('no artifact id is left', 'free one');
    const created = await h.service.create({
      anchors: ['MMR-1'],
      project: 'MMR',
      title: 'Shape',
    });
    const checkpointed = await h.service.checkpoint(ID, {
      content: 'Keep this finding',
      expectedUpdatedAt: created.updatedAt,
    });
    const before = await h.service.agendaAdd(ID, {
      content: 'Settle API',
      expectedUpdatedAt: checkpointed.updatedAt,
    });
    const refuse = async (expectedUpdatedAt: string): Promise<Scratchpad> => {
      h.failNextCreate(refusal);
      const caught = await h.service
        .freeze(ID, { expectedUpdatedAt, summary: 'Refused' })
        .catch((error: unknown) => error);
      expect(caught).toBe(refusal);
      return h.service.get(ID);
    };

    const released = await refuse(before.updatedAt);
    expect(released).toEqual({ ...before, updatedAt: released.updatedAt });
    expect(released.updatedAt > before.updatedAt).toBe(true);

    const edited = await h.service.checkpoint(ID, {
      content: 'Written after the refusal',
      expectedUpdatedAt: released.updatedAt,
    });
    const artifact = await h.service.freeze(ID, {
      expectedUpdatedAt: edited.updatedAt,
      summary: 'Second try',
    });
    expect(artifact.content).toContain('Keep this finding');
    expect(artifact.content).toContain('Written after the refusal');

    // The same refusal on a pad an older version left freezing.
    h.frozen.clear();
    h.pads.set(ID, { ...edited, freezingAt: edited.updatedAt });
    const freed = await refuse(edited.updatedAt);
    expect(freed.freezingAt).toBeNull();
    await h.service.discard(ID, {
      expectedUpdatedAt: freed.updatedAt,
      force: true,
      reason: 'Not worth keeping',
    });
    expect((await h.service.get(ID)).discardReason).toBe('Not worth keeping');
  });

  test.each([
    { failure: validation('refused'), locked: false },
    { failure: notFound('refused'), locked: false },
    { failure: conflict('the store is busy'), locked: true },
  ])('a create that fails with $failure.code leaves the pad locked: $locked', async (row) => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    h.failNextCreate(row.failure);
    await rejection(
      () => h.service.freeze(ID, { expectedUpdatedAt: created.updatedAt, summary: 'Durable' }),
      new RegExp(row.failure.message),
    );
    expect((await h.service.get(ID)).freezingAt !== null).toBe(row.locked);
  });

  test('a refused freeze whose unlock fails still reports the refusal and stays locked', async () => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    const replace = h.serviceStore.replace;
    h.serviceStore.replace = async (pad, expected) => {
      if (pad.freezingAt === null) {
        throw new Error('injected unlock failure');
      }
      await replace(pad, expected);
    };
    h.failNextCreate(validation('no artifact id is left'));
    await rejection(
      () => h.service.freeze(ID, { expectedUpdatedAt: created.updatedAt, summary: 'Durable' }),
      /no artifact id is left/,
    );
    expect((await h.service.get(ID)).freezingAt).not.toBeNull();
  });

  test('a refused freeze stays locked when an artifact for the pad exists', async () => {
    const h = await harness();
    const created = await h.service.create({ project: 'MMR', title: 'Shape' });
    // Another freeze of the pad lands its artifact between this one's lookup and its create.
    const landed = { ...h.artifacts };
    const service = createScratchpadService(
      h.serviceStore,
      {
        ...landed,
        async create(input) {
          await landed.create(input);
          throw validation('refused after the other freeze landed');
        },
      },
      { deliveries: {} as never, loadProjects: async () => [], loadWorkingSet: {} as never },
    );
    await rejection(
      () => service.freeze(ID, { expectedUpdatedAt: created.updatedAt, summary: 'Durable' }),
      /other freeze landed/,
    );
    const staged = await h.service.get(ID);
    expect(staged.freezingAt).not.toBeNull();

    const recovered = await h.service.freeze(ID, {
      expectedUpdatedAt: staged.updatedAt,
      summary: 'ignored on artifact recovery',
    });
    expect(recovered.summary).toBe('Durable');
    expect(h.creates).toHaveLength(1);
    expect(h.pads.has(ID)).toBe(false);
  });
});
