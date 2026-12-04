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

/** Why a read mark was not sent: the browser dropped after the mark started. */
const READ_MARK_OFFLINE = 'offline: the read mark was not sent';

/**
 * Mark a brief read; the Engine's refusal toasts verbatim. The brief's reads
 * take the answer at once, which clears the tab's dot, and every write read
 * refreshes after, which takes the brief out of the inbox. While the browser
 * is offline, or the page's host read is (`offline`, from `connectivity`),
 * the mark is skipped: nothing is sent and nothing waits for reconnect (ADR
 * 0013 §5, no offline write queue). With `networkMode: 'always'`, a drop
 * after the mark starts refuses it silently rather than pausing it for
 * reconnect, and `settled` hears false. The returned function says whether the
 * mark was sent, and tells `settled` whether a sent mark landed.
 */
export function useMarkBriefRead(
  offline: boolean,
): (id: string, settled?: (marked: boolean) => void) => boolean {
  const qc = useQueryClient();
  const mark = useMutation({
    mutationFn: async (id: string) => {
      if (!onlineManager.isOnline()) {
        throw new Error(READ_MARK_OFFLINE);
      }
      return markBriefRead({ data: { id } });
    },
    networkMode: 'always',
    onError: (err: Error) => {
      if (err.message !== READ_MARK_OFFLINE) {
        toast.error(err.message);
      }
    },
    onSettled: () => void invalidateWrites(qc),
    onSuccess: (read) => {
      qc.setQueryData(latestBriefQuery(read.project_key).queryKey, (current) =>
        current?.id === read.id ? read : current,
      );
      qc.setQueryData(briefQuery(read.id).queryKey, read);
    },
  });
  return (id, settled) => {
    // Read at call time, as the edit gate's `ready` does: the render may predate a drop.
    if (offline || !onlineManager.isOnline()) {
      return false;
    }
    mark.mutate(id, {
      onError: () => settled?.(false),
      onSuccess: () => settled?.(true),
    });
    return true;
  };
}

/** Why a switch flipped offline did not change (ADR 0013 §5: no queued writes). */
export const BRIEF_SWITCH_OFFLINE = "You're offline, so the switch didn't change.";

/**
 * Flip a project's brief switch. It stays pending until the project's read
 * has refetched, so the switch never shows the older value in between. A
 * refused write returns the switch, and the tab says why in a polite line
 * under it from the mutation's error; it raises no Notice. With
 * `networkMode: 'always'` a flip made as the browser drops is refused right
 * before the write, never paused to apply on reconnect, as Refresh's start is.
 */
export function useBriefSwitch(project: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (briefed: boolean) => {
      if (!onlineManager.isOnline()) {
        throw new Error(BRIEF_SWITCH_OFFLINE);
      }
      return updateProject({ data: { briefed, id: project } });
    },
    networkMode: 'always',
    onSettled: () => invalidateWrites(qc),
  });
}
