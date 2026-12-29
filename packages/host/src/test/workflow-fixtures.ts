import { emptyWorkflowSettings, resolveWorkflow } from '@mimir/contract';
import type {
  EngineOutput,
  WorkflowFieldName,
  WorkflowSettings,
  WorkflowStep,
} from '@mimir/contract';

type SomeSettings = {
  fields?: Partial<WorkflowSettings['fields']>;
  steps?: Partial<Record<WorkflowStep, Partial<WorkflowSettings['steps'][WorkflowStep]>>>;
};

/** Whole settings from the few a test sets; everything else is a default. */
export function workflowSettings({ fields, steps = {} }: SomeSettings = {}): WorkflowSettings {
  const settings = emptyWorkflowSettings();
  Object.assign(
    settings.fields,
    fields satisfies Partial<Record<WorkflowFieldName, unknown>> | undefined,
  );
  for (const [step, set] of Object.entries(steps)) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the keys are the parameter's own
    Object.assign(settings.steps[step as WorkflowStep], set);
  }
  return settings;
}

/** A revision as `workflow` answers it, newest unless `latest` says otherwise. */
export function workflowView(
  revision: number,
  settings: WorkflowSettings = workflowSettings(),
  {
    enabled = false,
    generation = 0,
    latest = revision,
    version = `v${String(revision)}`,
  }: { enabled?: boolean; generation?: number; latest?: number; version?: string } = {},
): EngineOutput<'workflow'> {
  return {
    ...resolveWorkflow(settings),
    enabled,
    generation,
    latest_revision: latest,
    project: 'MMR',
    revision,
    saved_at: revision === 0 ? null : new Date(Date.UTC(2026, 11, 20 + revision, 9)),
    settings,
    version,
  };
}
