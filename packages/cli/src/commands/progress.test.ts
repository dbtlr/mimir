import { afterAll, beforeAll, expect, test } from 'bun:test';

import type { WorkflowProgressView } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';
import { createTestStore, enableWorkflowForTest } from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { createApp } from '../app';
import { boundClone } from '../testing/fixture';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

let fixture: TestStore;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  fixture = await createTestStore();
  const engine = new LocalEngine(fixture.store.withCaller('device:laptop'));
  await engine.create({ key: 'MMR', name: 'Mimir', type: 'project' });
  await engine.create({ parent: 'MMR', title: 'Platform', type: 'initiative' });
  await engine.create({ parent: 'MMR-1', title: 'Import', type: 'phase' });
  await engine.create({ parent: 'MMR-2', title: 'CSV', type: 'task' });
  await enableWorkflowForTest(fixture.db, 'MMR');
  app = createApp({ git: boundClone('MMR'), work: engineWork(async () => engine) });
});
afterAll(() => fixture.close());

async function run(...args: string[]) {
  const { exitCode, stderr, stdout } = await runArgv(app, args);
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  return stdout;
}

const json = async (...args: string[]) =>
  JSON.parse(await run(...args, '-f', 'json')) as WorkflowProgressView;

test('record-progress carries the read version and the reviewer attempt into task history', async () => {
  const { version } = await json('progress', 'MMR-3');
  const start = [
    'record-progress',
    'MMR-3',
    '--step',
    'review',
    '--state',
    'started',
    '--work-revision',
    'abc1234',
    '--next',
    'Collect findings.',
  ];
  const panel = await json(
    ...start,
    '--version',
    version,
    '--attempt',
    'panel',
    '--request-id',
    'panel-1',
  );
  expect(panel.recorded).toBe(1);
  const receipt = await run(
    ...start,
    '--version',
    panel.version,
    '--request-id',
    'reviewer-1',
    '--role',
    'reviewer',
    '--attempt',
    'check-1',
    '--model',
    'exact-v1',
    '--provider',
    'local',
  );
  expect(receipt).toContain('recorded: 2');
  const answer = await json('progress', 'MMR-3', '--history');
  expect(answer.history).toMatchObject([
    { attempt: 'panel', step: 'review' },
    {
      attempt: 'check-1',
      caller: 'device:laptop',
      model: 'exact-v1',
      next: 'Collect findings.',
      provider: 'local',
      request_id: 'reviewer-1',
      role: 'reviewer',
      state: 'started',
      work_revision: 'abc1234',
    },
  ]);
});
