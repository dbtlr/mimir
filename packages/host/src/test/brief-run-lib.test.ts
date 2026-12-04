import { describe, expect, it } from 'vitest';

import type { AgentBudgetView, BriefRunCard, BriefRunView, SlotHolderView } from '../api/fns/agent';
import { resetText } from '../lib/agent-card';
import { briefRefusalText, briefRunFailure, failureReason, refreshState } from '../lib/brief-run';

/*
 * The Brief tab's run state (MMR-871): whether Refresh can start a run, the
 * line that says why not or that one is writing, and the failed run's banner.
 */

const ZONE = 'Europe/Berlin';
/** 09:00 in Berlin on Friday 4 December 2026. */
const NOW = Date.parse('2026-12-04T08:00:00.000Z');

function run(fields: Partial<BriefRunView> = {}): BriefRunView {
  return {
    endedAt: new Date('2026-12-04T06:12:00.000Z'),
    id: 'run-b',
    outcome:
      'failed: the run did not finish within its time limit (20 minutes) and was stopped; no brief was saved (40 turns; settled 3100000 tokens)',
    stale: false,
    startedAt: new Date('2026-12-04T05:52:00.000Z'),
    state: 'failed',
    trigger: 'schedule',
    ...fields,
  };
}

/** A day's budget with room for a run unless `remainingTokens` says otherwise. */
function budget(remainingTokens = 16_000_000): AgentBudgetView {
  return {
    dailyTokens: 20_000_000,
    remainingTokens,
    resetsAt: new Date('2026-12-04T23:00:00.000Z'),
    runTokens: 4_000_000,
    timezone: ZONE,
    usedTokens: 20_000_000 - remainingTokens,
  };
}

const ready = (
  latest: BriefRunView | null,
  otherRun: SlotHolderView | null = null,
  day: AgentBudgetView = budget(),
): BriefRunCard => ({
  budget: day,
  latest,
  otherRun,
  state: 'ready',
});

const base = { briefed: true, now: NOW, offline: false, starting: false };

describe('Refresh', () => {
  it('shows only once agent runs are set up, and can start a run while nothing holds the slot', () => {
    expect(refreshState({ ...base, card: undefined })).toEqual({ can: false, shown: false });
    expect(refreshState({ ...base, card: { state: 'unconfigured' } })).toEqual({
      can: false,
      shown: false,
    });
    expect(refreshState({ ...base, card: ready(null) })).toEqual({ can: true, shown: true });
    expect(refreshState({ ...base, card: ready(run({ state: 'succeeded' })) })).toEqual({
      can: true,
      shown: true,
    });
  });

  it('is held when the day’s budget cannot cover a run, and says when the budget resets', () => {
    const low = budget(1_000_000);
    expect(refreshState({ ...base, card: ready(null, null, low) })).toEqual({
      can: false,
      line: {
        text: `A run reserves 4M tokens and only 1M are left today. The budget resets at ${resetText(low.resetsAt, ZONE)}.`,
        tone: 'note',
      },
      shown: true,
    });
  });

  it('is held while the switch is off or the page is offline; the tab and the banner already say so', () => {
    expect(refreshState({ ...base, briefed: false, card: ready(null) })).toEqual({
      can: false,
      shown: true,
    });
    expect(refreshState({ ...base, card: ready(null), offline: true })).toEqual({
      can: false,
      shown: true,
    });
  });

  it('says a brief is being written while this project’s run holds the slot, or while its start is sent', () => {
    expect(
      refreshState({
        ...base,
        card: ready(run({ endedAt: null, outcome: null, state: 'running' })),
      }),
    ).toEqual({
      can: false,
      line: { text: 'Writing a new brief, started 2h ago.', tone: 'writing' },
      shown: true,
    });
    expect(refreshState({ ...base, card: ready(null), starting: true })).toEqual({
      can: false,
      line: { text: 'Writing a new brief…', tone: 'writing' },
      shown: true,
    });
  });

  it('names another run holding the slot', () => {
    const startedAt = new Date('2026-12-04T07:55:00.000Z');
    expect(
      refreshState({
        ...base,
        card: ready(null, { id: 'g', kind: 'groom', startedAt, task: 'MMR-12' }),
      }),
    ).toEqual({
      can: false,
      line: {
        text: 'Agents run one at a time. Refresh can start once the agent grooming MMR-12 finishes.',
        tone: 'note',
      },
      shown: true,
    });
    expect(
      refreshState({
        ...base,
        card: ready(null, { id: 'b', kind: 'brief', project: 'OPS', startedAt }),
      }),
    ).toMatchObject({
      line: {
        text: 'Agents run one at a time. Refresh can start once the brief for OPS is written.',
      },
    });
  });

  it('says why no run can start when agent runs are not working on the host', () => {
    expect(
      refreshState({ ...base, card: { reason: 'disconnected', state: 'unavailable' } }),
    ).toEqual({
      can: false,
      line: {
        text: 'The host’s agent token was refused, so no brief can be written now.',
        tone: 'note',
      },
      shown: true,
    });
  });

  it('a refused start says why, ahead of anything else', () => {
    expect(
      refreshState({
        ...base,
        card: ready(null),
        refusal: { reason: 'brief-off' },
      }),
    ).toEqual({
      can: true,
      line: { text: 'Daily briefs are off. Turn the switch on to write one.', tone: 'alert' },
      shown: true,
    });
  });

  it('drops a busy or budget refusal once the slot is free or the budget covers a run again', () => {
    expect(
      refreshState({ ...base, card: ready(null), refusal: { reason: 'busy', running: null } }),
    ).toEqual({ can: true, shown: true });
    const low = budget(1_000_000);
    expect(
      refreshState({
        ...base,
        card: ready(null),
        refusal: {
          dailyTokens: low.dailyTokens,
          reason: 'budget',
          resetsAt: low.resetsAt,
          runTokens: low.runTokens,
          timezone: ZONE,
          usedTokens: low.usedTokens,
        },
      }),
    ).toEqual({ can: true, shown: true });
  });
});

