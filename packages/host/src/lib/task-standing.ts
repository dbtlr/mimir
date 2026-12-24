import { RULE_TEXT_VALUES, taskStandingWords } from '@mimir/contract';
import type { EngineNode, EngineOutput, TaskStanding } from '@mimir/contract';

import type { DetailPartsText } from '../components/patterns/feed/detail-text';
import { FIELD_LABEL } from './guidance-review';
import { transitionLabel } from './transitions';
import type { TransitionVerb } from './transitions';
import { wordingChange } from './wording-marks';

/*
 * How a task stands against its project's rules, in the console's words
 * (DESIGN.md, Task page): the chip, why Start, Stage, Mark done or Reopen is
 * held, the banner's text, and what the sheet of changed words shows. A task that is current, or that has
 * nothing to check, says nothing.
 */

export type TaskGuidance = EngineOutput<'taskGuidance'>;
export type RuleChange = TaskGuidance['changes'][number];
type RuleVersion = NonNullable<RuleChange['now']>;
type Exception = TaskGuidance['exceptions'][number];

type Standing = Pick<EngineNode, 'guidance' | 'lifecycle' | 'type'>;

/** The standing of a task that was never checked, or whose check is out of date. */
function lacking({ guidance, type }: Standing): TaskStanding | undefined {
  const lacks = guidance?.state === 'never_checked' || guidance?.state === 'outdated';
  return type === 'task' && lacks ? guidance : undefined;
}

/** The same, but not for an edit of the text alone, which holds nothing once the work has started. */
function lackingARule(node: Standing): TaskStanding | undefined {
  const standing = lacking(node);
  return standing?.state === 'outdated' && standing.rules_changed === 0 ? undefined : standing;
}

const notStarted = ({ lifecycle }: Standing) => lifecycle === 'todo' || lifecycle === 'queued';

/** How an unfinished task stands when a reader has to know it before they rely on the task. */
export function openStanding(node: Standing): TaskStanding | undefined {
  const finished = node.lifecycle === 'done' || node.lifecycle === 'abandoned';
  return finished ? undefined : lacking(node);
}

/** The standing for which the Engine would refuse `verb` (docs/schema/task-checks.md, "Where a check is needed"). */
export function heldVerb(node: Standing, verb: TransitionVerb): TaskStanding | undefined {
  switch (verb) {
    case 'start': {
      return notStarted(node) ? lacking(node) : undefined;
    }
    case 'reopen': {
      return node.lifecycle === 'abandoned' ? lacking(node) : undefined;
    }
    case 'stage':
    case 'done': {
      return node.lifecycle === 'staged' || node.lifecycle === 'done'
        ? undefined
        : lackingARule(node);
    }
    default: {
      return undefined;
    }
  }
}

/** The standing Work's check banner explains: it holds a verb of the task, or it can still be checked before the merge. */
export function bannerStanding(node: Standing): TaskStanding | undefined {
  if (node.lifecycle === 'done') {
    return undefined;
  }
  return notStarted(node) || node.lifecycle === 'abandoned' ? lacking(node) : lackingARule(node);
}

const capitalize = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

/** The chip's words. Changed rules speak for a task that was edited too. */
export function standingLabel(standing: TaskStanding): string {
  const alone = standing.rules_changed > 0 ? { ...standing, edited: false } : standing;
  return capitalize(taskStandingWords(alone) ?? '');
}

const rulesHaveChanged = (count: number) =>
  count === 1 ? '1 rule has changed' : `${count.toLocaleString('en-US')} rules have changed`;

/** The banner's heading. */
export function standingTitle(standing: TaskStanding): string {
  if (standing.state === 'never_checked') {
    return 'Never checked against the rules';
  }
  return standing.rules_changed > 0
    ? rulesHaveChanged(standing.rules_changed)
    : 'Edited since its check';
}

/** Why a held control does nothing yet, by its label, where the page may not show the banner. */
export function heldReason(label: string, standing: TaskStanding): string {
  if (standing.state === 'never_checked') {
    return `${label} is held: this task was never checked against the rules.`;
  }
  return standing.rules_changed > 0
    ? `${label} is held: ${rulesHaveChanged(standing.rules_changed)} since this task was checked.`
    : `${label} is held: this task was edited since its check.`;
}

type Text = Pick<EngineNode, 'description' | 'title'>;

/** Which of the task's texts differ from what its check read. */
function editedTexts(node: Text, read: TaskGuidance | undefined): string {
  const { check } = read ?? {};
  const title = check?.title !== undefined && check.title !== node.title;
  const description =
    check?.description !== undefined && (check.description ?? '') !== (node.description ?? '');
  if (title === description) {
    return title ? 'title and description' : 'title or description';
  }
  return title ? 'title' : 'description';
}

type Lifecycle = EngineNode['lifecycle'];

const MARK_DONE = transitionLabel('done');

/** The verbs a missing check holds, as the console labels them, or none on work already accepted. */
function heldVerbs(lifecycle: Lifecycle, done: string): string | undefined {
  switch (lifecycle) {
    case 'todo':
    case 'queued': {
      return 'Start is';
    }
    case 'abandoned': {
      return 'Reopen is';
    }
    case 'staged':
    case 'done': {
      return undefined;
    }
    default: {
      return `Stage and ${done} are`;
    }
  }
}

