import { beforeAll, describe, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf, refusalOf, withoutStamp } from './testing/conformance';
import { documentSource } from './transfer-source';

/**
 * A tag is stored without outer whitespace, and a tag that is empty once
 * trimmed is refused (MMR-995, MMR-s226): the `in` filter trims each value it
 * splits, so a padded tag matched `eq` but never `in`. Every write that sets
 * tags trims them, keeps their inner spaces, and stores two spellings that
 * trim to one tag as that one tag, on both backends.
 */
beforeAll(bootPglite);

async function fixture(backend: (typeof backends)[number]) {
  const instance = await backend.make();
  const engine = new LocalEngine(instance.store);
  await engine.create({ key: 'TAG', name: 'Tags', type: 'project' });
  const initiative = await engine.create({ parent: 'TAG', title: 'Plan', type: 'initiative' });
  const phase = await engine.create({ parent: initiative.id, title: 'Phase', type: 'phase' });
  const task = await engine.create({ parent: phase.id, title: 'Task', type: 'task' });
  const seed = await engine.seedCreate({ kind: 'idea', project: 'TAG', title: 'Idea' });
  const pad = await engine.scratchCreate({ project: 'TAG', title: 'Pad' });
  return { engine, instance, pad, phase: phase.id, seed: seed.id, task: task.id };
}

/** A node's or project's stored tags, sorted. */
async function tagsOf(engine: LocalEngine, id: string): Promise<string[]> {
  return ((await engine.getNode({ id })).tags ?? []).map((row) => row.tag).toSorted();
}

/** Each record's stored tags, read back through the target's export. */
function storedTagsOf(document: StoreExport): Record<string, string[]> {
  const tags: Record<string, string[]> = {};
  for (const row of document.tags) {
    tags[row.entity_id] = [...(tags[row.entity_id] ?? []), row.tag].toSorted();
  }
  for (const artifact of document.artifacts) {
    tags[`${artifact.key}-a${String(artifact.seq)}`] = [...artifact.tags].toSorted();
  }
  return tags;
}

