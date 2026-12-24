import { expect, test } from 'bun:test';

import { uncovered, uncoveredReason } from './rule-changes';
import type { SettledRule, Standing } from './task-standing';

const rule: SettledRule = { id: 'AUR-g1', kind: 'principle', retired: null, versions: [] };
const still = { changes: [], edited: false };
const reworded = { before: 1, change: 'reworded', now: 2, rule } as const;
const added = { before: null, change: 'new', now: 1, rule: { ...rule, id: 'AUR-g2' } } as const;

test('what no check covered names a task never checked and each changed rule, and no edit', () => {
  const standings = new Map<string, Standing>([
    ['AUR-9', { changes: [reworded, added], edited: true, state: 'outdated' }],
    ['AUR-3', { ...still, state: 'never_checked' }],
    ['AUR-4', { ...still, state: 'current' }],
    ['AUR-5', { ...still, edited: true, state: 'outdated' }],
    ['AUR-6', { ...still, state: 'nothing_to_check' }],
  ]);
  const found = uncovered(standings);
  expect(found).toEqual([
    {
      rules: [
        { change: 'reworded', rule: 'AUR-g1' },
        { change: 'new', rule: 'AUR-g2' },
      ],
      state: 'outdated',
      task: 'AUR-9',
    },
    { rules: [], state: 'never_checked', task: 'AUR-3' },
  ]);
  expect(uncoveredReason(found)).toBe(
    'rules no check covered: AUR-9 (AUR-g1 reworded, AUR-g2 new); AUR-3 (never checked)',
  );
  expect(uncoveredReason([])).toBeNull();
});
