import { z } from 'zod';

import { GUIDANCE_RULE_KIND_VALUES } from './guidance';

/** How a task stands against its project's rules. Derived on every read, never stored. */
export const TASK_GUIDANCE_STATE_VALUES = [
  'nothing_to_check',
  'never_checked',
  'outdated',
  'current',
] as const;
export const TASK_CHECK_OUTCOME_VALUES = ['fits', 'exception'] as const;
export const TASK_CHECK_RELATION_VALUES = ['relies_on', 'departs_from'] as const;
/** The net effect on one rule since a check. */
export const RULE_CHANGE_VALUES = ['new', 'reworded', 'retired'] as const;
/** The texts of a version that make a rule reworded when one of them differs. */
export const RULE_TEXT_VALUES = ['title', 'wording', 'applies_to', 'why'] as const;

export type TaskGuidanceState = (typeof TASK_GUIDANCE_STATE_VALUES)[number];
export type TaskCheckOutcome = (typeof TASK_CHECK_OUTCOME_VALUES)[number];
export type TaskCheckRelation = (typeof TASK_CHECK_RELATION_VALUES)[number];
export type RuleChange = (typeof RULE_CHANGE_VALUES)[number];
export type RuleText = (typeof RULE_TEXT_VALUES)[number];

const positiveInt32 = z.number().int().positive().max(2_147_483_647);
const countInt32 = z.number().int().nonnegative().max(2_147_483_647);

/**
 * How a task stands, as every task node carries it. `edited` is false and
 * `rules_changed` is 0 unless the state is `outdated`. A fresh schema per use,
 * so the schema snapshot inlines each one.
 */
export const taskStandingSchema = () =>
  z.object({
    edited: z.boolean(),
    rules_changed: z.number(),
    state: z.enum(TASK_GUIDANCE_STATE_VALUES),
  });
export type TaskStanding = z.output<ReturnType<typeof taskStandingSchema>>;

/**
 * A standing in words, apart from any grooming word: what a reader has to know
 * before they rely on the task. Undefined for a task that is current or that has
 * nothing to check.
 */
export function taskStandingWords({
  edited,
  rules_changed,
  state,
}: TaskStanding): string | undefined {
  if (state === 'never_checked') {
    return 'not checked';
  }
  if (state !== 'outdated') {
    return undefined;
  }
  return [
    ...(rules_changed === 0
      ? []
      : [`${String(rules_changed)} ${rules_changed === 1 ? 'rule' : 'rules'} changed`]),
    ...(edited ? ['edited since its check'] : []),
  ].join(', ');
}

/**
 * One accepted task and what no check of it covered: it was never checked, with no `rules`,
 * or it is outdated by the rules that changed since its check.
 */
export const taskRuleChangesSchema = () =>
  z.strictObject({
    rules: z.array(z.strictObject({ change: z.enum(RULE_CHANGE_VALUES), rule: z.string() })),
    state: z.enum(['never_checked', 'outdated']),
    task: z.string(),
  });
export type TaskRuleChanges = z.output<ReturnType<typeof taskRuleChangesSchema>>;

/** What no check of a task covered, in words: each changed rule with its change, or that none was made. */
export const ruleChangesWords = ({ rules, state }: TaskRuleChanges): string =>
  state === 'never_checked'
    ? 'never checked'
    : rules.map(({ change, rule }) => `${rule} ${change}`).join(', ');

