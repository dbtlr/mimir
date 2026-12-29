import { expect, test } from 'bun:test';

import { emptyWorkflowSettings } from '@mimir/contract';

import { consecutiveRevisions, workflowFaults } from './validate';

/* What an import refuses and doctor reports about workflow settings, over one good board. */

const saved = (revision: number, more: object = {}) => ({
  project_key: 'WRK',
  revision,
  saved_at: '2026-12-28T09:00:00.000Z',
  settings: emptyWorkflowSettings(),
  ...more,
});
const faults = (...workflow_revisions: ReturnType<typeof saved>[]) =>
  workflowFaults({ projects: [{ key: 'WRK' }], workflow_revisions }).map(
    ({ id, message }) => `${id} ${message}`,
  );

test('revisions that count up from 1 hold, in any order', () => {
  expect(faults()).toEqual([]);
  expect(faults(saved(2), saved(1))).toEqual([]);
});

test.each([
  ['a gap', [saved(1), saved(3)], 'WRK workflow revisions do not count up from 1 without a gap'],
  ['a repeat', [saved(1), saved(1)], 'WRK workflow revisions do not count up from 1 without a gap'],
  [
    'a missing project',
    [saved(1, { project_key: 'NONE' })],
    'NONE workflow is of a missing project',
  ],
  [
    'an instant that is not canonical',
    [saved(1, { saved_at: 'yesterday' })],
    'WRK workflow revision 1 has a saved_at that is not a canonical UTC instant',
  ],
  [
    'settings that leave a choice out',
    [saved(1, { settings: { fields: {}, steps: {} } })],
    'WRK workflow revision 1 does not hold whole workflow settings',
  ],
])('%s is one fault', (_what, revisions, fault) => {
  expect(faults(...revisions)).toEqual([fault]);
});

test('checking a long revision history does not depend on the runtime argument limit', () => {
  const revisions = Array.from({ length: 1_100_000 }, (_, index) => index + 1);
  expect(consecutiveRevisions(revisions)).toBe(true);
});
