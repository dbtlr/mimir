import { workflowSettingsSchema } from '@mimir/contract';

import type { ExportedWorkflowRevision } from '../export';
import { isCanonicalInstant } from '../time';

/** One broken rule, worded to follow the settings it is about, which `id` names. */
export type WorkflowFault = {
  id: string;
  message: string;
  project: string;
  revision: number | null;
};

/**
 * Every way stored or imported workflow revisions break their contract
 * (docs/schema/workflow.md): import refuses what this finds, and doctor reports it.
 */
export function workflowFaults({
  projects,
  workflow_revisions,
}: {
  projects: readonly { key: string }[];
  workflow_revisions: readonly ExportedWorkflowRevision[];
}): WorkflowFault[] {
  const keys = new Set(projects.map(({ key }) => key));
  const faults: WorkflowFault[] = [];
  for (const [project, revisions] of Map.groupBy(workflow_revisions, (row) => row.project_key)) {
    const fail = (message: string, revision: number | null = null) => {
      const id = `${project} workflow${revision === null ? '' : ` revision ${String(revision)}`}`;
      faults.push({ id, message, project, revision });
    };
    if (!keys.has(project)) {
      fail('is of a missing project');
    }
    const numbers = new Set(revisions.map(({ revision }) => revision));
    // Numbers that count up from 1 without a gap or a repeat are exactly 1 to their count.
    if (numbers.size !== revisions.length || Math.max(...numbers) !== revisions.length) {
      fail('revisions do not count up from 1 without a gap');
    }
    for (const { revision, saved_at, settings } of revisions) {
      if (!isCanonicalInstant(saved_at)) {
        fail('has a saved_at that is not a canonical UTC instant', revision);
      }
      if (!workflowSettingsSchema().safeParse(settings).success) {
        fail('does not hold whole workflow settings', revision);
      }
    }
  }
  return faults;
}
