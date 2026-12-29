import type { WorkflowSettings } from '@mimir/contract';
import { onlineManager, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import { sendWorkflow } from '../lib/workflow-save';
import type { SaveOutcome, WorkflowHost, WorkflowView } from '../lib/workflow-save';
import { saveWorkflow, workflow } from './fns/workflow';

/*
 * The project workflow's reads and its one write. Every key sits under
 * `workflow` and the project's, so one invalidation after a save refreshes them all.
 */

/**
 * The persisted shape version of this module's reads. Bump it in the same
 * change that alters a persisted read's key or data shape here; it is part of
 * the persister's buster (lib/persist.ts).
 */
export const WORKFLOW_CACHE_VERSION = 1;

/** A project's newest workflow settings. */
export const workflowQuery = (project: string) =>
  queryOptions({
    queryFn: () => workflow({ data: { project } }),
    queryKey: ['workflow', project],
  });

/** The newest settings with when each revision was saved. */
export const workflowHistoryQuery = (project: string) =>
  queryOptions({
    queryFn: () => workflow({ data: { history: true, project } }),
    queryKey: ['workflow', project, 'history'],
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
    mutationFn: async (draft: {
      base: WorkflowView;
      settings: WorkflowSettings;
    }): Promise<SaveOutcome> => {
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
      const read = outcome.kind === 'moved' ? outcome.latest : 'view' in outcome && outcome.view;
      if (read !== false && read.revision === read.latest_revision) {
        await qc.cancelQueries({ queryKey: ['workflow', project] });
        qc.setQueryData(workflowQuery(project).queryKey, read);
      }
    },
  });
}
