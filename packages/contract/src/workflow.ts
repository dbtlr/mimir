import { z } from 'zod';

/** The steps work goes through, in order. Other records name a step by this word, never by its place. */
export const WORKFLOW_STEP_VALUES = [
  'triage',
  'shape',
  'work_together',
  'groom',
  'pick_up',
  'implement',
  'review',
  'deliver',
  'close',
] as const;
export const WORKFLOW_STAGE_VALUES = ['plan', 'build', 'close'] as const;
/** Who a project proposes merges a green change. A proposal: each agreement still says who may. */
export const MERGE_OWNER_VALUES = ['operator', 'agent'] as const;
/** How a change lands, by the forge's names: `merge` makes a merge commit. */
export const MERGE_METHOD_VALUES = ['squash', 'rebase', 'merge'] as const;
/** Where an effective value comes from: Mimir, or the project's saved settings. */
export const WORKFLOW_SOURCE_VALUES = ['default', 'project'] as const;

export type WorkflowStep = (typeof WORKFLOW_STEP_VALUES)[number];
export type WorkflowStage = (typeof WORKFLOW_STAGE_VALUES)[number];
export type MergeOwner = (typeof MERGE_OWNER_VALUES)[number];
export type MergeMethod = (typeof MERGE_METHOD_VALUES)[number];
export type WorkflowSource = (typeof WORKFLOW_SOURCE_VALUES)[number];

/**
 * What each step is: a replacement skill has to start with `starts_with` and
 * leave `leaves_behind`, as the default method does.
 */
export const WORKFLOW_STEPS: Readonly<
  Record<
    WorkflowStep,
    { leaves_behind: string; stage: WorkflowStage; starts_with: string; title: string }
  >
> = {
  close: {
    leaves_behind: 'A true board, with the result, lessons, and follow-ups recorded',
    stage: 'close',
    starts_with: 'Delivered work',
    title: 'Close',
  },
  deliver: {
    leaves_behind: "A verified merge, or the project's equivalent",
    stage: 'build',
    starts_with: 'Reviewed work',
    title: 'Deliver',
  },
  groom: {
    leaves_behind: "A task someone could build without asking, and the operator's agreement",
    stage: 'plan',
    starts_with: 'A task',
    title: 'Groom',
  },
  implement: {
    leaves_behind: "A commit that passes the task's own check",
    stage: 'build',
    starts_with: 'A confirmed task',
    title: 'Implement',
  },
  pick_up: {
    leaves_behind: 'Confirmation that the agreement still holds',
    stage: 'build',
    starts_with: 'An agreed task',
    title: 'Pick up',
  },
  review: {
    leaves_behind: 'A ruling on every finding',
    stage: 'build',
    starts_with: 'A commit and the agreed criteria',
    title: 'Review',
  },
  shape: {
    leaves_behind: 'A decision, and tasks if there are any',
    stage: 'plan',
    starts_with: 'An idea',
    title: 'Shape',
  },
  triage: {
    leaves_behind: 'A ruling with its reason',
    stage: 'plan',
    starts_with: 'A seed',
    title: 'Triage',
  },
  work_together: {
    leaves_behind: 'Working code, a chosen approach, or neither',
    stage: 'plan',
    starts_with: 'A problem that has to be seen',
    title: 'Work together',
  },
};

/** What applies while a project sets nothing. A null model leaves the choice to the agent. */
export const WORKFLOW_DEFAULTS = {
  group_merge_method: 'rebase',
  judge_model: null,
  merge_owner: 'operator',
  reviewer_model: null,
  task_merge_method: 'squash',
} as const satisfies WorkflowSettings['fields'];

const revisionNumber = z.number().int().nonnegative().max(2_147_483_647);
/** An exact model ID: printable ASCII without a space, so no stored one differs invisibly. */
const modelId = () =>
  z
    .string()
    .regex(
      /^[!-~]+$/,
      'a model ID is printable ASCII without spaces, exactly as providers give it',
    );
/** A skill as a harness names it, such as `deliver`, `plugin:review`, or `apps/web:deploy`. */
const skillName = () =>
  z
    .string()
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/,
      'a skill name holds letters, digits, and . _ : / - only, and starts with a letter or digit',
    );

/** One entry for each step, spelled out so its type and its JSON Schema both name every step. */
const eachStep = <T extends z.ZodType>(entry: () => T) =>
  z.strictObject({
    close: entry(),
    deliver: entry(),
    groom: entry(),
    implement: entry(),
    pick_up: entry(),
    review: entry(),
    shape: entry(),
    triage: entry(),
    work_together: entry(),
  } satisfies Record<WorkflowStep, T>);

