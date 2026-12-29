import type { ConsoleInput } from '@mimir/contract';

import { isConflict, refusedByHost } from '../api/errors';
import { changedPlaces } from './workflow-draft';
import type { WorkflowPlace } from './workflow-draft';
import type { WorkflowView } from './workflow-save';

/** The two calls a switch makes, for one project. */
export type SwitchHost = {
  /** The newest settings, and whether the workflow is on. */
  read: () => Promise<WorkflowView>;
  set: (to: Omit<ConsoleInput<'setWorkflowEnabled'>, 'project'>) => Promise<WorkflowView>;
};

/** How a press of Turn on or Turn off ended. */
export type SwitchOutcome =
  /** The workflow stands as the press asked. */
  | { kind: 'switched'; view: WorkflowView }
  /** The press was refused, and the workflow already stood as it asked. */
  | { kind: 'already'; view: WorkflowView }
  /** What was reviewed is not what the host holds, and the workflow does not stand as asked. */
  | { kind: 'moved'; latest: WorkflowView }
  /** `unsure` when nobody can say whether the press landed. */
  | { kind: 'failed'; note: string; unsure?: boolean };

/** The workflow's state in a word. */
export const stateWord = (enabled: boolean): 'off' | 'on' => (enabled ? 'on' : 'off');

const UNREAD =
  'Nothing was switched. Something changed first, and the newer settings didn’t load. Try again to read them.';

const failed = (note: string): SwitchOutcome => ({ kind: 'failed', note });
const sameAs = (a: WorkflowView, b: WorkflowView): boolean =>
  a.version === b.version && a.generation === b.generation;

/**
 * Switches the workflow to the other state once, over the exact revision and
 * state the operator reviewed. It never sends a press again: when the answer
 * is a conflict or never comes, it reads the host and says what holds there.
 */
export async function sendSwitch(host: SwitchHost, reviewed: WorkflowView): Promise<SwitchOutcome> {
  const { generation, revision, version } = reviewed;
  const enabled = !reviewed.enabled;
  let refused: boolean;
  try {
    return { kind: 'switched', view: await host.set({ enabled, generation, revision, version }) };
  } catch (error) {
    refused = isConflict(error);
    if (!refused && refusedByHost(error)) {
      return failed(`Nothing was switched: ${error.message}.`);
    }
  }
  let latest: WorkflowView;
  try {
    latest = await host.read();
  } catch {
    return refused
      ? failed(UNREAD)
      : {
          kind: 'failed',
          note: `The host didn’t answer, so the workflow may be ${stateWord(enabled)}. Try again to make sure.`,
          unsure: true,
        };
  }
  if (latest.enabled === enabled) {
    return { kind: refused ? 'already' : 'switched', view: latest };
  }
  if (!sameAs(latest, reviewed)) {
    return { kind: 'moved', latest };
  }
  return failed(
    refused
      ? UNREAD
      : `The host didn’t answer. A new read shows the workflow is still ${stateWord(latest.enabled)}. You can try again.`,
  );
}

/** What changed between the settings reviewed and the ones a stale press found. */
export type MovedSince = {
  changes: readonly WorkflowPlace[];
  /** Another revision is the saved one. */
  resaved: boolean;
  /** That revision is no newer by number: the board was put back to an older copy. */
  restored: boolean;
  /** The workflow was switched and switched back. */
  switched: boolean;
};

export function movedSince(reviewed: WorkflowView, latest: WorkflowView): MovedSince {
  const resaved = latest.version !== reviewed.version;
  return {
    changes: changedPlaces(reviewed.settings, latest.settings),
    resaved,
    restored: resaved && latest.revision <= reviewed.revision,
    switched: latest.generation !== reviewed.generation,
  };
}
