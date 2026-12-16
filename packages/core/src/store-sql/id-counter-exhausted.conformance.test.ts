import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { StoreExport } from '../export';
import { bootPglite } from '../store-postgres/testing';
import { backends, errorOf, sqliteInstance } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { documentSource } from '../transfer-source';

beforeAll(bootPglite);

/**
 * A project whose node, artifact, or seed counter stands at the int32 maximum
 * (an import may set it) refuses the next create as validation and writes
 * nothing. Both backends run: unguarded, Postgres fails with a raw driver
 * error (22003) and SQLite stores an id its own transfer schema refuses.
 */

const INT32_MAX = 2 ** 31 - 1;

describe.each(backends)('an exhausted id counter ($name)', (backend) => {
  let target: Instance;
  let phase: string;

  // One store holds every counter at the maximum; each case's create is
  // refused, so the cases share it without disturbing one another.
  beforeAll(async () => {
    const source = await sqliteInstance();
    let document: StoreExport;
    try {
      await createProject(source.store, { key: 'EXH', name: 'Exhausted' });
      const initiative = await createInitiative(source.store, { projectId: 'EXH', title: 'Plan' });
      const created = await createPhase(source.store, { parentId: initiative.id, title: 'Phase' });
      phase = created.id;
      document = await source.store.export();
    } finally {
      await source.close();
    }
    const project = document.projects[0];
    if (project === undefined) {
      throw new Error('missing fixture');
    }
    Object.assign(project.counters, { artifact: INT32_MAX, node: INT32_MAX, seed: INT32_MAX });
    target = await backend.make();
    await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
  });

  afterAll(async () => {
    await target.close();
  });

  test('a node create is refused as validation and writes no node', async () => {
    const before = (await target.store.export()).nodes.length;
    const error = await errorOf(createTask(target.store, { parentId: phase, title: 'Overflow' }));
    expect(error.code).toBe('validation');
    expect(error.message).toContain('every node id it can hold');
    expect((await target.store.export()).nodes.length).toBe(before);
  });

  test('an artifact create is refused as validation and writes no artifact', async () => {
    const error = await errorOf(
      target.store.artifacts.create({
        content: 'Overflow',
        key: 'EXH',
        links: [],
        tags: [],
        title: 'Overflow',
      }),
    );
    expect(error.code).toBe('validation');
    expect(error.message).toContain('every artifact id it can hold');
    expect((await target.store.export()).artifacts).toEqual([]);
  });

  test('a seed create is refused as validation and writes no seed', async () => {
    const engine = new LocalEngine(target.store);
    const error = await errorOf(
      engine.seedCreate({ kind: 'idea', project: 'EXH', title: 'Overflow' }),
    );
    expect(error.code).toBe('validation');
    expect(error.message).toContain('every seed id it can hold');
    expect((await target.store.export()).seeds).toEqual([]);
  });
});
