import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';

import { toast } from '../components/patterns/notice';
import { briefQuery, latestBriefQuery } from './brief-queries';
import { markBriefRead } from './fns/briefs';
import { updateProject } from './fns/shell';
import { invalidateWrites } from './mutations';

/*
 * The daily brief's writes (ADR 0048): the read mark and a project's brief
 * switch. The mark names the brief by its id, so it lands on the brief the
 * operator opened even when a newer one was saved since the page loaded.
 */

/**
 * Mark a brief read; the Engine's refusal toasts verbatim. The brief's reads
 * take the answer at once, which clears the tab's dot, and every write read
 * refreshes after, which takes the brief out of the inbox. While the browser
 * is offline, or the page's host read is (`offline`, from `connectivity`),
 * the mark is skipped: nothing is sent and nothing waits for reconnect (ADR
 * 0013 §5, no offline write queue). The returned function says whether the
 * mark was sent.
 */
export function useMarkBriefRead(offline: boolean): (id: string) => boolean {
  const qc = useQueryClient();
  const mark = useMutation({
    mutationFn: (id: string) => markBriefRead({ data: { id } }),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => void invalidateWrites(qc),
    onSuccess: (read) => {
      qc.setQueryData(latestBriefQuery(read.project_key).queryKey, (current) =>
        current?.id === read.id ? read : current,
      );
      qc.setQueryData(briefQuery(read.id).queryKey, read);
    },
  });
  return (id) => {
    // Read at call time, as the edit gate's `ready` does: the render may predate a drop.
    if (offline || !onlineManager.isOnline()) {
      return false;
    }
    mark.mutate(id);
    return true;
  };
}

/**
 * Flip a project's brief switch. It stays pending until the project's read
 * has refetched, so the switch never shows the older value in between. A
 * refused write returns the switch, and the tab says why in a polite line
 * under it from the mutation's error; it raises no Notice.
 */
export function useBriefSwitch(project: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (briefed: boolean) => updateProject({ data: { briefed, id: project } }),
    onSettled: () => invalidateWrites(qc),
  });
}
