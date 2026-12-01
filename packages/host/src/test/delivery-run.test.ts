import type { EngineDelivery } from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import {
  deliveryJournal,
  deliveryMainAction,
  deliveryStanding,
  memberFolds,
  runDuration,
  runMembers,
  runTime,
} from '../lib/delivery-run';
import { engineTask } from './node-fixtures';

/*
 * The run strip's words and the delivery header's state (MMR-816): the
 * status line's hold or lifecycle, the main action each state offers, the
 * time line against the budget, and the members' counts.
 */

const ZONE = 'UTC';
const NOW = Date.parse('2026-11-30T13:40:00Z');
const STARTED = new Date('2026-11-30T13:02:00Z');
const at = (time: string) => new Date(`2026-11-30T${time}:00Z`);

function delivery(overrides: Partial<EngineDelivery> = {}): EngineDelivery {
  return {
    agreement: null,
    branch: null,
    created_at: new Date('2026-11-30T12:50:00Z'),
    elapsed_minutes: 38,
    external_ref: null,
    harness: null,
    history: [
      {
        at: STARTED,
        from_value: 'agreed',
        kind: 'lifecycle',
        reason: null,
        task: null,
        to_value: 'running',
      },
    ],
    hold: 'none',
    hold_reason: null,
    host: null,
    id: 'MMR-d4',
    lifecycle: 'running',
    members: [],
    phase: 'MMR-2',
    project_key: 'MMR',
    seq: 4,
    session: null,
    time_cap_minutes: 240,
    title: 'Build run: seed triage fixes',
    updated_at: STARTED,
    ...overrides,
  };
}

/** A lifecycle history row at `time`, from `from` to `to`. */
const moved = (time: string, from: string, to: string) => ({
  at: at(time),
  from_value: from,
  kind: 'lifecycle' as const,
  reason: null,
  task: null,
  to_value: to,
});

describe('runDuration', () => {
  it.each([
    [0, '0 min'],
    [38.9, '38 min'],
    [60, '1 h'],
    [70, '1 h 10 min'],
    [240, '4 h'],
  ])('%d minutes read “%s”', (minutes, words) => {
    expect(runDuration(minutes)).toBe(words);
  });
});

describe('deliveryStanding', () => {
  it('a stop leads the status line with the attention dot, whatever the lifecycle', () => {
    expect(deliveryStanding(delivery({ hold: 'stopped' }))).toEqual({
      kind: 'attention',
      word: 'Stopped',
    });
  });

  it('a pause leads with the parked dot', () => {
    expect(deliveryStanding(delivery({ hold: 'paused' }))).toEqual({
      kind: 'status',
      status: 'parked',
      word: 'Paused',
    });
  });

  it.each([
    ['agreed', 'ready', 'Agreed'],
    ['running', 'in_progress', 'Running'],
    ['milestone', 'under_review', 'Milestone'],
    ['landed', 'done', 'Landed'],
    ['abandoned', 'abandoned', 'Abandoned'],
  ] as const)('with no hold, %s reads its lifecycle', (lifecycle, status, word) => {
    expect(deliveryStanding(delivery({ lifecycle }))).toEqual({ kind: 'status', status, word });
  });
});

describe('deliveryMainAction', () => {
  it('a stop offers Clear stop, a pause Resume, anything else nothing', () => {
    expect(deliveryMainAction(delivery({ hold: 'stopped' }))).toBe('clear-stop');
    expect(deliveryMainAction(delivery({ hold: 'paused' }))).toBe('resume');
    for (const lifecycle of ['agreed', 'running', 'milestone', 'landed', 'abandoned'] as const) {
      expect(deliveryMainAction(delivery({ lifecycle }))).toBeNull();
    }
  });
});

