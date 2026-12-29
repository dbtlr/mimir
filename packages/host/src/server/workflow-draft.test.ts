import { describe, expect, it } from 'bun:test';

import {
  changedPlaces,
  draftFaults,
  draftOf,
  mergeDraft,
  onlyLayoutChanged,
  placeName,
  placesOf,
  settingsOf,
  withValue,
} from '../lib/workflow-draft';
import type { WorkflowPlace } from '../lib/workflow-draft';
import { workflowSettings } from '../test/workflow-fixtures';

/*
 * A workflow draft: what the operator has typed over the settings it was opened
 * from, and what becomes of it when those settings move on.
 */

const names = (places: readonly WorkflowPlace[]) => places.map(placeName);
const JUDGE: WorkflowPlace = { part: 'judge_model', step: 'review' };
const GROUP: WorkflowPlace = { part: 'group_merge_method', step: 'deliver' };
const SKILL: WorkflowPlace = { part: 'skill', step: 'review' };
const EXTRA: WorkflowPlace = { part: 'instructions', step: 'review' };

describe('a workflow draft', () => {
  it('lists each step’s places with its own fields under it', () => {
    expect(names(placesOf('review'))).toStrictEqual([
      'review.skill',
      'review.instructions',
      'reviewer_model',
      'judge_model',
    ]);
    expect(names(placesOf('close'))).toStrictEqual(['close.skill', 'close.instructions']);
  });

  it('keeps the extra instructions and the typed skill while the method switches both ways', () => {
    const saved = workflowSettings({
      steps: { review: { instructions: 'Check a phone.', skill: 'console-review' } },
    });
    const byDefault = withValue(draftOf(saved), SKILL, null);
    expect(settingsOf(byDefault).steps.review).toStrictEqual({
      instructions: 'Check a phone.',
      skill: null,
    });
    const again = { ...byDefault, steps: { ...byDefault.steps } };
    again.steps.review = { ...again.steps.review, replaced: true };
    expect(settingsOf(again)).toStrictEqual(saved);
  });

  it('counts nothing changed for text that stores the same', () => {
    const saved = workflowSettings({ steps: { groom: { instructions: 'Ask.' } } });
    const draft = withValue(draftOf(saved), { part: 'instructions', step: 'groom' }, 'Ask.\n');
    expect(changedPlaces(saved, settingsOf(draft))).toStrictEqual([]);
  });

  it.each([
    [SKILL, '', 'Name the skill that replaces the default.'],
    [SKILL, 'two words', 'A skill name has no spaces.'],
    [SKILL, '-review', /starts with a letter or digit/u],
    [JUDGE, 'gpt 6', 'A model ID has no spaces.'],
    [JUDGE, 'gpt–6', /plain keyboard characters/u],
  ])('says what is wrong with %o set to “%s”', (place, value, text) => {
    const faults = draftFaults(withValue(draftOf(workflowSettings()), place, value));
    expect(faults.map((each) => each.place)).toStrictEqual([place]);
    expect(faults[0]?.text).toMatch(text);
  });

  it('finds no fault in a namespaced skill or an exact model ID', () => {
    const draft = withValue(
      withValue(draftOf(workflowSettings()), SKILL, 'apps/web:review'),
      JUDGE,
      ' vendor/gpt-6.2[1m] ',
    );
    expect(draftFaults(draft)).toStrictEqual([]);
    expect(settingsOf(draft).fields.judge_model).toBe('vendor/gpt-6.2[1m]');
  });
});

describe('onlyLayoutChanged', () => {
  it.each([
    ['a paragraph break', 'Check a phone.', 'Check a\n\nphone.', true],
    ['an indent', '- Phone\n- Tablet', '- Phone\n  - Tablet', true],
    ['a word', 'Check a phone.', 'Check a\n\ntablet.', false],
    ['nothing', 'Check a phone.', 'Check a phone.', false],
    ['the first words', null, 'Check a phone.', false],
  ])('reads %s', (_, was, is, only) => {
    const saved = workflowSettings({ steps: { review: { instructions: was } } });
    const settings = workflowSettings({ steps: { review: { instructions: is } } });
    expect(onlyLayoutChanged({ saved, settings }, EXTRA)).toBe(only);
  });
});

describe('mergeDraft', () => {
  const base = workflowSettings({ fields: { judge_model: 'gpt-6.1-sol' } });
  const draft = withValue(withValue(draftOf(base), JUDGE, 'gpt-6.2-sol'), EXTRA, 'Check a phone.');

  it('keeps the draft’s changes over newer settings, and says what came in and what both changed', () => {
    const latest = workflowSettings({
      fields: { group_merge_method: 'merge', judge_model: 'claude-opus-5-6' },
    });
    const merged = mergeDraft(base, draft, latest);
    expect(names(changedPlaces(latest, settingsOf(merged.draft)))).toStrictEqual([
      'review.instructions',
      'judge_model',
    ]);
    expect(merged.incoming).toStrictEqual([{ place: GROUP, value: 'merge' }]);
    expect(merged.clashes).toStrictEqual([
      { mine: 'gpt-6.2-sol', place: JUDGE, settled: false, theirs: 'claude-opus-5-6' },
    ]);
  });

  it('asks nothing about a place both set alike', () => {
    const latest = workflowSettings({ fields: { judge_model: 'gpt-6.2-sol' } });
    const merged = mergeDraft(base, draft, latest);
    expect(merged.clashes).toStrictEqual([]);
    expect(names(changedPlaces(latest, settingsOf(merged.draft)))).toStrictEqual([
      'review.instructions',
    ]);
  });

  it('keeps a cleared override cleared', () => {
    const latest = workflowSettings({
      fields: { group_merge_method: 'squash', judge_model: 'gpt-6.1-sol' },
    });
    const merged = mergeDraft(base, withValue(draftOf(base), JUDGE, null), latest);
    expect(settingsOf(merged.draft).fields).toStrictEqual({
      ...latest.fields,
      judge_model: null,
    });
  });
});
