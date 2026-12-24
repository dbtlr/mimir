import { describe, expect, test } from 'bun:test';

import type { EngineNode, TaskStanding } from '@mimir/contract';

import {
  bannerStanding,
  clearedProse,
  clearingTitle,
  clearingWords,
  hasMoved,
  heldReason,
  heldVerb,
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
import type { ShownCheck, TaskGuidance } from '../lib/task-standing';
import { availableTransitions } from '../lib/transitions';
import { ruleChange, taskCheck, taskException, taskGuidanceRead } from '../test/guidance-fixtures';

const standing = (over: Partial<TaskStanding> = {}): TaskStanding => ({
  edited: false,
  rules_changed: 0,
  state: 'outdated',
  ...over,
});
const NEVER = standing({ state: 'never_checked' });
const task = (lifecycle: EngineNode['lifecycle'], guidance?: TaskStanding) => ({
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

  test('an unfinished task shows it, and one that is current or has nothing to check does not', () => {
    const at = standing({ rules_changed: 1 });
    expect(openStanding(task('todo', at))).toBe(at);
    expect(openStanding(task('staged', at))).toBe(at);
    expect(openStanding(task('done', at))).toBeUndefined();
    expect(openStanding(task('abandoned', at))).toBeUndefined();
    for (const state of ['current', 'nothing_to_check'] as const) {
      expect(openStanding(task('todo', standing({ state })))).toBeUndefined();
    }
    expect(openStanding(task('todo'))).toBeUndefined();
  });
});

const RULES = standing({ rules_changed: 2 });
const EDITED = standing({ edited: true });

// docs/schema/task-checks.md, "Where a check is needed".
test.each([
  ['todo', NEVER, ['start'], true],
  ['todo', RULES, ['start'], true],
  ['todo', EDITED, ['start'], true],
  ['queued', RULES, ['start', 'done'], true],
  ['in_progress', NEVER, ['done'], true],
  ['in_progress', RULES, ['done'], true],
  ['in_progress', EDITED, [], false],
  ['under_review', RULES, ['stage', 'done'], true],
  ['under_review', EDITED, [], false],
  ['staged', NEVER, [], true],
  ['staged', RULES, [], true],
  ['staged', EDITED, [], false],
  ['abandoned', NEVER, ['reopen'], true],
  ['abandoned', EDITED, ['reopen'], true],
  ['done', RULES, [], false],
  ['todo', standing({ state: 'current' }), [], false],
  ['in_progress', standing({ state: 'nothing_to_check' }), [], false],
] as const)(
  '%s, %o: of the verbs offered holds %j, and has a banner: %p',
  (lifecycle, at, verbs, banner) => {
    const node = task(lifecycle, at);
    const offered = availableTransitions(lifecycle === 'todo' ? 'ready' : lifecycle);
    const held = offered.filter(({ verb }) => heldVerb(node, verb) !== undefined);
    expect(held.map(({ verb }) => verb)).toStrictEqual([...verbs]);
    expect(bannerStanding(node)).toBe(banner ? at : undefined);
  },
);

test('a held control names its verb as it is labelled', () => {
  expect(heldReason('Stage', RULES)).toBe(
    'Stage is held: 2 rules have changed since this task was checked.',
  );
  expect(heldReason('Approve', NEVER)).toBe(
    'Approve is held: this task was never checked against the rules.',
  );
  expect(heldReason('Reopen', EDITED)).toBe(
    'Reopen is held: this task was edited since its check.',
  );
});

describe('the banner’s prose', () => {
  const at = (lifecycle: EngineNode['lifecycle']) => ({ ...TEXT, lifecycle });
  const READY = at('todo');
  const CAN = 'An agent can do that, or you can clear the check here with a reason.';
  const edited = taskGuidanceRead({
    check: { ...taskCheck(), description: 'Old.', title: TEXT.title },
    edited: true,
  });

  test.each<[EngineNode['lifecycle'], TaskStanding, string]>([
    [
      'in_progress',
      RULES,
      `Stage and Mark done are held until these are checked against the work. ${CAN}`,
    ],
    [
      'under_review',
      standing({ edited: true, rules_changed: 1 }),
      `Stage and Mark done are held until this is checked against the work. The description has changed too. ${CAN}`,
    ],
    [
      'in_progress',
      NEVER,
      'Stage and Mark done are held until an agent checks the work against all 4 rules in force.',
    ],
    [
      'staged',
      RULES,
      `Nothing is held. The work is accepted, and this is a chance to check it before the merge. ${CAN}`,
    ],
    [
      'staged',
      NEVER,
      'Nothing is held. The work is accepted, and this is a chance to check it before the merge. An agent can do that.',
    ],
    [
      'abandoned',
      standing({ rules_changed: 1 }),
      `Reopen is held until this is checked against the task. ${CAN}`,
    ],
    [
      'abandoned',
      EDITED,
      `The description has changed. Reopen is held until the task is checked against the rules again. ${CAN}`,
    ],
    ['abandoned', NEVER, 'Reopen is held until an agent checks this against all 4 rules in force.'],
  ])('%s, %o', (lifecycle, how, says) => {
    expect(standingProse(how, at(lifecycle), { ...edited, rules_in_force: 4 })).toBe(says);
  });

  test('a phone’s review names Approve, and a cleared check says what it freed', () => {
    expect(standingProse(RULES, at('under_review'), edited, 'Approve')).toStartWith(
      'Stage and Approve are held until',
    );
    expect(
      (['queued', 'in_progress', 'under_review', 'staged', 'abandoned'] as const).map(
        clearingTitle,
      ),
    ).toEqual([
      'Clear this task to start?',
      'Clear this task to be accepted?',
      'Clear this task to be accepted?',
      'Clear this task before the merge?',
      'Clear this task to reopen?',
    ]);
    expect(clearedProse('todo')).toBe(
      'Your reason is kept with the check, and Start is no longer held.',
    );
    expect(clearedProse('under_review', 'Approve')).toBe(
      'Your reason is kept with the check, and Stage and Approve are no longer held.',
    );
    expect(clearedProse('staged')).toBe('Your reason is kept with the check.');
  });

  test('a task never checked names the agent alone, and every rule it is checked against', () => {
    expect(standingProse(NEVER, READY, undefined)).toContain('against every rule in force,');
    const read = taskGuidanceRead({ rules_in_force: 10, state: 'never_checked' });
    expect(standingProse(NEVER, READY, read)).toBe(
      'Start is held until an agent checks this against all 10 rules in force, which it does when it picks the task up. Its place in the queue stays the same.',
    );
    expect(standingProse(NEVER, READY, { ...read, rules_in_force: 1 })).toContain(
      'against the one rule in force,',
    );
  });

  test('an edited task says which text changed, alone or beside changed rules', () => {
    const read = taskGuidanceRead({
      check: { ...taskCheck(), description: 'Old.', title: TEXT.title },
      edited: true,
    });
    expect(standingProse(standing({ edited: true }), READY, read)).toStartWith(
      'The description has changed. Start is held until the task is checked against the rules again.',
    );
    expect(standingProse(standing({ edited: true, rules_changed: 1 }), READY, read)).toStartWith(
      'Start is held until this is checked against the task, whose description has changed too. An agent',
    );
    const both = { ...read, check: { ...taskCheck(), description: 'Old.', title: 'Old' } };
    expect(standingProse(standing({ edited: true }), READY, both)).toStartWith(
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

const reading = (changes: TaskGuidance['changes']): ShownCheck => ({
  lifecycle: 'todo',
  read: taskGuidanceRead({ changes }),
  text: TEXT,
});

test('a refused check says which rules and texts moved, and when nothing is left to clear', () => {
  const seen = ruleChange({ rule: 'AUR-g1' });
  const late = ruleChange({ rule: 'AUR-g9' });
  const again = { ...seen, now: { ...seen.now!, version: 3 } };
  const was = reading([seen]);
  const now = {
    ...reading([again, late]),
    text: { ...TEXT, title: 'Say which rows it skipped' },
  };
  const moved = movedSinceShown(was, now);
  expect(moved.rules).toStrictEqual([again, late]);
  expect(moved.texts.map(({ label }) => label)).toStrictEqual(['Title']);
  expect(moved.settled).toBe(false);
  expect(movedSinceShown(was, was)).toStrictEqual({
    ended: [],
    gone: [],
    granted: [],
    rules: [],
    settled: false,
    texts: [],
  });
  expect(
    movedSinceShown(was, { ...was, read: taskGuidanceRead({ state: 'current' }) }).settled,
  ).toBe(true);
  // A done task takes no check, however it stands.
  expect(movedSinceShown(was, { ...was, lifecycle: 'done' }).settled).toBe(true);
});

const standingWith = (...exceptions: TaskGuidance['exceptions']) => ({
  ...reading([]),
  read: taskGuidanceRead({ changes: [], exceptions }),
});
const between = (was: ShownCheck, now: ShownCheck) => {
  const moved = movedSinceShown(was, now);
  expect(hasMoved(moved)).toBe(moved.granted.length + moved.ended.length > 0);
  return [moved.granted, moved.ended];
};

test('an exception moved when it was granted, ended, or granted again on other terms', () => {
  const [first, other] = [taskException(), taskException({ rule: 'MMR-g8' })];
  const was = standingWith(first);
  expect(between(was, standingWith({ ...first, version: 3 }))).toStrictEqual([[], []]);
  expect(between(was, standingWith(first, other))).toStrictEqual([[other], []]);
  expect(between(was, standingWith())).toStrictEqual([[], [first]]);
  // A restore can bring its check's number back with another reason.
  for (const again of [
    { ...first, check: 3 },
    { ...first, reason: 'For good.' },
  ]) {
    expect(between(was, standingWith(again))).toStrictEqual([[again], []]);
  }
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
