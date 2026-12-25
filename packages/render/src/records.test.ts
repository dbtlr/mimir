import { expect, test } from 'bun:test';

import type { SeedDetail } from '@mimir/contract';

import { renderSeedRecords } from './index';

const presentation = { isTTY: false, plain: true, zone: 'UTC' };

const change = { caller: null, from: 'new', reason: null };

const seed: SeedDetail = {
  createdAt: '2026-12-01T09:00:00.000Z',
  history: [
    { ...change, at: '2026-12-02T09:00:00.000Z', to: 'parked' },
    { ...change, at: '2026-12-03T09:00:00.000Z', from: 'parked', to: 'new' },
    {
      ...change,
      at: '2026-12-04T09:00:00.000Z',
      caller: 'device:laptop',
      reason: 'Covered by ENG-4\n2026-12-05 09:00 UTC rejected -> new',
      to: 'rejected',
    },
  ],
  id: 'ENG-s1',
  kind: 'bug',
  lifecycle: 'rejected',
  project: 'ENG',
  readyToResolve: false,
  requester: null,
  spawned: [],
  title: 'Login fails',
  updatedAt: '2026-12-04T09:00:00.000Z',
};

test('a seed shows each change with its time, caller, and reason, and no reason reads as a change', () => {
  const rejected = '             2026-12-04 09:00 UTC new -> rejected by device:laptop - ';
  expect(renderSeedRecords(seed, presentation).split('\n').slice(-5)).toEqual([
    '  created    2026-12-01 09:00 UTC',
    '  history    2026-12-02 09:00 UTC new -> parked',
    '             2026-12-03 09:00 UTC parked -> new',
    `${rejected}Covered by ENG-4`,
    `${' '.repeat(rejected.length)}2026-12-05 09:00 UTC rejected -> new`,
  ]);
});
