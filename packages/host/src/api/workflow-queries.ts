import { onlineManager, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { sendWorkflow } from '../lib/workflow-save';
import type { OpenedSave, SaveOutcome, WorkflowHost, WorkflowView } from '../lib/workflow-save';
import { sendSwitch } from '../lib/workflow-switch';
import type { SwitchOutcome } from '../lib/workflow-switch';
import { saveWorkflow, setWorkflowEnabled, workflow } from './fns/workflow';

/*
 * The project workflow's reads and its two writes, the save and the switch. Every key
 * sits under `workflow` and the project's, so one invalidation after a write refreshes them all.
 */

/**
 * The persisted shape version of this module's reads. Bump it in the same
 * change that alters a persisted read's key or data shape here; it is part of
 * the persister's buster (lib/persist.ts).
 */
export const WORKFLOW_CACHE_VERSION = 2;

/**
 * A project's newest workflow settings, and whether the workflow is on. The
 * answer is never fresh enough to skip a read: a reload can restore a snapshot
 * from just before the last switch or save, and would show it until the next
 * poll. It still shows at once, and is all there is while the host is away.
 */
export const workflowQuery = (project: string) =>
  queryOptions({
    queryFn: () => workflow({ data: { project } }),
    queryKey: ['workflow', project],
    staleTime: 0,
  });

/** The newest settings with when each revision was saved, read anew each time for the reason above. */
export const workflowHistoryQuery = (project: string) =>
  queryOptions({
    queryFn: () => workflow({ data: { history: true, project } }),
    queryKey: ['workflow', project, 'history'],
    staleTime: 0,
  });

/**
 * One saved revision. Its settings never change, but a restored board can reach
 * its number again, so the key holds when it was saved, and it is not polled.
 */
export const workflowRevisionQuery = (project: string, revision: number, savedAt: Date) =>
  queryOptions({
    queryFn: () => workflow({ data: { project, revision } }),
    queryKey: ['workflow', project, 'revision', revision, savedAt.toISOString()],
    refetchInterval: false,
  });

/** Shows settings the host has just answered with, ahead of any read still on its way. */
async function showNewest(qc: QueryClient, project: string, view: WorkflowView): Promise<void> {
  await qc.cancelQueries({ queryKey: ['workflow', project] });
  qc.setQueryData(workflowQuery(project).queryKey, view);
}

/** What a save says when the browser is offline as it is pressed. */
export const SAVE_OFFLINE = 'You’re offline. Your draft stays here until you can save it.';

/**
 * Saves a draft once and answers how it ended (`sendWorkflow`); it never
 * rejects. `networkMode: 'always'` keeps TanStack from pausing it offline,
 * where reconnect would send it with no press.
 */
export function useSaveWorkflow(project: string) {
  const qc = useQueryClient();
  const host: WorkflowHost = {
    read: (revision) =>
      workflow({ data: { project, ...(revision === undefined ? {} : { revision }) } }),
    save: (draft) => saveWorkflow({ data: { project, ...draft } }),
  };
  return useMutation({
    mutationFn: async (draft: OpenedSave): Promise<SaveOutcome> => {
      if (!onlineManager.isOnline()) {
        return { kind: 'failed', note: SAVE_OFFLINE };
      }
      return sendWorkflow(host, draft);
    },
    networkMode: 'always',
    // Awaited, so the page is fresh by the time the save ends.
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['workflow', project] });
    },
    // The host has just answered with it, so the page shows it even if the refetch fails.
    onSuccess: async (outcome) => {
      const read = 'latest' in outcome ? outcome.latest : 'view' in outcome && outcome.view;
      if (read !== false && read.revision === read.latest_revision) {
        await showNewest(qc, project, read);
      }
    },
  });
}

/**
 * Turns the workflow on or off once, over the settings and state the operator
 * reviewed, and answers how it ended (`sendSwitch`); it never rejects.
 * `networkMode: 'always'` for the reason a save has it: a press is never sent later.
 */
export function useSwitchWorkflow(project: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (reviewed: WorkflowView): Promise<SwitchOutcome> => {
      if (!onlineManager.isOnline()) {
        return { kind: 'failed', note: 'Nothing was switched. You’re offline.' };
      }
      return sendSwitch(
        {
          read: () => workflow({ data: { project } }),
          set: (to) => setWorkflowEnabled({ data: { project, ...to } }),
        },
        reviewed,
      );
    },
    networkMode: 'always',
    // Awaited, so the page is fresh by the time the sheet closes.
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['workflow', project] });
    },
    onSuccess: async (outcome) => {
      if (outcome.kind !== 'failed') {
        await showNewest(qc, project, outcome.kind === 'moved' ? outcome.latest : outcome.view);
      }
    },
  });
}
