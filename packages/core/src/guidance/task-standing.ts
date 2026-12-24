import type {
  GuidanceRuleKind,
  RuleChange,
  TaskGuidanceState,
  TaskStanding,
} from '@mimir/contract';

/*
 * How a task stands against its project's rules (docs/schema/task-checks.md, "How a
 * task stands"). Pure: every read and every verb derives it from the same facts, and
 * by guidance numbers and text, never by time. A draft is in none of them.
 */

/** A settled version, by the guidance number of the change that settled it. */
export type SettledVersion = {
  version: number;
  settled_in: number;
  replaces: string | null;
  /** Whether its title, wording, Applies to, and reason are those of the rule's highest version. */
  reads_as_current: boolean;
};

/** A rule that has a version, and when it was retired. */
export type SettledRule = {
  id: string;
  kind: GuidanceRuleKind;
  /** The guidance number that retired it; `in` is null for a retirement an import carried without its change. */
  retired: { in: number | null } | null;
  /** First to last. */
  versions: readonly SettledVersion[];
};

/** What a check covered: every rule in force at its guidance number, and the ones it named. */
export type CheckBasis = { guidance_number: number; named: ReadonlySet<string> };

/** What a task's latest check says about where the task stands. */
export type LatestCheck = CheckBasis & {
  /** Whether the task's present title or description differs from what the check read. */
  edited: boolean;
};

/** The net effect on one rule, by the numbers of the versions in force at the check and now. */
export type NetChange = {
  rule: SettledRule;
  change: RuleChange;
  before: number | null;
  now: number | null;
};

export type Standing = {
  state: TaskGuidanceState;
  /** False, and `changes` empty, unless the state is `outdated`. */
  edited: boolean;
  changes: NetChange[];
};

/** The version in force now, or undefined for a retired rule. */
export const versionInForce = ({ retired, versions }: SettledRule): SettledVersion | undefined =>
  retired === null ? versions.at(-1) : undefined;

/** The version that was in force at a check, or undefined when the rule was not. */
export function versionAt(
  { id, retired, versions }: SettledRule,
  { guidance_number, named }: CheckBasis,
): SettledVersion | undefined {
  // A retirement with no number is earlier than any other, except to a check that named the rule.
  const gone =
    retired !== null && (retired.in === null ? !named.has(id) : retired.in <= guidance_number);
  return gone ? undefined : versions.findLast(({ settled_in }) => settled_in <= guidance_number);
}

function netChange(rule: SettledRule, basis: CheckBasis): NetChange[] {
  const before = versionAt(rule, basis);
  const now = versionInForce(rule);
  const row = (change: RuleChange): NetChange[] => [
    { before: before?.version ?? null, change, now: now?.version ?? null, rule },
  ];
  if (before === undefined) {
    return now === undefined ? [] : row('new');
  }
  if (now === undefined) {
    return row('retired');
  }
  return before.reads_as_current ? [] : row('reworded');
}

/**
 * What changed since a check: one row for each rule whose text in force now differs from
 * what was in force then. The rules the check named come first, and each part keeps the
 * order of `rules`, which is the order a list of rules has.
 */
export function rulesChangedSince(rules: readonly SettledRule[], basis: CheckBasis): NetChange[] {
  const changes = rules.flatMap((rule) => netChange(rule, basis));
  const isNamed = ({ rule }: NetChange) => basis.named.has(rule.id);
  return [...changes.filter(isNamed), ...changes.filter((change) => !isNamed(change))];
}

export const countInForce = (rules: readonly SettledRule[]): number =>
  rules.filter(({ retired }) => retired === null).length;

/** Where a task stands. The order of the questions is the contract's table. */
export function standingOf(
  rules: readonly SettledRule[],
  check: LatestCheck | undefined,
): Standing {
  if (countInForce(rules) === 0) {
    return { changes: [], edited: false, state: 'nothing_to_check' };
  }
  if (check === undefined) {
    return { changes: [], edited: false, state: 'never_checked' };
  }
  const changes = rulesChangedSince(rules, check);
  const { edited } = check;
  return { changes, edited, state: edited || changes.length > 0 ? 'outdated' : 'current' };
}

/** A standing as every task node carries it, which quotes no rule. */
export const compactStanding = ({ changes, edited, state }: Standing): TaskStanding => ({
  edited,
  rules_changed: changes.length,
  state,
});

/**
 * The rule in force that took over from `id`, or null. One that took over and was itself
 * retired is followed to its own successor, so the answer is what holds now. A rule's last
 * version says what it took over from, because a reword can clear or move the link.
 */
export function replacedBy(rules: readonly SettledRule[], id: string): string | null {
  const reached = new Set([id]);
  for (const from of reached) {
    const takers = rules.filter(({ versions }) => versions.at(-1)?.replaces === from);
    const holder = takers.find((taker) => versionInForce(taker) !== undefined);
    if (holder !== undefined) {
      return holder.id;
    }
    for (const taker of takers) {
      reached.add(taker.id);
    }
  }
  return null;
}

/** The verbs that need a check (docs/schema/task-checks.md, "Where a check is needed"). */
export type CheckedVerb = 'done' | 'reopen' | 'stage' | 'start';

/** Why a verb is held: what the task lacks before the verb can run. */
export type GuidanceHold =
  | { why: 'never_checked' }
  | { why: 'outdated'; changes: readonly NetChange[]; edited: boolean };

/**
 * Whether and why a task's standing holds `verb`, or null when it does not. The caller
 * asks about `reopen` only for an abandoned task, and about `done` only for one that is
 * not staged. An edit of the text holds up a start and nothing after it.
 */
export function guidanceHold(verb: CheckedVerb, standing: Standing): GuidanceHold | null {
  const { changes, state } = standing;
  if (state === 'never_checked') {
    return { why: 'never_checked' };
  }
  const edited = standing.edited && (verb === 'start' || verb === 'reopen');
  return edited || changes.length > 0 ? { changes, edited, why: 'outdated' } : null;
}
