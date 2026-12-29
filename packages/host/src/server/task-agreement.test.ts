import { describe, expect, mock, test } from 'bun:test';

import {
  agreedWords,
  answersOffered,
  isAsShown,
  mayBegin,
  movedBetween,
  priorText,
  standingOf,
  startTerms,
} from '../lib/agreement';
import { pickupHolds, sendPickupAnswer } from '../lib/pickup-answer';
import type { PickupHost } from '../lib/pickup-answer';
import { taskPickup } from '../test/pickup-fixtures';
import type { PickupSpec } from '../test/pickup-fixtures';

/* What a task's agreement lets the operator answer, and how one answer ends. */

const TEXT = { description: 'Read a CSV file.', id: 'MMR-7', title: 'Read CSV' };
const pickup = (spec: Partial<PickupSpec> = {}) => taskPickup({ ...TEXT, ...spec });
const GROUP = { id: 'MMR-d1', others: ['MMR-8', 'MMR-9'], title: 'Imports' };
const MINE = { merge_by: 'operator', method: 'squash', target: 'main' } as const;

describe('where a task stands', () => {
  test.each([
    ['missing', {}],
    ['noted', { legacy: {} }],
    ['changed', { answer: { title: 'Read a file' } }],
    ['approved', { answer: {} }],
    ['approved', { answer: {}, changed: ['group confirmation'], group: GROUP }],
    ['group', { answer: {}, changed: ['membership'], group: GROUP }],
    ['group', { group: GROUP }],
    ['waiting', { answer: {}, group: GROUP, waiting_on: ['MMR-8'] }],
  ] as const)('%s', (standing, spec) => {
    expect(standingOf(pickup(spec as Partial<PickupSpec>))).toBe(standing);
  });

  test('may begin only on an approval that still holds', () => {
    expect(mayBegin(pickup({ answer: { authorized: true } }))).toBe(true);
    expect(mayBegin(pickup({ answer: {} }))).toBe(false);
    expect(mayBegin(pickup({ answer: { authorized: true, title: 'Old' } }))).toBe(false);
  });
});

describe('the terms a form starts with', () => {
  test('never starts delegated on a project’s preference, or on an earlier version’s delegation', () => {
    expect(startTerms(pickup({ proposal: { merge_by: 'agent', method: 'rebase' } }))).toEqual({
      ...MINE,
      method: 'rebase',
    });
    expect(
      startTerms(pickup({ answer: { merge_by: 'agent', target: 'next', title: 'Old' } })),
    ).toEqual({ ...MINE, target: 'next' });
  });

  test('keeps the delegation of an agreement that holds', () => {
    expect(startTerms(pickup({ answer: { merge_by: 'agent' } })).merge_by).toBe('agent');
  });
});

describe('the answers on offer', () => {
  test.each([
    ['an unapproved task', {}, false, ['approve', 'approve_and_start']],
    ['an approved one', { answer: {} }, false, ['authorize']],
    ['its changed terms', { answer: {} }, true, ['approve', 'approve_and_start']],
    ['one that may begin', { answer: { authorized: true } }, false, []],
    // Saving terms on a task that may begin keeps that permission.
    ['its changed terms', { answer: { authorized: true } }, true, ['approve_and_start']],
    ['a group that needs its own answer', { group: GROUP }, false, []],
    ['a task behind another', { answer: {}, group: GROUP, waiting_on: ['MMR-8'] }, false, []],
  ] as const)('%s', (_name, spec, touched, actions) => {
    expect(answersOffered(pickup(spec as Partial<PickupSpec>), touched)).toEqual(actions);
  });
});

test('compares with the approved text, else with what a note kept, and not with equal text', () => {
  expect(priorText(pickup({ answer: { title: 'Old' } }))).toEqual({
    description: TEXT.description,
    title: 'Old',
  });
  expect(priorText(pickup({ legacy: { description: 'Then.', title: 'Read CSV' } }))).toEqual({
    description: 'Then.',
    title: 'Read CSV',
  });
  expect(priorText(pickup({ legacy: {} }))).toBeUndefined();
  expect(priorText(pickup({ answer: {} }))).toBeUndefined();
});

