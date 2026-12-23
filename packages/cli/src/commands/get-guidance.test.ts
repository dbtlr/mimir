import { afterAll, beforeAll, expect, test } from 'bun:test';

import { LocalEngine } from '@mimir/core';
import { createTestStore, settleGuidanceChange } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

/** `get` reads a guidance rule and a change by id. The text itself is proved in `@mimir/render`. */
let fixture: TestStore;
let app: ReturnType<typeof createApp>;

// MMR-g1 is in force, with a draft in the open MMR-c2.
beforeAll(async () => {
  fixture = await createTestStore();
  const engine = new LocalEngine(fixture.store);
  await engine.create({ key: 'MMR', name: 'm', type: 'project' });
  const opening = { project: 'MMR', reason: 'r', session: 's-1' };
  await engine.guidanceOpen({
    ...opening,
    drafts: [
      {
        action: 'add',
        applies_to: 'All',
        kind: 'principle',
        title: 'One',
        why: 'w',
        wording: 'In force.',
      },
    ],
    title: 'First',
  });
  await settleGuidanceChange(fixture, 'MMR-c1');
  await engine.guidanceOpen({
    ...opening,
    drafts: [{ action: 'reword', rule: 'MMR-g1', wording: 'Drafted.' }],
    title: 'Second',
  });
  app = createApp({
    git: {
      originUrl: () => Promise.resolve(undefined),
      readConfig: () => Promise.resolve('MMR'),
      writeConfig: () => Promise.resolve(false),
    },
    work: engineWork(() => Promise.resolve(engine)),
  });
});
afterAll(() => fixture.close());

const read = async (id: string, ...more: string[]) => {
  const { exitCode, stderr, stdout } = await runArgv(app, ['get', id, ...more]);
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  return stdout.trimEnd();
};

test.each([
  [
    'MMR-g1',
    /^MMR-g1 v1 · in force · principle\ntitle: One\nwording: In force\.\n/,
    { held_by: 'MMR-c2', state: 'in_force', version: { version: 1, wording: 'In force.' } },
  ],
  [
    'MMR-c2',
    /^MMR-c2 · open · revision 1\n[^]*\nMMR-g1 · draft · reword of v1 · edit 1\n/,
    { drafts: [{ edit: 1, wording: 'Drafted.' }], lifecycle: 'open', sessions: ['s-1'] },
  ],
])('get %s reads it in every format', async (id, text, fields) => {
  expect(await read(id)).toMatch(text);
  expect(await read(id, '-f', 'table')).toMatch(text);
  expect(await read(id, '-f', 'ids')).toBe(id);
  const json = await read(id, '-f', 'json');
  expect(JSON.parse(json)).toMatchObject({ id, ...fields });
  expect(await read(id, '-f', 'jsonl')).toBe(json);
  // A column adds nothing to it, as to a decision.
  expect(await read(id, '-f', 'json', '--col', 'history')).toBe(json);
});
