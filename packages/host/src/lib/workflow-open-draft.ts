import type { WorkflowSettings } from '@mimir/contract';
import { useSyncExternalStore } from 'react';

import {
  changedPlaces,
  draftOf,
  mergeDraft,
  samePlace,
  settingsOf,
  valueAt,
  withValue,
} from './workflow-draft';
import type { WorkflowClash, WorkflowDraft, WorkflowPlace } from './workflow-draft';
import type { WorkflowView } from './workflow-save';

/*
 * The workflow draft each project has open. It outlives its page, as an unsent
 * reply does: Details, another project, and Back all keep it until it is saved
 * or cancelled, or the page reloads. Nothing here writes to the host.
 */

/** What a save ran into, and what the operator still has to settle. */
export type MovedWorkflow = {
  clashes: readonly WorkflowClash[];
  incoming: ReturnType<typeof mergeDraft>['incoming'];
  /** The newest settings are no newer by number: the board was put back to an older copy. */
  restored: boolean;
  revision: number;
};

export type OpenDraft = {
  /** The newest settings when the draft was opened, or last moved onto. A save names exactly these. */
  base: WorkflowView;
  draft: WorkflowDraft;
  moved?: MovedWorkflow | undefined;
  /** Why the last save did not land. */
  note?: string | undefined;
};

/** The places the draft would change. */
export const changesIn = ({ base, draft }: OpenDraft): WorkflowPlace[] =>
  changedPlaces(base.settings, settingsOf(draft));

/** The draft to show over the newest settings read: the kept one while it changes something. */
export function openDraft(kept: OpenDraft | undefined, newest: WorkflowView): OpenDraft {
  const follows =
    kept === undefined || (kept.base.version !== newest.version && changesIn(kept).length === 0);
  return follows ? { base: newest, draft: draftOf(newest.settings) } : kept;
}

/** One place set by the operator, which settles a clash there. */
export function editPlace(open: OpenDraft, place: WorkflowPlace, value: string | null): OpenDraft {
  const { base, draft, moved } = open;
  return {
    base,
    draft: withValue(draft, place, value),
    moved: moved && {
      ...moved,
      clashes: moved.clashes.map(({ settled, ...clash }) =>
        Object.assign(clash, { settled: settled || samePlace(clash.place, place) }),
      ),
    },
  };
}

/** The whole draft replaced, over the same base: an earlier revision, or every default. */
export const replaceDraft = ({ base }: OpenDraft, settings: WorkflowSettings): OpenDraft => ({
  base,
  draft: draftOf(settings),
});

/** The clashes the operator has not settled, which hold the save. */
export const unsettled = ({ moved }: OpenDraft): WorkflowPlace[] =>
  (moved?.clashes ?? []).filter((clash) => !clash.settled).map((clash) => clash.place);

/**
 * The draft moved onto settings that a stale save found. A clash the operator
 * has not settled goes with it, against the newest value, until they settle it
 * or both sides hold the same.
 *
 * `sent` is what that save named. Leaving the page and coming back can put two
 * saves out at once, so the draft may have moved since: an answer it already
 * stands on changes nothing, and neither does an older one. If that was a board
 * put back to an older copy, the next save names newer settings and finds out.
 */
export function moveOnto(open: OpenDraft, latest: WorkflowView, sent = open.base): OpenDraft {
  const { base, draft, moved } = open;
  const overtaken = sent.version !== base.version && latest.revision < base.revision;
  if (latest.version === base.version || overtaken) {
    return { base, draft, moved };
  }
  const merged = mergeDraft(base.settings, draft, latest.settings);
  const typed = settingsOf(merged.draft);
  const waiting = [...merged.clashes.map(({ place }) => place), ...unsettled(open)];
  return {
    base: latest,
    draft: merged.draft,
    moved: {
      clashes: changedPlaces(latest.settings, typed)
        .filter((place) => waiting.some((each) => samePlace(each, place)))
        .map((place) => ({
          mine: valueAt(typed, place),
          place,
          settled: false,
          theirs: valueAt(latest.settings, place),
        })),
      incoming: merged.incoming,
      restored: latest.revision <= base.revision,
      revision: latest.revision,
    },
  };
}

const drafts = new Map<string, OpenDraft>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keep a project's draft; undefined forgets it. */
export function keepDraft(project: string, open: OpenDraft | undefined): void {
  if (open === undefined) {
    drafts.delete(project);
  } else {
    drafts.set(project, open);
  }
  for (const listener of listeners) {
    listener();
  }
}

export const keptDraft = (project: string): OpenDraft | undefined => drafts.get(project);

/** Forget the draft a save sent, unless more was typed while it was out. */
export function dropDraft(project: string, sent: OpenDraft): void {
  if (keptDraft(project)?.draft === sent.draft) {
    keepDraft(project, undefined);
  }
}

/** Forget every draft, as a reload does. The drafts outlive a test, so its setup calls this after each. */
export function forgetWorkflowDrafts(): void {
  for (const project of drafts.keys()) {
    keepDraft(project, undefined);
  }
}

/** A project's kept draft, as it changes. */
export function useKeptDraft(project: string): OpenDraft | undefined {
  return useSyncExternalStore(
    subscribe,
    () => keptDraft(project),
    () => undefined,
  );
}
