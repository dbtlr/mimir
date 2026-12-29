import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { EngineInput, OutlineView } from '@mimir/contract';

import { LocalEngine } from './engine';
import type { Store, StoreWriter } from './store';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf, sharedSeededStore, sqliteOnly } from './testing/conformance';
import type { Instance } from './testing/conformance';

/**
 * `createOutline` files phases, tasks, and their dependencies in one transaction
 * (MMR-1144). What a transaction decides runs on both backends: an outline filed
 * whole, one that fails late, and a preview rolled back. The rules JavaScript
 * decides run on SQLite.
 */

beforeAll(bootPglite);

type Outline = EngineInput<'createOutline'>;

/** An initiative (`OUT-1`) holding one phase and one ranked task, and an archived project. */
async function seed(store: Store): Promise<void> {
  const engine = new LocalEngine(store);
  await engine.create({ key: 'OUT', name: 'Outline', type: 'project' });
  await engine.create({ parent: 'OUT', title: 'Plan', type: 'initiative' });
  await engine.create({ parent: 'OUT-1', title: 'Earlier phase', type: 'phase' });
  await engine.create({ parent: 'OUT-2', title: 'Existing work', type: 'task' });
  await engine.create({ key: 'ARC', name: 'Archived', type: 'project' });
  await engine.create({ parent: 'ARC', title: 'Old plan', type: 'initiative' });
  await engine.archive({ id: 'ARC' });
}

/** Two phases and three tasks; `test` comes before the tasks it waits for. */
const PLAN: Outline = {
  entries: [
    {
      description: 'Phase body',
      name: 'build',
      openEnded: true,
      summary: 'The build',
      tags: ['core '],
      target: '2027-01-31',
      title: 'Build',
      type: 'phase',
    },
    { dependsOn: ['schema', 'OUT-3'], name: 'test', parent: 'build', title: 'Test', type: 'task' },
    {
      description: 'Task body',
      externalRef: 'EXT-1',
      groomed: true,
      handles: { branch: 'feat/schema' },
      name: 'schema',
      parent: 'build',
      priority: 'p1',
      size: 'small',
      summary: 'The schema',
      tags: ['db', ' db'],
      title: 'Schema',
      type: 'task',
      upstream: 'OUT-s1',
    },
    { dependsOn: ['build'], name: 'ship', title: 'Ship', type: 'phase' },
    { name: 'loose', title: 'Loose', type: 'task' },
  ],
  parent: 'OUT-1',
};

/** The same records, filed by one call each. */
async function fileOneAtATime(store: Store): Promise<void> {
  const engine = new LocalEngine(store);
  for (const entry of PLAN.entries) {
    const { dependsOn: _, name: __, parent, ...fields } = entry;
    await engine.create({ ...fields, parent: parent === 'build' ? 'OUT-4' : 'OUT-1' } as never);
  }
  await engine.depend({ id: 'OUT-5', on: ['OUT-6', 'OUT-3'] });
  await engine.depend({ id: 'OUT-7', on: ['OUT-4'] });
}

/** Everything a store holds, without the instants two runs cannot share. */
async function facts(store: Store): Promise<unknown> {
  const { exported_at: _, ...document } = await store.export();
  return JSON.parse(
    JSON.stringify(document, (key, value: unknown) =>
      key === 'at' || key.endsWith('_at') ? value !== null : value,
    ),
  );
}

/** The store, with a fault on the last history row an outline writes. */
function failingLate(store: Store): Store {
  let rows = 0;
  const faulty = (w: StoreWriter): StoreWriter => ({
    ...w,
    appendTransition: async (row) => {
      rows += 1;
      if (rows === 3) {
        throw new Error('the disk is full');
      }
      await w.appendTransition(row);
    },
  });
  return { ...store, transact: (fn) => store.transact((w) => fn(faulty(w))) };
}

