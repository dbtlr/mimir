import { afterAll, beforeAll, expect, test } from 'bun:test';

import type { AgreementView } from '@mimir/contract';
import { LocalEngine } from '@mimir/core';

import { createApp } from '../app';
import { boundClone, parityBoard } from '../testing/fixture';
import type { ParityBoard } from '../testing/fixture';
import { runArgv } from '../testing/run';
import { engineWork } from '../testing/work';

let board: ParityBoard;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  board = await parityBoard();
  const engine = new LocalEngine(board.store.withCaller('device:laptop'));
  app = createApp({ git: boundClone('MMR'), work: engineWork(async () => engine) });
});
afterAll(() => board.close());

const run = (...args: string[]) => runArgv(app, args);
const read = async (id: string, ...args: string[]) => {
  const { exitCode, stderr, stdout } = await run('agreement', id, ...args, '-f', 'json');
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  return JSON.parse(stdout) as AgreementView;
};

test('approve records the versions read, in order, and the named permission to start', async () => {
  const delivery = await board.engine.deliveryCreate({
    agreement: 'Run the tests.',
    phase: 'MMR-2',
    tasks: ['MMR-3', 'MMR-4'],
    time_cap_minutes: 30,
    title: 'Ship changes',
  });
  const first = await read('MMR-3');
  const second = await read('MMR-4');
  expect(first.status.state).toBe('missing');
  const result = await run(
    'agree',
    'approve',
    '--task',
    `MMR-3:${first.version}`,
    '--task',
    `MMR-4:${second.version}`,
    '--reply',
    'Yes, start the first.',
    '--terms',
    'Run the tests.',
    '--summary',
    'Wire the store and render views.',
    '--target',
    'main',
    '--method',
    'squash',
    '--authorize',
    'MMR-3',
    '--delivery',
    delivery.id,
    '--time-cap',
    '30',
  );
  expect(result.stderr).toBe('');
  expect(result.stdout).toContain('approval current · start authorized · operator merges');
  const { history } = await read('MMR-4', '--history');
  expect(history).toMatchObject([
    {
      caller: 'device:laptop',
      members: [
        { authorized: true, id: 'MMR-3' },
        { authorized: false, id: 'MMR-4' },
      ],
      reply: 'Yes, start the first.',
      summary: 'Wire the store and render views.',
    },
  ]);
  expect((await run('get', delivery.id)).stdout).toContain(`mimir agreement ${delivery.id}`);
  expect((await read(delivery.id)).agreement).toMatchObject({
    delivery: delivery.id,
    time_cap_minutes: 30,
  });
  expect((await run('get', 'MMR-3')).stdout).toContain('mimir agreement MMR-3');
  expect(JSON.parse((await run('get', 'MMR-4', '-f', 'json')).stdout)).toMatchObject({
    agreement_status: { authorized: false, merge_by: 'operator', state: 'current' },
  });
});

test('a task without its version points back to the agreement read', async () => {
  const { exitCode, stderr } = await run(
    'agree',
    'delegate',
    '--task',
    'MMR-3',
    '--reply',
    'You merge.',
  );
  expect(exitCode).toBe(2);
  expect(stderr).toContain('mimir agreement');
});
