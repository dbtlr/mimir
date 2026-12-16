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

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** An id of each kind a seed verb cannot act on, with the kind its message names. */
const notSeeds = (f: Fixture): [string, string][] => [
  [f.a, 'a task or container'],
  [f.phase, 'a task or container'],
  ['WRK', 'a project'],
  ['WRK-a1', 'an artifact'],
  [f.delivery, 'a delivery'],
  ['WRK-q1', 'a decision'],
  ['WRK-b1', 'a brief'],
];

/** An id of each kind a node verb (or promote's parent) cannot act on. */
const notNodes = (f: Fixture): [string, string][] => [
  ['WRK', 'a project'],
  ['WRK-a1', 'an artifact'],
  [f.seed, 'a seed'],
  [f.delivery, 'a delivery'],
  ['WRK-q1', 'a decision'],
  ['WRK-b1', 'a brief'],
];

/** Assert `run` refuses as validation, naming `kind` and carrying a hint. */
async function expectRefusal(run: Promise<unknown>, kind: string) {
  const error = await errorOf(run);
  expect(error.code).toBe('validation');
  expect(error.message).toContain(`is ${kind}`);
  expect(error.hint).toBeTruthy();
}

describe.each(sqliteOnly)('an id of the wrong kind is refused ($name)', (backend) => {
  test('every seed verb refuses a non-seed id', async () => {
    const f = await fixture(backend);
    try {
      const verbs: ((id: string) => Promise<unknown>)[] = [
        (id) => f.engine.getSeed({ id }),
        (id) => f.engine.seedPromote({ id, parent: f.phase }),
        (id) => f.engine.seedResolve({ id, reason: 'x' }),
        (id) => f.engine.seedReject({ id, reason: 'x' }),
        (id) => f.engine.seedPark({ id }),
        (id) => f.engine.seedUnpark({ id }),
        (id) => f.engine.seedUpdate({ id, title: 'x' }),
      ];
      for (const run of verbs) {
        for (const [id, kind] of notSeeds(f)) {
          await expectRefusal(run(id), kind);
        }
      }
      // A string that parses as no id stays a lookup miss.
      expect((await errorOf(f.engine.getSeed({ id: 'nonsense' }))).code).toBe('not_found');
    } finally {
      await f.instance.close();
    }
  });

  test("promote's parent refuses an id that is not a node", async () => {
    const f = await fixture(backend);
    try {
      for (const [parent, kind] of notNodes(f)) {
        await expectRefusal(f.engine.seedPromote({ id: f.seed, parent }), kind);
      }
      expect((await f.engine.getSeed({ id: f.seed })).lifecycle).toBe('new');
    } finally {
      await f.instance.close();
    }
  });

  test('depend and undepend refuse an on id that is not a node, and write nothing', async () => {
    const f = await fixture(backend);
    try {
      for (const [on, kind] of notNodes(f)) {
        await expectRefusal(f.engine.depend({ id: f.a, on: [on] }), kind);
        // The valid prerequisite is listed first: a wrong kind later must not remove it.
        await expectRefusal(f.engine.undepend({ id: f.a, on: [f.b, on] }), kind);
      }
      expect(
        (await f.engine.getNode({ facets: ['deps'], id: f.a })).deps?.dependsOn.map(
          (ref) => ref.id,
        ),
      ).toContain(f.b);
    } finally {
      await f.instance.close();
    }
  });
});
