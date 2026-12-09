import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';

/*
 * A record column's pinned foot: a slot at the end of the column, sticky to
 * the scroller's bottom, that a pattern fills through a portal (the paged
 * reader's bar, ADR 0019's MMR-868 refinement, MMR-906 note). Sticky cannot
 * lift an element above its parent's box, so a bar inside a reader whose top
 * is below the fold stays off screen; the slot's parent is the whole column,
 * which starts at the scroller's top, so it pins at every viewport height.
 */

/** The slot once mounted, null before it is, and undefined outside a column. */
const PinnedFootContext = createContext<HTMLElement | null | undefined>(undefined);

/** The record column's pinned foot, for a portal: undefined outside a column. */
export function usePinnedFoot(): HTMLElement | null | undefined {
  return useContext(PinnedFootContext);
}

/**
 * The column's content, then its pinned foot. The foot bleeds over the
 * column's gutter (14, 20 from 768) and its 40 bottom padding, so what it
 * holds rests flush with the scroller's edges; it sits 32 under the content
 * and takes no room while empty.
 */
export function PinnedFootColumn({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <div className={className}>
      <PinnedFootContext.Provider value={slot}>{children}</PinnedFootContext.Provider>
      <div
        ref={setSlot}
        data-slot="pinned-foot"
        className="sticky bottom-0 z-10 -mx-3.5 mt-8 -mb-10 empty:hidden md:-mx-5"
      />
    </div>
  );
}
