import { expect, test } from 'bun:test';

import type { ExportedGuidanceChange, ExportedGuidanceRule, ExportedTaskCheck } from '../export';
import { taskCheckFaults } from './task-check-validate';

/*
 * Which task checks an import refuses and doctor reports (docs/schema/transfer.md,
 * version 24), as a table over one good board.
 */

const at = '2026-12-01T12:00:00.000Z';
type Named = ExportedTaskCheck['rules'][number];

const rule = (
  id: string,
  settled: string[],
  retired_at: string | null = null,
): ExportedGuidanceRule => ({
  created_at: at,
  id,
  kind: 'principle',
  project_key: id.slice(0, 3),
  retired_at,
  seq: Number(id.slice(5)),
  sources: [],
  tags: [],
  updated_at: at,
  versions: settled.map((change_id, index) => ({
    applies_to: 'All work',
    change_id,
    replaces: null,
    settled_at: at,
    title: 'Title',
    version: index + 1,
    why: 'It matters',
    wording: 'Do it.',
  })),
});
const change = (
  id: string,
  guidance_number: number,
  retires: string[],
): ExportedGuidanceChange => ({
  checks: [],
  created_at: at,
  drafts: retires.map((retired) => ({
    action: 'retire',
    applies_to: null,
    base_version: 1,
    created_at: at,
    edit: 1,
    replaces: null,
    rule: retired,
    state: 'closed',
    title: null,
    updated_at: at,
    why: null,
    wording: null,
  })),
  follow_ups: [],
  guidance_number,
  id,
  lifecycle: 'approved',
  outcome_reason: null,
  project_key: id.slice(0, 3),
  reason: 'r',
  revision: 1,
  seq: Number(id.slice(5)),
  title: 't',
  updated_at: at,
});
const relies = (of: string, version = 1): Named => ({
  granted_in: null,
  relation: 'relies_on',
  rule: of,
  version,
});
const departs = (of: string, granted_in: number | null, version = 1): Named => ({
  granted_in,
  relation: 'departs_from',
  rule: of,
  version,
});
const check = (number: number, more: Partial<ExportedTaskCheck> = {}): ExportedTaskCheck => ({
  at,
  caller: null,
  description: null,
  guidance_number: 2,
  number,
  outcome: 'fits',
  reason: null,
  rules: [],
  session: 's',
  task: 'GDN-3',
  title: 'Read',
  ...more,
});

/**
 * GDN-g1 is at v2 since number 2, g2 was retired by number 2, g3 was retired with no number,
 * and g4 joined at number 2. GDN-3 was checked at 1, let depart from g1 at 2, and checked
 * again. OTH-g1 is another project's.
 */
const board = () => ({
  guidance_changes: [
    change('GDN-c1', 1, []),
    change('GDN-c2', 2, ['GDN-g2']),
    change('OTH-c1', 1, []),
  ],
  guidance_rules: [
    rule('GDN-g1', ['GDN-c1', 'GDN-c2']),
    rule('GDN-g2', ['GDN-c1'], at),
    rule('GDN-g3', ['GDN-c1'], at),
    rule('GDN-g4', ['GDN-c2']),
    rule('OTH-g1', ['OTH-c1']),
  ],
  nodes: [
    { id: 'GDN-2', project_id: 'GDN', type: 'phase' },
    { id: 'GDN-3', project_id: 'GDN', type: 'task' },
  ],
  projects: [
    { guidance_number: 2, key: 'GDN' },
    { guidance_number: 1, key: 'OTH' },
  ],
  task_checks: [
    check(1, { guidance_number: 1, rules: [relies('GDN-g1'), relies('GDN-g2'), relies('GDN-g3')] }),
    check(2, {
      outcome: 'exception',
      reason: 'Later',
      rules: [departs('GDN-g1', 2, 2)],
      session: null,
    }),
    check(3, { rules: [departs('GDN-g1', 2, 2), relies('GDN-g4')] }),
  ],
});

const found = (records: Parameters<typeof taskCheckFaults>[0]) =>
  taskCheckFaults(records).map(({ id, message }) => `${id} ${message}`);

test('a board with a carried exception and rules retired since has no fault', () => {
  expect(found(board())).toEqual([]);
});

