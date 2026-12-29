import { emptyWorkflowSettings } from '@mimir/contract';
import type { Engine, WorkflowSettings } from '@mimir/contract';

/** A draft that sets three fields and one step, and leaves the rest to the defaults. */
export function workflowDraft(): WorkflowSettings {
  const settings = emptyWorkflowSettings();
  settings.fields.group_merge_method = 'merge';
  settings.fields.judge_model = 'claude-opus-5-6';
  settings.fields.merge_owner = 'agent';
  settings.steps.review.instructions = 'Check the console on a phone.';
  settings.steps.review.skill = 'acme:review';
  return settings;
}

/** Save settings over the ones `engine` reads now, as an editor just opened does. */
export async function saveWorkflowAsRead(
  engine: Pick<Engine, 'console' | 'workflow'>,
  project: string,
  settings: WorkflowSettings = workflowDraft(),
) {
  const { generation, revision, version } = await engine.workflow({ project });
  return engine.console.saveWorkflow({ generation, project, revision, settings, version });
}
