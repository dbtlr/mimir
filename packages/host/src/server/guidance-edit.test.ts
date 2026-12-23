import { describe, expect, test } from 'bun:test';

import {
  draftInput,
  editBase,
  movedSince,
  reasonEdited,
  sameText,
  textReady,
} from '../components/guidance-edit-model';
import type { EditBase } from '../components/guidance-edit-model';
import { draft, rule } from '../test/guidance-fixtures';

const baseOf = (over: Parameters<typeof rule>[0] = {}): EditBase => {
  const base = editBase(rule(over));
  if (base === undefined) {
    throw new Error('the rule has no text to edit');
  }
  return base;
};
const held = (over: Parameters<typeof draft>[0] = {}) =>
  baseOf({ draft: draft(over), held_by: 'MMR-c1' });
const RETIRING = {
  action: 'retire',
  applies_to: null,
  title: null,
  why: null,
  wording: null,
} as const;

describe('what an edit starts from', () => {
  test('the wording in force while the rule is free, and the draft once a change holds it', () => {
    expect(baseOf()).toMatchObject({ held: null, text: { wording: rule().version?.wording } });
    expect(held({ edit: 3 })).toMatchObject({
      held: { change: 'MMR-c1', edit: 3 },
      text: { wording: draft().wording },
    });
  });

  test('the wording in force over a draft that retires the rule', () => {
    expect(held(RETIRING)).toMatchObject({
      retires: true,
      text: { wording: rule().version?.wording },
    });
  });

  test('nothing for a retired rule, or a proposed one no change holds', () => {
    expect(editBase(rule({ state: 'retired', version: null }))).toBeUndefined();
    expect(editBase(rule({ state: 'proposed', version: null }))).toBeUndefined();
  });
});

describe('the draft a save sends', () => {
  test('over a held draft, only the words that changed, on the edit it was made over', () => {
    const base = held({ edit: 3 });
    expect(draftInput('MMR-g7', base, { ...base.text, wording: 'One owner. ' })).toEqual({
      edit: 3,
      rule: 'MMR-g7',
      wording: 'One owner.',
    });
    expect(draftInput('MMR-g7', base, { ...base.text, wording: `${base.text.wording}\n` })).toBe(
      undefined,
    );
  });

  test('over a draft that retires the rule, a reword, even with no word changed', () => {
    const base = held(RETIRING);
    expect(draftInput('MMR-g7', base, base.text)).toEqual({
      action: 'reword',
      edit: 1,
      rule: 'MMR-g7',
    });
  });

  test('a proposed rule whose change closed is added again, whole and under its own id', () => {
    const base: EditBase = { ...held(), held: null, version: null };
    expect(draftInput('MMR-g7', base, base.text)).toEqual({
      action: 'add',
      rule: 'MMR-g7',
      ...base.text,
    });
  });
});

describe('what moved while the operator wrote', () => {
  const NEWER = 'Each store has one owner, and it is a host.';

  test('nothing, while the draft is the one the sheet opened on', () => {
    expect(movedSince(held(), held(), undefined)).toBeUndefined();
    expect(movedSince(baseOf(), baseOf(), undefined)).toBeUndefined();
  });

  test('a newer draft, with the text it now has and the one it replaced', () => {
    expect(movedSince(held(), held({ edit: 2, wording: NEWER }), undefined)).toMatchObject({
      newer: { against: draft().wording, wording: NEWER },
      replaces: true,
      title: 'This draft changed while you were writing',
    });
  });

  test.each([
    ['another change took it up', baseOf(), held({ wording: NEWER }), undefined, true],
    [
      'its change was approved',
      held(),
      baseOf({ current_version: 2 }),
      { lifecycle: 'approved', title: 'One owner' } as const,
      false,
    ],
    [
      'it left its change',
      held(),
      baseOf(),
      { lifecycle: 'open', title: 'One owner' } as const,
      false,
    ],
  ])('%s', (_name, before, now, change, replaces) => {
    const moved = movedSince(before, now, change);
    expect(moved?.replaces).toBe(replaces);
    expect(moved?.newer?.wording).toBe(now.text.wording);
  });

  test('a version settled over the one the sheet opened on', () => {
    const now = baseOf();
    const { version } = now;
    if (version === null) {
      throw new Error('the rule is in force');
    }
    expect(
      movedSince(baseOf(), { ...now, version: { ...version, version: 2 } }, undefined)?.says,
    ).toContain('v2 is now in force');
  });
});

test('blank space around words is no edit, and a field of blanks is not ready', () => {
  const { text } = baseOf();
  expect(sameText(text, { ...text, applies_to: ` ${text.applies_to}\n` })).toBe(true);
  expect(reasonEdited({ from: 'Why.', text: 'Why. ' })).toBe(false);
  expect(textReady({ ...text, why: ' ' })).toBe(false);
});
