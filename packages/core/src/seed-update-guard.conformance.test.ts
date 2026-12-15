import { beforeAll, describe, expect, test } from 'bun:test';

import { createProject } from './create';
import { LocalEngine } from './engine';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf, sqliteOnly } from './testing/conformance';

/**
 * A guarded seed update (MMR-990): the console's Edit sends, with the fields
 * it saves, the values those fields held when Edit opened. The store compares
 * them inside the write, so a field changed elsewhere since refuses the whole
 * save and writes nothing, while a change to a field the save leaves alone
 * never stands in its way.
 */
beforeAll(bootPglite);

async function fixture(backend: (typeof backends)[number]) {
  const instance = await backend.make();
  const engine = new LocalEngine(instance.store);
  await createProject(instance.store, { key: 'SDG', name: 'Seed guard' });
  const seed = await engine.seedCreate({
    description: 'Old description.',
    kind: 'bug',
    project: 'SDG',
    title: 'Scroll snaps to top',
  });
  const read = async () => {
    const { title, kind, description, updatedAt } = await engine.getSeed({
      content: true,
      id: seed.id,
    });
    return { description, kind, title, updatedAt };
  };
  return { engine, id: seed.id, instance, read };
}

describe.each(backends)('a guarded seed update ($name)', (backend) => {
  test('saves when every guarded field still holds the value Edit opened on', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedUpdate({
        description: 'Old description. My note.',
        expected: { description: 'Old description.' },
        id: f.id,
      });
      expect((await f.read()).description).toBe('Old description. My note.');
    } finally {
      await f.instance.close();
    }
  });

  test('refuses a save whose field changed elsewhere, and keeps the newer text', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedUpdate({ description: 'Newer text from another session.', id: f.id });
      const before = await f.read();
      const error = await errorOf(
        f.engine.seedUpdate({
          description: 'Old description. My note.',
          expected: { description: 'Old description.' },
          id: f.id,
        }),
      );
      expect(error.code).toBe('conflict');
      expect(error.message).toBe(
        `${f.id}'s description changed after this edit began, so nothing was saved`,
      );
      expect(await f.read()).toEqual(before);
    } finally {
      await f.instance.close();
    }
  });

  test('refuses the whole save when one of several guarded fields changed', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedUpdate({ id: f.id, title: 'Renamed by an agent' });
      const before = await f.read();
      const error = await errorOf(
        f.engine.seedUpdate({
          description: 'Old description. My note.',
          expected: {
            description: 'Old description.',
            kind: 'bug',
            title: 'Scroll snaps to top',
          },
          id: f.id,
          kind: 'feature',
          title: 'Scroll jumps to the top',
        }),
      );
      expect(error.code).toBe('conflict');
      expect(error.message).toBe(
        `${f.id}'s title changed after this edit began, so nothing was saved`,
      );
      expect(await f.read()).toEqual(before);
    } finally {
      await f.instance.close();
    }
  });

  test('names every guarded field that changed', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedUpdate({ description: 'Newer.', id: f.id, kind: 'idea' });
      const error = await errorOf(
        f.engine.seedUpdate({
          description: 'Mine.',
          expected: { description: 'Old description.', kind: 'bug' },
          id: f.id,
          kind: 'feature',
        }),
      );
      expect(error.message).toBe(
        `${f.id}'s kind and description changed after this edit began, so nothing was saved`,
      );
    } finally {
      await f.instance.close();
    }
  });

  test('lets a save through when only a field it leaves alone changed elsewhere', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedUpdate({ id: f.id, title: 'Renamed by an agent' });
      await f.engine.seedUpdate({
        description: 'Old description. My note.',
        expected: { description: 'Old description.' },
        id: f.id,
      });
      const after = await f.read();
      expect(after.title).toBe('Renamed by an agent');
      expect(after.description).toBe('Old description. My note.');
    } finally {
      await f.instance.close();
    }
  });

  test('guards a description that was empty when Edit opened, and one cleared to null', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedUpdate({ description: null, id: f.id });
      await f.engine.seedUpdate({ description: 'Written elsewhere.', id: f.id });
      const refused = await errorOf(
        f.engine.seedUpdate({ description: 'Mine.', expected: { description: null }, id: f.id }),
      );
      expect(refused.code).toBe('conflict');
      expect((await f.read()).description).toBe('Written elsewhere.');

      await f.engine.seedUpdate({
        description: null,
        expected: { description: 'Written elsewhere.' },
        id: f.id,
      });
      expect((await f.read()).description).toBeNull();
    } finally {
      await f.instance.close();
    }
  });

  test('refuses a guard on a field the save does not change', async () => {
    const f = await fixture(backend);
    try {
      const error = await errorOf(
        f.engine.seedUpdate({ expected: { title: 'Scroll snaps to top' }, id: f.id, kind: 'idea' }),
      );
      expect(error.code).toBe('validation');
      expect(error.message).toBe('a seed update guards only the fields it saves: title');
      expect((await f.read()).kind).toBe('bug');
    } finally {
      await f.instance.close();
    }
  });

  test('keeps the terminal refusal ahead of the guard', async () => {
    const f = await fixture(backend);
    try {
      await f.engine.seedReject({ id: f.id, reason: 'not now' });
      const error = await errorOf(
        f.engine.seedUpdate({
          description: 'Mine.',
          expected: { description: 'Something else.' },
          id: f.id,
        }),
      );
      expect(error.code).toBe('validation');
      expect(error.message).toBe(`seed ${f.id} is rejected — a terminal seed is frozen`);
    } finally {
      await f.instance.close();
    }
  });
});

/*
 * Two Edits opened on the same text race to save it. The guard is checked in
 * the write, so the second sees the first's text and refuses; a check made by
 * a read before the write would let both read the old text and both save.
 * PGlite serves one connection, so the Postgres arm of this race runs in the
 * real-Postgres lane (`postgres.integration.test.ts`).
 */
describe.each(sqliteOnly)('a guarded seed update race ($name)', (backend) => {
  test('of two saves racing on one field from the same opening, exactly one lands', async () => {
    const f = await fixture(backend);
    try {
      const results = await Promise.allSettled(
        ['First session.', 'Second session.'].map((description) =>
          f.engine.seedUpdate({
            description,
            expected: { description: 'Old description.' },
            id: f.id,
          }),
        ),
      );
      const landed = results.filter((result) => result.status === 'fulfilled');
      const refused = results.filter((result) => result.status === 'rejected');
      expect(landed).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0]?.status === 'rejected' && refused[0].reason).toMatchObject({
        code: 'conflict',
      });
      const stored = (await f.read()).description;
      expect(['First session.', 'Second session.']).toContain(stored ?? '');
    } finally {
      await f.instance.close();
    }
  });
});
