import {
  MERGE_METHOD_VALUES,
  MERGE_OWNER_VALUES,
  WORKFLOW_STEP_VALUES,
  storedWorkflowSettings,
  workflowChangeName,
  workflowChanges,
  workflowSettingsSchema,
} from '@mimir/contract';
import type {
  WorkflowChange,
  WorkflowFieldName,
  WorkflowSettings,
  WorkflowStep,
} from '@mimir/contract';

import { sameWords } from './plain-marks';

/*
 * A workflow draft: a project's settings as the operator types them, before a
 * save. What it would save, and what differs, come from the contract's own
 * rules, so the console previews exactly what the Engine stores.
 */

/** One choice a project can make: a step's method or instructions, or a field shown under that step. */
export type WorkflowPlace = {
  part: 'instructions' | 'skill' | WorkflowFieldName;
  step: WorkflowStep;
};

/** The settings as typed. Text stays as it was written until `settingsOf` reads it. */
export type WorkflowDraft = {
  fields: Omit<WorkflowSettings['fields'], 'judge_model' | 'reviewer_model'> & {
    judge_model: string;
    reviewer_model: string;
  };
  /** `skill` keeps its text while `replaced` is off, so switching the method back restores it. */
  steps: Record<WorkflowStep, { instructions: string; replaced: boolean; skill: string }>;
};

/** The step each field is set under. */
const FIELDS_OF: Partial<Record<WorkflowStep, readonly WorkflowFieldName[]>> = {
  deliver: ['merge_owner', 'task_merge_method', 'group_merge_method'],
  review: ['reviewer_model', 'judge_model'],
};

/** A step's places in the order its form shows them. */
export const placesOf = (step: WorkflowStep): WorkflowPlace[] =>
  (['skill', 'instructions', ...(FIELDS_OF[step] ?? [])] as const).map((part) => ({ part, step }));

const PLACES = WORKFLOW_STEP_VALUES.flatMap(placesOf);

/** A place by the name the Engine gives it: `review.skill` or `merge_owner`. */
export const placeName = ({ part, step }: WorkflowPlace): string =>
  part === 'instructions' || part === 'skill' ? `${step}.${part}` : part;

export const samePlace = (a: WorkflowPlace, b: WorkflowPlace): boolean =>
  a.part === b.part && a.step === b.step;

export function valueAt(settings: WorkflowSettings, { part, step }: WorkflowPlace): string | null {
  return part === 'instructions' || part === 'skill'
    ? settings.steps[step][part]
    : settings.fields[part];
}

const eachStep = <From, To>(
  steps: Record<WorkflowStep, From>,
  to: (step: From) => To,
): Record<WorkflowStep, To> => ({
  close: to(steps.close),
  deliver: to(steps.deliver),
  groom: to(steps.groom),
  implement: to(steps.implement),
  pick_up: to(steps.pick_up),
  review: to(steps.review),
  shape: to(steps.shape),
  triage: to(steps.triage),
  work_together: to(steps.work_together),
});

/** A draft that changes nothing yet. */
export const draftOf = ({ fields, steps }: WorkflowSettings): WorkflowDraft => ({
  fields: {
    ...fields,
    judge_model: fields.judge_model ?? '',
    reviewer_model: fields.reviewer_model ?? '',
  },
  steps: eachStep(steps, ({ instructions, skill }) => ({
    instructions: instructions ?? '',
    replaced: skill !== null,
    skill: skill ?? '',
  })),
});

const orNone = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** What saving the draft would store. A replacement with no name yet reads as '', which no save takes. */
export const settingsOf = ({ fields, steps }: WorkflowDraft): WorkflowSettings =>
  storedWorkflowSettings({
    fields: {
      ...fields,
      judge_model: orNone(fields.judge_model),
      reviewer_model: orNone(fields.reviewer_model),
    },
    steps: eachStep(steps, ({ instructions, replaced, skill }) => ({
      instructions,
      skill: replaced ? skill.trim() : null,
    })),
  });