/** Edit one check of the board, by its number. */
const edit = (number: number, more: Partial<ExportedTaskCheck>) => {
  const records = board();
  Object.assign(records.task_checks[number - 1] ?? {}, more);
  return records;
};
const exception = { outcome: 'exception', reason: 'Later' } as const;

test.each([
  ['a missing node', edit(1, { task: 'GDN-9' }), 'GDN-9 check 1 names a missing task'],
  ['a phase', edit(1, { task: 'GDN-2' }), 'GDN-2 check 1 names a phase, not a task'],
  ['a skipped number', edit(3, { number: 4 }), 'GDN-3 checks do not count up from 1 without a gap'],
  [
    'a number used twice',
    edit(3, { number: 2 }),
    'GDN-3 checks do not count up from 1 without a gap',
  ],
  [
    'a guidance number of 0',
    edit(3, { guidance_number: 0, rules: [] }),
    "GDN-3 check 3 names guidance number 0, but its project's is 2",
  ],
  [
    'a guidance number its project has not reached',
    edit(3, { guidance_number: 3 }),
    "GDN-3 check 3 names guidance number 3, but its project's is 2",
  ],
  ['a blank reason', edit(3, { reason: '' }), 'GDN-3 check 3 reason is blank'],
  ['a blank session', edit(3, { session: '' }), 'GDN-3 check 3 session is blank'],
  [
    'an instant with an offset',
    edit(3, { at: '2026-12-01T12:00:00+01:00' }),
    'GDN-3 check 3 at is not a canonical UTC instant',
  ],
  [
    'an exception with no reason',
    edit(2, { reason: null }),
    'GDN-3 check 2 is an exception with no reason',
  ],
  [
    'an exception that only carries a departure',
    edit(3, exception),
    'GDN-3 check 3 is an exception that grants no departure',
  ],
  [
    'a check that fits and grants one',
    edit(3, { rules: [departs('GDN-g1', 3, 2)] }),
    'GDN-3 check 3 fits, but grants a departure',
  ],
  [
    'a departure granted by no exception',
    edit(3, { rules: [departs('GDN-g1', 1, 2)] }),
    'GDN-3 check 3 GDN-g1 was granted in check 1, which is no exception of the task',
  ],
  [
    'a departure granted later',
    edit(1, { rules: [departs('GDN-g1', 2)] }),
    'GDN-3 check 1 GDN-g1 was granted in check 2, which is later',
  ],
  [
    'a departure that its exception did not grant',
    edit(3, { rules: [departs('GDN-g4', 2)] }),
    'GDN-3 check 3 GDN-g4 was granted in check 2, which did not grant it',
  ],
  [
    'a departure with no granted_in',
    edit(3, { rules: [departs('GDN-g1', null, 2)] }),
    'GDN-3 check 3 GDN-g1 has no granted_in',
  ],
  [
    'a rule relied on with one',
    edit(3, { rules: [{ ...relies('GDN-g4'), granted_in: 2 }] }),
    'GDN-3 check 3 GDN-g4 is relied on, but has a granted_in',
  ],
  ['a missing rule', edit(3, { rules: [relies('GDN-g9')] }), 'GDN-3 check 3 GDN-g9 is missing'],
  [
    'a rule named twice',
    edit(3, { rules: [relies('GDN-g4'), relies('GDN-g4')] }),
    'GDN-3 check 3 names a rule twice',
  ],
  [
    'a rule of another project',
    edit(3, { rules: [relies('OTH-g1')] }),
    'GDN-3 check 3 OTH-g1 is in another project',
  ],
  [
    'a version the rule does not have',
    edit(3, { rules: [relies('GDN-g4', 2)] }),
    'GDN-3 check 3 GDN-g4 has no v2',
  ],
  [
    'a version replaced by then',
    edit(3, { rules: [relies('GDN-g1')] }),
    'GDN-3 check 3 GDN-g1 v1 was not in force at guidance number 2',
  ],
  [
    'a rule settled later',
    edit(1, { rules: [relies('GDN-g4')] }),
    'GDN-3 check 1 GDN-g4 v1 was not in force at guidance number 1',
  ],
  [
    'a rule retired by then',
    edit(3, { rules: [relies('GDN-g2')] }),
    'GDN-3 check 3 GDN-g2 v1 was not in force at guidance number 2',
  ],
])('%s is a fault', (_name, records, fault) => {
  expect(found(records)).toContain(fault);
});
