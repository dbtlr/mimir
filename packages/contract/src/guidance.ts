import { z } from 'zod';

import { tagList } from './tag';

export const GUIDANCE_RULE_KIND_VALUES = [
  'principle',
  'architecture',
  'product',
  'branding',
] as const;
/** A rule's state is derived from its versions and its retirement, never stored. */
export const GUIDANCE_RULE_STATE_VALUES = ['proposed', 'in_force', 'retired'] as const;
export const GUIDANCE_CHANGE_LIFECYCLE_VALUES = [
  'open',
  'approved',
  'declined',
  'withdrawn',
] as const;
export const GUIDANCE_DRAFT_ACTION_VALUES = ['add', 'reword', 'retire'] as const;
export const GUIDANCE_DRAFT_STATE_VALUES = ['held', 'removed', 'closed'] as const;
export const GUIDANCE_HISTORY_KIND_VALUES = ['lifecycle', 'member', 'draft', 'field'] as const;

export type GuidanceRuleKind = (typeof GUIDANCE_RULE_KIND_VALUES)[number];
export type GuidanceRuleState = (typeof GUIDANCE_RULE_STATE_VALUES)[number];
export type GuidanceChangeLifecycle = (typeof GUIDANCE_CHANGE_LIFECYCLE_VALUES)[number];
export type GuidanceDraftAction = (typeof GUIDANCE_DRAFT_ACTION_VALUES)[number];
export type GuidanceDraftState = (typeof GUIDANCE_DRAFT_STATE_VALUES)[number];

/** A sequence, a version, or an edit: positive, and within the stores' int32 columns. */
const positiveInt32 = z.number().int().positive().max(2_147_483_647);

/** Every guidance answer built over one instant codec, so both directions share a shape. */
function guidanceViews<T extends z.ZodType>(instant: T) {
  const version = z.strictObject({
    applies_to: z.string(),
    change_id: z.string(),
    replaces: z.string().nullable(),
    settled_at: instant,
    title: z.string(),
    version: positiveInt32,
    why: z.string(),
    wording: z.string(),
  });
  /** Its text fields are all null when the draft retires its rule. */
  const draft = z.strictObject({
    action: z.enum(GUIDANCE_DRAFT_ACTION_VALUES),
    applies_to: z.string().nullable(),
    base_version: positiveInt32.nullable(),
    created_at: instant,
    edit: positiveInt32,
    replaces: z.string().nullable(),
    rule: z.string(),
    state: z.enum(GUIDANCE_DRAFT_STATE_VALUES),
    title: z.string().nullable(),
    updated_at: instant,
    why: z.string().nullable(),
    wording: z.string().nullable(),
  });
  const history = z.strictObject({
    at: instant,
    caller: z.string().nullable(),
    change_id: z.string().nullable(),
    from_value: z.string().nullable(),
    kind: z.enum(GUIDANCE_HISTORY_KIND_VALUES),
    reason: z.string().nullable(),
    rule_id: z.string().nullable(),
    session: z.string().nullable(),
    to_value: z.string().nullable(),
  });
  const kind = z.enum(GUIDANCE_RULE_KIND_VALUES);
  const state = z.enum(GUIDANCE_RULE_STATE_VALUES);
  const lifecycle = z.enum(GUIDANCE_CHANGE_LIFECYCLE_VALUES);
  return {
    change: z.strictObject({
      created_at: instant,
      drafts: z.array(draft),
      history: z.array(history).optional(),
      id: z.string(),
      lifecycle,
      outcome_reason: z.string().nullable(),
      project_key: z.string(),
      reason: z.string(),
      /** The drafts of rules taken out of the change, only with `history`. */
      removed_drafts: z.array(draft).optional(),
      revision: positiveInt32,
      seq: positiveInt32,
      sessions: z.array(z.string()),
      title: z.string(),
      updated_at: instant,
    }),
    changes: z.array(
      z.strictObject({
        created_at: instant,
        id: z.string(),
        lifecycle,
        revision: positiveInt32,
        /** The ids of the rules it holds, or held when it closed, in the order they joined. */
        rules: z.array(z.string()),
        title: z.string(),
        updated_at: instant,
      }),
    ),
    rule: z.strictObject({
      created_at: instant,
      current_version: positiveInt32.nullable(),
      draft: draft.nullable().optional(),
      held_by: z.string().nullable(),
      history: z.array(history).optional(),
      id: z.string(),
      kind,
      project_key: z.string(),
      related: z.array(z.string()),
      retired_at: instant.nullable(),
      seq: positiveInt32,
      sources: z.array(z.string()),
      state,
      tags: z.array(z.string()),
      updated_at: instant,
      version: version.nullable(),
      versions: z.array(version).optional(),
    }),
    rules: z.array(
      z.strictObject({
        applies_to: z.string(),
        current_version: positiveInt32.nullable(),
        held_by: z.string().nullable(),
        id: z.string(),
        kind,
        settled_at: instant.nullable(),
        state,
        tags: z.array(z.string()),
        title: z.string(),
      }),
    ),
  };
}

