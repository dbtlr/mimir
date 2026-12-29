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

/** Revisions can arrive in any order, but must cover 1 to their count exactly once. */
export function consecutiveRevisions(revisions: readonly number[]) {
  const seen = new Uint8Array(revisions.length);
  for (const revision of revisions) {
    // Outside 1..length the lookup is undefined, and a repeat reads back 1.
    if (seen[revision - 1] !== 0) {
      return false;
    }
    seen[revision - 1] = 1;
  }
  return true;
}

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
    if (!consecutiveRevisions(revisions.map(({ revision }) => revision))) {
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
