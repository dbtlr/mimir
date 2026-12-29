/**
 * A project's workflow settings as text. A reader may be an agent that has just
 * loaded them, so the first lines name the activation state, and that a merge
 * setting only proposes terms.
 */
import { WORKFLOW_STAGE_VALUES } from '@mimir/contract';
import type { WorkflowSource, WorkflowView } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { clauses, fieldLines } from './guidance';
import type { Field } from './guidance';
import { bold } from './presentation';
import type { Presentation } from './presentation';

type Sourced = { source: WorkflowSource; value: string | null };

/** A value with where it comes from, on its last line. */
const sourced = ({ source, value }: Sourced, unset: string): string =>
  `${value ?? unset} (${source})`;

const OFF =
  'Finish any underway step with its saved settings. New steps follow the ordinary project process.';
const PROPOSAL = 'Merge settings are proposals. Each agreement says who may merge, and how.';

function stepText(step: WorkflowView['steps'][number], p: Presentation): string {
  const { instructions, leaves_behind, skill, starts_with, title } = step;
  const fields: Field[] = [
    ['starts_with', starts_with],
    ['leaves_behind', leaves_behind],
    ['method', skill.value === null ? sourced(skill, 'default') : sourced(skill, '')],
    ['instructions', instructions.value === null ? null : sourced(instructions, '')],
  ];
  return [bold(clauses(step.step, title), p.plain), ...fieldLines(fields)].join('\n');
}

export function renderWorkflow(view: WorkflowView, p: Presentation): string {
  const { enabled, fields, history, latest_revision, project, revision, saved_at, steps } = view;
  const shown =
    revision === latest_revision
      ? `revision ${String(revision)}`
      : `revision ${String(revision)} of ${String(latest_revision)}`;
  const head = [
    bold(
      clauses(
        `${project} workflow`,
        enabled ? 'on' : 'off',
        shown,
        saved_at === null ? 'defaults' : `saved ${formatInstant(saved_at, p.zone)}`,
      ),
      p.plain,
    ),
    ...(enabled ? [] : [OFF]),
    PROPOSAL,
  ].join('\n');
  const facts = fieldLines([
    ['merge_owner', sourced(fields.merge_owner, '')],
    ['task_merge_method', sourced(fields.task_merge_method, '')],
    ['group_merge_method', sourced(fields.group_merge_method, '')],
    ['reviewer_model', sourced(fields.reviewer_model, 'chosen by the agent')],
    ['judge_model', sourced(fields.judge_model, 'chosen by the agent')],
  ]).join('\n');
  const stages = WORKFLOW_STAGE_VALUES.map((stage) =>
    [
      `Stage: ${stage}`,
      ...steps.filter((step) => step.stage === stage).map((step) => stepText(step, p)),
    ].join('\n\n'),
  );
  const saves = (history ?? []).map(
    (saved) => `revision ${String(saved.revision)}: saved ${formatInstant(saved.saved_at, p.zone)}`,
  );
  return [
    head,
    facts,
    ...stages,
    ...(history === undefined
      ? []
      : [['History', ...(saves.length === 0 ? ['none'] : saves)].join('\n')]),
  ].join('\n\n');
}
