import { describe, expect, test } from 'bun:test';

import type { EngineChange, EngineCheck } from '../api/guidance-queries';
import {
  approveLabel,
  approveQuestion,
  changeRowWord,
  changeStanding,
  changeWord,
  checkSummary,
  editableDrafts,
  gapsHeading,
  inForceTitle,
  openGaps,
  reviewLabel,
  runningCheck,
} from '../lib/guidance-change';
import { agentAsk, agentMessage } from '../lib/guidance-message';
import { change, check, draft, finding } from '../test/guidance-fixtures';

const reworded = draft();
const added = draft({ action: 'add', base_version: null, rule: 'MMR-g13' });
const retired = draft({ action: 'retire', rule: 'MMR-g11', title: null, wording: null });

describe('where a change stands', () => {
  test.each<[string, Partial<EngineChange>, string, string]>([
    ['no check', {}, 'needs_check', 'Needs a check'],
    ['a check running', { state: 'being_checked' }, 'being_checked', 'Being checked'],
    [
      'a check that counts, with one finding unanswered',
      { checks: [check({ findings: [finding()] })] },
      'gaps_to_answer',
      '1 gap to answer',
    ],
    [
      'an earlier check with gaps under a clean one',
      {
        checks: [
          check({ number: 2, revision: 2 }),
          check({ current: false, findings: [finding(), finding({ number: 2 })] }),
        ],
        revision: 2,
      },
      'gaps_to_answer',
      '2 gaps to answer',
    ],
    [
      // An edit decides what comes next, whatever is still unanswered.
      'an edit after a check with a gap',
      { checks: [check({ findings: [finding()] })], revision: 2, state: 'changed_since_check' },
      'changed_since_check',
      'Changed after its check',
    ],
    ['a clean check', { state: 'awaiting_operator' }, 'awaiting_operator', 'Your call'],
    ['a decline', { lifecycle: 'declined', state: 'declined' }, 'declined', 'Declined'],
  ])('%s', (_name, over, standing, word) => {
    const each = change(over);
    expect(changeStanding(each)).toBe(standing as ReturnType<typeof changeStanding>);
    expect(changeWord(each)).toBe(word);
  });

  test('a list row, which has no checks to read, says it could be either', () => {
    expect(changeRowWord({ state: 'needs_check' })).toBe('Needs a check or an answer');
    expect(changeRowWord({ state: 'awaiting_operator' })).toBe('Your call');
  });

  test('a gap can be called fixed only once the wording has moved past its check', () => {
    const checks = [check({ findings: [finding(), finding({ answer: 'left_open', number: 2 })] })];
    expect(openGaps(change({ checks })).map((gap) => gap.fixable)).toEqual([false]);
    expect(openGaps(change({ checks, revision: 2 })).map((gap) => gap.fixable)).toEqual([true]);
  });

  test('only an open change has rules to edit, and never one it retires', () => {
    const drafts = [reworded, added, retired];
    expect(editableDrafts(change({ drafts })).map((each) => each.rule)).toEqual([
      'MMR-g7',
      'MMR-g13',
    ]);
    expect(editableDrafts(change({ drafts, lifecycle: 'declined', state: 'declined' }))).toEqual(
      [],
    );
  });

  test('the check running is the newest that counts', () => {
    const running = check({ findings: [], finished_at: null, number: 2 });
    const checks: EngineCheck[] = [running, check({ current: false })];
    expect(runningCheck(change({ checks, state: 'being_checked' }))).toBe(running);
    expect(runningCheck(change({ checks, state: 'awaiting_operator' }))).toBeUndefined();
  });
});