describe('runTime', () => {
  it('a running run reads its elapsed time of the budget, when it started, and fills its share', () => {
    expect(runTime(delivery(), ZONE, NOW)).toEqual({
      aside: 'Started 13:02',
      bar: { hue: 'in_progress', share: 38 / 240 },
      figure: '38 min',
      words: 'of 4 h',
    });
  });

  it('a paused run says so after the budget and draws its bar in the parked hue', () => {
    const time = runTime(delivery({ elapsed_minutes: 70, hold: 'paused' }), ZONE, NOW);
    expect(time.figure).toBe('1 h 10 min');
    expect(time.words).toBe('of 4 h, paused');
    expect(time.bar?.hue).toBe('parked');
  });

  it('a stopped run says so and takes the parked hue too, the status line carrying the attention', () => {
    const time = runTime(delivery({ hold: 'stopped' }), ZONE, NOW);
    expect(time.words).toBe('of 4 h, stopped');
    expect(time.bar?.hue).toBe('parked');
  });

  it('past its budget the bar fills whole and the words say by how much', () => {
    const time = runTime(delivery({ elapsed_minutes: 260 }), ZONE, NOW);
    expect(time.figure).toBe('4 h 20 min');
    expect(time.words).toBe('of 4 h, 20 min over');
    expect(time.bar?.share).toBe(1);
  });

  it('with no budget there is no bar, and the words say there is none', () => {
    const time = runTime(delivery({ time_cap_minutes: null }), ZONE, NOW);
    expect(time).toEqual({
      aside: 'Started 13:02',
      figure: '38 min',
      words: 'elapsed, no time budget',
    });
  });

  it('a held run with no budget says the hold in the budget’s place', () => {
    const time = runTime(delivery({ hold: 'paused', time_cap_minutes: null }), ZONE, NOW);
    expect(time.words).toBe('elapsed, paused');
    expect(time.bar).toBeUndefined();
  });

  it('a run not started yet reads so, its budget at the right over an empty bar', () => {
    expect(
      runTime(delivery({ elapsed_minutes: null, history: [], lifecycle: 'agreed' }), ZONE, NOW),
    ).toEqual({ aside: '4 h budget', bar: { hue: 'ready', share: 0 }, figure: 'Not started' });
  });

  it('a landed run keeps the time it took, not the time since it started, and says when it landed', () => {
    const landed = delivery({
      elapsed_minutes: 900,
      history: [
        ...delivery().history,
        {
          at: new Date('2026-11-30T16:14:00Z'),
          from_value: 'milestone',
          kind: 'lifecycle',
          reason: null,
          task: null,
          to_value: 'landed',
        },
      ],
      lifecycle: 'landed',
    });
    expect(runTime(landed, ZONE, NOW)).toEqual({
      aside: 'Landed 16:14',
      bar: { hue: 'done', share: 192 / 240 },
      figure: '3 h 12 min',
      words: 'of 4 h',
    });
  });

  // ADR 0042 measures elapsed from the first start, so a return does not restart the clock.
  it('a run returned from its milestone keeps its first start, and its landing counts from it', () => {
    const history = [
      moved('13:00', 'agreed', 'running'),
      moved('14:10', 'running', 'milestone'),
      moved('14:20', 'milestone', 'running'),
    ];
    const live = delivery({ elapsed_minutes: 85, history, time_cap_minutes: 60 });
    expect(runTime(live, ZONE, Date.parse('2026-11-30T14:25:00Z')).aside).toBe('Started 13:00');
    const landed = delivery({
      history: [...history, moved('14:30', 'running', 'landed')],
      lifecycle: 'landed',
      time_cap_minutes: 60,
    });
    expect(runTime(landed, ZONE, NOW)).toEqual({
      aside: 'Landed 14:30',
      bar: { hue: 'done', share: 1 },
      figure: '1 h 30 min',
      words: 'of 1 h, 30 min over',
    });
  });

  it('a run abandoned before it started says when it was abandoned', () => {
    const abandoned = delivery({
      elapsed_minutes: null,
      history: [
        {
          at: at('14:31'),
          from_value: 'agreed',
          kind: 'lifecycle',
          reason: 'Superseded',
          task: null,
          to_value: 'abandoned',
        },
      ],
      lifecycle: 'abandoned',
    });
    expect(runTime(abandoned, ZONE, NOW)).toEqual({
      aside: 'Abandoned 14:31',
      bar: { hue: 'abandoned', share: 0 },
      figure: 'Not started',
    });
  });

  it('a start on another day names the day', () => {
    const time = runTime(delivery(), ZONE, NOW + 2 * 86_400_000);
    expect(time.aside).toBe('Started 30 November, 13:02');
  });
});

