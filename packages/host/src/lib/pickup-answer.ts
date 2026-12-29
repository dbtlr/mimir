import { CONSOLE_TERMS } from '@mimir/contract';
import type { ConsoleInput, TaskPickup } from '@mimir/contract';

import { isConflict, refusedByHost } from '../api/errors';
import { mayBegin, taskText } from './agreement';
import type { MergeTerms, PickupAction } from './agreement';

/** One answer the operator gave. `terms` goes with an approval of the task alone, and with nothing else. */
export type PickupAnswer = { action: PickupAction; terms?: MergeTerms };

/** The two calls an answer makes, for one task. */
export type PickupHost = {
  answer: (input: ConsoleInput<'answerPickup'>) => Promise<TaskPickup>;
  read: () => Promise<TaskPickup | null>;
};

/** How an answer ended. Only `recorded` means the board holds it. */
export type AnswerOutcome =
  | { kind: 'recorded'; pickup: TaskPickup }
  /** The task, its terms, or its agreement is not the version that was on screen. */
  | { kind: 'moved'; latest: TaskPickup }
  /** The project's workflow is off now, so there is nothing to answer. */
  | { kind: 'off' }
  | { kind: 'failed'; note: string };

const UNSURE =
  'The host didn’t answer, so this may not be recorded. Press again: it checks first and won’t record it twice.';

type Record = NonNullable<TaskPickup['agreement']['agreement']>;
/** What an answer commits to beside the task's words: a delegation, a limit, or another member is never taken unseen. */
type Commitment = Pick<
  Record,
  'delivery' | 'merge_by' | 'method' | 'target' | 'terms' | 'time_cap_minutes'
> & { members: readonly string[] };

const commitmentOf = (record: Record): Commitment => ({
  delivery: record.delivery,
  members: record.members.map(({ id }) => id),
  merge_by: record.merge_by,
  method: record.method,
  target: record.target,
  terms: record.terms,
  time_cap_minutes: record.time_cap_minutes,
});

/** What the board holds once it takes this answer: told from the version on screen, never from the newer one. */
function commits(shown: TaskPickup, { action, terms }: PickupAnswer): Commitment | undefined {
  const before = shown.agreement.agreement;
  if (terms !== undefined) {
    return {
      delivery: null,
      members: [shown.agreement.id],
      merge_by: terms.merge_by,
      method: terms.method,
      target: terms.target,
      terms: before?.terms ?? CONSOLE_TERMS,
      time_cap_minutes: null,
    };
  }
  if (before === null) {
    return undefined;
  }
  // A member's own approval gives the group's merge back until the whole group is agreed again.
  const kept = commitmentOf(before);
  return action === 'authorize' ? kept : { ...kept, merge_by: 'operator' };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether the board already reads as this answer to `shown` would leave it,
 * given from the console. Anything else in it that the operator did not have on
 * screen, such as a delegation or a group's new terms, makes it another answer.
 */
export function pickupHolds(latest: TaskPickup, shown: TaskPickup, answer: PickupAnswer): boolean {
  const record = latest.agreement.agreement;
  const expected = commits(shown, answer);
  return (
    latest.approved &&
    record?.caller === 'console' &&
    expected !== undefined &&
    same(taskText(latest), taskText(shown)) &&
    same(latest.agreement.live, shown.agreement.live) &&
    same(commitmentOf(record), expected) &&
    mayBegin(latest) === (answer.action !== 'approve')
  );
}

/**
 * Sends one answer over the version on screen. It never sends it again: when
 * the version is stale or the reply never comes, it reads the board and says
 * what holds there, so a second press after a lost reply is safe.
 */
export async function sendPickupAnswer(
  host: PickupHost,
  shown: TaskPickup,
  answer: PickupAnswer,
): Promise<AnswerOutcome> {
  const { id } = shown.agreement;
  let refusal: string | undefined;
  try {
    const { action, terms } = answer;
    return {
      kind: 'recorded',
      pickup: await host.answer({ action, id, version: shown.version, ...terms }),
    };
  } catch (error) {
    if (refusedByHost(error)) {
      refusal = `Not recorded: ${error.message}.`;
      if (!isConflict(error)) {
        return { kind: 'failed', note: refusal };
      }
    }
  }
  let latest: TaskPickup | null;
  try {
    latest = await host.read();
  } catch {
    return { kind: 'failed', note: refusal ?? UNSURE };
  }
  if (latest === null) {
    return { kind: 'off' };
  }
  if (pickupHolds(latest, shown, answer)) {
    return { kind: 'recorded', pickup: latest };
  }
  return latest.version === shown.version
    ? { kind: 'failed', note: refusal ?? UNSURE }
    : { kind: 'moved', latest };
}
