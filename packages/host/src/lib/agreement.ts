import { CONSOLE_TERMS } from '@mimir/contract';
import type { ConsoleInput, EngineNode, TaskPickup } from '@mimir/contract';

import { dayName } from './day-folds';
import type { TransitionVerb } from './transitions';
import { dayBefore, dayOf } from './work-page';

/*
 * Where a task stands with its agreement, on a project whose workflow is on
 * (MMR-1211): what the task page says, what holds a verb, and which answers its
 * sheet offers. A pickup is one version of the task, its agreement, and its
 * terms; every write names the version that was on screen.
 */

/** Who merges, how, and where: the terms an approval of one task records. */
export type MergeTerms = Pick<TaskPickup['proposal'], 'merge_by' | 'method' | 'target'>;
export type TaskText = { description: string | null; title: string };
export type PickupAction = ConsoleInput<'answerPickup'>['action'];

/**
 * `changed` was approved in other words; `noted` has only an earlier note to
 * show; `group` waits for the whole group's answer; `waiting` is approved, but
 * a task it depends on is not.
 */
export type AgreementStanding = 'approved' | 'changed' | 'group' | 'missing' | 'noted' | 'waiting';

/** The task itself among the members its agreement names. */
function memberOf({ agreement }: TaskPickup) {
  const member = agreement.members.find(({ id }) => id === agreement.id);
  if (member === undefined) {
    throw new Error(`the pickup of ${agreement.id} does not hold it`);
  }
  return member;
}

/** The task's words as this version of the pickup holds them. */
export function taskText(pickup: TaskPickup): TaskText {
  const { description, title } = memberOf(pickup);
  return { description, title };
}

const sameText = (a: TaskText, b: TaskText) =>
  a.title === b.title && (a.description ?? '') === (b.description ?? '');

/** A task's words as a view of it shows them. With no `description` that is not known: a full read says null for none. */
export type WordsOnScreen = Pick<EngineNode, 'description' | 'title'>;

/** Those words, once all of them are known. */
export const wordsRead = ({ description, title }: WordsOnScreen): TaskText | undefined =>
  description === undefined ? undefined : { description, title };

/** Whether the words on screen are the ones the pickup holds. Words not read yet are not. */
export function isAsShown(pickup: TaskPickup, words: WordsOnScreen): boolean {
  const read = wordsRead(words);
  return read !== undefined && sameText(taskText(pickup), read);
}

/** Whether the group itself must be agreed again, or has never been: no one task's answer can do it. */
function needsGroup({ agreement: { agreement, changed, id, members }, shared }: TaskPickup) {
  if (!shared) {
    return false;
  }
  const ids = new Set(members.map((member) => member.id));
  return (
    agreement?.members.some((member) => member.id === id) !== true ||
    changed.some((change) => change !== 'group confirmation' && !ids.has(change))
  );
}

export function standingOf(pickup: TaskPickup): AgreementStanding {
  if (pickup.approved) {
    return 'approved';
  }
  if (needsGroup(pickup)) {
    return 'group';
  }
  if (pickup.agreement.agreement === null) {
    return pickup.legacy === null ? 'missing' : 'noted';
  }
  return memberOf(pickup).status.state === 'current' ? 'waiting' : 'changed';
}

/** The prerequisites whose own approval a `waiting` task waits for. */
export const waitsOn = (pickup: TaskPickup): readonly string[] => memberOf(pickup).waiting_on;

/** Whether an agent may start this version: it is approved, and the operator gave the go-ahead. */
export const mayBegin = ({ agreement, approved }: TaskPickup): boolean =>
  approved && agreement.status.authorized;

/** The terms on file, with who merges as it holds now. */
export function agreedTerms({ agreement: { agreement, status } }: TaskPickup) {
  return agreement === null
    ? undefined
    : { merge_by: status.merge_by, method: agreement.method, target: agreement.target };
}

/**
 * The terms the sheet starts with. An agreement in force keeps its own.
 * Otherwise the operator merges, whatever the project prefers or an earlier
 * version delegated: only a press on Agent in the sheet delegates.
 */