describe.each(backends)('an outline ($name)', (backend) => {
  /** What a store holds after one call for each record of the plan. */
  let filedSeparately: unknown;
  // Built first and closed, so that the tests reuse its database instead of opening a second.
  beforeAll(async () => {
    const separate = await backend.make();
    try {
      await seed(separate.store);
      await fileOneAtATime(separate.store);
      filedSeparately = await facts(separate.store);
    } finally {
      await separate.close();
    }
  });

  let target: Instance;
  beforeEach(async () => {
    target = await backend.make();
    await seed(target.store);
  });
  afterEach(() => target.close());

  test('files what separate creates and depends file, in the order given', async () => {
    const filed = await new LocalEngine(target.store).createOutline(PLAN);
    expect(filed).toEqual({
      entries: [
        { dependsOn: [], id: 'OUT-4', name: 'build', parent: null, title: 'Build', type: 'phase' },
        {
          dependsOn: [
            { id: 'OUT-6', name: 'schema', title: 'Schema' },
            { id: 'OUT-3', name: null, title: 'Existing work' },
          ],
          id: 'OUT-5',
          name: 'test',
          parent: 'build',
          title: 'Test',
          type: 'task',
        },
        {
          dependsOn: [],
          id: 'OUT-6',
          name: 'schema',
          parent: 'build',
          title: 'Schema',
          type: 'task',
        },
        {
          dependsOn: [{ id: 'OUT-4', name: 'build', title: 'Build' }],
          id: 'OUT-7',
          name: 'ship',
          parent: null,
          title: 'Ship',
          type: 'phase',
        },
        { dependsOn: [], id: 'OUT-8', name: 'loose', parent: null, title: 'Loose', type: 'task' },
      ],
      ids: [
        { id: 'OUT-4', name: 'build' },
        { id: 'OUT-5', name: 'test' },
        { id: 'OUT-6', name: 'schema' },
        { id: 'OUT-7', name: 'ship' },
        { id: 'OUT-8', name: 'loose' },
      ],
      parent: { id: 'OUT-1', title: 'Plan', type: 'initiative' },
      preview: false,
    });
    const ranked = await target.store.transact((w) => w.listRankedTasks('OUT'));
    expect(ranked.map((task) => task.id)).toEqual(['OUT-3', 'OUT-5', 'OUT-6', 'OUT-8']);

    expect(await facts(target.store)).toEqual(filedSeparately);
  });

  test('that fails on its last write leaves nothing behind', async () => {
    const before = await facts(target.store);
    const filing = new LocalEngine(failingLate(target.store)).createOutline(PLAN);
    expect(await filing.catch((error: unknown) => error)).toEqual(new Error('the disk is full'));
    expect(await facts(target.store)).toEqual(before);
  });

  test('previews what filing then creates, and changes nothing', async () => {
    const engine = new LocalEngine(target.store);
    const before = await facts(target.store);
    const preview = await engine.createOutline({ ...PLAN, preview: true });
    expect(await facts(target.store)).toEqual(before);
    expect(preview.entries.map((entry) => entry.id)).toEqual(PLAN.entries.map(() => null));

    const filed = await engine.createOutline(PLAN);
    expect(preview).toEqual(asPreview(filed));
  });

  test('with several problems lists them all and writes nothing', async () => {
    const before = await facts(target.store);
    const refused = await errorOf(
      new LocalEngine(target.store).createOutline({
        entries: [
          { name: 'phase', summary: 'x'.repeat(257), title: ' ', type: 'phase' },
          { dependsOn: ['b', 'OUT-3'], name: 'a', parent: 'phase', title: 'A', type: 'task' },
          {
            dependsOn: ['a'],
            name: 'b',
            parent: 'phase',
            priority: 'p9',
            title: 'B',
            type: 'task',
          },
          { dependsOn: ['OUT-1'], name: 'c', title: 'C', type: 'task' },
        ],
        parent: 'OUT-1',
      }),
    );
    expect(refused).toMatchObject({
      code: 'validation',
      hint: 'fix every problem and send the outline again; nothing was written',
      message: [
        'the outline has 5 problems:',
        'phase: title cannot be blank',
        'phase: summary must be 256 characters or fewer (got 257)',
        'b: invalid priority: p9; priorities: p0, p1, p2, p3',
        'b: dependency would create a cycle (b → a)',
        "c: c and OUT-1 are in the same lineage — a dependency can't cross the parent/child line (it would deadlock)",
      ].join('\n'),
    });
    expect(await facts(target.store)).toEqual(before);
  });
});

const task = (name: string, fields: object = {}) => ({ name, title: 'T', type: 'task', ...fields });
const phase = (name: string, fields: object = {}) => ({ ...task(name, fields), type: 'phase' });

