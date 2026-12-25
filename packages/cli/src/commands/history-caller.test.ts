import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { LocalEngine } from '@mimir/core';
import { createTestStore } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

/** Every read that prints a history names who made each change. */
let fixture: TestStore;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  fixture = await createTestStore();
  const engine = new LocalEngine(fixture.store.withCaller('device:laptop'));
  await engine.create({ key: 'MMR', name: 'm', type: 'project' });
  await engine.create({ parent: 'MMR', title: 'Plan', type: 'initiative' });
  await engine.create({ parent: 'MMR-1', title: 'Phase', type: 'phase' });
  await engine.create({ parent: 'MMR-2', title: 'Task', type: 'task' });
  await engine.deliveryCreate({ phase: 'MMR-2', tasks: ['MMR-3'], title: 'Attempt' });
  await engine.decide({
    class: 'other',
    options: ['A', 'B'],
    project: 'MMR',
    question: 'Which?',
    recommended: 1,
    tasks: ['MMR-3'],
  });
  await engine.start({ id: 'MMR-3' });
  await engine.seedCreate({ kind: 'bug', project: 'MMR', title: 'Broken' });
  await engine.seedReject({ id: 'MMR-s1', reason: 'Duplicate' });
  app = createApp({
    git: {
      originUrl: () => Promise.resolve(undefined),
      readConfig: () => Promise.resolve('MMR'),
      writeConfig: () => Promise.resolve(false),
    },
    work: engineWork(() => Promise.resolve(engine)),
  });
});

afterAll(async () => fixture.close());

describe.each([
  { command: ['get', 'MMR-3', '--col', 'history'], line: /in_progress by device:laptop/ },
  { command: ['get', 'MMR-d1'], line: /joined MMR-3 by device:laptop/ },
  { command: ['get', 'MMR-q1'], line: /linked MMR-3 by device:laptop/ },
  { command: ['get', 'MMR-s1'], line: /rejected by device:laptop \S Duplicate/ },
])('$command', ({ command, line }) => {
  test('records name the caller', async () => {
    const run = await runArgv(app, [...command, '-f', 'records']);
    expect(run.stdout).toMatch(line);
  });

  test('json carries the caller', async () => {
    const run = await runArgv(app, [...command, '-f', 'json']);
    expect(run.stdout).toContain('"caller": "device:laptop"');
  });
});

test('json of a seed carries each change with its time and reason', async () => {
  const run = await runArgv(app, ['get', 'MMR-s1', '-f', 'json']);
  expect(JSON.parse(run.stdout)).toMatchObject({
    history: [
      {
        at: expect.stringMatching(/^\d{4}-.*Z$/),
        caller: 'device:laptop',
        from: 'new',
        reason: 'Duplicate',
        to: 'rejected',
      },
    ],
  });
});
