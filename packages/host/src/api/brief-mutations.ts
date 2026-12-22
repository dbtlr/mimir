import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';

import { SWITCH_OFFLINE_TEXT } from '../lib/connectivity';
import { updateProject } from './fns/shell';
import { invalidateWrites } from './mutations';

/*
 * The daily brief's one write: a project's brief switch. Its read mark is an
 * inbox mark (lib/use-mark-opened.ts).
 */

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
        throw new Error(SWITCH_OFFLINE_TEXT);
      }
      return updateProject({ data: { briefed, id: project } });
    },
    networkMode: 'always',
    onSettled: () => invalidateWrites(qc),
  });
}
