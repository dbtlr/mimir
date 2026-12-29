import { parseCaller, workflowProgressRecordSchema } from '@mimir/contract';
import type { WorkflowProgressRecord } from '@mimir/contract';

import { canonicalStringOrder } from '../export';
import type { ExportedWorkflowRevision } from '../export';
import { isCanonicalInstant } from '../time';

/** The board as one entry names it. */
type Named = {
  /** The project of the task or delivery it is about; undefined when there is none. */
  subjectProject: string | undefined;
  /** Whether its project has saved the settings revision it names. */
  hasRevision: boolean;
};

/**
 * What is wrong with one entry by itself, worded to follow its name. A write refuses what this
 * finds and so does an import, so every entry a store takes can be restored.
 */
export function progressEntryFaults(
  entry: WorkflowProgressRecord,
  { hasRevision, subjectProject }: Named,
): string[] {
  const parsed = workflowProgressRecordSchema.safeParse(entry);
  if (!parsed.success) {
    return parsed.error.issues.map(({ message, path }) => `${path.join('.')}: ${message}`);
  }
  const faults: string[] = [];
  if (subjectProject !== entry.project) {
    faults.push(`${entry.id} is not a task or a delivery in ${entry.project}`);
  }
  if (parseCaller(entry.caller) === null) {
    faults.push('caller is not a caller');
  }
  if (!isCanonicalInstant(entry.at)) {
    faults.push('at must be a canonical instant');
  }
  if (entry.settings_revision !== 0 && !hasRevision) {
    faults.push(
      `${entry.project} has no revision ${String(entry.settings_revision)} of its workflow settings`,
    );
  }
  for (const field of ['request_id', 'request_digest'] as const) {
    if (entry[field].trim() === '') {
      faults.push(`${field} is blank`);
    }
  }
  return faults;
}

/** The one order entries are exported and compared in: by task or delivery id as text, then number. */
export const inProgressOrder = (
  entries: readonly WorkflowProgressRecord[],
): WorkflowProgressRecord[] =>
  entries.toSorted((a, b) => canonicalStringOrder(a.id, b.id) || a.number - b.number);

/** Every way the progress in a transfer document breaks its contract (docs/schema/workflow.md). */
export function progressFaults(
  entries: readonly WorkflowProgressRecord[],
  nodes: ReadonlyMap<string, { type: string; project_id: string }>,
  deliveries: ReadonlyMap<string, string>,
  revisions: readonly Pick<ExportedWorkflowRevision, 'project_key' | 'revision'>[],
): { id: string; message: string }[] {
  const saved = new Set(revisions.map((row) => `${row.project_key} ${String(row.revision)}`));
  const projectOf = (id: string) => {
    const node = nodes.get(id);
    return node?.type === 'task' ? node.project_id : deliveries.get(id);
  };
  const faults: { id: string; message: string }[] = [];
  for (const [subject, history] of Map.groupBy(inProgressOrder(entries), (entry) => entry.id)) {
    const requests = new Set<string>();
    for (const [index, entry] of history.entries()) {
      const id = `${subject} progress ${String(entry.number)}`;
      const messages = progressEntryFaults(entry, {
        hasRevision: saved.has(`${entry.project} ${String(entry.settings_revision)}`),
        subjectProject: projectOf(subject),
      });
      if (entry.number !== index + 1) {
        messages.push('numbers must count up from 1 without gaps');
      }
      if (requests.has(entry.request_id)) {
        messages.push('repeats the request of an earlier entry');
      }
      requests.add(entry.request_id);
      faults.push(...messages.map((message) => ({ id, message })));
    }
  }
  return faults;
}
