import { onlineManager, useMutation } from '@tanstack/react-query';

import { toast } from '../components/patterns/notice';
import { markBriefRead } from './fns/briefs';
import { useInvalidateOnWrite } from './mutations';

/*
 * The daily brief's writes (ADR 0048): the read mark. It names the brief by
 * its id, so the mark lands on the brief the operator opened even when a newer
 * one was saved since the page loaded.
 */

/**
 * Mark a brief read; the Engine's refusal toasts verbatim. While the browser
 * is offline, or the page's host read is (`offline`, from `connectivity`),
 * the mark is skipped: nothing is sent and nothing waits for reconnect (ADR
 * 0013 §5, no offline write queue).
 */
export function useMarkBriefRead(offline: boolean): (id: string) => void {
  const invalidate = useInvalidateOnWrite();
  const mark = useMutation({
    mutationFn: (id: string) => markBriefRead({ data: { id } }),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => void invalidate(),
  });
  return (id) => {
    // Read at call time, as the edit gate's `ready` does: the render may predate a drop.
    if (!offline && onlineManager.isOnline()) {
      mark.mutate(id);
    }
  };
}
