import type { GuidanceChangeLifecycle, GuidanceChangeState } from '@mimir/contract';

/** What a check says about where its change stands. */
export type CheckFacts = {
  number: number;
  /** The change's revision when the check started. */
  revision: number;
  finished_at: string | null;
  findings: readonly { answered_at: string | null }[];
};

/** What a change's state is derived from (docs/schema/guidance.md, "A change's state"). */
export type Standing = {
  lifecycle: GuidanceChangeLifecycle;
  revision: number;
  /** The last check that stopped counting when the operator sent the change back, or 0. */
  sentBack: number;
  checks: readonly CheckFacts[];
};

/** Whether a check read the change as it stands, and was not sent back. */
export const isCurrent = (
  { revision, sentBack }: Pick<Standing, 'revision' | 'sentBack'>,
  check: Pick<CheckFacts, 'number' | 'revision'>,
): boolean => check.revision === revision && check.number > sentBack;

/** The highest-numbered of some checks, whichever order they came in. */
export const latestCheck = <Check extends Pick<CheckFacts, 'number'>>(
  checks: readonly Check[],
): Check | undefined =>
  checks.reduce<Check | undefined>(
    (latest, check) => (latest === undefined || check.number > latest.number ? check : latest),
    undefined,
  );

export const isFinished = ({ finished_at }: Pick<CheckFacts, 'finished_at'>): boolean =>
  finished_at !== null;

/** The finished check that says the most about the text: the latest one not sent back. */
export const latestFinished = <Check extends Pick<CheckFacts, 'finished_at' | 'number'>>(
  checks: readonly Check[],
  sentBack: number,
): Check | undefined =>
  latestCheck(checks.filter((check) => isFinished(check) && check.number > sentBack));

const everyFindingAnswered = (checks: readonly CheckFacts[]): boolean =>
  checks.every(({ findings }) => findings.every(({ answered_at }) => answered_at !== null));

/**
 * When a check was settled: finished, with an answer to each finding. Null until then.
 * A settled check never changes again, so the count of them says what a reader has seen.
 */
export function settledAt({ findings, finished_at }: CheckFacts): string | null {
  let latest = finished_at;
  for (const { answered_at } of findings) {
    if (latest === null || answered_at === null) {
      return null;
    }
    latest = answered_at > latest ? answered_at : latest;
  }
  return latest;
}

/** Where a change stands. The order of the questions is the contract's table. */
export function stateOfChange(standing: Standing): GuidanceChangeState {
  const { checks, lifecycle, revision, sentBack } = standing;
  if (lifecycle !== 'open') {
    return lifecycle;
  }
  const current = checks.filter((check) => isCurrent(standing, check));
  if (current.some(isFinished) && everyFindingAnswered(checks)) {
    return 'awaiting_operator';
  }
  if (latestCheck(current)?.finished_at === null) {
    return 'being_checked';
  }
  const finished = latestFinished(checks, sentBack);
  return finished !== undefined && finished.revision < revision
    ? 'changed_since_check'
    : 'needs_check';
}

/**
 * When a change came to await the operator, or null when it does not: its first
 * clean check, or the last answer to a finding when that came later. A further
 * clean check does not move it, so it does not ask the operator again.
 */
export function awaitingSince(standing: Standing): string | null {
  if (stateOfChange(standing) !== 'awaiting_operator') {
    return null;
  }
  const finishes = standing.checks
    .filter((check) => isCurrent(standing, check))
    .flatMap(({ finished_at }) => finished_at ?? []);
  const answers = standing.checks.flatMap(({ findings }) =>
    findings.flatMap(({ answered_at }) => answered_at ?? []),
  );
  const first = finishes.reduce((a, b) => (a < b ? a : b));
  return answers.reduce((a, b) => (a > b ? a : b), first);
}