const member = (time: string, task: string, event: string) => ({
  at: at(time),
  from_value: null,
  kind: 'member' as const,
  reason: null,
  task,
  to_value: event,
});
const ended = (to: 'landed' | 'abandoned') => ({
  at: at('15:00'),
  from_value: 'running',
  kind: 'lifecycle' as const,
  reason: null,
  task: null,
  to_value: to,
});

describe('runMembers', () => {
  it('counts done alone over the total, and lists every status present, done first, none at zero', () => {
    const members = [
      ...['1', '2'].map((n) => engineTask({ id: `MMR-${n}`, status: 'done' })),
      engineTask({ id: 'MMR-3', status: 'staged' }),
      engineTask({ id: 'MMR-4', status: 'ready' }),
      engineTask({ id: 'MMR-5', status: 'in_progress' }),
      engineTask({ id: 'MMR-6', status: 'under_review' }),
    ];
    expect(runMembers(delivery(), members)).toEqual({
      figure: '2 of 6',
      segments: [
        { count: 2, status: 'done' },
        { count: 1, status: 'staged' },
        { count: 1, status: 'under_review' },
        { count: 1, status: 'in_progress' },
        { count: 1, status: 'ready' },
      ],
      words: 'done',
    });
  });

  it('a live run with no members says so, with no segments', () => {
    expect(runMembers(delivery(), [])).toEqual({
      figure: 'No tasks',
      segments: [],
      words: 'in this run yet',
    });
  });

  it('a landed run, whose membership ended, counts every task that stayed to the landing as done', () => {
    const landed = delivery({
      history: [
        member('12:55', 'MMR-1', 'joined'),
        member('12:55', 'MMR-2', 'joined'),
        member('12:56', 'MMR-3', 'joined'),
        member('13:30', 'MMR-3', 'left'),
        ended('landed'),
      ],
      lifecycle: 'landed',
    });
    expect(runMembers(landed, [])).toEqual({
      figure: '2 of 2',
      segments: [{ count: 2, status: 'done' }],
      words: 'done',
    });
  });

  it('an abandoned run counts the tasks it released to the board', () => {
    const abandoned = delivery({
      history: [
        member('12:55', 'MMR-1', 'joined'),
        member('12:55', 'MMR-2', 'joined'),
        member('15:00', 'MMR-1', 'released'),
        member('15:00', 'MMR-2', 'released'),
        ended('abandoned'),
      ],
      lifecycle: 'abandoned',
    });
    expect(runMembers(abandoned, [])).toEqual({
      figure: '2 tasks',
      segments: [],
      words: 'released to the board',
    });
  });

  // Abandoning writes each release before the lifecycle row, each at its own instant.
  it('an abandoned run counts every release, however long the abandonment took', () => {
    const abandoned = delivery({
      history: [
        member('12:55', 'MMR-1', 'joined'),
        member('12:55', 'MMR-2', 'joined'),
        { ...member('14:31', 'MMR-1', 'released'), at: new Date('2026-11-30T14:31:00Z') },
        { ...member('14:31', 'MMR-2', 'released'), at: new Date('2026-11-30T14:31:02Z') },
        { ...ended('abandoned'), at: new Date('2026-11-30T14:31:02Z') },
      ],
      lifecycle: 'abandoned',
    });
    expect(runMembers(abandoned, [])).toEqual({
      figure: '2 tasks',
      segments: [],
      words: 'released to the board',
    });
  });
});