test('says whether a pickup is the one the page’s own words came with', () => {
  expect(isAsShown(pickup(), TEXT)).toBe(true);
  expect(isAsShown(pickup(), { ...TEXT, title: 'Newer' })).toBe(false);
  // A list row reads no description, so nothing says which one is on screen.
  expect(isAsShown(pickup(), { title: TEXT.title })).toBe(false);
  expect(isAsShown(pickup({ description: null }), { title: TEXT.title })).toBe(false);
  // A full read says there is none.
  expect(isAsShown(pickup({ description: null }), { ...TEXT, description: null })).toBe(true);
  expect(isAsShown(pickup(), { ...TEXT, description: null })).toBe(false);
});

test('tells changed words from changed terms, and from anything else that moved', () => {
  const shown = pickup();
  expect(movedBetween(shown, pickup({ description: 'New.' }), 'reading')).toEqual({
    by: 'reading',
    from: { description: TEXT.description, title: TEXT.title },
  });
  expect(movedBetween(shown, pickup({ proposal: { method: 'rebase' } }), 'launch')).toEqual({
    by: 'launch',
    terms: [MINE, { ...MINE, method: 'rebase' }],
  });
  expect(movedBetween(shown, pickup({ version: 'v2' }), 'reading')).toEqual({ by: 'reading' });
  // The words on screen come first, when they were not the ones the version holds.
  const said = { ...TEXT, description: null };
  expect(movedBetween(shown, pickup(), 'launch', [said])).toEqual({ by: 'launch', from: said });
  expect(movedBetween(shown, pickup(), 'launch', [TEXT])).toEqual({ by: 'launch' });
});

describe('sending one answer', () => {
  const approve = { action: 'approve_and_start', terms: MINE } as const;
  const landed = pickup({ answer: { authorized: true }, version: 'v2' });
  const conflict = Object.assign(new Error('MMR-7 changed before pickup'), {
    code: 'conflict',
    name: 'MimirError',
  });
  const host = (over: Partial<PickupHost>): PickupHost => ({
    answer: mock(async () => landed),
    read: mock(async () => landed),
    ...over,
  });

  test('names the version on screen, and all three terms', async () => {
    const h = host({});
    expect(await sendPickupAnswer(h, pickup(), approve)).toEqual({
      kind: 'recorded',
      pickup: landed,
    });
    expect(h.answer).toHaveBeenCalledWith({
      ...MINE,
      action: 'approve_and_start',
      id: 'MMR-7',
      version: 'v1',
    });
  });

  test('hands back what changed when the version is stale', async () => {
    const latest = pickup({ title: 'Read any file', version: 'v2' });
    const h = host({
      answer: mock(async () => {
        throw conflict;
      }),
      read: async () => latest,
    });
    expect(await sendPickupAnswer(h, pickup(), approve)).toEqual({
      kind: 'moved',
      latest,
    });
  });

  test('never sends twice: a lost reply is settled by reading the board', async () => {
    const h = host({
      answer: mock(async () => {
        throw new Error('network');
      }),
    });
    expect(await sendPickupAnswer(h, pickup(), approve)).toMatchObject({
      kind: 'recorded',
    });
    expect(h.answer).toHaveBeenCalledOnce();
  });

  test('settles a press after a lost reply as recorded, though its version is stale by then', async () => {
    const h = host({
      answer: mock(async () => {
        throw conflict;
      }),
    });
    expect(await sendPickupAnswer(h, pickup(), approve)).toMatchObject({
      kind: 'recorded',
    });
  });

  test.each([
    [
      'unread',
      mock(async () => {
        throw new Error('network');
      }),
    ],
    ['unmoved', async () => pickup()],
  ])('says an unanswered send may not be recorded (%s)', async (_name, read) => {
    const h = host({
      answer: mock(async () => {
        throw new Error('network');
      }),
      read,
    });
    const outcome = await sendPickupAnswer(h, pickup(), approve);
    expect(outcome).toMatchObject({ kind: 'failed' });
    expect(outcome.kind === 'failed' && outcome.note).toMatch(/^The host didn’t answer/u);
  });

  test('gives the host’s own reason for a refusal that is not about the version', async () => {
    const refusal = Object.assign(new Error('agree the group first'), {
      code: 'conflict',
      name: 'MimirError',
    });
    const h = host({
      answer: mock(async () => {
        throw refusal;
      }),
      read: async () => pickup(),
    });
    expect(await sendPickupAnswer(h, pickup(), approve)).toEqual({
      kind: 'failed',
      note: 'Not recorded: agree the group first.',
    });
  });

  test('says so when the project stopped asking', async () => {
    const h = host({
      answer: mock(async () => {
        throw conflict;
      }),
      read: async () => null,
    });
    expect(await sendPickupAnswer(h, pickup(), approve)).toEqual({ kind: 'off' });
  });

  describe('what counts as this answer already on the board', () => {
    const AGREED = { merge_by: 'operator', method: 'squash', target: 'main' } as const;
    const authorize = { action: 'authorize' } as const;

    test('the same words, permission, and terms, given from the console', () => {
      expect(pickupHolds(landed, pickup(), approve)).toBe(true);
      expect(pickupHolds(landed, pickup(), { action: 'approve', terms: MINE })).toBe(false);
      expect(
        pickupHolds(landed, pickup(), { ...approve, terms: { ...MINE, target: 'next' } }),
      ).toBe(false);
      expect(pickupHolds(landed, pickup({ title: 'Other words' }), approve)).toBe(false);
    });

    test('never a go-ahead that came with a delegation nobody here saw', () => {
      const shown = pickup({ answer: AGREED });
      const go = (over: object) => pickup({ answer: { ...AGREED, authorized: true, ...over } });
      expect(pickupHolds(go({}), shown, authorize)).toBe(true);
      expect(pickupHolds(go({ merge_by: 'agent' }), shown, authorize)).toBe(false);
      expect(pickupHolds(go({ method: 'rebase' }), shown, authorize)).toBe(false);
      expect(pickupHolds(go({ terms: 'Skip the browser checks.' }), shown, authorize)).toBe(false);
    });

    test('never another device’s answer, whose own terms were not on screen', () => {
      const theirs = pickup({ answer: { authorized: true, caller: 'device:laptop' } });
      expect(pickupHolds(theirs, pickup(), approve)).toBe(false);
    });

    test('never a member’s approval over a group that moved meanwhile', () => {
      const shown = pickup({ answer: { title: 'Old' }, group: GROUP });
      const after = (over: Partial<PickupSpec> = {}) =>
        pickup({ answer: {}, changed: ['group confirmation'], group: GROUP, ...over });
      const member = { action: 'approve' } as const;
      expect(pickupHolds(after(), shown, member)).toBe(true);
      expect(pickupHolds(after({ answer: { merge_by: 'agent' } }), shown, member)).toBe(false);
      expect(pickupHolds(after({ answer: { terms: 'Skip checks.' } }), shown, member)).toBe(false);
      expect(pickupHolds(after({ group: { ...GROUP, others: ['MMR-8'] } }), shown, member)).toBe(
        false,
      );
      expect(pickupHolds(after({ group: { ...GROUP, terms: 'Moved.' } }), shown, member)).toBe(
        false,
      );
    });
  });
});