describe('the refusal text', () => {
  it('words the brief’s own refusals and borrows the shared ones', () => {
    expect(briefRefusalText({ reason: 'project-archived' })).toBe(
      'An archived project gets no brief.',
    );
    expect(briefRefusalText({ reason: 'busy', running: null })).toBe(
      'Another run was holding the slot and has just ended. Try again.',
    );
  });
});

describe('the failed run’s banner', () => {
  it('shows for a failed or interrupted run, or a running one whose host stopped; never for a good, live, or cancelled one', () => {
    expect(briefRunFailure(ready(run()), true, ZONE, NOW)).toEqual({
      age: '07:12',
      reason:
        'The run did not finish within its time limit (20 minutes) and was stopped. The last good brief stays below.',
      title: "This morning's brief did not finish",
    });
    expect(
      briefRunFailure(
        ready(
          run({ outcome: 'interrupted: the runner stopped heartbeating', state: 'interrupted' }),
        ),
        false,
        ZONE,
        NOW,
      ),
    ).toMatchObject({
      reason: 'The writer stopped reporting, most likely because the host restarted while it ran.',
    });
    expect(
      briefRunFailure(
        ready(run({ endedAt: null, outcome: null, stale: true, state: 'running' })),
        true,
        ZONE,
        NOW,
      ),
    ).toMatchObject({ age: '06:52' });
    for (const state of ['succeeded', 'cancelled'] as const) {
      expect(briefRunFailure(ready(run({ state })), true, ZONE, NOW)).toBeUndefined();
    }
    expect(
      briefRunFailure(ready(run({ endedAt: null, state: 'running' })), true, ZONE, NOW),
    ).toBeUndefined();
    expect(briefRunFailure({ state: 'unconfigured' }, true, ZONE, NOW)).toBeUndefined();
  });

  it('names a run Refresh started, and an earlier morning’s run, apart from this morning’s', () => {
    expect(briefRunFailure(ready(run({ trigger: 'console' })), true, ZONE, NOW)?.title).toBe(
      'The new brief did not finish',
    );
    const yesterday = run({
      endedAt: new Date('2026-12-03T06:12:00.000Z'),
      startedAt: new Date('2026-12-03T05:52:00.000Z'),
    });
    expect(briefRunFailure(ready(yesterday), true, ZONE, NOW)).toMatchObject({
      age: 'Thursday',
      title: 'The morning’s brief did not finish',
    });
  });

  it('reads an outcome line as a sentence, without its usage summary or the save note', () => {
    expect(
      failureReason('failed: error_max_turns (60 turns; settled 2000 tokens); no brief was saved'),
    ).toBe('The writer ran out of turns.');
    expect(
      failureReason(
        'failed: error_max_structured_output_retries (12 turns; settled 9 tokens); no brief was saved',
      ),
    ).toBe('The writer never returned a brief the host’s checks accept.');
    expect(
      failureReason(
        'failed: the brief failed its checks: MMR-99 does not resolve; no brief was saved (9 turns; settled 1 tokens)',
      ),
    ).toBe('The brief failed its checks: MMR-99 does not resolve.');
    expect(failureReason(null)).toBe('The run ended without saying why.');
  });

  it('reads a detail that names an object property as the words it is, not a lookup', () => {
    expect(failureReason('failed: constructor')).toBe('Constructor.');
    expect(failureReason('failed: toString; no brief was saved')).toBe('ToString.');
  });
});