/** The Journal row of MMR-q2, taken as “Keep”, once it is settled as `lifecycle`. */
function settled(
  lifecycle: 'confirmed' | 'overturned',
  overturn: number | null,
  note: string | null,
) {
  return deliveryJournal({
    decisions: [
      {
        created_at: at('13:15'),
        id: 'MMR-q2',
        lifecycle,
        options: ['Keep', 'Remove'],
        outcome_note: note,
        overturn_option: overturn,
        question: 'Keep the rail?',
        taken: 1,
        why: null,
      },
    ],
    delivery: delivery({ history: [] }),
    notes: [],
    titles: [],
    transitions: [],
  }).find((e) => e.kind === 'event' && e.id === 'MMR-q2');
}

describe('deliveryJournal', () => {
  it('merges the run’s lifecycle, holds, and membership, its decisions, and its notes, oldest first', () => {
    const run = delivery({
      history: [
        ...delivery().history,
        {
          at: at('13:05'),
          from_value: null,
          kind: 'member',
          reason: null,
          task: 'MMR-7',
          to_value: 'joined',
        },
        {
          at: at('13:20'),
          from_value: 'none',
          kind: 'hold',
          reason: 'Lunch',
          task: null,
          to_value: 'paused',
        },
        {
          at: at('13:30'),
          from_value: 'paused',
          kind: 'hold',
          reason: null,
          task: null,
          to_value: 'none',
        },
      ],
    });
    const entries = deliveryJournal({
      decisions: [
        {
          created_at: at('13:15'),
          id: 'MMR-q2',
          lifecycle: 'provisional',
          options: ['Keep', 'Drop'],
          outcome_note: null,
          overturn_option: null,
          question: 'Keep the rail?',
          taken: 2,
          why: 'Nothing reads it',
        },
      ],
      delivery: run,
      notes: [{ at: at('13:25'), content: 'Waiting on CI', number: 1 }],
      // A task that left, or a run that ended, has no member row; its title comes from the read.
      titles: [{ id: 'MMR-7', title: 'Walkthrough focus' }],
      transitions: [],
    });
    expect(
      entries.map((e) =>
        e.kind === 'note' ? `note ${e.content}` : [e.lead, e.id, e.text, e.reason].join('|'),
      ),
    ).toEqual([
      'Created|||',
      'Running|||',
      'Joined|MMR-7|Walkthrough focus|',
      'Decided|MMR-q2|Keep the rail?|took “Drop”: Nothing reads it',
      'Paused|||Lunch',
      'note Waiting on CI',
      'Resumed|||',
    ]);
  });

  // MMR-822: a member's status changes are the run's events, in the task timeline's words.
  it('reads each member’s status changes with its ID, title, reason, and the hue it moved to', () => {
    const transition = (time: string, kind: 'lifecycle' | 'hold', from: string, to: string) => ({
      at: at(time),
      from,
      kind,
      reason: null,
      task: 'MMR-7',
      to,
    });
    const entries = deliveryJournal({
      decisions: [],
      delivery: delivery({ history: [] }),
      notes: [],
      titles: [{ id: 'MMR-7', title: 'Walkthrough focus' }],
      transitions: [
        transition('13:10', 'lifecycle', 'todo', 'in_progress'),
        { ...transition('13:20', 'hold', 'none', 'parked'), reason: 'Waiting on docs' },
        transition('13:25', 'hold', 'parked', 'none'),
        transition('13:30', 'lifecycle', 'in_progress', 'under_review'),
        transition('13:40', 'lifecycle', 'under_review', 'staged'),
        transition('13:50', 'lifecycle', 'staged', 'done'),
      ],
    });
    expect(
      entries.flatMap((e) =>
        e.kind === 'event' && e.id === 'MMR-7'
          ? [[e.lead, e.text, e.reason, e.hue, e.at.toISOString()]]
          : [],
      ),
    ).toEqual([
      ['Started', 'Walkthrough focus', undefined, 'in_progress', at('13:10').toISOString()],
      ['Parked', 'Walkthrough focus', 'Waiting on docs', 'parked', at('13:20').toISOString()],
      ['Resumed', 'Walkthrough focus', undefined, null, at('13:25').toISOString()],
      [
        'Submitted for review',
        'Walkthrough focus',
        undefined,
        'under_review',
        at('13:30').toISOString(),
      ],
      ['Staged', 'Walkthrough focus', undefined, 'staged', at('13:40').toISOString()],
      ['Completed', 'Walkthrough focus', undefined, 'done', at('13:50').toISOString()],
    ]);
  });

  it('reads an abandoned member once, as its own abandon with the reason', () => {
    const entries = deliveryJournal({
      decisions: [],
      delivery: delivery({
        history: [member('13:05', 'MMR-3', 'joined'), member('13:20', 'MMR-3', 'abandoned')],
      }),
      notes: [],
      titles: [{ id: 'MMR-3', title: 'Build the page' }],
      transitions: [
        {
          at: at('13:20'),
          from: 'in_progress',
          kind: 'lifecycle',
          reason: 'not needed',
          task: 'MMR-3',
          to: 'abandoned',
        },
      ],
    });
    expect(
      entries.flatMap((e) => (e.kind === 'event' && e.id === 'MMR-3' ? [[e.lead, e.reason]] : [])),
    ).toEqual([
      ['Joined', undefined],
      ['Abandoned', 'not needed'],
    ]);
  });

  it('keeps an abandoned member’s row when no abandon of its own reached the Journal', () => {
    const entries = deliveryJournal({
      decisions: [],
      delivery: delivery({ history: [member('13:20', 'MMR-3', 'abandoned')] }),
      notes: [],
      titles: [],
      transitions: [],
    });
    expect(entries.map((e) => (e.kind === 'event' ? e.lead : e.kind))).toEqual([
      'Created',
      'Abandoned',
    ]);
  });

  it('reads a blank reason as none, so no dash trails the row', () => {
    const entries = deliveryJournal({
      decisions: [],
      delivery: delivery({ history: [] }),
      notes: [],
      titles: [{ id: 'MMR-3', title: 'Build the page' }],
      transitions: [
        {
          at: at('13:10'),
          from: 'todo',
          kind: 'lifecycle',
          reason: '  ',
          task: 'MMR-3',
          to: 'in_progress',
        },
      ],
    });
    expect(entries.find((e) => e.kind === 'event' && e.id === 'MMR-3')).toMatchObject({
      lead: 'Started',
      reason: undefined,
    });
  });

  it('reads an overturned decision’s new option and its note, not only what was taken', () => {
    expect(settled('overturned', 2, 'The rail costs too much')).toMatchObject({
      hue: 'in_progress',
      lead: 'Decided',
      reason: 'took “Keep”; overturned to “Remove”: The rail costs too much',
    });
  });

  it('reads a confirmed decision as confirmed, with its note when it has one', () => {
    expect(settled('confirmed', null, null)).toMatchObject({
      hue: 'done',
      reason: 'took “Keep”; confirmed',
    });
    expect(settled('confirmed', null, 'Shipped as is')).toMatchObject({
      reason: 'took “Keep”; confirmed: Shipped as is',
    });
  });
});

describe('memberFolds', () => {
  it('folds members by status, open work first and open, then staged, done, and abandoned closed', () => {
    const members = [
      engineTask({ id: 'MMR-1', status: 'done' }),
      engineTask({ id: 'MMR-2', status: 'ready' }),
      engineTask({ id: 'MMR-3', status: 'staged' }),
      engineTask({ id: 'MMR-4', status: 'in_progress' }),
      engineTask({ id: 'MMR-5', status: 'ready' }),
    ];
    expect(
      memberFolds(members).map((f) => [f.status, f.open, f.members.map((m) => m.id).join(' ')]),
    ).toEqual([
      ['in_progress', true, 'MMR-4'],
      ['ready', true, 'MMR-2 MMR-5'],
      ['staged', false, 'MMR-3'],
      ['done', false, 'MMR-1'],
    ]);
  });
});
