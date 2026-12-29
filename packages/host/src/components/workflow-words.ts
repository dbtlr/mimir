import { WORKFLOW_DEFAULTS, WORKFLOW_STEPS, emptyWorkflowSettings } from '@mimir/contract';
import type { MergeMethod, MergeOwner, WorkflowSettings, WorkflowStep } from '@mimir/contract';

import { changedPlaces } from '../lib/workflow-draft';
import type { WorkflowPlace } from '../lib/workflow-draft';

/* What the workflow page calls each choice, and what each step does by default. */

export const MERGE_OWNER_LABEL: Record<MergeOwner, string> = {
  agent: 'Agent, when green',
  operator: 'Operator',
};
export const MERGE_METHOD_LABEL: Record<MergeMethod, string> = {
  merge: 'Merge commit',
  rebase: 'Rebase',
  squash: 'Squash',
};

/** What the default method of each step does. */
export const STEP_DOES: Record<WorkflowStep, string> = {
  close: 'Records the result and the evidence, files real follow-ups and cleans up.',
  deliver: 'Follows the project’s required checks, respects who merges and verifies what landed.',
  groom:
    'Checks the premise, settles open questions with you and records your yes against the exact text.',
  implement: 'Builds the agreed change on a branch and runs the agreed check.',
  pick_up:
    'Compares the task, its rules and its premise with what you agreed. Asks again only if something changed.',
  review: 'One independent reviewer makes one pass. A separate Judge rules on each finding.',
  shape:
    'Settles one open question at a time and checks each claim against the code. The answer may be no.',
  triage: 'Looks at the evidence afresh and recommends whether to do the work at all. You rule.',
  work_together: 'Builds in small steps and waits for you after each one. Opens no pull request.',
};

const PLACE_LABEL: Record<WorkflowPlace['part'], string> = {
  group_merge_method: 'Group',
  instructions: 'Instructions',
  judge_model: 'Judge model',
  merge_owner: 'Merges',
  reviewer_model: 'Reviewer model',
  skill: 'Method',
  task_merge_method: 'One task',
};

export const stepName = (step: WorkflowStep): string => WORKFLOW_STEPS[step].title;
/** What a step starts with and leaves, from the contract, with the console's own apostrophes. */
export function stepText(step: WorkflowStep): { leaves: string; starts: string } {
  const { leaves_behind, starts_with } = WORKFLOW_STEPS[step];
  return { leaves: leaves_behind.replaceAll("'", '’'), starts: starts_with.replaceAll("'", '’') };
}
/** A place under its step's heading: "Judge model". */
export const placeLabel = ({ part }: WorkflowPlace): string => PLACE_LABEL[part];
/** A place on its own: "Review, Judge model". */
export const placeTitle = (place: WorkflowPlace): string =>
  `${stepName(place.step)}, ${placeLabel(place)}`;

/** A merge choice in words, the default's for null. */
export function mergeWord(
  part: 'group_merge_method' | 'merge_owner' | 'task_merge_method',
  value: string | null,
): string {
  const labels: Partial<Record<string, string>> =
    part === 'merge_owner' ? MERGE_OWNER_LABEL : MERGE_METHOD_LABEL;
  return labels[value ?? WORKFLOW_DEFAULTS[part]] ?? '';
}

export const changesWord = (count: number): string =>
  `${String(count)} ${count === 1 ? 'change' : 'changes'}`;

/** The places a project sets, so not the defaults. */
export const setPlaces = (settings: WorkflowSettings): WorkflowPlace[] =>
  changedPlaces(emptyWorkflowSettings(), settings);