/** A filed answer as its preview would read: no id for a record the outline adds. */
function asPreview(filed: OutlineView): OutlineView {
  const preview = structuredClone(filed);
  preview.preview = true;
  preview.ids = [];
  for (const entry of preview.entries) {
    entry.id = null;
    for (const on of entry.dependsOn) {
      on.id = on.name === null ? on.id : null;
    }
  }
  return preview;
}

describe.each(sqliteOnly)('the rules of an outline ($name)', (backend) => {
  const shared = sharedSeededStore(backend, seed);

  /** What refuses these entries under `parent`: the code, and one line for each problem. */
  const problemsOf = async (entries: object[], parent = 'OUT-1') => {
    const engine = new LocalEngine(shared.store);
    const outline = { entries, parent } as Outline;
    const refused = await errorOf(engine.createOutline(outline));
    // A preview is refused as the filing is.
    expect(await errorOf(engine.createOutline({ ...outline, preview: true }))).toEqual(refused);
    return { code: refused.code, problems: refused.message.split('\n').slice(1) };
  };
  test('a name that is malformed or taken', async () => {
    expect(await problemsOf([task('a'), task('OUT-9'), task(''), task('a')])).toEqual({
      code: 'validation',
      problems: [
        'entry 2 ("OUT-9"): a name starts with a lowercase letter and holds up to 64 letters, digits, hyphens, and underscores',
        'entry 3 (""): a name starts with a lowercase letter and holds up to 64 letters, digits, hyphens, and underscores',
        'entry 4 ("a"): entry 1 already has this name',
      ],
    });
  });

  test('a parent that is unknown, a record, or the wrong type', async () => {
    const entries = [
      phase('top'),
      phase('nested', { parent: 'top' }),
      task('a', { parent: 'nope' }),
      task('b', { parent: 'OUT-2' }),
      task('c', { parent: 'a' }),
    ];
    expect(await problemsOf(entries)).toEqual({
      code: 'validation',
      problems: [
        "nested: a phase's parent must be an initiative, not a phase",
        'a: no entry is named nope',
        "b: parent names a phase in this outline, not a record: OUT-2; leave it out to file under the outline's own parent",
        "c: a task's parent must be a phase or initiative, not a task",
      ],
    });
  });

  test('every bad field value, each by the rule create has', async () => {
    const entry = task('a', {
      description: `${'> '.repeat(400)}deep`,
      handles: { branch: 'x · y' },
      priority: 'urgent',
      size: 'huge',
      summary: 'x'.repeat(257),
      tags: ['a,b', ' '],
      title: ' ',
      upstream: 'OUT-3',
    });
    const { code, problems } = await problemsOf([entry]);
    expect(code).toBe('validation');
    expect(problems).toHaveLength(9);
    const engine = new LocalEngine(shared.store);
    for (const field of ['title', 'description', 'summary', 'upstream', 'handles'] as const) {
      const { name: _, ...input } = task('a', {
        [field]: Reflect.get(entry, field),
        parent: 'OUT-1',
      });
      const { hint, message } = await errorOf(engine.create(input as never));
      expect(problems).toContain(`a: ${message}${hint === undefined ? '' : `; ${hint}`}`);
    }
  });

  test('a dependency that is unknown, missing, archived, of another kind, or on itself', async () => {
    const dependsOn = ['nope', 'OUT-99', 'OUT-03', 'OUT', 'ARC-1', 'a'];
    expect(await problemsOf([task('a', { dependsOn })])).toEqual({
      code: 'validation',
      problems: [
        'a: no entry is named nope',
        "a: OUT-99 doesn't exist",
        'a: OUT-03 is not a canonical id; use OUT-3',
        'a: OUT is a project, not a task or container; name a task, phase, or initiative (KEY-seq)',
        'a: project ARC is archived — no changes are allowed; the operator, a paired device, or a manage grant can restore it with unarchive',
        'a: a task cannot depend on itself',
      ],
    });
  });

  test('an id that filing would hand out is a missing record', async () => {
    expect(await problemsOf([task('a'), task('b', { dependsOn: ['OUT-4'] })])).toEqual({
      code: 'not_found',
      problems: ["b: OUT-4 doesn't exist"],
    });
  });

  test('a phase listed after its task is filed just before it', async () => {
    const instance = await backend.make();
    try {
      await seed(instance.store);
      const { ids } = await new LocalEngine(instance.store).createOutline({
        entries: [
          { name: 'first', title: 'First', type: 'task' },
          { name: 'inside', parent: 'late', title: 'Inside', type: 'task' },
          { name: 'late', title: 'Late', type: 'phase' },
        ],
        parent: 'OUT-1',
      });
      expect(ids).toEqual([
        { id: 'OUT-4', name: 'first' },
        { id: 'OUT-6', name: 'inside' },
        { id: 'OUT-5', name: 'late' },
      ]);
    } finally {
      await instance.close();
    }
  });

  test('a loop through an existing container names the entry, not an id it never got', async () => {
    const instance = await backend.make();
    try {
      await seed(instance.store);
      const engine = new LocalEngine(instance.store);
      await engine.create({ parent: 'OUT-1', title: 'Later phase', type: 'phase' });
      await engine.create({ parent: 'OUT-4', title: 'Later work', type: 'task' });
      await engine.depend({ id: 'OUT-5', on: ['OUT-2'] });
      const refused = await errorOf(
        engine.createOutline({
          entries: [{ dependsOn: ['OUT-4'], name: 'a', title: 'A', type: 'task' }],
          parent: 'OUT-2',
        }),
      );
      expect(refused.message).toBe(
        'the outline has 1 problem:\na: dependency would make a loop: a waits on OUT-4, which holds OUT-5, which waits on OUT-2, which holds a; remove the dependency of OUT-5 on OUT-2 first',
      );
    } finally {
      await instance.close();
    }
  });

  test('a loop that the first task of an empty phase closes', async () => {
    const instance = await backend.make();
    try {
      await seed(instance.store);
      const engine = new LocalEngine(instance.store);
      await engine.create({ parent: 'OUT-1', title: 'Empty phase', type: 'phase' });
      await engine.depend({ id: 'OUT-4', on: ['OUT-2'] });
      await engine.depend({ id: 'OUT-3', on: ['OUT-4'] });
      const before = await instance.store.export();
      const refused = await errorOf(
        engine.createOutline({
          entries: [{ name: 'a', title: 'A', type: 'task' }],
          parent: 'OUT-4',
        }),
      );
      expect(refused.message).toBe(
        "the outline has 1 problem:\nthe outline's parent: a task under OUT-4 would make a loop: it waits on OUT-2 through OUT-4, which holds OUT-3, which waits on OUT-4, which holds it; remove the dependency of OUT-4 on OUT-2 first",
      );
      expect((await instance.store.export()).nodes).toEqual(before.nodes);
    } finally {
      await instance.close();
    }
  });

  test("the outline's own parent, together with what does not depend on it", async () => {
    const entries = [
      task('a', { dependsOn: ['b'], size: 'huge' }),
      task('b', { dependsOn: ['a'] }),
    ];
    for (const [parent, problem] of [
      ['OUT-99', "OUT-99 doesn't exist"],
      ['OUT-3', 'OUT-3 is a task, not a phase or initiative'],
      ['OUT', 'OUT is a project, not a phase or initiative; name a phase or initiative (KEY-seq)'],
      [
        'ARC-1',
        'project ARC is archived — no changes are allowed; the operator, a paired device, or a manage grant can restore it with unarchive',
      ],
    ] as const) {
      expect((await problemsOf(entries, parent)).problems).toEqual([
        `the outline's parent: ${problem}`,
        'a: invalid size: huge; sizes: small, medium, large',
        'b: dependency would create a cycle (b → a)',
      ]);
    }
  });

  test('text with a NUL, and more entries than the limit', async () => {
    const engine = new LocalEngine(shared.store);
    const file = (entries: object[]) =>
      errorOf(engine.createOutline({ entries, parent: 'OUT-1' } as Outline));
    expect((await file([task('a', { title: 'bad\u0000text' })])).message).toBe(
      'entries[0].title contains a NUL character (U+0000)',
    );
    const many = Array.from({ length: 101 }, (_, index) => task(`t${String(index)}`));
    expect((await file(many)).message).toContain('expected array to have <=100 items');
    expect(
      await engine.createOutline({
        entries: many.slice(1),
        parent: 'OUT-1',
        preview: true,
      } as Outline),
    ).toMatchObject({ preview: true });
  });
});