describe('terms agreed in words', () => {
  const SAID = 'Test imports and exports separately, then round-trip a file.';

  test('are shown when an answer holds some, and not for the console’s own', () => {
    expect(agreedWords(pickup({ answer: { terms: SAID } }))).toEqual({ now: SAID });
    expect(agreedWords(pickup({ answer: {} }))).toBeUndefined();
    expect(agreedWords(pickup())).toBeUndefined();
  });

  test('show the delivery’s own beside the ones agreed, once they part', () => {
    const group = { ...GROUP, terms: 'Test them together.' };
    expect(agreedWords(pickup({ answer: { terms: SAID }, changed: ['terms'], group }))).toEqual({
      now: 'Test them together.',
      was: SAID,
    });
  });

  test('that moved between two versions are part of what moved', () => {
    const shown = pickup({ answer: { terms: SAID } });
    const latest = pickup({ answer: { terms: 'Skip the round trip.' }, version: 'v2' });
    expect(movedBetween(shown, latest, 'reading')).toEqual({ by: 'reading', words: SAID });
  });
});

test('an edit approved elsewhere with a delegation shows both, never the text alone', () => {
  const shown = pickup({ answer: {} });
  const latest = pickup({ answer: { merge_by: 'agent' }, title: 'Read any file', version: 'v2' });
  expect(movedBetween(shown, latest, 'reading')).toMatchObject({
    from: { title: 'Read CSV' },
    terms: [MINE, { ...MINE, merge_by: 'agent' }],
  });
  // An edit alone outdates a delegation: that is the edit's own effect, not new terms.
  const lapsed = pickup({ answer: { merge_by: 'agent', title: 'Read CSV' }, title: 'New' });
  expect(movedBetween(pickup({ answer: { merge_by: 'agent' } }), lapsed, 'reading')).toEqual({
    by: 'reading',
    from: { description: TEXT.description, title: 'Read CSV' },
  });
});
