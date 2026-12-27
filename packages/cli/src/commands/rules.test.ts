import { afterAll, beforeAll, expect, test } from 'bun:test';

import { LocalEngine } from '@mimir/core';
import { addingRule, approveGuidanceChange, createTestStore } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

/*
 * `rules` lists a project's guidance rules: what each option asks the Engine for, and each
 * format. The filters' own rules are in core's guidance-sql.conformance.test.ts and
 * guidance-search.conformance.test.ts, and the text is in render's guidance.test.ts.
 */
let fixture: TestStore;
let app: ReturnType<typeof createApp>;

// MMR-g1 and MMR-g3 are in force, g3 in place of the retired g2, and g4 is proposed. NEW has none.
beforeAll(async () => {
  fixture = await createTestStore();
  const engine = new LocalEngine(fixture.store);
  await engine.create({ key: 'MMR', name: 'm', type: 'project' });
  await engine.create({ key: 'NEW', name: 'n', type: 'project' });
  const opening = { project: 'MMR', reason: 'r', session: 's-1', title: 'Revise' };
  await engine.guidanceOpen({ ...opening, drafts: [addingRule('one'), addingRule('two')] });
  await approveGuidanceChange(fixture, 'MMR-c1');
  await engine.guidanceOpen({
    ...opening,
    drafts: [
      { action: 'retire', base_version: 1, rule: 'MMR-g2' },
      addingRule('three', {
        kind: 'product',
        related: ['MMR-g1'],
        replaces: 'MMR-g2',
        tags: ['parser'],
      }),
    ],
  });
  await approveGuidanceChange(fixture, 'MMR-c2');
  await engine.guidanceOpen({ ...opening, drafts: [addingRule('four')] });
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

const list = async (...argv: string[]) => {
  const { exitCode, stderr, stdout } = await runArgv(app, ['rules', ...argv]);
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  return stdout.trimEnd();
};

test.each([
  [[], 'MMR-g1 MMR-g3'],
  [['--state', 'proposed'], 'MMR-g4'],
  [['--state', 'all'], 'MMR-g1 MMR-g2 MMR-g4 MMR-g3'],
  [['--kind', 'product'], 'MMR-g3'],
  [['--tag', 'parser'], 'MMR-g3'],
  [['--related', 'MMR-g1'], 'MMR-g3'],
  [['--replaces', 'MMR-g2'], 'MMR-g3'],
])('rules %p lists %s', async (argv, ids) => {
  expect(await list(...argv, '-f', 'ids')).toBe(ids.replaceAll(' ', '\n'));
});

test('rules names each rule and what it applies to, in text and in JSON', async () => {
  const text = await list();
  expect(text).toStartWith('2 rules · guidance number 2\n');
  expect(text).toMatch(
    /^MMR-g3 v1 · in force · product · Rule three\n {2}applies_to: Work on three$/m,
  );
  expect(await list('-f', 'records')).toBe(text);
  const row = { applies_to: 'Work on three', id: 'MMR-g3', state: 'in_force', title: 'Rule three' };
  expect(JSON.parse(await list('--kind', 'product', '-f', 'json'))).toMatchObject({
    guidance_number: 2,
    rules: [row],
    total: 1,
  });
  expect(JSON.parse(await list('--kind', 'product', '-f', 'jsonl'))).toMatchObject(row);
});

test('rules answers for a project with none in force', async () => {
  expect(await list('-p', 'NEW')).toBe('0 rules · guidance number 0');
});

test.each([
  ['--kind', 'principle, architecture, product, or branding'],
  ['--state', 'proposed, in_force, retired, or all'],
])('rules refuses an unknown %s and names the words it takes', async (flag, words) => {
  const { exitCode, stderr } = await runArgv(app, ['rules', flag, 'nope']);
  expect(exitCode).toBe(2);
  expect(stderr).toContain(`${flag} must be ${words}`);
});
