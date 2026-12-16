import { beforeAll, describe, expect, test } from 'bun:test';

import { MARKDOWN_DEFINITION_LIMIT, MARKDOWN_NESTING_LIMIT } from '@mimir/helpers';

import { LocalEngine } from './engine';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf } from './testing/conformance';

/**
 * The Markdown budget on every description write (MMR-993): the Engine
 * refuses a description nested too deep or holding too many definitions
 * (MMR-s215) before it writes anything, so a refused create leaves no record
 * and a refused edit leaves the stored text as it was. A long ordinary
 * description still saves.
 */
beforeAll(bootPglite);

const NESTED = `Steps:\n\n${'> '.repeat(MARKDOWN_NESTING_LIMIT + 1)}deep`;
const NESTING_REFUSAL = `description nests quotes, lists, or footnotes more than ${MARKDOWN_NESTING_LIMIT} levels deep on line 3`;
const DEFINITIONS = '[a]: https://example.com\n'.repeat(MARKDOWN_DEFINITION_LIMIT + 1);
const DEFINITIONS_REFUSAL = `description holds 1,001 link and footnote definitions, more than 1,000`;
const LONG =
  '## Part\n\nA paragraph with a [link][docs] and `code`.\n\n- one\n  - two\n\n[docs]: https://example.com\n\n'.repeat(
    450,
  );

async function fixture(backend: (typeof backends)[number]) {
  const instance = await backend.make();
  const engine = new LocalEngine(instance.store);
  await engine.create({
    description: 'Project notes.',
    key: 'MDB',
    name: 'Budget',
    type: 'project',
  });
  const initiative = await engine.create({ parent: 'MDB', title: 'Plan', type: 'initiative' });
  const phase = await engine.create({ parent: initiative.id, title: 'Phase', type: 'phase' });
  const task = await engine.create({
    description: 'Old description.',
    parent: phase.id,
    title: 'Task',
    type: 'task',
  });
  const seed = await engine.seedCreate({
    description: 'Old seed description.',
    kind: 'bug',
    project: 'MDB',
    title: 'A seed',
  });
  const nodes = async () => (await engine.list({ project: 'MDB' })).items.map((item) => item.id);
  return { engine, instance, nodes, phase: phase.id, seed: seed.id, task: task.id };
}