describe.each(backends)('tag normalization ($name)', (backend) => {
  test('every write that sets tags trims them and keeps inner spaces', async () => {
    const f = await fixture(backend);
    try {
      const padded = ['  alpha ', 'two words', '\tbeta\n', 'beta'];
      const stored = ['alpha', 'two words', 'beta'];
      const tagged = await f.engine.tag({ ids: [f.task, 'TAG'], tags: padded });
      expect(tagged.tags).toEqual(stored);
      expect(await tagsOf(f.engine, f.task)).toEqual(stored.toSorted());
      expect(await tagsOf(f.engine, 'TAG')).toEqual(stored.toSorted());

      const project = await f.engine.create({
        key: 'TGB',
        name: 'B',
        tags: padded,
        type: 'project',
      });
      const initiative = await f.engine.create({
        parent: 'TAG',
        tags: padded,
        title: 'Init',
        type: 'initiative',
      });
      const task = await f.engine.create({
        parent: f.phase,
        tags: padded,
        title: 'Child',
        type: 'task',
      });
      for (const created of [project, initiative, task]) {
        expect(await tagsOf(f.engine, created.id)).toEqual(stored.toSorted());
      }

      const attached = await f.engine.attach({
        content: 'body',
        project: 'TAG',
        tags: padded,
        title: 'Note',
      });
      expect(attached.tags.toSorted()).toEqual(stored.toSorted());

      const promoted = await f.engine.seedPromote({ id: f.seed, parent: f.phase, tags: padded });
      expect(await tagsOf(f.engine, promoted.spawnedId)).toEqual(stored.toSorted());

      const frozen = await f.engine.scratchFreeze({
        expectedUpdatedAt: f.pad.updatedAt,
        id: f.pad.id,
        summary: 'done',
        tags: padded,
      });
      // A freeze adds its own `scratchpad` tag beside the caller's.
      expect(frozen.tags.toSorted()).toEqual([...stored, 'scratchpad'].toSorted());
    } finally {
      await f.instance.close();
    }
  });

  test('every write that sets tags refuses an empty or whitespace-only tag and writes nothing', async () => {
    const f = await fixture(backend);
    try {
      for (const blank of ['', '   ', '\t\n']) {
        // Thunks, so each write runs alone and a failed assertion leaves none running.
        const refusals = [
          () => f.engine.tag({ ids: [f.task], tags: ['ok', blank] }),
          () => f.engine.create({ key: 'TGB', name: 'B', tags: [blank], type: 'project' }),
          () =>
            f.engine.create({ parent: 'TAG', tags: [blank], title: 'Init', type: 'initiative' }),
          () => f.engine.create({ parent: f.phase, tags: [blank], title: 'Child', type: 'task' }),
          () => f.engine.attach({ content: 'body', project: 'TAG', tags: [blank], title: 'Note' }),
          () => f.engine.seedPromote({ id: f.seed, parent: f.phase, tags: [blank] }),
          () =>
            f.engine.scratchFreeze({
              expectedUpdatedAt: f.pad.updatedAt,
              id: f.pad.id,
              summary: 'done',
              tags: [blank],
            }),
        ];
        for (const refusal of refusals) {
          const error = await errorOf(refusal());
          expect(error.code).toBe('validation');
          expect(error.message).toContain(`a tag can't be empty or only whitespace`);
          expect(error.message).toContain(JSON.stringify(blank));
        }
      }
      expect(await tagsOf(f.engine, f.task)).toEqual([]);
      expect((await f.engine.projects({})).map((row) => row.id)).toEqual(['TAG']);
      expect((await f.engine.list({ project: 'TAG' })).items.map((row) => row.title)).toEqual([
        'Task',
      ]);
      expect((await f.engine.getNode({ facets: ['children'], id: 'TAG' })).children).toHaveLength(
        1,
      );
      expect((await f.engine.artifacts({ project: 'TAG' })).items).toEqual([]);
      expect((await f.engine.getSeed({ id: f.seed })).lifecycle).toBe('new');
      expect((await f.engine.scratchGet({ id: f.pad.id })).id).toBe(f.pad.id);
    } finally {
      await f.instance.close();
    }
  });

  test('a padded or multiword tag is found by eq and by in', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.tag({ ids: [f.task], tags: [' sp ', ' two words '] });
      const found = async (op: 'eq' | 'in', value: string) =>
        (await f.engine.list({ filters: [{ field: 'tag', op, value }], project: 'TAG' })).items.map(
          (row) => row.id,
        );
      expect(await found('eq', 'sp')).toEqual([f.task]);
      expect(await found('in', 'sp')).toEqual([f.task]);
      expect(await found('in', ' other , sp ')).toEqual([f.task]);
      expect(await found('eq', 'two words')).toEqual([f.task]);
      expect(await found('in', 'two words,other')).toEqual([f.task]);
      expect(await found('eq', 'two')).toEqual([]);
      expect(await found('in', 'two')).toEqual([]);
    } finally {
      await f.instance.close();
    }
  });

  test('a padded tag an earlier release stored stays as it was and is removed by its spelling', async () => {
    const f = await fixture(backend);
    try {
      // Written past the Engine, as a release before MMR-995 stored it.
      await f.instance.store.transact(async (w) => {
        await w.insertTag({ entity_id: f.task, entity_type: 'node', tag: ' legacy ' });
      });
      await f.engine.tag({ ids: [f.task], tags: ['legacy'] });
      expect(await tagsOf(f.engine, f.task)).toEqual([' legacy ', 'legacy']);
      const eq = await f.engine.list({
        filters: [{ field: 'tag', op: 'eq', value: ' legacy ' }],
        project: 'TAG',
      });
      expect(eq.items.map((row) => row.id)).toEqual([f.task]);
      expect((await f.engine.untag({ ids: [f.task], tags: [' legacy '] })).removed).toBe(1);
      expect(await tagsOf(f.engine, f.task)).toEqual(['legacy']);
    } finally {
      await f.instance.close();
    }
  });

  /**
   * A transfer document whose project, node, and artifact tags hold padded
   * spellings, two of which trim to a tag the record already holds.
   */
  async function paddedDocument(): Promise<{ document: StoreExport; task: string }> {
    const f = await fixture(backend);
    try {
      await f.engine.tag({ ids: ['TAG', f.task], tags: ['alpha', 'two words'] });
      await f.engine.attach({ content: 'body', project: 'TAG', tags: ['alpha'], title: 'Note' });
      const exported = await f.instance.store.export();
      const document: StoreExport = {
        ...exported,
        artifacts: exported.artifacts.map((artifact) =>
          Object.assign(structuredClone(artifact), {
            tags: [...artifact.tags, ' alpha', 'delta  '],
          }),
        ),
        tags: [
          ...exported.tags,
          { entity_id: 'TAG', entity_type: 'project', tag: ' alpha ' },
          { entity_id: 'TAG', entity_type: 'project', tag: '  beta' },
          { entity_id: f.task, entity_type: 'node', tag: '\talpha' },
          { entity_id: f.task, entity_type: 'node', tag: ' two words ' },
          { entity_id: f.task, entity_type: 'node', tag: 'gamma ' },
        ],
      };
      return { document, task: f.task };
    } finally {
      await f.instance.close();
    }
  }

  test('an import trims padded tags and keeps spellings that trim to one tag once', async () => {
    const { document, task } = await paddedDocument();
    const target = await backend.make();
    try {
      const preview = await target.store.import(documentSource(document), {
        dryRun: true,
        mode: 'fresh',
      });
      expect(preview.applied).toBe(false);
      expect((await target.store.export()).projects).toEqual([]);
      const applied = await target.store.import(documentSource(document), {
        dryRun: false,
        mode: 'fresh',
      });
      expect(applied).toEqual({ ...preview, applied: true });
      expect(storedTagsOf(await target.store.export())).toEqual({
        TAG: ['alpha', 'beta', 'two words'],
        'TAG-a1': ['alpha', 'delta'],
        [task]: ['alpha', 'gamma', 'two words'],
      });
      const engine = new LocalEngine(target.store);
      const listed = await engine.list({
        filters: [{ field: 'tag', op: 'in', value: 'gamma,beta' }],
        project: 'TAG',
      });
      expect(listed.items.map((row) => row.id)).toEqual([task]);
    } finally {
      await target.close();
    }
  });

  test('a resume of a padded document skips what its first run wrote', async () => {
    const { document } = await paddedDocument();
    const target = await backend.make();
    try {
      const first = await target.store.import(documentSource(document), {
        dryRun: false,
        mode: 'fresh',
      });
      const after = withoutStamp(await target.store.export());
      for (const dryRun of [true, false]) {
        const resumed = await target.store.import(documentSource(document), {
          dryRun,
          mode: 'resume',
        });
        expect(resumed).toMatchObject({ created: 0, skipped: first.created });
      }
      expect(withoutStamp(await target.store.export())).toEqual(after);
    } finally {
      await target.close();
    }
  });

  test('an import refuses a whitespace-only tag, naming its record, and writes nothing', async () => {
    const { document, task } = await paddedDocument();
    const blankOn: [string, StoreExport][] = [
      [
        'tag on TAG',
        {
          ...document,
          tags: [...document.tags, { entity_id: 'TAG', entity_type: 'project', tag: '  ' }],
        },
      ],
      [
        `tag on ${task}`,
        {
          ...document,
          tags: [...document.tags, { entity_id: task, entity_type: 'node', tag: '' }],
        },
      ],
      [
        'artifact TAG-a1 tag',
        {
          ...document,
          artifacts: document.artifacts.map((artifact) =>
            Object.assign(structuredClone(artifact), { tags: [...artifact.tags, '\t'] }),
          ),
        },
      ],
    ];
    const target = await backend.make();
    try {
      // A record the target already holds, which a refused import must leave as it was.
      await new LocalEngine(target.store).create({ key: 'KEEP', name: 'Keep', type: 'project' });
      const before = withoutStamp(await target.store.export());
      for (const [record, broken] of blankOn) {
        for (const mode of ['fresh', 'resume'] as const) {
          for (const dryRun of [true, false]) {
            const refusal = await refusalOf(
              target.store.import(documentSource(broken), { dryRun, mode }),
            );
            expect(refusal).toContain(record);
            expect(refusal).toContain(`a tag can't be empty or only whitespace`);
          }
        }
        expect(withoutStamp(await target.store.export())).toEqual(before);
      }
    } finally {
      await target.close();
    }
  });
});