/** The draft with one place set, or back to its default for null. */
export function withValue(
  draft: WorkflowDraft,
  { part, step }: WorkflowPlace,
  value: string | null,
): WorkflowDraft {
  const inStep = (set: Partial<WorkflowDraft['steps'][WorkflowStep]>): WorkflowDraft => ({
    ...draft,
    steps: { ...draft.steps, [step]: { ...draft.steps[step], ...set } },
  });
  const inFields = (set: Partial<WorkflowDraft['fields']>): WorkflowDraft => ({
    ...draft,
    fields: { ...draft.fields, ...set },
  });
  switch (part) {
    case 'instructions': {
      return inStep({ instructions: value ?? '' });
    }
    case 'skill': {
      return inStep(value === null ? { replaced: false } : { replaced: true, skill: value });
    }
    case 'judge_model':
    case 'reviewer_model': {
      return inFields({ [part]: value ?? '' });
    }
    case 'merge_owner': {
      return inFields({ merge_owner: MERGE_OWNER_VALUES.find((each) => each === value) ?? null });
    }
    default: {
      return inFields({ [part]: MERGE_METHOD_VALUES.find((each) => each === value) ?? null });
    }
  }
}

/** The places that differ from one settings to another, step by step. */
export function changedPlaces(from: WorkflowSettings, to: WorkflowSettings): WorkflowPlace[] {
  const changed = new Set(
    workflowChanges(from, to).map((each: WorkflowChange) => workflowChangeName(each)),
  );
  return PLACES.filter((place) => changed.has(placeName(place)));
}

/** Whether a place's text changed in its layout alone, which no mark can show (DESIGN.md, Changed words). */
export function onlyLayoutChanged(
  { saved, settings }: { saved: WorkflowSettings; settings: WorkflowSettings },
  place: WorkflowPlace,
): boolean {
  const was = valueAt(saved, place);
  const is = valueAt(settings, place);
  return (
    place.part === 'instructions' && was !== null && is !== null && was !== is && sameWords(was, is)
  );
}

export type WorkflowFault = { place: WorkflowPlace; text: string };

function faultText({ part }: WorkflowPlace, value: string): string {
  if (part === 'skill') {
    if (value === '') {
      return 'Name the skill that replaces the default.';
    }
    return /\s/u.test(value)
      ? 'A skill name has no spaces.'
      : 'A skill name holds letters, digits, and . _ : / - only, and starts with a letter or digit.';
  }
  return /\s/u.test(value)
    ? 'A model ID has no spaces.'
    : 'A model ID holds plain keyboard characters only. Type it as the provider gives it.';
}

/** What stops the draft from being saved, by the contract's own schema, step by step. */
export function draftFaults(draft: WorkflowDraft): WorkflowFault[] {
  const settings = settingsOf(draft);
  const parsed = workflowSettingsSchema().safeParse(settings);
  if (parsed.success) {
    return [];
  }
  const refused = new Set(
    parsed.error.issues.map(({ path: [group, ...rest] }) =>
      group === 'steps' ? rest.join('.') : String(rest[0]),
    ),
  );
  return PLACES.filter((place) => refused.has(placeName(place))).map((place) => ({
    place,
    text: faultText(place, valueAt(settings, place) ?? ''),
  }));
}

/** A place the draft and the newer settings both changed, differently. The operator settles which to keep. */
export type WorkflowClash = {
  mine: string | null;
  place: WorkflowPlace;
  settled: boolean;
  theirs: string | null;
};

/**
 * The draft moved onto newer settings: what it changed since `base` stays, and
 * everything else is as `latest` has it. A clash holds the draft's value until
 * the operator settles it.
 */
export function mergeDraft(base: WorkflowSettings, draft: WorkflowDraft, latest: WorkflowSettings) {
  const typed = settingsOf(draft);
  const mine = changedPlaces(base, typed);
  const theirs = changedPlaces(base, latest);
  const isMine = (place: WorkflowPlace) => mine.some((each) => samePlace(each, place));
  const clashes: WorkflowClash[] = theirs
    .filter((place) => isMine(place) && valueAt(typed, place) !== valueAt(latest, place))
    .map((place) => ({
      mine: valueAt(typed, place),
      place,
      settled: false,
      theirs: valueAt(latest, place),
    }));
  return {
    clashes,
    draft: mine.reduce(
      (next, place) => withValue(next, place, valueAt(typed, place)),
      draftOf(latest),
    ),
    incoming: theirs
      .filter((place) => !isMine(place))
      .map((place) => ({ place, value: valueAt(latest, place) })),
  };
}
