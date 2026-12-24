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
/**
 * Where a change stands. An open change's state is derived from its checks, and
 * a closed change's is its lifecycle. No state is stored.
 */
export const GUIDANCE_CHANGE_STATE_VALUES = [
  'needs_check',
  'being_checked',
  'changed_since_check',
  'awaiting_operator',
  'approved',
  'declined',
  'withdrawn',
] as const;
export const GUIDANCE_DRAFT_ACTION_VALUES = ['add', 'reword', 'retire'] as const;
export const GUIDANCE_DRAFT_STATE_VALUES = ['held', 'removed', 'closed'] as const;
export const GUIDANCE_FINDING_ANSWER_VALUES = ['fixed', 'left_open'] as const;
export const GUIDANCE_HISTORY_KIND_VALUES = [
  'lifecycle',
  'member',
  'draft',
  'field',
  'sent_back',
] as const;

export type GuidanceRuleKind = (typeof GUIDANCE_RULE_KIND_VALUES)[number];
export type GuidanceRuleState = (typeof GUIDANCE_RULE_STATE_VALUES)[number];
export type GuidanceChangeLifecycle = (typeof GUIDANCE_CHANGE_LIFECYCLE_VALUES)[number];
export type GuidanceChangeState = (typeof GUIDANCE_CHANGE_STATE_VALUES)[number];
export type GuidanceFindingAnswer = (typeof GUIDANCE_FINDING_ANSWER_VALUES)[number];
export type GuidanceDraftAction = (typeof GUIDANCE_DRAFT_ACTION_VALUES)[number];
export type GuidanceDraftState = (typeof GUIDANCE_DRAFT_STATE_VALUES)[number];

/** What one searchable text of a rule is: the version in force, or one of the three that are not. */
export const GUIDANCE_TEXT_STATUS_VALUES = ['in_force', 'replaced', 'retired', 'draft'] as const;
export type GuidanceTextStatus = (typeof GUIDANCE_TEXT_STATUS_VALUES)[number];

/** A sequence, a version, or an edit: positive, and within the stores' int32 columns. */
const positiveInt32 = z.number().int().positive().max(2_147_483_647);
/** A guidance number or a count of checks, either of which can be zero. */
const countInt32 = z.number().int().nonnegative().max(2_147_483_647);

/** One situation a check tried, how the wording was read there, and whether the change intends that. */
export const guidanceCaseSchema = z.strictObject({
  as_intended: z.boolean(),
  case: z.string(),
  reading: z.string(),
});
export type GuidanceCase = z.output<typeof guidanceCaseSchema>;

