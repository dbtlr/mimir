import { isBlankText } from '@mimir/helpers';

import type {
  EngineChange,
  EngineChangeRow,
  EngineRule,
  EngineRuleRow,
} from '../api/guidance-queries';
import { dayName } from '../lib/day-folds';
import {
  changeStanding,
  countWord,
  latestFinishedCheck,
  revisedSinceSentBack,
  runningCheck,
} from '../lib/guidance-change';
import { guidanceKinds } from '../lib/guidance-list';
import type { GuidanceListSearch } from '../lib/guidance-list';
import type { ChangeStanding } from '../lib/state-marks';
import { dayOf, shippedTime } from '../lib/work-page';

/*
 * What the Guidance list and a rule's page say: when a change last moved, what
 * it does to which rules, when a version held, and the list's count line.
 */

export type Clock = { zone: string; now?: number };

const isToday = (at: Date, { zone, now = Date.now() }: Clock) =>
  dayOf(at.getTime(), zone) === dayOf(now, zone);

/** An instant in a line that is short on room: "14:20" today, else "18 December". */
const moment = (at: Date, clock: Clock): string =>
  isToday(at, clock) ? shippedTime(at, clock.zone) : dayName(at, clock.zone, clock.now);

/** When a version settled, as the Record reads it: "Today, 15:30", else "18 December". */
export const settledOn = (at: Date, clock: Clock): string =>
  isToday(at, clock) ? `Today, ${shippedTime(at, clock.zone)}` : dayName(at, clock.zone, clock.now);

/** The days a past version held: "18 December to today", or one day when it was replaced on it. */
export function heldFrom(from: Date, until: Date | undefined, clock: Clock): string {
  const start = isToday(from, clock) ? 'Today' : dayName(from, clock.zone, clock.now);
  if (
    until === undefined ||
    dayOf(from.getTime(), clock.zone) === dayOf(until.getTime(), clock.zone)
  ) {
    return start;
  }
  return `${start} to ${isToday(until, clock) ? 'today' : dayName(until, clock.zone, clock.now)}`;
}

const lastEdit = ({ drafts, updated_at }: EngineChange): Date =>
  drafts.reduce(
    (last, draft) => (draft.updated_at > last ? draft.updated_at : last),
    drafts[0]?.updated_at ?? updated_at,
  );

/** When an open change came to stand where it does: "Checked 14:20", "Edited 18 December". */
export function changeMoment(change: EngineChange, clock: Clock): string | undefined {
  const standing: ChangeStanding = changeStanding(change);
  switch (standing) {
    case 'awaiting_operator':
    case 'gaps_to_answer': {
      const at = latestFinishedCheck(change)?.finished_at;
      return at == null ? undefined : `Checked ${moment(at, clock)}`;
    }
    case 'being_checked': {
      const at = runningCheck(change)?.started_at;
      return at === undefined ? undefined : `Started ${moment(at, clock)}`;
    }
    case 'changed_since_check': {
      return `Edited ${moment(lastEdit(change), clock)}`;
    }
    case 'needs_check': {
      return change.sent_back !== null && !revisedSinceSentBack(change)
        ? `Sent back ${moment(change.sent_back.at, clock)}`
        : `Saved ${moment(lastEdit(change), clock)}`;
    }
    case 'approved':
    case 'declined':
    case 'withdrawn': {
      return moment(change.updated_at, clock);
    }
    default: {
      const unexpected: never = standing;
      return unexpected;
    }
  }
}

/** One thing a change does, and the rules it does it to. */
export type ChangeEffect = { verb: string; rules: { id: string; title: string }[] };

const VERBS = [
  ['reword', 'changes'],
  ['add', 'adds'],
  ['retire', 'retires'],
] as const;

/** What a change does, by rule title: what it rewords, then adds, then retires. */
export function changeEffects(
  change: EngineChange,
  titleOf: (rule: string) => string,
): ChangeEffect[] {
  return VERBS.flatMap(([action, verb]) => {
    const rules = change.drafts
      .filter((draft) => draft.action === action)
      .map(({ rule, title }) => ({
        id: rule,
        title: (action === 'add' ? title : null) ?? titleOf(rule),
      }));
    return rules.length === 0 ? [] : [{ rules, verb }];
  });
}

/** What the change that holds a rule would do to it, after the change's title. */
export function effectOnRule(change: EngineChange, rule: string): string {
  const action = change.drafts.find((draft) => draft.rule === rule)?.action ?? 'reword';
  const others = change.drafts.length - 1;
  const more = `${countWord(others)} more ${others === 1 ? 'rule' : 'rules'}`;
  switch (action) {
    case 'reword': {
      return `would change this wording${others === 0 ? '' : ` and ${more}`}.`;
    }
    case 'add': {
      return `would put this rule in force${others === 0 ? '' : `, with ${more}`}.`;
    }
    case 'retire': {
      return `would retire this rule${others === 0 ? '' : `, with ${more}`}.`;
    }
    default: {
      const unexpected: never = action;
      return unexpected;
    }
  }
}

/** A rule's title: as it is in force, else as its open change proposes it, else as the list last knew it. */
export const ruleTitle = (rule: EngineRule, listed: EngineRuleRow | undefined): string =>
  rule.version?.title ?? rule.draft?.title ?? listed?.title ?? rule.id;

/** Whether a URL narrows the list to some of the rules in force. */
export const isNarrowed = ({ kind, q, tag }: GuidanceListSearch): boolean =>
  !isBlankText(q ?? '') || guidanceKinds(kind).length > 0 || tag !== undefined;

/**
 * The rules in force a URL keeps, in the list's order. `found` is what its
 * search found, or undefined when it has none.
 */
export function rulesInView(
  rules: readonly EngineRuleRow[],
  { kind, tag }: GuidanceListSearch,
  found: ReadonlySet<string> | undefined,
): EngineRuleRow[] {
  const kinds = guidanceKinds(kind);
  return rules.filter(
    (rule) =>
      rule.state === 'in_force' &&
      (kinds.length === 0 || kinds.includes(rule.kind)) &&
      (tag === undefined || rule.tags.includes(tag)) &&
      (found === undefined || found.has(rule.id)),
  );
}

const rulesWord = (count: number) => (count === 1 ? 'rule' : 'rules');

/** The count line: "12 rules in force. 1 change waits on you.", or "3 of 12 rules in force" once narrowed. */
export function guidanceCountLine({
  inForce,
  shown,
  waiting,
}: {
  inForce: number;
  /** How many a search or a filter keeps; undefined with neither. */
  shown: number | undefined;
  /** How many changes wait on the operator. */
  waiting: number;
}): string {
  if (shown !== undefined) {
    return `${String(shown)} of ${String(inForce)} ${rulesWord(inForce)} in force`;
  }
  const lead =
    inForce === 0 ? 'No rules in force.' : `${String(inForce)} ${rulesWord(inForce)} in force.`;
  if (waiting === 0) {
    return lead;
  }
  return `${lead} ${String(waiting)} ${waiting === 1 ? 'change waits' : 'changes wait'} on you.`;
}

const waits = ({ state }: EngineChangeRow) => state === 'awaiting_operator';

/** Changes with the ones that wait on the operator first, and otherwise in the order they opened. */
export const waitingFirst = (changes: readonly EngineChangeRow[]): EngineChangeRow[] => [
  ...changes.filter((change) => waits(change)),
  ...changes.filter((change) => !waits(change)),
];
