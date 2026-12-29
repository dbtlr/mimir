import type { ConsoleInput, EngineOutput, WorkflowSettings } from '@mimir/contract';
import { workflowChanges } from '@mimir/contract';

import { isConflict, refusedByHost } from '../api/errors';

export type WorkflowView = EngineOutput<'workflow'>;

/** The two calls a save makes, for one project. */
export type WorkflowHost = {
  /** The revision named, or the newest. */
  read: (revision?: number) => Promise<WorkflowView>;
  save: (draft: Omit<ConsoleInput<'saveWorkflow'>, 'project'>) => Promise<WorkflowView>;
};

/** How a save ended. Only `saved` and `held` mean the host holds the draft. */
export type SaveOutcome =
  | { kind: 'saved'; view: WorkflowView }
  /** The newest revision already reads as the draft does, whoever saved it. */
  | { kind: 'held'; view: WorkflowView }
  /** Other settings were saved, or restored, since the draft was opened. */
  | { kind: 'moved'; latest: WorkflowView }
  /** The same settings hold, but the workflow was switched since the preview showed what a save does. */
  | { kind: 'switched'; latest: WorkflowView }
  | { kind: 'failed'; note: string };

const STILL_HERE = 'Your draft is still here.';
const UNCONFIRMED = `The host took the save, but reading it back failed. ${STILL_HERE} Save again to make sure.`;
const UNREAD = `Not saved. Someone saved or switched the workflow first, and the newer settings didn’t load. ${STILL_HERE} Save again to compare.`;
const UNANSWERED = `Not saved. The host didn’t answer. ${STILL_HERE}`;
const UNSURE = `The host didn’t answer, so this may have saved. ${STILL_HERE} Save again to make sure.`;

const failed = (note: string): SaveOutcome => ({ kind: 'failed', note });

/** What one save sends, and what it was read against. */
export type OpenedSave = {
  /** The settings the draft was opened from. */
  base: WorkflowView;
  /** The activation the operator read the draft's effect under, which may be newer than the base's. */
  generation: number;
  settings: WorkflowSettings;
};

/** Compares the draft with the newest settings; `unread` and `unmoved` say what a miss means. */
async function settle(
  host: WorkflowHost,
  { base, generation, settings }: OpenedSave,
  { unmoved, unread }: { unmoved: string; unread: string },
): Promise<SaveOutcome> {
  let latest: WorkflowView;
  try {
    latest = await host.read();
  } catch {
    return failed(unread);
  }
  if (workflowChanges(latest.settings, settings).length === 0) {
    return { kind: 'held', view: latest };
  }
  if (latest.version !== base.version) {
    return { kind: 'moved', latest };
  }
  return latest.generation === generation ? failed(unmoved) : { kind: 'switched', latest };
}

/**
 * Saves a draft once, over the exact settings it was opened from and the
 * activation its effect was read under, and confirms the result by reading it back. It never sends a save again: when the answer
 * is a conflict or never comes, it reads the host and says what holds there.
 */
export async function sendWorkflow(host: WorkflowHost, opened: OpenedSave): Promise<SaveOutcome> {
  const { base, generation, settings } = opened;
  let answer: WorkflowView;
  try {
    answer = await host.save({
      generation,
      revision: base.revision,
      settings,
      version: base.version,
    });
  } catch (error) {
    if (isConflict(error)) {
      return settle(host, opened, { unmoved: UNREAD, unread: UNREAD });
    }
    if (refusedByHost(error)) {
      return failed(`Not saved: ${error.message}. ${STILL_HERE}`);
    }
    return settle(host, opened, { unmoved: UNANSWERED, unread: UNSURE });
  }
  try {
    const stored = await host.read(answer.revision);
    if (stored.version === answer.version) {
      return { kind: 'saved', view: stored };
    }
  } catch {
    return failed(UNCONFIRMED);
  }
  return settle(host, opened, { unmoved: UNCONFIRMED, unread: UNCONFIRMED });
}