/** What a check read, copied when it started: the change's own words, and each draft in the order the rules joined. */
export const guidanceSnapshotSchema = z.strictObject({
  drafts: z.array(
    z.strictObject({
      action: z.enum(GUIDANCE_DRAFT_ACTION_VALUES),
      applies_to: z.string().nullable(),
      base_version: positiveInt32.nullable(),
      replaces: z.string().nullable(),
      rule: z.string(),
      title: z.string().nullable(),
      why: z.string().nullable(),
      wording: z.string().nullable(),
    }),
  ),
  reason: z.string(),
  title: z.string(),
});
export type GuidanceSnapshot = z.output<typeof guidanceSnapshotSchema>;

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
  const finding = z.strictObject({
    answer: z.enum(GUIDANCE_FINDING_ANSWER_VALUES).nullable(),
    answer_caller: z.string().nullable(),
    answer_reason: z.string().nullable(),
    answer_session: z.string().nullable(),
    answered_at: instant.nullable(),
    number: positiveInt32,
    text: z.string(),
  });
  const check = z.strictObject({
    caller: z.string().nullable(),
    /** Null until it finishes. */
    cases: z.array(guidanceCaseSchema).nullable(),
    /** It read the change's present revision, and the operator has not sent the change back since. */
    current: z.boolean(),
    findings: z.array(finding),
    finished_at: instant.nullable(),
    guidance_number: countInt32,
    /** The agent harness the session runs in, when the check named one. */
    harness: z.string().nullable(),
    /** The machine or environment the session runs on, when the check named one. */
    host: z.string().nullable(),
    number: positiveInt32,
    revision: positiveInt32,
    session: z.string(),
    /** Only with `history`. */
    snapshot: guidanceSnapshotSchema.optional(),
    started_at: instant,
  });
  const state = z.enum(GUIDANCE_RULE_STATE_VALUES);
  const changeState = z.enum(GUIDANCE_CHANGE_STATE_VALUES);
  const lifecycle = z.enum(GUIDANCE_CHANGE_LIFECYCLE_VALUES);
  const kind = z.enum(GUIDANCE_RULE_KIND_VALUES);
  const settledVersion = version.extend({ reason: z.string() });
  /** The change that retired a rule, and why. */
  const retiredBy = z.strictObject({ change: z.string(), reason: z.string() }).nullable();
  return {
    change: z.strictObject({
      /** The changes approved since its latest finished check started, oldest first. */
      approved_since: z.array(
        z.strictObject({
          change: z.string(),
          guidance_number: positiveInt32,
          rules: z.array(z.string()),
        }),
      ),
      /** Highest number first. */
      checks: z.array(check),
      created_at: instant,
      drafts: z.array(draft),
      /** The work it calls for, tasks first. A record in an archived project is left out. */
      follow_ups: z.array(
        z.strictObject({
          id: z.string(),
          /** A task's derived status word, or a seed's lifecycle. */
          status: z.string(),
          title: z.string(),
        }),
      ),
      /** Set exactly when it is approved. */
      guidance_number: positiveInt32.nullable(),
      history: z.array(history).optional(),
      id: z.string(),
      lifecycle,
      outcome_reason: z.string().nullable(),
      project_key: z.string(),
      reason: z.string(),
      /** The drafts of rules taken out of the change, only with `history`. */
      removed_drafts: z.array(draft).optional(),
      revision: positiveInt32,
      /** The latest time the operator sent it back; `check` is the last check that stopped counting. */
      sent_back: z
        .strictObject({ at: instant, check: positiveInt32, reason: z.string() })
        .nullable(),
      seq: positiveInt32,
      sessions: z.array(z.string()),
      /** How many of its checks are finished with an answer to every finding. An approval names it. */
      settled_checks: countInt32,
      state: changeState,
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
        state: changeState,
        title: z.string(),
        updated_at: instant,
      }),
    ),
    rule: z.strictObject({
      created_at: instant,
      current_version: positiveInt32.nullable(),
      draft: draft.nullable().optional(),
      /** The project's approvals so far, at the read. */
      guidance_number: countInt32,
      held_by: z.string().nullable(),
      history: z.array(history).optional(),
      id: z.string(),
      kind,
      /** The rules it took over from, nearest first, only with `history`. */
      lineage: z
        .array(
          z.strictObject({
            id: z.string(),
            replaced_by: z.string(),
            retired_by: retiredBy,
            state,
            title: z.string(),
            versions: z.array(settledVersion),
          }),
        )
        .optional(),
      project_key: z.string(),
      related: z.array(z.string()),
      retired_at: instant.nullable(),
      /** Only with `history`; null for a rule that is not retired. */
      retired_by: retiredBy.optional(),
      seq: positiveInt32,
      sources: z.array(z.string()),
      state,
      tags: z.array(z.string()),
      updated_at: instant,
      version: version.nullable(),
      versions: z.array(settledVersion).optional(),
    }),
    rules: z.strictObject({
      guidance_number: countInt32,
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
    }),
    search: z.strictObject({
      guidance_number: countInt32,
      /** One text of one rule each, without its full wording. */
      hits: z.array(
        z.strictObject({
          applies_to: z.string(),
          /** The change that settled the version, or that holds or held the draft. */
          change: z.string(),
          current_version: positiveInt32.nullable(),
          kind,
          match: z.enum(['title', 'text']),
          rule: z.string(),
          snippet: z.string().optional(),
          status: z.enum(GUIDANCE_TEXT_STATUS_VALUES),
          title: z.string(),
          /** Null for a draft. */
          version: positiveInt32.nullable(),
        }),
      ),
      rules_in_force: countInt32,
      /** Every hit, not only the ones returned. */
      total: countInt32,
    }),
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
export type GuidanceRulesView = z.input<Views['rules']>;
export type GuidanceRuleRow = GuidanceRulesView['rules'][number];
export type GuidanceSearchView = z.input<Views['search']>;
export type GuidanceSearchHit = GuidanceSearchView['hits'][number];
export type GuidanceChangeView = z.input<Views['change']>;
export type GuidanceChangeRow = z.input<Views['changes']>[number];
export type GuidanceCheckView = GuidanceChangeView['checks'][number];
export type GuidanceFindingView = GuidanceCheckView['findings'][number];
export type GuidanceDraftView = GuidanceChangeView['drafts'][number];
export type GuidanceVersionView = NonNullable<GuidanceRuleView['version']>;
export type GuidanceSettledVersion = NonNullable<GuidanceRuleView['versions']>[number];
export type GuidanceLineageRule = NonNullable<GuidanceRuleView['lineage']>[number];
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
  /** The version in force as the caller read it, for a reword or a retirement that joins a change. */
  base_version: positiveInt32.optional(),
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
  const { change, changes, rule, rules, search } = guidanceEngineViews;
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
    guidanceAnswer: {
      input: z.strictObject({
        answer: z.enum(GUIDANCE_FINDING_ANSWER_VALUES),
        check: positiveInt32,
        finding: positiveInt32,
        id: z.string(),
        reason: z.string().optional(),
        session,
      }),
      kind: 'mutation',
      output: change,
    },
    guidanceApprove: {
      input: z.strictObject({
        id: z.string(),
        note: z.string().optional(),
        revision: positiveInt32,
        settled_checks: countInt32,
      }),
      kind: 'mutation',
      output: change,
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
      input: z.strictObject({ id: z.string(), reason: z.string(), revision: positiveInt32 }),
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
        /** The change's revision as the caller read it. */
        revision: positiveInt32,
        session,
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
    guidanceFinishCheck: {
      input: z.strictObject({
        cases: z.array(guidanceCaseSchema).min(1),
        check: positiveInt32,
        findings: z.array(z.string()),
        id: z.string(),
        session,
      }),
      kind: 'mutation',
      output: change,
    },
    guidanceFollowUps: {
      input: z.strictObject({
        follow_ups: z.array(z.string()).optional(),
        id: z.string(),
        unfollow_ups: z.array(z.string()).optional(),
      }),
      kind: 'mutation',
      output: change,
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
        /** Only the rules related to this one. */
        related: z.string().optional(),
        /** Only the rules whose current version took over from this one. */
        replaces: z.string().optional(),
        state: z.enum([...GUIDANCE_RULE_STATE_VALUES, 'all']).optional(),
        tag: z.string().optional(),
      }),
      kind: 'query',
      output: rules,
    },
    guidanceSearch: {
      input: z.strictObject({
        /** Search only the text that is not in force. */
        history: z.boolean().optional(),
        limit: z.number().int().optional(),
        project,
        query: z.string(),
      }),
      kind: 'query',
      output: search,
    },
    guidanceSendBack: {
      input: z.strictObject({ id: z.string(), reason: z.string(), revision: positiveInt32 }),
      kind: 'mutation',
      output: change,
    },
    guidanceStartCheck: {
      input: z.strictObject({
        harness: z.string().optional(),
        host: z.string().optional(),
        id: z.string(),
        session,
      }),
      kind: 'mutation',
      output: change,
    },
    guidanceWithdraw: {
      input: z.strictObject({ id: z.string(), reason: z.string() }),
      kind: 'mutation',
      output: change,
    },
  } as const;
}
