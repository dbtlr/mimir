import { describe, expect, test } from 'bun:test';

import type { EngineChange } from '../api/guidance-queries';
import { momentName, momentPhrase } from '../lib/day-folds';
import {
  checkOverdue,
  editedAt,
  fieldChanges,
  heldFor,
  lateEdit,
  movedNotice,
  movedSince,
  ruleEffect,
} from '../lib/guidance-review';
import { change, check, draft, finding, rule } from '../test/guidance-fixtures';

const base = rule().version ?? undefined;
const opened = change({ checks: [check()], settled_checks: 1, state: 'awaiting_operator' });
const over = (more: Partial<EngineChange>): EngineChange => ({ ...opened, ...more });
const waits = 'Each store has one owner, the host that owns it.';

describe('what moved under a walkthrough', () => {
  test('nothing, while the revision and the settled checks are the ones it opened with', () => {
    expect(movedSince(opened, over({ follow_ups: [], updated_at: new Date() }))).toBeNull();
    // A second check that is still running has settled nothing.
    const running = check({ finished_at: null, number: 2 });
    expect(movedSince(opened, over({ checks: [running, ...opened.checks] }))).toBeNull();
  });

  test('an edit names each rule whose text differs, one that joined, and one that left', () => {
    const [kept] = opened.drafts;
    const joined = draft({ action: 'add', base_version: null, rule: 'MMR-g13' });
    const moved = movedSince(
      over({ drafts: [draft(), draft({ rule: 'MMR-g6' }), draft({ rule: 'MMR-g2' })] }),
      over({
        drafts: [draft({ edit: 2, wording: waits }), draft({ rule: 'MMR-g2' }), joined],
        revision: 2,
        state: 'changed_since_check',
      }),
    );
    expect(moved).toMatchObject({ kind: 'edited', own: {}, words: 1 });
    expect(moved?.kind === 'edited' && moved.rules).toEqual([
      { after: draft({ edit: 2, wording: waits }), before: kept, rule: 'MMR-g7' },
      { after: joined, before: undefined, rule: 'MMR-g13' },
      { after: undefined, before: draft({ rule: 'MMR-g6' }), rule: 'MMR-g6' },
    ]);
  });

  test('an edit of the change’s own reason is an edit too', () => {
    expect(movedSince(opened, over({ reason: 'Because.', revision: 2 }))).toMatchObject({
      own: { reason: { after: 'Because.', before: opened.reason } },
      rules: [],
      words: 0,
    });
  });

  test.each<[string, Partial<EngineChange>, string]>([
    ['a ruling made elsewhere', { lifecycle: 'approved', state: 'approved' }, 'closed'],
    [
      'a check that finished clean',
      { checks: [check({ number: 2 }), check()], settled_checks: 2 },
      'checked',
    ],
    [
      'a check that finished with a gap',
      { checks: [check({ findings: [finding()], number: 2 }), check()], state: 'needs_check' },
      'checked',
    ],
    [
      'a send back',
      { sent_back: { at: new Date(), check: 1, reason: 'Say which.' }, state: 'needs_check' },
      'sent_back',
    ],
  ])('%s', (_name, more, kind) => {
    expect(movedSince(opened, over(more))?.kind).toBe(kind as 'closed');
  });
});

/** What the refused screen says once one word of the draft has changed, with `more` of the change. */
const edited = (more: Partial<EngineChange>) => {
  const live = over({
    drafts: [draft({ wording: waits })],
    revision: 2,
    state: 'changed_since_check',
    ...more,
  });
  const moved = movedSince(opened, live);
  return moved === null || moved.kind === 'closed' ? undefined : movedNotice(moved, live);
};

describe('what the refused screen says and offers', () => {
  test('an edit that needs a check asks for one', () => {
    expect(edited({})).toEqual({
      next: { kind: 'send', label: 'Send for a new check' },
      text: 'Nothing was approved. One word changed while you were reading, so it needs a new check.',
      title: 'Changed after its check',
    });
  });

  test('an edit already checked again offers the reading, not another check', () => {
    expect(edited({ state: 'awaiting_operator' })).toMatchObject({
      next: { kind: 'again', label: 'Review it again' },
      title: 'Changed while you were reading',
    });
    expect(edited({ state: 'being_checked' })?.next.kind).toBe('page');
  });

  test('an edit whose new check left a gap asks for the answer, not another check', () => {
    const found = check({ findings: [finding()], number: 2, revision: 2 });
    expect(edited({ checks: [found, check()], state: 'needs_check' })).toEqual({
      next: { kind: 'gaps', label: 'Answer the gap' },
      text: 'Nothing was approved. One word changed while you were reading, and a new check has one gap to answer.',
      title: 'Changed while you were reading',
    });
  });

  test('a second check with a gap leads to the gap', () => {
    const live = over({
      checks: [check({ findings: [finding()], number: 2 }), check()],
      state: 'needs_check',
    });
    const moved = movedSince(opened, live);
    expect(moved?.kind === 'checked' && movedNotice(moved, live).next).toEqual({
      kind: 'gaps',
      label: 'Answer the gap',
    });
  });
});

