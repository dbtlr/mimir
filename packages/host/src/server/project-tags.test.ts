import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createProject, LocalEngine } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

/*
 * The project edit sheet (MMR-794) saves a project's tags through the same
 * `tag` and `untag` calls a node's sheet uses, with the project key as the id.
 */

let fixture: TestStore;
let engine: LocalEngine;

beforeEach(async () => {
  fixture = await createTestStore();
  engine = new LocalEngine(fixture.store);
  await createProject(fixture.store, { key: 'MMR', name: 'Mimir' });
});

afterEach(async () => {
  await fixture.close();
});

const projectTags = async () =>
  (await engine.getNode({ facets: ['tags'], id: 'MMR' })).tags?.map((t) => t.tag);

describe('a project key as a tag target', () => {
  test('tag adds the tag to the project', async () => {
    await engine.tag({ ids: ['MMR'], tags: ['core'] });
    expect(await projectTags()).toEqual(['core']);
  });

  test('untag removes it again', async () => {
    await engine.tag({ ids: ['MMR'], tags: ['core', 'console'] });
    await engine.untag({ ids: ['MMR'], tags: ['core'] });
    expect(await projectTags()).toEqual(['console']);
  });
});
