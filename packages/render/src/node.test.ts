import { expect, test } from 'bun:test';

import type { NodeView } from '@mimir/contract';

import { renderRecords } from './node';

const presentation = { isTTY: false, plain: true, zone: 'UTC' };

const task: NodeView = {
  createdAt: '2026-12-01T09:00:00.000Z',
  id: 'ENG-4',
  parent: null,
  status: 'in_progress',
  title: 'List tasks',
  type: 'task',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

const rows = (sentBack: NodeView['sentBack']) =>
  renderRecords({ ...task, sentBack }, presentation)
    .split('\n')
    .slice(4);

test('a returned task shows when and why, and a reason of several lines keeps them', () => {
  const head = '  returned  2026-12-27 09:00 UTC - ';
  expect(
    rows({ action: 'return', at: '2026-12-27T09:00:00.000Z', reason: 'Two fixes:\nstatus  done' }),
  ).toEqual([`${head}Two fixes:`, `${' '.repeat(head.length)}status  done`]);
});

test('a reopened task with no reason shows the time alone', () => {
  expect(rows({ action: 'reopen', at: '2026-12-27T09:00:00.000Z', reason: null })).toEqual([
    '  reopened  2026-12-27 09:00 UTC',
  ]);
});