/** The answer of `taskGuidance`, `checkTask`, and `exceptTask` over one instant codec. */
function taskGuidanceView<T extends z.ZodType>(instant: T) {
  const rule = z.strictObject({
    /** The number of the exception that granted a departure; null for `relies_on`. */
    granted_in: positiveInt32.nullable(),
    relation: z.enum(TASK_CHECK_RELATION_VALUES),
    rule: z.string(),
    version: positiveInt32,
  });
  const check = z.strictObject({
    at: instant,
    caller: z.string().nullable(),
    guidance_number: positiveInt32,
    number: positiveInt32,
    outcome: z.enum(TASK_CHECK_OUTCOME_VALUES),
    reason: z.string().nullable(),
    rules: z.array(rule),
    session: z.string().nullable(),
  });
  const textRead = { description: z.string().nullable(), title: z.string() };
  const version = z.strictObject({
    applies_to: z.string(),
    title: z.string(),
    version: positiveInt32,
    why: z.string(),
    wording: z.string(),
  });
  return z.strictObject({
    /** What a check of the task did not see. Empty unless the state is `outdated`. */
    changes: z.array(
      z.strictObject({
        before: version.nullable(),
        change: z.enum(RULE_CHANGE_VALUES),
        /** The texts that differ, for `reworded`; empty for the others. */
        fields: z.array(z.enum(RULE_TEXT_VALUES)),
        kind: z.enum(GUIDANCE_RULE_KIND_VALUES),
        now: version.nullable(),
        /** What the latest check called the rule. */
        relation: z.enum(TASK_CHECK_RELATION_VALUES).nullable(),
        /** The rule in force that took over from a retired one. */
        replaced_by: z.string().nullable(),
        /** The rule that a new or reworded one takes over from. */
        replaces: z.string().nullable(),
        rule: z.string(),
      }),
    ),
    /** The latest check, with the text it read only when that was edited since. */
    check: check
      .extend({
        description: textRead.description.optional(),
        title: textRead.title.optional(),
      })
      .nullable(),
    /** How many checks the task has. */
    checks: countInt32,
    /** The task's description at this read, which `text` covers. Null when there is none. */
    description: textRead.description,
    edited: z.boolean(),
    /** The departures that stand, each with the check that granted it. */
    exceptions: z.array(
      z.strictObject({
        at: instant,
        caller: z.string().nullable(),
        check: positiveInt32,
        reason: z.string(),
        rule: z.string(),
        version: positiveInt32,
      }),
    ),
    guidance_number: countInt32,
    /** Every check, newest first, only with `history`. */
    history: z.array(check.extend(textRead)).optional(),
    rules_in_force: countInt32,
    state: z.enum(TASK_GUIDANCE_STATE_VALUES),
    task: z.string(),
    /**
     * The fingerprint of what was read, which a check names: the title, the description, the
     * words of every rule in force, and the exceptions that stand. Its form can change between
     * releases.
     */
    text: z.string(),
    /** The task's title at this read, which `text` covers. */
    title: textRead.title,
  });
}

/** The Engine output: every instant is a `Date`. */
export const taskGuidanceEngineView = taskGuidanceView(z.date());
/** Core's string-valued answer, decoded into the Engine output by `LocalEngine`. */
export const taskGuidanceIntentView = taskGuidanceView(
  z.iso.datetime().transform((value) => new Date(value)),
);
/** The Engine output encoded back into the string-valued answer a transport renders. */
export const taskGuidanceEncoder = taskGuidanceView(
  z.date().transform((value) => value.toISOString()),
);

export type TaskGuidanceView = z.input<typeof taskGuidanceIntentView>;
export type TaskCheckView = NonNullable<TaskGuidanceView['history']>[number];
export type TaskCheckRuleView = TaskCheckView['rules'][number];
export type TaskRuleChange = TaskGuidanceView['changes'][number];
export type TaskExceptionView = TaskGuidanceView['exceptions'][number];

/**
 * The methods of a task's standing. `session` and `reason` are optional here
 * because only the Engine knows the caller: the console names no session and
 * must give a reason, and every other caller of `checkTask` must name a session.
 */
export function taskCheckSchemas() {
  const read = {
    guidance_number: countInt32,
    id: z.string(),
    relies_on: z.array(z.string()).optional(),
    session: z.string().optional(),
    text: z.string(),
  };
  return {
    checkTask: {
      input: z.strictObject({ ...read, reason: z.string().optional() }),
      kind: 'mutation',
      output: taskGuidanceEngineView,
    },
    exceptTask: {
      input: z.strictObject({
        ...read,
        departs_from: z.array(z.string()).min(1),
        reason: z.string(),
      }),
      kind: 'mutation',
      output: taskGuidanceEngineView,
    },
    taskGuidance: {
      input: z.strictObject({ history: z.boolean().optional(), id: z.string() }),
      kind: 'query',
      output: taskGuidanceEngineView,
    },
  } as const;
}
