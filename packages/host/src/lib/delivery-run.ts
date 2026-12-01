import { abandonStandsIn } from '@mimir/contract';
import type {
  ConsoleOutput,
  EngineDecision,
  EngineDelivery,
  EngineNode,
  StatusWord,
} from '@mimir/contract';

import { dayAndTime } from './day-folds';
import { STATUS_ORDER, isStatusWord } from './status';
import { describeTransition } from './timeline';
import { shippedTime } from './work-page';

/*
 * A delivery's state as its page reads it (ADR 0019, MMR-816 refinement):
 * the status line's hold or lifecycle, the main action that state calls for,
 * and the run strip's two lines, the time against the budget and the members
 * by status.
 */

/** What the status line leads with: a hold's word, else the lifecycle's, each with its dot. */
export type DeliveryStanding =
  | { kind: 'attention'; word: 'Stopped' }
  | { kind: 'status'; status: StatusWord; word: string };

/** Each lifecycle's word and the status hue its dot borrows. */
const LIFECYCLE: Record<EngineDelivery['lifecycle'], { status: StatusWord; word: string }> = {
  abandoned: { status: 'abandoned', word: 'Abandoned' },
  agreed: { status: 'ready', word: 'Agreed' },
  landed: { status: 'done', word: 'Landed' },
  milestone: { status: 'under_review', word: 'Milestone' },
  running: { status: 'in_progress', word: 'Running' },
};

/** A hold reads before the lifecycle, as a held task shows Blocked or Parked. */
export function deliveryStanding(d: Pick<EngineDelivery, 'hold' | 'lifecycle'>): DeliveryStanding {
  if (d.hold === 'stopped') {
    return { kind: 'attention', word: 'Stopped' };
  }
  if (d.hold === 'paused') {
    return { kind: 'status', status: 'parked', word: 'Paused' };
  }
  return { kind: 'status', ...LIFECYCLE[d.lifecycle] };
}

/** Whether the run is over: landed or abandoned. */
export function runIsOver(d: Pick<EngineDelivery, 'lifecycle'>): boolean {
  return d.lifecycle === 'landed' || d.lifecycle === 'abandoned';
}

/** The header's one solid action: Clear stop under a stop, Resume under a pause, else none. */
export function deliveryMainAction(
  d: Pick<EngineDelivery, 'hold' | 'lifecycle'>,
): 'clear-stop' | 'resume' | null {
  if (runIsOver(d)) {
    return null;
  }
  if (d.hold === 'stopped') {
    return 'clear-stop';
  }
  return d.hold === 'paused' ? 'resume' : null;
}

