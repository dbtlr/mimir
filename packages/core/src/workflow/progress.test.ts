import { expect, test } from 'bun:test';

import type { WorkflowProgressRecord } from '@mimir/contract';

import { progressFaults } from './progress';

/* What an import refuses in the progress of tasks and deliveries, over one good board. */

const entry = (number: number, more: Partial<WorkflowProgressRecord> = {}) => ({
  at: '2026-12-29T09:00:00.000Z',
  attempt: null,
  caller: 'device:phone',
  id: 'WRK-3',
  instructions: null,
  model: null,
  next: 'Continue',
  number,
  project: 'WRK',
  provider: null,
  reason: null,
  request_digest: 'digest',
  request_id: `request ${String(number)}`,
  result: null,
  role: null,
  settings_revision: 0,
  skill: null,
  state: 'started' as const,
  step: 'implement' as const,
  work_revision: 'c249c2ca6',
  ...more,
});
const faults = (...entries: WorkflowProgressRecord[]) =>
  progressFaults(
    entries,
    new Map([
      ['WRK-2', { project_id: 'WRK', type: 'phase' }],
      ['WRK-3', { project_id: 'WRK', type: 'task' }],
      ['OTH-3', { project_id: 'OTH', type: 'task' }],
    ]),
    new Map([['WRK-d1', 'WRK']]),
    [{ project_key: 'WRK', revision: 1 }],
  ).map(({ id, message }) => `${id} ${message}`);

test('entries that count up from 1 for each task and delivery hold, in any order', () => {
  expect(faults()).toEqual([]);
  expect(faults(entry(2, { settings_revision: 1 }), entry(1), entry(1, { id: 'WRK-d1' }))).toEqual(
    [],
  );
});

test.each<[string, WorkflowProgressRecord[], string]>([
  ['a gap', [entry(1), entry(3)], 'WRK-3 progress 3 numbers must count up from 1 without gaps'],
  [
    'a repeat',
    [entry(1), entry(1, { request_id: 'other' })],
    'WRK-3 progress 1 numbers must count up from 1 without gaps',
  ],
  [
    'a request made twice',
    [entry(1), entry(2, { request_id: 'request 1' })],
    'WRK-3 progress 2 repeats the request of an earlier entry',
  ],
  [
    'a phase',
    [entry(1, { id: 'WRK-2' })],
    'WRK-2 progress 1 WRK-2 is not a task or a delivery in WRK',
  ],
  [
    'a missing delivery',
    [entry(1, { id: 'WRK-d9' })],
    'WRK-d9 progress 1 WRK-d9 is not a task or a delivery in WRK',
  ],
  [
    'a task of another project',
    [entry(1, { id: 'OTH-3' })],
    'OTH-3 progress 1 OTH-3 is not a task or a delivery in WRK',
  ],
  ['no caller', [entry(1, { caller: 'phone' })], 'WRK-3 progress 1 caller is not a caller'],
  [
    'settings never saved',
    [entry(1, { settings_revision: 2 })],
    'WRK-3 progress 1 WRK has no revision 2 of its workflow settings',
  ],
  [
    'settings only another project saved',
    [entry(1, { id: 'OTH-3', project: 'OTH', settings_revision: 1 })],
    'OTH-3 progress 1 OTH has no revision 1 of its workflow settings',
  ],
  ['a blank request', [entry(1, { request_id: ' ' })], 'WRK-3 progress 1 request_id is blank'],
])('%s is one fault', (_what, entries, fault) => {
  expect(faults(...entries)).toEqual([fault]);
});