export function startTerms(pickup: TaskPickup): MergeTerms {
  const agreed = agreedTerms(pickup);
  if (agreed !== undefined && pickup.approved) {
    return agreed;
  }
  const { method, target } = agreed ?? pickup.proposal;
  return { merge_by: 'operator', method, target };
}

export const sameTerms = (a: MergeTerms, b: MergeTerms): boolean =>
  a.merge_by === b.merge_by && a.method === b.method && a.target === b.target;

/** The answers the sheet offers, the main one last. `touched` says its terms are not the ones in force. */
export function answersOffered(pickup: TaskPickup, touched: boolean): readonly PickupAction[] {
  switch (standingOf(pickup)) {
    case 'group':
    case 'waiting': {
      return [];
    }
    case 'approved': {
      if (!touched) {
        return mayBegin(pickup) ? [] : ['authorize'];
      }
      return mayBegin(pickup) ? ['approve_and_start'] : ['approve', 'approve_and_start'];
    }
    default: {
      return ['approve', 'approve_and_start'];
    }
  }
}

/** The earlier text this version differs from: the one approved, else one a note kept whole. */
export function priorText(pickup: TaskPickup): TaskText | undefined {
  const { agreement, id } = pickup.agreement;
  const { legacy } = pickup;
  const saved = agreement?.members.find((member) => member.id === id);
  const noted =
    agreement === null && legacy?.title != null
      ? { description: legacy.description, title: legacy.title }
      : undefined;
  const prior = saved ?? noted;
  return prior === undefined || sameText(prior, taskText(pickup))
    ? undefined
    : { description: prior.description, title: prior.title };
}

/**
 * What was agreed in words beside the merge terms, as an agent recorded it: an
 * approval carries it on, so the sheet shows it. For a group it is the
 * delivery's own text, with the one agreed as `was` once the two part.
 */
export function agreedWords({
  agreement: { agreement, live },
}: TaskPickup): { now: string; was?: string } | undefined {
  const agreed = agreement?.terms === CONSOLE_TERMS ? undefined : agreement?.terms;
  const now = live?.terms ?? agreed;
  if (now === undefined) {
    return undefined;
  }
  return agreed === undefined || agreed === now ? { now } : { now, was: agreed };
}

/** What moved between the version the operator was shown and the board's, and what they were doing. */
export type MovedPickup = {
  /** Reading the sheet, pressing a launch, or waiting on one T3 had already opened a thread for. */
  by: 'during' | 'launch' | 'reading';
  /** The text on screen before, when the task's own words changed. */
  from?: TaskText | undefined;
  /** The merge terms before and now, when those changed. */
  terms?: readonly [MergeTerms, MergeTerms];
  /** What had been agreed in words before, when that changed; empty when nothing had. */
  words?: string;
};

/**
 * `words` are the task's words on screen with `shown`, when they were not the ones it holds:
 * the first that differ from the latest are the ones to compare with.
 */
export function movedBetween(
  shown: TaskPickup,
  latest: TaskPickup,
  by: MovedPickup['by'],
  words: readonly TaskText[] = [],
): MovedPickup {
  const now = taskText(latest);
  const from = [...words, taskText(shown)].find((text) => !sameText(text, now));
  const terms = [startTerms(shown), startTerms(latest)] as const;
  // Without an approval the merge falls back to the operator by itself; with one, whoever has it was given it.
  const given = latest.approved ? terms[1] : { ...terms[1], merge_by: terms[0].merge_by };
  const agreed = agreedWords(shown)?.now ?? '';
  return {
    by,
    ...(from === undefined ? {} : { from }),
    ...(sameTerms(terms[0], given) ? {} : { terms }),
    ...(agreed === (agreedWords(latest)?.now ?? '') ? {} : { words: agreed }),
  };
}

/** Whether nothing the sheet can show moved, though the version did. */
export const nothingShown = ({ from, terms, words }: MovedPickup): boolean =>
  from === undefined && terms === undefined && words === undefined;