const PLACE = 'Its place in the queue stays the same.';
/** Who checks a task that waits to start, which an agent does as it picks the task up. */
const PICKS_UP = `An agent does that when it picks the task up, or you can clear the check here with a reason. ${PLACE}`;
/** Who checks one that has started, or was abandoned. */
const CAN = 'An agent can do that, or you can clear the check here with a reason.';
const ACCEPTED =
  'Nothing is held. The work is accepted, and this is a chance to check it before the merge.';

/** Every rule a task never checked is checked against, by their number once it is read. */
function everyRule(read: TaskGuidance | undefined): string {
  const rules = read?.rules_in_force;
  if (rules === undefined) {
    return 'every rule in force';
  }
  return rules === 1 ? 'the one rule in force' : `all ${String(rules)} rules in force`;
}

/** The banner's prose: what is held, until when, and who does the check. `done` is Mark done's label on this screen. */
export function standingProse(
  standing: TaskStanding,
  node: Text & Pick<EngineNode, 'lifecycle'>,
  read: TaskGuidance | undefined,
  done = MARK_DONE,
): string {
  const { lifecycle } = node;
  const waits = lifecycle === 'todo' || lifecycle === 'queued';
  const held = heldVerbs(lifecycle, done);
  const started = lifecycle === 'in_progress' || lifecycle === 'under_review';
  if (standing.state === 'never_checked') {
    const every = everyRule(read);
    if (held === undefined) {
      return `${ACCEPTED} An agent can do that.`;
    }
    const until = `${held} held until an agent checks ${started ? 'the work' : 'this'} against ${every}`;
    return waits ? `${until}, which it does when it picks the task up. ${PLACE}` : `${until}.`;
  }
  const who = waits ? PICKS_UP : CAN;
  const texts = editedTexts(node, read);
  const have = texts === 'title and description' ? 'have' : 'has';
  if (standing.rules_changed === 0) {
    return `The ${texts} ${have} changed. ${held ?? 'Nothing is'} held until the task is checked against the rules again. ${who}`;
  }
  const one = standing.rules_changed === 1;
  if (started || held === undefined) {
    const too = standing.edited ? ` The ${texts} ${have} changed too.` : '';
    return held === undefined
      ? `${ACCEPTED}${too} ${who}`
      : `${held} held until ${one ? 'this is' : 'these are'} checked against the work.${too} ${who}`;
  }
  const edited = standing.edited ? `, whose ${texts} ${have} changed too` : '';
  return `${held} held until ${one ? 'this is' : 'these are'} checked against the task${edited}. ${who}`;
}

/** What the clearing dialog asks, by what the check would free. */
export function clearingTitle(lifecycle: Lifecycle): string {
  switch (lifecycle) {
    case 'todo':
    case 'queued': {
      return 'Clear this task to start?';
    }
    case 'abandoned': {
      return 'Clear this task to reopen?';
    }
    case 'staged':
    case 'done': {
      return 'Clear this task before the merge?';
    }
    default: {
      return 'Clear this task to be accepted?';
    }
  }
}

/** What a check does with the operator's reason, and what it frees. */
export function clearedProse(lifecycle: Lifecycle, done = MARK_DONE): string {
  const held = heldVerbs(lifecycle, done);
  const kept = 'Your reason is kept with the check';
  return held === undefined ? `${kept}.` : `${kept}, and ${held} no longer held.`;
}

/** What clearing says, on its button (with "…") and on the dialog's commit, and what the reason is asked as. */
export function clearingWords(standing: TaskStanding): { commit: string; label: string } {
  if (standing.edited) {
    return { commit: 'It still fits the rules', label: 'Why it still fits' };
  }
  return standing.rules_changed === 1
    ? { commit: 'This doesn’t affect it', label: 'Why it doesn’t affect this task' }
    : { commit: 'None of these affect it', label: 'Why none of them affect this task' };
}

const CHANGE_WORD: Record<RuleChange['change'], string> = {
  new: 'New',
  retired: 'Retired',
  reworded: 'Reworded',
};

/** What the latest check called a changed rule. */
function relationOf({ change, relation }: RuleChange): string {
  if (relation === 'relies_on') {
    return 'This task relies on it';
  }
  if (relation === 'departs_from') {
    return 'This task departs from it';
  }
  return change === 'new' ? 'Settled after this was agreed' : 'Its check didn’t name it';
}

/** Those the check named first, since their effect is the likeliest, and those settled after it last. */
const place = ({ change, relation }: RuleChange): number => {
  if (relation !== null) {
    return 0;
  }
  return change === 'new' ? 2 : 1;
};

/** A read with its changed rules in the order the banner and the sheet list them. */
export const inReadingOrder = (read: TaskGuidance): TaskGuidance => ({
  ...read,
  changes: read.changes.toSorted((a, b) => place(a) - place(b)),
});

/** The version a reader knows a changed rule by: the one in force, or the last one of a retired rule. */
export const versionOf = ({ before, now }: RuleChange): RuleVersion | null => now ?? before;

