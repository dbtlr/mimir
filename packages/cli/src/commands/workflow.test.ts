import { afterAll, beforeAll, expect, test } from 'bun:test';

import { LocalEngine } from '@mimir/core';
import { createTestStore, saveWorkflowAsRead } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

/*
 * `workflow` reads a project's workflow settings: what each option asks the Engine for, and the
 * formats. What applies is proved in core's workflow tests, and the text in render's.
 */
let fixture: TestStore;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  fixture = await createTestStore();
  const engine = new LocalEngine(fixture.store.withCaller('console'));
  await engine.create({ key: 'MMR', name: 'm', type: 'project' });
  await engine.create({ key: 'NEW', name: 'n', type: 'project' });
  await saveWorkflowAsRead(engine, 'MMR');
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

const run = (...argv: string[]) => runArgv(app, ['workflow', ...argv]);

test.each([
  [[], { enabled: false, project: 'MMR', revision: 1 }],
  [['--revision', '0'], { latest_revision: 1, revision: 0, saved_at: null }],
  [['--history'], { history: [{ revision: 1 }] }],
  [['-p', 'NEW'], { latest_revision: 0, project: 'NEW' }],
])('workflow %p -f json answers %p', async (argv, answer) => {
  const { exitCode, stdout } = await run(...argv, '-f', 'json');
  expect(exitCode).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject(answer);
});

test('records say that the workflow is off and which choices are the project’s', async () => {
  const { stdout } = await run('-f', 'records');
  expect(stdout).toStartWith('MMR workflow · off · revision 1 · saved ');
  expect(stdout).toContain('\nmerge_owner: agent (project)\n');
});

test.each([
  ['--revision', 'two'],
  ['--revision', '9'],
  ['-p', 'NONE'],
])('workflow %s %s is refused', async (flag, value) => {
  const { exitCode, stderr, stdout } = await run(flag, value);
  expect(exitCode).not.toBe(0);
  expect(stderr).not.toBe('');
  expect(stdout).toBe('');
});