type Placed = Pick<EngineNode, 'lifecycle' | 'type'>;

const waitsToStart = ({ lifecycle }: Placed) => lifecycle === 'todo' || lifecycle === 'queued';
const NOT_APPROVED = 'this version isn’t approved';

/** Whether the page says how a task stands: until it is finished or given up. */
export const showsAgreement = ({ lifecycle, type }: Placed): boolean =>
  type === 'task' && lifecycle !== 'done' && lifecycle !== 'abandoned';

/** Why the Engine would refuse `verb` for want of an agreement, as its row says it after "Held:". */
export function heldForAgreement(
  pickup: TaskPickup | null | undefined,
  node: Placed,
  verb: TransitionVerb,
): string | undefined {
  if (pickup == null || !showsAgreement(node)) {
    return undefined;
  }
  const begins =
    verb === 'start' ||
    (verb === 'done' && (waitsToStart(node) || node.lifecycle === 'in_progress'));
  if (begins && pickup.approved && !mayBegin(pickup)) {
    return 'waiting for your go-ahead';
  }
  return !pickup.approved && (begins || verb === 'submit' || verb === 'stage')
    ? NOT_APPROVED
    : undefined;
}

/** What waits for an approval once work has started, named as this page's actions are. */
function heldOnceStarted({ lifecycle }: Placed): string {
  switch (lifecycle) {
    case 'in_progress': {
      return 'Submit for review and Mark done are held until you approve this version.';
    }
    case 'under_review': {
      return 'Stage is held until you approve this version.';
    }
    default: {
      return 'The work is accepted. Approve this version before it merges.';
    }
  }
}

/** The agreement banner's heading and sentence. `launches` says T3 can take the task from here. */
export function agreementWords(
  pickup: TaskPickup,
  node: Placed,
  { launches }: { launches: boolean },
): { title: string; say: string } {
  const started = !waitsToStart(node);
  const queued = node.lifecycle === 'queued';
  const held = started ? heldOnceStarted(node) : 'Start is held until you approve this version.';
  switch (standingOf(pickup)) {
    case 'approved': {
      if (started) {
        return { say: 'You approved this version, and work has started.', title: 'Approved' };
      }
      return mayBegin(pickup)
        ? {
            say: `${queued ? 'The thread it’s queued for' : 'An agent'} can start it once the usual checks pass.`,
            title: 'Approved and free to begin',
          }
        : {
            say: 'Agents can read and queue it. None can begin until you say so.',
            title: 'Approved, waiting for your go-ahead',
          };
    }
    case 'changed': {
      return { say: held, title: 'Changed since you approved it' };
    }
    case 'noted': {
      return {
        say: started
          ? `A note is evidence, not approval. ${held}`
          : 'A note is evidence, not approval. Start is held until you confirm the current version, once.',
        title: 'Agreed in an earlier note',
      };
    }
    case 'group': {
      return {
        say: 'It shares an agreement with other tasks. Agree to the whole group before this one can begin.',
        title: 'The group needs a new agreement',
      };
    }
    case 'waiting': {
      return {
        say: `You approved this version. It waits until you approve ${waitsOn(pickup).join(' and ')}, which it depends on.`,
        title: 'Waiting for another approval',
      };
    }
    default: {
      const groom = launches ? ' If it isn’t ready, start it in T3 to groom it there.' : '';
      return { say: `${held}${groom}`, title: 'Not approved yet' };
    }
  }
}

/** A day in a fact, after its words: "21 December", "today". */
export function dayWord(at: Date, zone: string, now = Date.now()): string {
  const day = dayOf(at.getTime(), zone);
  const today = dayOf(now, zone);
  if (day === today) {
    return 'today';
  }
  return day === dayBefore(today) ? 'yesterday' : dayName(at, zone, now);
}

/** The same day inside a sentence: "on 21 December", "today". */
export function onDay(at: Date, zone: string, now = Date.now()): string {
  const day = dayWord(at, zone, now);
  return /^\d/u.test(day) ? `on ${day}` : day;
}
