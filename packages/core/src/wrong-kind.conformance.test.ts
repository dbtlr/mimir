import { describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import { sqliteOnly, errorOf } from './testing/conformance';

/** One project with a phase, two tasks (one a dependency of the other), a seed, and a delivery. */
async function fixture(backend: (typeof sqliteOnly)[number]) {
  const instance = await backend.make();
  const engine = new LocalEngine(instance.store);
  await createProject(instance.store, { key: 'WRK', name: 'Wrong kind' });
  const initiative = await createInitiative(instance.store, { projectId: 'WRK', title: 'Plan' });
  const phase = await createPhase(instance.store, { parentId: initiative.id, title: 'Phase' });
  const a = await createTask(instance.store, { parentId: phase.id, title: 'A' });
  const b = await createTask(instance.store, { parentId: phase.id, title: 'B' });
  await engine.depend({ id: a.id, on: [b.id] });
  const seed = await engine.seedCreate({ kind: 'idea', project: 'WRK', title: 'Idea' });
  const delivery = await engine.deliveryCreate({ phase: phase.id, tasks: [], title: 'Try' });
  return {
    a: a.id,
    b: b.id,
    delivery: delivery.id,
    engine,
    initiative: initiative.id,
    instance,
    phase: phase.id,
    seed: seed.id,
  };
}

/** Assert `run` is refused as validation, naming `kind`. The text itself is pinned in record-refusal.test.ts. */
async function expectRefusal(run: Promise<unknown>, kind: string) {
  const error = await errorOf(run);
  expect(error.code).toBe('validation');
  expect(error.message).toContain(`is ${kind}`);
}

describe.each(sqliteOnly)('an id of the wrong kind is refused ($name)', (backend) => {
  test('a seed verb refuses a non-seed id', async () => {
    const f = await fixture(backend);
    try {
      await expectRefusal(f.engine.getSeed({ id: f.a }), 'a task or container');
    } finally {
      await f.instance.close();
    }
  });

  test("promote's parent refuses an id that is not a node", async () => {
    const f = await fixture(backend);
    try {
      await expectRefusal(f.engine.seedPromote({ id: f.seed, parent: 'WRK' }), 'a project');
      expect((await f.engine.getSeed({ id: f.seed })).lifecycle).toBe('new');
    } finally {
      await f.instance.close();
    }
  });

  test('a read of the tree refuses a record beside it, and says to read that record', async () => {
    const f = await fixture(backend);
    try {
      for (const read of [
        f.engine.getNode({ id: f.delivery }),
        f.engine.status({ id: f.delivery }),
      ]) {
        expect(await errorOf(read)).toMatchObject({
          code: 'validation',
          hint: 'read the delivery record instead: it has no place in the tree and no rollup',
          message: `${f.delivery} is a delivery, not a project or a task/phase/initiative`,
        });
      }
    } finally {
      await f.instance.close();
    }
  });

  test('a task verb refuses a project or a delivery without naming a verb some callers lack', async () => {
    const f = await fixture(backend);
    try {
      expect(await errorOf(f.engine.done({ id: 'WRK' }))).toMatchObject({
        code: 'validation',
        hint: 'name a task in it (KEY-seq)',
      });
      expect(await errorOf(f.engine.done({ id: f.delivery }))).toMatchObject({
        code: 'validation',
        hint: 'a delivery has its own start, submit, return, land, abandon, block, and park',
      });
    } finally {
      await f.instance.close();
    }
  });

  test('depend refuses an on id that is not a node', async () => {
    const f = await fixture(backend);
    try {
      await expectRefusal(f.engine.depend({ id: f.a, on: [f.seed] }), 'a seed');
    } finally {
      await f.instance.close();
    }
  });

  test('undepend refuses an on id that is not a node, and writes nothing', async () => {
    const f = await fixture(backend);
    try {
      const before = await f.engine.getNode({ facets: ['deps'], id: f.a });
      // The valid prerequisite is listed first: a wrong kind later must not remove it.
      await expectRefusal(f.engine.undepend({ id: f.a, on: [f.b, f.seed] }), 'a seed');
      const after = await f.engine.getNode({ facets: ['deps'], id: f.a });
      expect(after.deps?.dependsOn.map((ref) => ref.id)).toContain(f.b);
      expect(after.updatedAt).toEqual(before.updatedAt);
    } finally {
      await f.instance.close();
    }
  });
});