describe.each(backends)('the Markdown budget on description writes ($name)', (backend) => {
  test('a long ordinary description saves on create and edit', async () => {
    const f = await fixture(backend);
    try {
      expect(LONG.length).toBeGreaterThan(40_000);
      const created = await f.engine.create({
        description: LONG,
        parent: f.phase,
        title: 'Long',
        type: 'task',
      });
      expect((await f.engine.getNode({ id: created.id })).description).toBe(LONG.trimEnd());
      await f.engine.seedUpdate({ description: LONG, id: f.seed });
      expect((await f.engine.getSeed({ content: true, id: f.seed })).description).toBe(
        LONG.trimEnd(),
      );
    } finally {
      await f.instance.close();
    }
  });

  test('refuses an over-budget create of every node type, and writes nothing', async () => {
    const f = await fixture(backend);
    try {
      const before = await f.nodes();
      const projects = (await f.engine.projects({})).length;
      for (const create of [
        () => f.engine.create({ description: NESTED, parent: f.phase, title: 'T', type: 'task' }),
        () =>
          f.engine.create({ description: NESTED, parent: 'MDB', title: 'I', type: 'initiative' }),
        () => f.engine.create({ description: NESTED, parent: f.phase, title: 'P', type: 'phase' }),
        () => f.engine.create({ description: NESTED, key: 'MDC', name: 'New', type: 'project' }),
      ]) {
        const error = await errorOf(create());
        expect(error.code).toBe('validation');
        expect(error.message).toBe(NESTING_REFUSAL);
      }
      expect(await f.nodes()).toEqual(before);
      expect((await f.engine.projects({})).length).toBe(projects);
      // No sequence number was spent on the refused tasks.
      const next = await f.engine.create({ parent: f.phase, title: 'Next', type: 'task' });
      expect(next.id).toBe('MDB-4');
    } finally {
      await f.instance.close();
    }
  });

  test('refuses an over-budget edit and keeps the stored text and stamp', async () => {
    const f = await fixture(backend);
    try {
      const node = await f.engine.getNode({ id: f.task });
      const error = await errorOf(
        f.engine.update({ description: DEFINITIONS, id: f.task, title: 'Renamed' }),
      );
      expect(error.code).toBe('validation');
      expect(error.message).toBe(DEFINITIONS_REFUSAL);
      expect(error.hint).toBeDefined();
      const after = await f.engine.getNode({ id: f.task });
      expect([after.title, after.description, after.updatedAt]).toEqual([
        node.title,
        node.description,
        node.updatedAt,
      ]);

      const project = await f.engine.getNode({ id: 'MDB' });
      await errorOf(f.engine.updateProject({ description: NESTED, id: 'MDB', name: 'Renamed' }));
      const projectAfter = await f.engine.getNode({ id: 'MDB' });
      expect([projectAfter.description, projectAfter.updatedAt]).toEqual([
        project.description,
        project.updatedAt,
      ]);
    } finally {
      await f.instance.close();
    }
  });

  test('checks the description as it will read after trimming outer whitespace', async () => {
    const f = await fixture(backend);
    try {
      const draft = `    ${'> '.repeat(MARKDOWN_NESTING_LIMIT + 1)}deep`;
      const error = await errorOf(f.engine.update({ description: draft, id: f.task }));
      expect(error.code).toBe('validation');
      expect((await f.engine.getNode({ id: f.task })).description).toBe('Old description.');
    } finally {
      await f.instance.close();
    }
  });

  test('refuses an over-budget seed filing, edit, and promotion, and writes nothing', async () => {
    const f = await fixture(backend);
    try {
      const seeds = (await f.engine.seeds({ project: 'MDB' })).length;
      for (const filing of [
        f.engine.seedCreate({ description: NESTED, kind: 'idea', project: 'MDB', title: 'S' }),
        // The capture blob's body is the description too.
        f.engine.seedCreate({ kind: 'idea', project: 'MDB', title: `S\n${NESTED}` }),
      ]) {
        expect((await errorOf(filing)).message).toBe(NESTING_REFUSAL);
      }
      expect((await f.engine.seeds({ project: 'MDB' })).length).toBe(seeds);

      const before = await f.engine.getSeed({ content: true, id: f.seed });
      const edit = await errorOf(
        f.engine.seedUpdate({
          description: DEFINITIONS,
          expected: { description: before.description },
          id: f.seed,
          title: 'Renamed',
        }),
      );
      expect(edit.message).toBe(DEFINITIONS_REFUSAL);
      expect(await f.engine.getSeed({ content: true, id: f.seed })).toEqual(before);

      const nodes = await f.nodes();
      const promote = await errorOf(
        f.engine.seedPromote({ description: NESTED, id: f.seed, parent: f.phase }),
      );
      expect(promote.message).toBe(NESTING_REFUSAL);
      expect(await f.nodes()).toEqual(nodes);
      expect(await f.engine.getSeed({ content: true, id: f.seed })).toEqual(before);
    } finally {
      await f.instance.close();
    }
  });

  test('refuses nesting behind a fence marker the parser reads as text or HTML (MMR-1029, MMR-1034)', async () => {
    const f = await fixture(backend);
    try {
      const deep = `${'> '.repeat(MARKDOWN_NESTING_LIMIT + 1)}Body.`;
      const refusals = [
        // A later-numbered line continues the paragraph instead of opening a list and a fence.
        [`Intro paragraph.\n2. \`\`\`\n   ${deep}`, 3],
        [`[docs]: https://example.com\n2. \`\`\`\n   ${deep}`, 3],
        // A fence marker inside an HTML comment or block is part of the HTML.
        [`<!--\n\`\`\`\n-->\n${deep}`, 4],
        [`<div>\n\`\`\`\n\n${deep}`, 4],
        // A lazy continuation line keeps the list item open around the nesting after it.
        [`- para\nlazy\n  ${'> '.repeat(MARKDOWN_NESTING_LIMIT)}Body.`, 3],
      ] as const;
      for (const [description, line] of refusals) {
        const error = await errorOf(f.engine.update({ description, id: f.task }));
        expect(error.code).toBe('validation');
        expect(error.message).toBe(
          `description nests quotes, lists, or footnotes more than ${MARKDOWN_NESTING_LIMIT} levels deep on line ${line}`,
        );
      }
      expect((await f.engine.getNode({ id: f.task })).description).toBe('Old description.');
    } finally {
      await f.instance.close();
    }
  });

  test('a description stored over the budget before it was checked still reads and lists', async () => {
    const f = await fixture(backend);
    try {
      const hostile = `${'- '.repeat(2000)}x`;
      // An earlier build stored descriptions unchecked; write one beneath the Engine.
      const ref = /^MDB-s(\d+)$/u.exec(f.seed);
      await f.instance.store.seeds.patch('MDB', Number(ref?.[1]), { description: hostile });
      // The lede shows the stored source as text rather than parsing it.
      const listed = await f.engine.seeds({ project: 'MDB' });
      expect(listed.find((seed) => seed.id === f.seed)?.lede).toStartWith('- - - -');
      expect((await f.engine.getSeed({ content: true, id: f.seed })).description).toBe(hostile);
    } finally {
      await f.instance.close();
    }
  });
});