/** Engine outputs: every instant is a `Date`. */
export const guidanceEngineViews = guidanceViews(z.date());

/** Core's string-valued answers, decoded into Engine outputs by `LocalEngine`. */
export const guidanceIntentViews = guidanceViews(
  z.iso.datetime().transform((value) => new Date(value)),
);

/** Engine outputs encoded back into the string-valued answers a transport renders. */
export const guidanceEncoders = guidanceViews(z.date().transform((value) => value.toISOString()));

type Views = typeof guidanceIntentViews;
export type GuidanceRuleView = z.input<Views['rule']>;
export type GuidanceRuleRow = z.input<Views['rules']>[number];
export type GuidanceChangeView = z.input<Views['change']>;
export type GuidanceChangeRow = z.input<Views['changes']>[number];
export type GuidanceDraftView = GuidanceChangeView['drafts'][number];
export type GuidanceVersionView = NonNullable<GuidanceRuleView['version']>;
export type GuidanceHistory = NonNullable<GuidanceChangeView['history']>[number];

/**
 * One rule's place in a change, as `guidanceOpen` and `guidanceDraft` take it:
 * a new rule, a proposed one drafted again, a reword, a retirement, or a save
 * over a draft the change holds. Which fields each takes depends on the stored
 * rule, so the Engine checks the combination and names the field at fault.
 */
const draftInput = z.strictObject({
  action: z.enum(GUIDANCE_DRAFT_ACTION_VALUES).optional(),
  applies_to: z.string().optional(),
  /** The draft's number as the caller read it. */
  edit: positiveInt32.optional(),
  kind: z.enum(GUIDANCE_RULE_KIND_VALUES).optional(),
  related: z.array(z.string()).optional(),
  /** Null clears it. */
  replaces: z.string().nullable().optional(),
  rule: z.string().optional(),
  sources: z.array(z.string()).optional(),
  tags: tagList.optional(),
  title: z.string().optional(),
  why: z.string().optional(),
  wording: z.string().optional(),
});
export type GuidanceDraftInput = z.output<typeof draftInput>;

/**
 * The guidance methods. `session` is optional here because only the Engine
 * knows the caller: the console must leave it out, and every other caller must
 * name one.
 */
export function guidanceSchemas<P extends z.ZodType<string>>(project: P) {
  const session = z.string().optional();
  const { change, changes, rule, rules } = guidanceEngineViews;
  return {
    getGuidanceChange: {
      input: z.strictObject({ history: z.boolean().optional(), id: z.string() }),
      kind: 'query',
      output: change,
    },
    getGuidanceRule: {
      input: z.strictObject({
        draft: z.boolean().optional(),
        history: z.boolean().optional(),
        id: z.string(),
        version: positiveInt32.optional(),
      }),
      kind: 'query',
      output: rule,
    },
    guidanceChanges: {
      input: z.strictObject({
        lifecycle: z.enum([...GUIDANCE_CHANGE_LIFECYCLE_VALUES, 'all']).optional(),
        project,
      }),
      kind: 'query',
      output: changes,
    },
    guidanceDecline: {
      input: z.strictObject({ id: z.string(), reason: z.string() }),
      kind: 'mutation',
      output: change,
    },
    guidanceDraft: {
      input: z.strictObject({ draft: draftInput, id: z.string(), session }),
      kind: 'mutation',
      output: change,
    },
    guidanceEditChange: {
      input: z.strictObject({
        id: z.string(),
        reason: z.string().optional(),
        title: z.string().optional(),
      }),
      kind: 'mutation',
      output: change,
    },
    guidanceEditRule: {
      input: z.strictObject({
        id: z.string(),
        kind: z.enum(GUIDANCE_RULE_KIND_VALUES).optional(),
        relate: z.array(z.string()).optional(),
        source: z.array(z.string()).optional(),
        tag: tagList.optional(),
        unrelate: z.array(z.string()).optional(),
        unsource: z.array(z.string()).optional(),
        untag: z.array(z.string()).optional(),
      }),
      kind: 'mutation',
      output: rule,
    },
    guidanceOpen: {
      input: z.strictObject({
        drafts: z.array(draftInput).min(1),
        project,
        reason: z.string(),
        session,
        title: z.string(),
      }),
      kind: 'mutation',
      output: change,
    },
    guidanceRemove: {
      input: z.strictObject({ id: z.string(), rule: z.string(), session }),
      kind: 'mutation',
      output: change,
    },
    guidanceRules: {
      input: z.strictObject({
        kind: z.enum(GUIDANCE_RULE_KIND_VALUES).optional(),
        project,
        state: z.enum([...GUIDANCE_RULE_STATE_VALUES, 'all']).optional(),
        tag: z.string().optional(),
      }),
      kind: 'query',
      output: rules,
    },
    guidanceWithdraw: {
      input: z.strictObject({ id: z.string(), reason: z.string() }),
      kind: 'mutation',
      output: change,
    },
  } as const;
}
