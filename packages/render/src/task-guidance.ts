/**
 * How a task stands against its project's rules, as text: its state, the check that
 * says so, the departures that stand, and the exact words that changed since. For a task
 * that needs a check, the last line gives the two values it names.
 */
import type {
  TaskCheckRuleView,
  TaskCheckView,
  TaskGuidanceState,
  TaskGuidanceView,
  TaskRuleChange,
  TaskRuleChanges,
} from '@mimir/contract';
import { ruleChangesWords, taskStandingWords } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { byWhom, clauses, fieldLines, versioned } from './guidance';
import type { Field } from './guidance';
import { bold } from './presentation';
import type { Presentation } from './presentation';

/** What no check covered on accepted tasks, a line for each, or nothing when checks covered it all. */
export const uncoveredText = (found: readonly TaskRuleChanges[] = []): string[] =>
  found.length === 0
    ? []
    : [
        [
          'Rules no check covered',
          ...found.map((each) => `${each.task}: ${ruleChangesWords(each)}`),
        ].join('\n'),
      ];

/** The states that carry no words of their own in a list. */
const QUIET_WORDS: Record<Exclude<TaskGuidanceState, 'never_checked' | 'outdated'>, string> = {
  current: 'current',
  nothing_to_check: 'no rule in force to check it against',
};

const CHANGE_WORDS: Record<TaskRuleChange['change'], string> = {
  new: 'new',
  retired: 'retired',
  reworded: 'reworded',
};
const RELATION_WORDS = {
  departs_from: 'the task departed from it',
  relies_on: 'the task relied on it',
} as const;
const OUTCOME_WORDS = { exception: 'exception', fits: 'fits' } as const;

function standingWords({ changes, edited, state }: TaskGuidanceView): string {
  return state === 'current' || state === 'nothing_to_check'
    ? QUIET_WORDS[state]
    : (taskStandingWords({ edited, rules_changed: changes.length, state }) ?? state);
}

/** The rules a check named in one way, each at the version it read. */
const namedAs = (rules: readonly TaskCheckRuleView[], relation: TaskCheckRuleView['relation']) =>
  rules
    .filter((named) => named.relation === relation)
    .map(({ granted_in, rule, version }) =>
      granted_in === null
        ? versioned(rule, version)
        : `${versioned(rule, version)} (granted in check ${String(granted_in)})`,
    );

type Check = NonNullable<TaskGuidanceView['check']> | TaskCheckView;

/** A task's text as it was read, with a blank one said to be so, or nothing when the answer holds none. */
const textRead = (text: string | null | undefined): string | null | undefined =>
  text !== undefined && (text ?? '').trim() === '' ? '(none)' : text;

/** One check: what it read and named, who made it, and the text it read when that is given. */
function checkText(check: Check, p: Presentation): string {
  const { description, title } = check;
  return [
    bold(clauses(`check ${String(check.number)}`, OUTCOME_WORDS[check.outcome]), p.plain),
    ...fieldLines([
      ['at', `${formatInstant(check.at, p.zone)}${byWhom(check.caller, check.session)}`],
      ['guidance_number', String(check.guidance_number)],
      ['reason', check.reason],
      ['relies_on', namedAs(check.rules, 'relies_on')],
      ['departs_from', namedAs(check.rules, 'departs_from')],
      ['title it read', textRead(title)],
      ['description it read', textRead(description)],
    ]),
  ].join('\n');
}

/** A changed rule with the words that were in force at the check, and the ones that are now. */
function changeText(changed: TaskRuleChange, p: Presentation): string {
  const { before, change, fields, now, relation } = changed;
  const texts: Field[] =
    before !== null && now !== null
      ? fields.flatMap((field): Field[] => [
          [`${field} (v${String(before.version)})`, before[field]],
          [`${field} (v${String(now.version)})`, now[field]],
        ])
      : (['title', 'wording', 'applies_to', 'why'] as const).map((field): Field => [
          field,
          (now ?? before)?.[field],
        ]);
  const versions =
    before !== null && now !== null
      ? `v${String(before.version)} to v${String(now.version)}`
      : `v${String((now ?? before)?.version)}`;
  return [
    bold(
      clauses(
        changed.rule,
        CHANGE_WORDS[change],
        versions,
        changed.kind,
        relation === null ? undefined : RELATION_WORDS[relation],
      ),
      p.plain,
    ),
    ...fieldLines([...texts, ['replaces', changed.replaces], ['replaced_by', changed.replaced_by]]),
  ].join('\n');
}

/** Where a reader finds the rules a task never checked is compared with. No read of it names them. */
function rulesFirst(task: string, p: Presentation): string {
  const project = task.replace(/-\d+$/u, '');
  const where =
    p.commands === false
      ? 'list with kind rules names them'
      : `mimir rules -p ${project} lists them, and mimir get ${project}-gN reads one`;
  return `read the rules in force first, each one that applies: ${where}`;
}

/** What the check that a task needs names, so that it covers what this read showed. */
function nextCheck({ guidance_number, state, task, text }: TaskGuidanceView, p: Presentation) {
  const values = `guidance_number ${String(guidance_number)}, text ${text}`;
  if (state === 'current' || state === 'nothing_to_check') {
    return [];
  }
  const how =
    p.commands === false
      ? `a check names ${values}`
      : `mimir check ${task} --guidance ${String(guidance_number)} --text ${text}`;
  return [[...(state === 'never_checked' ? [rulesFirst(task, p)] : []), how].join('\n')];
}

export type TaskGuidanceShown = {
  /** The task is finished, so it takes no check. */
  done?: boolean;
  /**
   * Print the title and description that `text` covers, for a read with no record of the task
   * above it that shows them. A check's answer leaves them out: whoever sent it has read them.
   */
  words?: boolean;
};

/** How a task stands in full: `get` with its guidance column or view, and what a check answers. */
export function renderTaskGuidance(
  standing: TaskGuidanceView,
  p: Presentation,
  { done = false, words = false }: TaskGuidanceShown = {},
): string {
  const { changes, check, checks, exceptions, history } = standing;
  return [
    [
      bold(clauses(standing.task, standingWords(standing)), p.plain),
      ...fieldLines([
        ...(words
          ? ([
              ['title', textRead(standing.title)],
              ['description', textRead(standing.description)],
            ] as const)
          : []),
        ['rules_in_force', String(standing.rules_in_force)],
        ['guidance_number', String(standing.guidance_number)],
        ['text', standing.text],
        ['checks', String(checks)],
      ]),
    ].join('\n'),
    // The history repeats the latest check, with the text it read.
    ...(check === null || history !== undefined ? [] : [checkText(check, p)]),
    ...exceptions.map((exception) =>
      [
        clauses(versioned(exception.rule, exception.version), 'exception that stands'),
        ...fieldLines([
          ['reason', exception.reason],
          [
            'granted',
            `${formatInstant(exception.at, p.zone)} in check ${String(exception.check)}${byWhom(exception.caller, null)}`,
          ],
        ]),
      ].join('\n'),
    ),
    ...changes.map((change) => changeText(change, p)),
    ...(history ?? []).map((past) => checkText(past, p)),
    ...(done ? [] : nextCheck(standing, p)),
  ].join('\n\n');
}