/**
 * Everything a project may choose, whole: null means the project sets nothing
 * there. Every key is required, so a client that does not know a field cannot
 * clear it by leaving it out. A fresh schema per use, so the snapshot inlines it.
 */
export const workflowSettingsSchema = () =>
  z.strictObject({
    fields: z.strictObject({
      group_merge_method: z.enum(MERGE_METHOD_VALUES).nullable(),
      judge_model: modelId().nullable(),
      merge_owner: z.enum(MERGE_OWNER_VALUES).nullable(),
      reviewer_model: modelId().nullable(),
      task_merge_method: z.enum(MERGE_METHOD_VALUES).nullable(),
    }),
    steps: eachStep(() =>
      z.strictObject({
        /** Added to the step's method, whichever that is. */
        instructions: z.string().nullable(),
        /** The skill that replaces the default method. */
        skill: skillName().nullable(),
      }),
    ),
  });
export type WorkflowSettings = z.output<ReturnType<typeof workflowSettingsSchema>>;
export type WorkflowFieldName = keyof WorkflowSettings['fields'];

const sourced = <T extends z.ZodType>(value: T) =>
  z.strictObject({ source: z.enum(WORKFLOW_SOURCE_VALUES), value });

/** What applies, each value with where it comes from. `resolveWorkflow` makes it. */
const effectiveShape = () => ({
  fields: z.strictObject({
    group_merge_method: sourced(z.enum(MERGE_METHOD_VALUES)),
    /** A null value leaves the choice of model to the agent. */
    judge_model: sourced(z.string().nullable()),
    merge_owner: sourced(z.enum(MERGE_OWNER_VALUES)),
    reviewer_model: sourced(z.string().nullable()),
    task_merge_method: sourced(z.enum(MERGE_METHOD_VALUES)),
  }),
  /** The nine steps in order. */
  steps: z.array(
    z.strictObject({
      instructions: sourced(z.string().nullable()),
      leaves_behind: z.string(),
      /** A null value is the step's default method. */
      skill: sourced(z.string().nullable()),
      stage: z.enum(WORKFLOW_STAGE_VALUES),
      starts_with: z.string(),
      step: z.enum(WORKFLOW_STEP_VALUES),
      title: z.string(),
    }),
  ),
});
const effectiveSchema = () => z.strictObject(effectiveShape());
/** The effective choices alone: what a preview of a draft shows. */
export type EffectiveWorkflow = z.output<ReturnType<typeof effectiveSchema>>;
type EffectiveField<K extends WorkflowFieldName> = EffectiveWorkflow['fields'][K];

/** The answer of `workflow` and `console.saveWorkflow` over one instant codec. */
function workflowView<T extends z.ZodType>(instant: T) {
  return z.strictObject({
    ...effectiveShape(),
    /** Whether new steps follow this project's workflow. */
    enabled: z.boolean(),
    /** Counts changes of activation on this host, independently of settings. */
    generation: revisionNumber,
    /** Every saved revision, newest first, only with `history`. */
    history: z.array(z.strictObject({ revision: revisionNumber, saved_at: instant })).optional(),
    /** The newest revision, which the next save names. 0 when none was saved. */
    latest_revision: revisionNumber,
    project: z.string(),
    /** The revision shown. 0 is the defaults, before any save. */
    revision: revisionNumber,
    /** When the revision shown was saved; null for 0. */
    saved_at: instant.nullable(),
    /** The revision's own choices, which a draft starts from. */
    settings: workflowSettingsSchema(),
    /**
     * Names exactly the project, revision, and settings shown, which a save sends back. The
     * number alone does not, because a restored board can reach it again with other settings.
     */
    version: z.string(),
  });
}

/** The Engine output: every instant is a `Date`. */
export const workflowEngineView = workflowView(z.date());
/** Core's string-valued answer, decoded into the Engine output by `LocalEngine`. */
export const workflowIntentView = workflowView(
  z.iso.datetime().transform((value) => new Date(value)),
);
/** The Engine output encoded back into the string-valued answer a transport renders. */
export const workflowEncoder = workflowView(z.date().transform((value) => value.toISOString()));
export type WorkflowView = z.input<typeof workflowIntentView>;

/** The read, for every client. The write is `consoleSchemas.saveWorkflow`. */
export const workflowSchemas = (project: z.ZodString) => ({
  workflow: {
    input: z.strictObject({
      history: z.boolean().optional(),
      project,
      /** A saved revision's number, or 0 for the defaults. The newest without it. */
      revision: revisionNumber.optional(),
    }),
    kind: 'query' as const,
    output: workflowEngineView,
  },
});

/** Switch the saved revision seen in the console, never a draft or another revision. */
export const setWorkflowEnabledSchema = {
  input: z.strictObject({
    enabled: z.boolean(),
    generation: revisionNumber,
    project: z.string(),
    revision: revisionNumber,
    version: z.string(),
  }),
  kind: 'mutation',
  output: workflowEngineView,
} as const;