describe('what approving does to a rule', () => {
  test('a reword counts its words and names the other fields it changes', () => {
    if (base === undefined) {
      throw new Error('the fixture rule has a version');
    }
    const longer = `${base.wording} It never waits.`;
    expect(ruleEffect(draft({ wording: longer }), base)).toBe('Adds 3 words.');
    expect(
      ruleEffect(draft({ applies_to: 'Hosts', title: 'One owner', wording: longer }), base),
    ).toBe('Adds 3 words. Changes its title and what it applies to.');
    expect(ruleEffect(draft({ wording: base.wording }), base)).toBe('Its text stays the same.');
    expect(ruleEffect(draft({ wording: `> ${base.wording}` }), base)).toBe(
      'Changes the layout of its wording, not the words.',
    );
    expect(fieldChanges(draft({ why: 'Because.' }), base)).toEqual([
      { after: 'Because.', before: base.why, field: 'why', label: 'Why it exists' },
    ]);
  });

  test('a new rule and a retired one say so', () => {
    expect(ruleEffect(draft({ action: 'add', base_version: null }), null)).toBe(
      'A new rule, in force once you approve.',
    );
    expect(ruleEffect(draft({ action: 'retire', wording: null }), base)).toBe(
      'Retired. It stays in history.',
    );
  });
});

/** What a check read of the change, with its rule's wording as `wording`. */
const read = (wording: string) => ({
  drafts: [{ ...draft(), wording }],
  reason: opened.reason,
  title: opened.title,
});

describe('an edit after the check', () => {
  test('quotes what the check read and what it says now', () => {
    const late = change({ drafts: [draft({ wording: 'It may wait for the host.' })] });
    expect(lateEdit(late, read('It may refuse for the host.'))).toBe(
      'read “refuse for the host.” It now says “wait for the host.”',
    );
    expect(lateEdit(late, read('It may wait.'))).toContain('It now says');
  });

  test('says so plainly when it cannot quote', () => {
    expect(lateEdit(change(), undefined)).toBe('read an earlier draft.');
    expect(lateEdit(change(), read(draft().wording ?? ''))).toBe('read an earlier draft.');
  });

  test('is dated by the draft that moved last', () => {
    const at = new Date('2026-12-23T15:02:00Z');
    expect(editedAt(change({ drafts: [draft(), draft({ updated_at: at })] }))).toEqual(at);
  });

  test('has no date when no draft moved after the check that read an earlier revision', () => {
    expect(editedAt(change({ checks: [check()], revision: 2 }))).toBeUndefined();
    expect(editedAt(change({ checks: [check()] }))).toEqual(draft().updated_at);
  });
});

describe('a check that has not come back', () => {
  const started = new Date('2026-12-22T16:10:00Z');
  const after = (minutes: number) => started.getTime() + minutes * 60_000;

  test('is overdue from an hour, and says how long it has been', () => {
    expect(checkOverdue(started, after(59))).toBe(false);
    expect(checkOverdue(started, after(60))).toBe(true);
    expect(heldFor(started, after(60))).toBe('1 hour');
    expect(heldFor(started, after(22 * 60 + 40))).toBe('22 hours');
    expect(heldFor(started, after(49 * 60))).toBe('2 days');
  });

  test('is named by its time today and by its day before that', () => {
    const now = Date.parse('2026-12-23T18:00:00Z');
    const today = new Date('2026-12-23T14:20:00Z');
    const older = new Date('2026-11-23T09:14:00Z');
    expect([today, started, older].map((at) => momentName(at, 'UTC', now))).toEqual([
      '14:20',
      'yesterday, 16:10',
      '23 November, 09:14',
    ]);
    expect([today, started, older].map((at) => momentPhrase(at, 'UTC', now))).toEqual([
      'at 14:20',
      'yesterday at 16:10',
      'on 23 November at 09:14',
    ]);
  });
});
