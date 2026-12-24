import { describe, expect, test } from 'bun:test';

import type { TaskStanding } from '@mimir/contract';

import {
  clearingWords,
  hasMoved,
  heldStart,
  inReadingOrder,
  marksIn,
  movedSinceShown,
  openStanding,
  reliesOn,
  standingLabel,
  standingProse,
  standingTitle,
  textChange,
} from '../lib/task-standing';
import type { TaskGuidance } from '../lib/task-standing';
import { ruleChange, taskCheck, taskGuidanceRead } from '../test/guidance-fixtures';

const standing = (over: Partial<TaskStanding> = {}): TaskStanding => ({
  edited: false,
  rules_changed: 0,
  state: 'outdated',
  ...over,
});
const NEVER = standing({ state: 'never_checked' });
const task = (
  lifecycle: 'todo' | 'queued' | 'in_progress' | 'staged' | 'done',
  guidance?: TaskStanding,
) => ({
  guidance,
  lifecycle,
  type: 'task' as const,
});
const TEXT = { description: 'List each skipped row.', title: 'Say which rows were skipped' };

describe('what a task’s standing says', () => {
  test.each<[string, TaskStanding, string, string, string]>([
    ['never checked', NEVER, 'Not checked', 'Never checked against the rules', ''],
    [
      'one rule',
      standing({ rules_changed: 1 }),
      '1 rule changed',
      '1 rule has changed',
      'This doesn’t affect it',
    ],
    [
      'two rules',
      standing({ rules_changed: 2 }),
      '2 rules changed',
      '2 rules have changed',
      'None of these affect it',
    ],
    [
      'edited',
      standing({ edited: true }),
      'Edited since its check',
      'Edited since its check',
      'It still fits the rules',
    ],
    [
      'edited, and two rules',
      standing({ edited: true, rules_changed: 2 }),
      '2 rules changed',
      '2 rules have changed',
      'It still fits the rules',
    ],
  ])('%s', (_, at, chip, title, commit) => {
    expect(standingLabel(at)).toBe(chip);
    expect(standingTitle(at)).toBe(title);
    if (commit !== '') {
      expect(clearingWords(at).commit).toBe(commit);
    }
  });

  test('an unfinished task shows it, and only one that has not started holds Start', () => {
    const at = standing({ rules_changed: 1 });
    expect(openStanding(task('todo', at))).toBe(at);
    expect(openStanding(task('staged', at))).toBe(at);
    expect(openStanding(task('done', at))).toBeUndefined();
    expect(heldStart(task('todo', at))).toBe(at);
    expect(heldStart(task('queued', at))).toBe(at);
    expect(heldStart(task('in_progress', at))).toBeUndefined();
    for (const state of ['current', 'nothing_to_check'] as const) {
      expect(openStanding(task('todo', standing({ state })))).toBeUndefined();
    }
    expect(openStanding(task('todo'))).toBeUndefined();
  });
});

describe('the banner’s prose', () => {
  test('a task never checked names the agent alone, and every rule it is checked against', () => {
    expect(standingProse(NEVER, TEXT, undefined)).toContain('against every rule in force,');
    const read = taskGuidanceRead({ rules_in_force: 10, state: 'never_checked' });
    expect(standingProse(NEVER, TEXT, read)).toBe(
      'Start is held until an agent checks this against all 10 rules in force, which it does when it picks the task up. Its place in the queue stays the same.',
    );
    expect(standingProse(NEVER, TEXT, { ...read, rules_in_force: 1 })).toContain(
      'against the one rule in force,',
    );
  });

  test('an edited task says which text changed, alone or beside changed rules', () => {
    const read = taskGuidanceRead({
      check: { ...taskCheck(), description: 'Old.', title: TEXT.title },
      edited: true,
    });
    expect(standingProse(standing({ edited: true }), TEXT, read)).toStartWith(
      'The description has changed. Start is held until the task is checked against the rules again.',
    );
    expect(standingProse(standing({ edited: true, rules_changed: 1 }), TEXT, read)).toStartWith(
      'Start is held until this is checked against the task, whose description has changed too. An agent',
    );
    const both = { ...read, check: { ...taskCheck(), description: 'Old.', title: 'Old' } };
    expect(standingProse(standing({ edited: true }), TEXT, both)).toStartWith(
      'The title and description have changed.',
    );
  });
});