describe('labels that follow the count', () => {
  test.each([
    [1, 'Review the rule', 'Approve', 'Approve the rule?', 'One gap to answer'],
    [2, 'Review both rules', 'Approve both', 'Approve both rules?', 'Two gaps to answer'],
    [
      3,
      'Review all three rules',
      'Approve all three',
      'Approve all three rules?',
      'Three gaps to answer',
    ],
    [12, 'Review all 12 rules', 'Approve all 12', 'Approve all 12 rules?', '12 gaps to answer'],
  ])('%d', (count, review, approve, question, gaps) => {
    expect(reviewLabel(count)).toBe(review);
    expect(approveLabel(count)).toBe(approve);
    expect(approveQuestion(count)).toBe(question);
    expect(gapsHeading(count)).toBe(gaps);
  });

  test('the approved heading never says a retired rule is in force', () => {
    expect(inForceTitle([reworded])).toBe('The rule is in force');
    expect(inForceTitle([reworded, added])).toBe('Both rules are in force');
    expect(inForceTitle([added, retired])).toBe('The change is in force');
  });
});

describe('what the checks found, in words', () => {
  const fixed = finding({ answer: 'fixed' });
  const left = finding({ answer: 'left_open', number: 2 });

  test.each<[string, EngineCheck[], string | undefined]>([
    ['nothing finished', [check({ finished_at: null })], undefined],
    ['a clean check', [check()], 'A fresh agent read it as intended in 1 of 1 case.'],
    [
      'one gap, fixed',
      [check({ findings: [fixed] })],
      'A fresh agent read it as intended in 1 of 1 case. It found 1 gap, now fixed.',
    ],
    [
      'gaps answered both ways',
      [check({ findings: [fixed, left] })],
      'A fresh agent read it as intended in 1 of 1 case. It found 2 gaps, one fixed and one left as it is.',
    ],
    [
      'an earlier check’s gap',
      [check({ number: 2 }), check({ current: false, findings: [fixed] })],
      'A fresh agent read it as intended in 1 of 1 case. An earlier check found 1 gap, now fixed.',
    ],
  ])('%s', (_name, checks, words) => {
    expect(checkSummary({ checks })).toBe(words);
  });
});

describe('the message to the agent', () => {
  const sentBack = { at: new Date(), check: 1, reason: ' Say what happens to an archived task. ' };

  test.each<[string, Partial<EngineChange>, ReturnType<typeof agentAsk>]>([
    ['never checked', {}, 'check'],
    ['a first check that has not come back', { checks: [check({ finished_at: null })] }, 'check'],
    ['edited after its check', { checks: [check()], revision: 2 }, 'recheck'],
    ['sent back', { checks: [check()], sent_back: sentBack }, 'revise'],
    ['sent back, then revised', { checks: [check()], revision: 2, sent_back: sentBack }, 'recheck'],
    [
      'sent back, then checked again as it stood',
      { checks: [check({ finished_at: null, number: 2 }), check()], sent_back: sentBack },
      'recheck',
    ],
  ])('%s', (_name, over, ask) => {
    expect(agentAsk(change(over))).toBe(ask);
  });

  test.each<[string, Partial<EngineChange>]>([
    ['check', {}],
    ['recheck', { checks: [check()], revision: 2 }],
    ['revise', { checks: [check()], sent_back: sentBack }],
  ])('%s names the change, has it loaded, and says who may check and with what', (_ask, over) => {
    const message = agentMessage(change({ ...over, drafts: [reworded, added] }));
    expect(message).toContain('MMR-c1, “Only a host owns a board’s store”');
    expect(message).toContain('It changes MMR-g7 and MMR-g13 together.');
    expect(message).toContain('Load MMR-c1 from Mimir');
    expect(message).toContain('wrote none of');
    expect(message).toContain('start_check');
    expect(message).toMatch(
      /T3CODE_THREAD_ID as session, t3 as harness, and T3CODE_ENVIRONMENT_ID as host/u,
    );
    expect(message).toMatch(/[Dd]on’t approve it\.$/u);
  });

  test('carries the operator’s reason after a Send back, and still once the drafts were revised', () => {
    const quoted = 'The operator sent it back: “Say what happens to an archived task.”';
    expect(agentMessage(change({ checks: [check()], sent_back: sentBack }))).toContain(quoted);
    expect(agentMessage(change({ checks: [check()], revision: 2, sent_back: sentBack }))).toContain(
      'had sent it back: “Say what happens to an archived task.”',
    );
  });
});
