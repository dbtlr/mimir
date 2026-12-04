// Shared test seam module, not a test body.
// oxlint-disable vitest/require-hook
import type { InboxBrief } from '../api/brief-queries';
import { briefInbox, markBriefRead } from '../api/fns/briefs';

/*
 * The daily brief's server functions served from a small world. setup.ts
 * already mocks `../api/fns/briefs` with an empty inbox for every file; a test
 * that needs briefs calls `serveBriefs`, which answers the inbox from the
 * world and marks a brief read by taking it out, as the Engine does. A case
 * that needs one answer of its own overrides a function after, with
 * `vi.mocked(fn).mockRejectedValueOnce(...)`.
 */

export type BriefsWorld = {
  /** The inbox, in the order the Engine returns it: newest saved first. */
  inbox: InboxBrief[];
};

/** Answer the brief functions from `world`; the returned state is live. */
export function serveBriefs(world: Partial<BriefsWorld> = {}): BriefsWorld {
  const state: BriefsWorld = { inbox: [], ...world };
  vi.mocked(briefInbox).mockImplementation(async () => state.inbox);
  vi.mocked(markBriefRead).mockImplementation(async ({ data }) => {
    const brief = state.inbox.find((entry) => entry.id === data.id);
    if (brief === undefined) {
      throw new Error(`${data.id} doesn't exist`);
    }
    state.inbox = state.inbox.filter((entry) => entry.id !== data.id);
    return { ...brief, read_at: new Date() };
  });
  return state;
}