test('the rules the check named come first, and the ones settled after it last', () => {
  const read = taskGuidanceRead({
    changes: [
      ruleChange({ before: null, change: 'new', relation: null, rule: 'new' }),
      ruleChange({ relation: null, rule: 'unnamed' }),
      ruleChange({ rule: 'relied-on' }),
      ruleChange({ relation: 'departs_from', rule: 'departed-from' }),
    ],
  });
  expect(inReadingOrder(read).changes.map(({ rule }) => rule)).toStrictEqual([
    'relied-on',
    'departed-from',
    'unnamed',
    'new',
  ]);
});

test('the mark key names only the marks the sheet’s text holds', () => {
  const reworded = ruleChange();
  const layout = ruleChange({
    before: { ...reworded.now!, wording: 'One.\n\nTwo.' },
    now: { ...reworded.now!, wording: 'One. Two.' },
  });
  const added = ruleChange({ before: null, change: 'new', fields: [] });
  const retired = ruleChange({ change: 'retired', fields: [], now: null });
  expect(marksIn([reworded])).toStrictEqual(['added', 'removed']);
  expect(marksIn([added])).toStrictEqual([]);
  expect(marksIn([layout, added])).toStrictEqual([]);
  expect(marksIn([added, retired])).toStrictEqual(['removed']);
  expect(textChange('One.\n\nTwo.', 'One. Two.')).toBe('layout');
});

test('a refused check says which rules and texts moved, and when nothing is left to clear', () => {
  const seen = ruleChange({ rule: 'AUR-g1' });
  const late = ruleChange({ rule: 'AUR-g9' });
  const again = { ...seen, now: { ...seen.now!, version: 3 } };
  const was = { read: taskGuidanceRead({ changes: [seen] }), text: TEXT };
  const now = {
    read: taskGuidanceRead({ changes: [again, late] }),
    text: { ...TEXT, title: 'Say which rows it skipped' },
  };
  const moved = movedSinceShown(was, now);
  expect(moved.rules).toStrictEqual([again, late]);
  expect(moved.texts.map(({ label }) => label)).toStrictEqual(['Title']);
  expect(moved.settled).toBe(false);
  expect(movedSinceShown(was, was)).toStrictEqual({
    gone: [],
    rules: [],
    settled: false,
    texts: [],
  });
  expect(
    movedSinceShown(was, { ...was, read: taskGuidanceRead({ state: 'current' }) }).settled,
  ).toBe(true);
});

const reading = (changes: TaskGuidance['changes']) => ({
  read: taskGuidanceRead({ changes }),
  text: TEXT,
});

test('a listed rule moved when its version or any of its words did, and one that left the list is named', () => {
  const seen = ruleChange({ rule: 'AUR-g1' });
  const was = reading([seen]);
  // A restore can put other words under a version already read, on either side of the change.
  for (const text of ['title', 'wording', 'applies_to', 'why'] as const) {
    const restored = { ...seen, now: { ...seen.now!, [text]: 'Restored words nobody saw.' } };
    expect(movedSinceShown(was, reading([restored])).rules).toStrictEqual([restored]);
    const checked = { ...seen, before: { ...seen.before!, [text]: 'Other words.' } };
    expect(movedSinceShown(was, reading([checked])).rules).toStrictEqual([checked]);
  }
  // Reworded and put back: the words are the same, and the version is what moved.
  const back = { ...seen, now: { ...seen.now!, version: 4 } };
  expect(movedSinceShown(was, reading([back])).rules).toStrictEqual([back]);
  const left = movedSinceShown(was, reading([]));
  expect(left.gone).toStrictEqual([seen]);
  expect(hasMoved(left)).toBe(true);
});

test('Relies on leaves out a rule the task departs from', () => {
  const rule = { granted_in: null, relation: 'relies_on', rule: 'AUR-g2', version: 1 } as const;
  const departs = { granted_in: 2, relation: 'departs_from', rule: 'AUR-g1', version: 1 } as const;
  expect(reliesOn({ ...taskCheck(), rules: [rule, departs] })).toBe('1 rule');
  expect(reliesOn({ ...taskCheck(), rules: [departs] })).toBe('No rules');
});
