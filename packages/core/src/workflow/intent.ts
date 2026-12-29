import { createHash } from 'node:crypto';

import {
  emptyWorkflowSettings,
  resolveWorkflow,
  storedWorkflowSettings,
  workflowChangeName,
  workflowChanges,
  workflowSettingsSchema,
} from '@mimir/contract';
import type { ConsoleInput, EngineInput, WorkflowSettings, WorkflowView } from '@mimir/contract';

import { conflict, invariant, notFound, projectNotFound, validation } from '../errors';
import { parseIdentity } from '../ids';
import type { Store } from '../store';
import { now } from '../time';
import type { StoredWorkflow, WorkflowRevision, WorkflowWriter } from './store';

/** A project before any save: every default, as revision 0. */
const UNSAVED = { revision: 0, saved_at: null } as const;

/** A stored revision's settings, or a refusal when the row is damaged. */
function settingsOf(project: string, { revision, settings }: WorkflowRevision): WorkflowSettings {
  const parsed = workflowSettingsSchema().safeParse(settings);
  if (!parsed.success) {
    throw invariant(
      `revision ${String(revision)} of ${project}'s workflow settings is damaged`,
      'run doctor on the host to see what is wrong with it',
    );
  }
  return parsed.data;
}

/**
 * The token of one revision's exact settings. It hashes each choice by name, so
 * the key order a database returns does not matter. `saved_at` is left out: the
 * same settings under the same number are what the reader saw.
 */
function versionOf(project: string, revision: number, settings: WorkflowSettings): string {
  const choices = workflowChanges(emptyWorkflowSettings(), settings).map((change) => [
    workflowChangeName(change),
    change.after,
  ]);
  return createHash('sha256')
    .update(JSON.stringify([project, revision, choices]))
    .digest('hex');
}

export function workflowViewOf(
  project: string,
  { enabled, generation, history, latest, shown }: StoredWorkflow,
  asked = latest,
): WorkflowView {
  if (shown === undefined && asked !== 0) {
    throw notFound(
      `${project} has no revision ${String(asked)} of its workflow settings`,
      latest === 0 ? 'none was saved yet' : `the newest is revision ${String(latest)}`,
    );
  }
  const settings = shown === undefined ? emptyWorkflowSettings() : settingsOf(project, shown);
  const { revision, saved_at } = shown ?? UNSAVED;
  return {
    ...resolveWorkflow(settings),
    enabled,
    generation,
    latest_revision: latest,
    project,
    revision,
    saved_at,
    settings,
    version: versionOf(project, revision, settings),
    ...(history === undefined ? {} : { history }),
  };
}

export async function readWorkflow(
  store: Store,
  { project, ...options }: EngineInput<'workflow'>,
): Promise<WorkflowView> {
  const stored = await store.workflow.read(project, options);
  if (stored === undefined) {
    throw projectNotFound(project);
  }
  return workflowViewOf(project, stored, options.revision);
}

type Opened = Pick<ConsoleInput<'saveWorkflow'>, 'revision' | 'version'>;

/** The refusal of a draft opened from other settings, with what changed since when it is known. */
async function staleDraft(w: WorkflowWriter, current: WorkflowView, opened: Opened) {
  const { project, revision: latest, settings } = current;
  const hint = `nothing was saved. Compare the draft with revision ${String(latest)}, then save it over that one`;
  if (opened.revision === latest) {
    return conflict(
      `${project}'s workflow settings at revision ${String(latest)} are not the ones this draft was opened from`,
      `the board may have been restored; ${hint}`,
    );
  }
  const base =
    opened.revision < latest
      ? workflowViewOf(project, await w.read({ revision: opened.revision }), opened.revision)
      : undefined;
  // Only the settings the draft was opened from can say what changed since.
  const changed =
    base?.version === opened.version
      ? workflowChanges(base.settings, settings).map(workflowChangeName)
      : [];
  return conflict(
    `${project}'s workflow settings are at revision ${String(latest)}, not ${String(opened.revision)}${changed.length === 0 ? '' : `: ${changed.join(', ')} changed`}`,
    hint,
  );
}

/**
 * Save a whole draft as one new revision over the exact settings it was opened
 * from. Settings that equal the newest revision's are already saved, so they add none.
 */
export async function saveWorkflow(
  store: Store,
  { generation, project, revision, settings, version }: ConsoleInput<'saveWorkflow'>,
): Promise<WorkflowView> {
  if (store.workflow.caller !== 'console') {
    throw validation(
      'workflow settings are changed only in the console',
      'ask the operator to change them there',
    );
  }
  if (parseIdentity(project)?.kind !== 'project') {
    throw projectNotFound(project);
  }
  return store.workflow.write(project, async (w) => {
    const current = workflowViewOf(project, await w.read());
    if (current.revision !== revision || current.version !== version) {
      throw await staleDraft(w, current, { revision, version });
    }
    if (generation !== current.generation) {
      throw conflict(
        `${project}'s workflow was switched after the draft was previewed`,
        'nothing was saved. Review whether the new settings will apply, then save again',
      );
    }
    const draft = storedWorkflowSettings(settings);
    if (workflowChanges(current.settings, draft).length === 0) {
      return current;
    }
    await w.insert({ revision: revision + 1, saved_at: now(), settings: draft });
    return workflowViewOf(project, await w.read());
  });
}

/** Activation is a separate choice about the exact saved revision. A later
 * switch back to the same state still invalidates a press on an old page. */
export async function setWorkflowEnabled(
  store: Store,
  { project, revision, version, generation, enabled }: ConsoleInput<'setWorkflowEnabled'>,
): Promise<WorkflowView> {
  if (store.workflow.caller !== 'console') {
    throw validation('only the console can switch the workflow on or off');
  }
  if (parseIdentity(project)?.kind !== 'project') {
    throw projectNotFound(project);
  }
  return store.workflow.write(project, async (w) => {
    const current = workflowViewOf(project, await w.read());
    if (
      current.revision !== revision ||
      current.version !== version ||
      current.generation !== generation
    ) {
      throw conflict(
        `${project}'s workflow changed before the switch`,
        'nothing was switched. Review the saved revision and current state, then choose again',
      );
    }
    if (current.enabled === enabled) {
      return current;
    }
    await w.activate(enabled, generation);
    return workflowViewOf(project, await w.read());
  });
}