/** Save the draft over its original settings and the activation state reviewed in Preview. */
export const saveWorkflowSchema = {
  input: z.strictObject({
    generation: revisionNumber,
    project: z.string(),
    revision: revisionNumber,
    settings: workflowSettingsSchema(),
    version: z.string(),
  }),
  kind: 'mutation',
  output: workflowEngineView,
} as const;

// ── The draft's rules, pure, so the console previews what the Engine will save ──

/** `value` with an entry made for each step, in the steps' order. */
const forEachStep = <T>(entry: (step: WorkflowStep) => T): Record<WorkflowStep, T> => ({
  close: entry('close'),
  deliver: entry('deliver'),
  groom: entry('groom'),
  implement: entry('implement'),
  pick_up: entry('pick_up'),
  review: entry('review'),
  shape: entry('shape'),
  triage: entry('triage'),
  work_together: entry('work_together'),
});

/** Settings that choose nothing, so every default applies. */
export const emptyWorkflowSettings = (): WorkflowSettings => ({
  fields: {
    group_merge_method: null,
    judge_model: null,
    merge_owner: null,
    reviewer_model: null,
    task_merge_method: null,
  },
  steps: forEachStep(() => ({ instructions: null, skill: null })),
});

/** Settings as they are stored: instructions trimmed, and blank ones are none. */
export const storedWorkflowSettings = ({ fields, steps }: WorkflowSettings): WorkflowSettings => ({
  fields: { ...fields },
  steps: forEachStep((step) => {
    const { instructions, skill } = steps[step];
    const text = instructions?.trim() ?? '';
    return { instructions: text === '' ? null : text, skill };
  }),
});

const effectiveValue = <T>(own: T | null, fallback: T): { source: WorkflowSource; value: T } =>
  own === null ? { source: 'default', value: fallback } : { source: 'project', value: own };

/**
 * What applies under some settings, saved or only drafted, and where each value
 * comes from. Every view of a workflow is made here.
 */
export function resolveWorkflow(settings: WorkflowSettings): EffectiveWorkflow {
  const { fields, steps } = storedWorkflowSettings(settings);
  const model = (own: string | null): EffectiveField<'judge_model'> =>
    effectiveValue<string | null>(own, null);
  return {
    fields: {
      group_merge_method: effectiveValue<MergeMethod>(
        fields.group_merge_method,
        WORKFLOW_DEFAULTS.group_merge_method,
      ),
      judge_model: model(fields.judge_model),
      merge_owner: effectiveValue<MergeOwner>(fields.merge_owner, WORKFLOW_DEFAULTS.merge_owner),
      reviewer_model: model(fields.reviewer_model),
      task_merge_method: effectiveValue<MergeMethod>(
        fields.task_merge_method,
        WORKFLOW_DEFAULTS.task_merge_method,
      ),
    },
    steps: WORKFLOW_STEP_VALUES.map((step) => ({
      ...WORKFLOW_STEPS[step],
      instructions: effectiveValue<string | null>(steps[step].instructions, null),
      skill: effectiveValue<string | null>(steps[step].skill, null),
      step,
    })),
  };
}

/** One choice that differs between two settings: a field, or a part of a step. */
export type WorkflowChange =
  | { after: string | null; before: string | null; field: WorkflowFieldName }
  | {
      after: string | null;
      before: string | null;
      part: 'instructions' | 'skill';
      step: WorkflowStep;
    };

const FIELD_NAMES = [
  'merge_owner',
  'task_merge_method',
  'group_merge_method',
  'reviewer_model',
  'judge_model',
] as const satisfies readonly WorkflowFieldName[];

/** What differs from one settings to another, as they would be stored: the steps, then the fields. */
export function workflowChanges(from: WorkflowSettings, to: WorkflowSettings): WorkflowChange[] {
  const before = storedWorkflowSettings(from);
  const after = storedWorkflowSettings(to);
  const inSteps = WORKFLOW_STEP_VALUES.flatMap((step) =>
    (['skill', 'instructions'] as const).map((part) => ({
      after: after.steps[step][part],
      before: before.steps[step][part],
      part,
      step,
    })),
  );
  const inFields = FIELD_NAMES.map((field) => ({
    after: after.fields[field],
    before: before.fields[field],
    field,
  }));
  return [...inSteps, ...inFields].filter((change) => change.before !== change.after);
}

/** A change's place by name, such as `review.skill` or `merge_owner`. */
export const workflowChangeName = (change: WorkflowChange): string =>
  'field' in change ? change.field : `${change.step}.${change.part}`;