/** Whole minutes as the strip says them: "38 min", "1 h 10 min", "4 h". */
export function runDuration(minutes: number): string {
  const whole = Math.floor(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) {
    return `${String(rest)} min`;
  }
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

/** The strip's time line: the elapsed figure, the words after it, what sits at the right, and the bar. */
export type RunTime = {
  figure: string;
  words?: string;
  aside?: string;
  /** The share of the budget used, at most 1, in a status hue; none without a budget. */
  bar?: { share: number; hue: StatusWord };
};

/** The latest lifecycle entry into `to`, as when that lifecycle began. */
function enteredAt(d: Pick<EngineDelivery, 'history'>, to: string): Date | undefined {
  return d.history.findLast((h) => h.kind === 'lifecycle' && h.to_value === to)?.at;
}

/** The run's first start: a return to running does not restart its clock (ADR 0042). */
function startedAt(d: Pick<EngineDelivery, 'history'>): Date | undefined {
  return d.history.find((h) => h.kind === 'lifecycle' && h.to_value === 'running')?.at;
}

/** An instant as the strip names it: the time alone today, else its day too. */
function when(at: Date, zone: string, now: number): string {
  const both = dayAndTime(at, zone, now);
  return both.startsWith('Today, ')
    ? shippedTime(at, zone)
    : both.replace(/^Yesterday/u, 'yesterday');
}

/** The minutes a run took or has taken: first start to its end for a run that is over. */
function runMinutes(d: EngineDelivery, ended: Date | undefined): number | null {
  const started = startedAt(d);
  if (ended !== undefined && started !== undefined) {
    return Math.max(0, (ended.getTime() - started.getTime()) / 60_000);
  }
  return d.elapsed_minutes;
}

/** The bar's hue: the lifecycle's while the run moves, the parked hue under either hold. */
function barHue(d: EngineDelivery): StatusWord {
  return d.hold === 'none' || runIsOver(d) ? LIFECYCLE[d.lifecycle].status : 'parked';
}

/**
 * The time line. Past the budget the bar fills whole and the words add how
 * far over it is; with no budget there is no bar and the words say so. A
 * run that is over keeps what it took and names when it ended.
 */
export function runTime(d: EngineDelivery, zone: string, now = Date.now()): RunTime {
  const cap = d.time_cap_minutes;
  const ended = runIsOver(d) ? enteredAt(d, d.lifecycle) : undefined;
  const minutes = runMinutes(d, ended);
  const endedAside = ended && `${LIFECYCLE[d.lifecycle].word} ${when(ended, zone, now)}`;
  if (minutes === null) {
    // A run abandoned before it started says when it ended, as any run that is over does.
    const aside = endedAside ?? (cap === null ? undefined : `${runDuration(cap)} budget`);
    return {
      figure: 'Not started',
      ...(aside === undefined ? {} : { aside }),
      ...(cap === null ? {} : { bar: { hue: barHue(d), share: 0 } }),
    };
  }
  const started = startedAt(d);
  const aside = endedAside ?? (started && `Started ${when(started, zone, now)}`);
  const held = d.hold === 'none' || ended !== undefined ? [] : [d.hold];
  const over =
    cap !== null && Math.floor(minutes) > cap ? [`${runDuration(minutes - cap)} over`] : [];
  // Without a budget a hold says itself in the budget's place.
  const words =
    cap === null
      ? ['elapsed', ...(held.length > 0 ? held : ['no time budget'])]
      : [`of ${runDuration(cap)}`, ...held, ...over];
  return {
    figure: runDuration(minutes),
    words: words.join(', '),
    ...(aside === undefined ? {} : { aside }),
    ...(cap === null ? {} : { bar: { hue: barHue(d), share: Math.min(1, minutes / cap) } }),
  };
}

/** The strip's members line: its figure, the words after it, and each status present, done first. */
export type RunMembers = {
  figure: string;
  words: string;
  segments: { status: StatusWord; count: number }[];
};

/** The distribution's order on the strip: finished work fills from the left. */
const RUN_ORDER: readonly StatusWord[] = [
  'done',
  'staged',
  'under_review',
  'in_progress',
  'queued',
  'ready',
  'awaiting',
  'blocked',
  'parked',
  'new',
  'abandoned',
];

/** Each task's last membership event, from the run's history. */
function lastMemberEvents(d: Pick<EngineDelivery, 'history'>): Map<string, string> {
  const last = new Map<string, string>();
  for (const h of d.history) {
    if (h.kind === 'member' && h.task !== null && h.to_value !== null) {
      last.set(h.task, h.to_value);
    }
  }
  return last;
}

/** "1 task", "3 tasks". */
function tasks(count: number): string {
  return `${String(count)} ${count === 1 ? 'task' : 'tasks'}`;
}

/**
 * The members line. A live run counts done alone over its members, so it
 * agrees with the sidebar's tally. A run that is over has no members left
 * (ADR 0042), so its history says who stayed: every task still in a landed
 * run was completed by the landing, and an abandoned run released its tasks
 * to the board, where their status is no longer the run's.
 */
export function runMembers(
  d: Pick<EngineDelivery, 'history' | 'lifecycle'>,
  members: readonly Pick<EngineNode, 'status'>[],
): RunMembers {
  if (members.length === 0 && runIsOver(d)) {
    const last = [...lastMemberEvents(d).values()];
    if (d.lifecycle === 'landed') {
      const stayed = last.filter((event) => event === 'joined').length;
      if (stayed > 0) {
        return {
          figure: `${String(stayed)} of ${String(stayed)}`,
          segments: [{ count: stayed, status: 'done' }],
          words: 'done',
        };
      }
    } else {
      // Only abandoning writes `released` (ADR 0042), so every release belongs to it.
      const released = last.filter((event) => event === 'released');
      if (released.length > 0) {
        return { figure: tasks(released.length), segments: [], words: 'released to the board' };
      }
    }
  }
  if (members.length === 0) {
    return { figure: 'No tasks', segments: [], words: 'in this run yet' };
  }
  const segments = RUN_ORDER.map((status) => ({
    count: members.filter((m) => m.status === status).length,
    status,
  })).filter((s) => s.count > 0);
  const done = members.filter((m) => m.status === 'done').length;
  return { figure: `${String(done)} of ${String(members.length)}`, segments, words: 'done' };
}

/**
 * One row of the run's Journal tab: an event on one line (its lead, the ID it
 * names, that record's title, and the reason), or a journal note as a card.
 */
export type JournalEntry =
  | {
      kind: 'event';
      at: Date;
      /** The dot's hue: a status's, the attention violet, or none (`ink-dim`). */
      hue: StatusWord | 'attention' | null;
      lead: string;
      id?: string;
      text?: string;
      reason?: string;
    }
  | { kind: 'note'; at: Date; content: string; number: number };

/** One of the run's decisions, in any status, as the journal reads it. */
type JournalDecision = Pick<
  EngineDecision,
  | 'created_at'
  | 'id'
  | 'lifecycle'
  | 'options'
  | 'outcome_note'
  | 'overturn_option'
  | 'question'
  | 'taken'
  | 'why'
>;

/** A decision's option by its number, which counts from 1, quoted. */
function optionWord(d: JournalDecision, number: number | null): string | undefined {
  const option = number === null ? undefined : d.options[number - 1];
  return option === undefined ? undefined : `“${option}”`;
}

/**
 * What came of a decision: what it took and why, then how the operator
 * settled it (confirmed, or overturned to another option) with their note.
 */
function decisionOutcome(d: JournalDecision): string | undefined {
  const taken = optionWord(d, d.taken);
  const took = [taken && `took ${taken}`, d.why ?? undefined].filter(Boolean).join(': ');
  let settled: string | undefined;
  if (d.lifecycle === 'confirmed') {
    settled = 'confirmed';
  } else if (d.lifecycle === 'overturned') {
    const to = optionWord(d, d.overturn_option);
    settled = to === undefined ? 'overturned' : `overturned to ${to}`;
  }
  const settledLine = settled && [settled, d.outcome_note ?? undefined].filter(Boolean).join(': ');
  return [took, settledLine].filter(Boolean).join('; ') || undefined;
}

/** A decision's dot: the attention violet while provisional, then its outcome's hue. */
const DECISION_HUE = {
  confirmed: 'done',
  overturned: 'in_progress',
  provisional: 'attention',
} as const satisfies Record<JournalDecision['lifecycle'], StatusWord | 'attention'>;

/** What a member's history row records happened to its task, as the journal says it. */
const MEMBER_EVENT: Record<string, string> = {
  abandoned: 'Abandoned',
  joined: 'Joined',
  left: 'Left',
  released: 'Released',
};

/** Whether a history row's word names a lifecycle. */
function isLifecycle(word: string | null): word is EngineDelivery['lifecycle'] {
  return word !== null && Object.hasOwn(LIFECYCLE, word);
}

/** A row's reason, or none when it is blank, so no dash trails the row. */
function reasonOf(reason: string | null): string | undefined {
  return reason === null || reason.trim() === '' ? undefined : reason;
}

/** A delivery history row as a journal event. */
function historyEvent(
  entry: EngineDelivery['history'][number],
  titles: ReadonlyMap<string, string>,
): JournalEntry {
  const base = { at: entry.at, kind: 'event' as const, reason: reasonOf(entry.reason) };
  switch (entry.kind) {
    case 'lifecycle': {
      const lifecycle = isLifecycle(entry.to_value) ? LIFECYCLE[entry.to_value] : undefined;
      return {
        ...base,
        hue: lifecycle?.status ?? null,
        lead: lifecycle?.word ?? entry.to_value ?? 'Changed',
      };
    }
    case 'hold': {
      if (entry.to_value === 'stopped') {
        return { ...base, hue: 'attention', lead: 'Stopped' };
      }
      if (entry.to_value === 'paused') {
        return { ...base, hue: 'parked', lead: 'Paused' };
      }
      return {
        ...base,
        hue: null,
        lead: entry.from_value === 'stopped' ? 'Stop cleared' : 'Resumed',
      };
    }
    case 'member': {
      const task = entry.task ?? undefined;
      return {
        ...base,
        hue: null,
        id: task,
        lead: MEMBER_EVENT[entry.to_value ?? ''] ?? 'Changed',
        text: task === undefined ? undefined : titles.get(task),
      };
    }
    default: {
      const _exhaustive: never = entry.kind;
      return _exhaustive;
    }
  }
}

/** A member's status change while it was a member: a lifecycle or hold row of its log. */
type MemberTransition = ConsoleOutput<'deliveryJournal'>['transitions'][number];

/**
 * A member's status change as a journal event, in the task timeline's words
 * ("Started", "Submitted for review", "Staged", "Completed"), its dot in the
 * hue of the status it moved to; a cleared hold has none.
 */
function transitionEvent(row: MemberTransition, titles: ReadonlyMap<string, string>): JournalEntry {
  return {
    at: row.at,
    hue: isStatusWord(row.to) ? row.to : null,
    id: row.task,
    kind: 'event',
    lead: describeTransition(row).label,
    reason: reasonOf(row.reason),
    text: titles.get(row.task),
  };
}

/**
 * The Journal tab's rows, oldest first: the run's creation, its lifecycle and
 * holds, its members joining, leaving, and released, each member's status
 * changes while it was a member (its abandon standing in for the member row), its decisions in every status with their
 * reason and how each was settled, and its journal notes. `titles` names each
 * task the history names, members or not, so a row keeps its title after the
 * task leaves or the run ends.
 */
export function deliveryJournal({
  delivery,
  titles,
  transitions,
  decisions,
  notes,
}: {
  delivery: EngineDelivery;
  titles: readonly { id: string; title: string }[];
  transitions: readonly MemberTransition[];
  decisions: readonly JournalDecision[];
  notes: readonly { at: Date; content: string; number: number }[];
}): JournalEntry[] {
  const titleOf = new Map(titles.map((t) => [t.id, t.title]));
  const decided: JournalEntry[] = decisions.map((d) => ({
    at: d.created_at,
    hue: DECISION_HUE[d.lifecycle],
    id: d.id,
    kind: 'event',
    lead: 'Decided',
    reason: decisionOutcome(d),
    text: d.question,
  }));
  const entries: JournalEntry[] = [
    { at: delivery.created_at, hue: null, kind: 'event', lead: 'Created' },
    ...delivery.history
      .filter((entry) => !abandonStandsIn(entry, transitions))
      .map((entry) => historyEvent(entry, titleOf)),
    ...transitions.map((row) => transitionEvent(row, titleOf)),
    ...decided,
    ...notes.map((n) => ({
      at: n.at,
      content: n.content,
      kind: 'note' as const,
      number: n.number,
    })),
  ];
  // A stable sort: entries at one instant keep the order above.
  return entries.toSorted((a, b) => a.at.getTime() - b.at.getTime());
}

/** The statuses the Tasks tab closes: work the run has put behind it. */
const SETTLED: readonly StatusWord[] = ['staged', 'done', 'abandoned'];

/** One fold of the Tasks tab: a status, whether it starts open, and its members. */
export type MemberFold<Member> = { status: StatusWord; open: boolean; members: Member[] };

/**
 * The Tasks tab's folds: the open statuses first, in the console's order and
 * open, then staged, done, and abandoned, closed; a status with no member has none.
 */
export function memberFolds<Member extends Pick<EngineNode, 'status'>>(
  members: readonly Member[],
): MemberFold<Member>[] {
  const order = [...STATUS_ORDER.filter((s) => !SETTLED.includes(s)), ...SETTLED];
  return order
    .map((status) => ({
      members: members.filter((m) => m.status === status),
      open: !SETTLED.includes(status),
      status,
    }))
    .filter((fold) => fold.members.length > 0);
}