export const changeTitle = (change: RuleChange): string => versionOf(change)?.title ?? change.rule;

/** A changed rule's line in the banner: what happened, its ID, and what it is to the task. */
export const bannerParts = (change: RuleChange): DetailPartsText => ({
  id: change.rule,
  text: relationOf(change),
  word: CHANGE_WORD[change.change],
});

/** The same line in the sheet, which says what the rule applies to instead. */
export const sheetParts = (change: RuleChange): DetailPartsText => ({
  ...bannerParts(change),
  text: versionOf(change)?.applies_to ?? '',
});

/** How two texts part: other words, the same words in another layout, or not at all. */
export function textChange(before: string, after: string): 'words' | 'layout' | 'same' {
  if (before === after) {
    return 'same';
  }
  const { added, removed } = wordingChange(before, after);
  return added + removed > 0 ? 'words' : 'layout';
}

export type FieldChange = { label: string; before: string; after: string };

/** The texts beside its wording that a reworded rule changed. */
export function changedFields({ before, fields, now }: RuleChange): FieldChange[] {
  return before === null || now === null
    ? []
    : fields.flatMap((field) =>
        field === 'wording'
          ? []
          : [{ after: now[field], before: before[field], label: FIELD_LABEL[field] }],
      );
}

/** The marks the sheet's text holds, for its key. */
export function marksIn(changes: readonly RuleChange[]): ('added' | 'removed')[] {
  let added = false;
  let removed = false;
  for (const change of changes) {
    const { before, now } = change;
    if (change.change === 'retired') {
      removed = true;
    } else if (before !== null && now !== null) {
      const texts = [{ after: now.wording, before: before.wording }, ...changedFields(change)];
      for (const text of texts) {
        const counts = wordingChange(text.before, text.after);
        added ||= counts.added > 0;
        removed ||= counts.removed > 0;
      }
    }
  }
  return [...(added ? (['added'] as const) : []), ...(removed ? (['removed'] as const) : [])];
}

/** What a check was written against, as the page showed it: the read, and the task's own text and lifecycle. */
export type ShownCheck = Pick<EngineNode, 'lifecycle'> & { read: TaskGuidance; text: Text };

/** What moved between two readings of a task, which refused a check of the first. */
export type MovedCheck = {
  /** It takes no check now (an agent made one meanwhile, or it is done), so nothing is left to clear. */
  settled: boolean;
  /** The rules whose change is not what the first reading showed. */
  rules: RuleChange[];
  /** The rules the first reading showed that are no longer among the changed ones. */
  gone: RuleChange[];
  /** The exceptions granted between the two, or granted again on other terms. */
  granted: Exception[];
  /** The ones that stood at the first reading, and whose rules have none at the second. */
  ended: Exception[];
  /** The task's texts that were edited between the two. */
  texts: FieldChange[];
};

/** Whether the two readings differ in anything a reader can be shown. */
export const hasMoved = ({ ended, gone, granted, rules, settled, texts }: MovedCheck): boolean =>
  settled || rules.length + gone.length + granted.length + ended.length + texts.length > 0;

/** Whether two readings hold one version in the same words: a restore can put other words under a number already read. */
const sameVersion = (a: RuleVersion | null, b: RuleVersion | null): boolean =>
  a?.version === b?.version && RULE_TEXT_VALUES.every((text) => a?.[text] === b?.[text]);

/** One exception by its terms: a restore can bring its check's number back with another reason. */
const sameTerms = (a: Exception, b: Exception): boolean =>
  a.rule === b.rule && a.check === b.check && a.reason === b.reason;

export function movedSinceShown(was: ShownCheck, now: ShownCheck): MovedCheck {
  const shown = new Map(was.read.changes.map((change) => [change.rule, change]));
  const texts = [
    { after: now.text.title, before: was.text.title, label: 'Title' },
    {
      after: now.text.description ?? '',
      before: was.text.description ?? '',
      label: 'Description',
    },
  ];
  const listed = new Set(now.read.changes.map(({ rule }) => rule));
  const [stood, stand] = [was.read.exceptions, now.read.exceptions];
  return {
    ended: stood.filter(({ rule }) => !stand.some((each) => each.rule === rule)),
    gone: was.read.changes.filter(({ rule }) => !listed.has(rule)),
    granted: stand.filter((each) => !stood.some((before) => sameTerms(before, each))),
    rules: now.read.changes.filter((change) => {
      const before = shown.get(change.rule);
      return (
        before?.change !== change.change ||
        !sameVersion(before.before, change.before) ||
        !sameVersion(before.now, change.now)
      );
    }),
    settled: now.lifecycle === 'done' || now.read.state !== 'outdated',
    texts: texts.filter(({ after, before }) => after !== before),
  };
}

/** How many rules the check says the task relies on; a departure is not one. */
export function reliesOn(check: NonNullable<TaskGuidance['check']>): string {
  const count = check.rules.filter(({ relation }) => relation === 'relies_on').length;
  if (count === 0) {
    return 'No rules';
  }
  return count === 1 ? '1 rule' : `${count.toLocaleString('en-US')} rules`;
}
