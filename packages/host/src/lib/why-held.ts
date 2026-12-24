import { useEffect, useEffectEvent } from 'react';

/*
 * A press on a held control asks its task's Work tab to show why. The banner that
 * says so can be out of sight (another tab, a preview, the inspector), so the
 * request waits until that tab shows, then is taken once. Module state, as the
 * walkthrough's return is: the control that asks can unmount on the way.
 */

let asked: string | undefined;
const listeners = new Set<() => void>();

/** Ask the task `id`'s Work tab why a control is held, now or once it shows. */
export function askWhyHeld(id: string): void {
  asked = id;
  for (const listener of listeners) {
    listener();
  }
}

/** Answer each request for the task `id` while its Work tab shows. */
export function useWhyHeld(id: string, answer: () => void): void {
  const show = useEffectEvent(answer);
  useEffect(() => {
    const take = () => {
      if (asked === id) {
        asked = undefined;
        show();
      }
    };
    take();
    listeners.add(take);
    return () => {
      listeners.delete(take);
    };
  }, [id]);
}

/** Drop a request nothing took, between tests. */
export function forgetWhyHeld(): void {
  asked = undefined;
}
