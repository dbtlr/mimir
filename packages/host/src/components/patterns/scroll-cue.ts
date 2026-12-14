import { useLayoutEffect, useState } from 'react';

/** What a scroller shows of the overflow cue, and the ref that hands it the scroller. */
export type ScrollCue = {
  /** Pass as the `ref` of the element that scrolls; the cue follows it, and resets when it unmounts. */
  attach: (scroller: HTMLElement | null) => void;
  /** It has scrolled from its top: the fixed head above it shows the cue (`SCROLLED_HEAD`). */
  scrolled: boolean;
  /** It runs on below its visible end: the fixed foot below it shows the cue (`CONTINUES_FOOT`). */
  continues: boolean;
  /** Its content is taller than its box, so it can scroll. */
  overflows: boolean;
};

const REST = { continues: false, overflows: false, scrolled: false };

/**
 * The fixed head's cue, for the element with `data-scrolled` and a bottom
 * border: once scrolled, its hairline steps from `line` to `ink-ghost` in dark
 * and `line-bright` in light, beside the elevation edge (MMR-938). A black
 * shadow does not show on a dark well, so the hairline carries the cue there.
 */
export const SCROLLED_HEAD =
  'transition-[box-shadow,border-color] data-scrolled:border-ink-ghost data-scrolled:elevation-edge light:data-scrolled:border-line-bright';

/** The fixed foot's cue, the head's mirrored, for the element with `data-continues` and a top border. */
export const CONTINUES_FOOT =
  'transition-[box-shadow,border-color] data-continues:border-ink-ghost data-continues:elevation-edge-up light:data-continues:border-line-bright';

/**
 * The scroll cue (DESIGN.md, Preview panel): a list or body that scrolls
 * between a fixed head and foot says so. The head's `data-scrolled` and the
 * foot's `data-continues` carry it. It reads on a scroll, and as the scroller
 * or its first child changes size. When the scroller unmounts (a popup closes)
 * the cue resets to uncued, and a new scroller is measured where it sits as it
 * attaches, so a reopen shows its own position's cue, never the last one's.
 */
export function useScrollCue(): ScrollCue {
  const [scroller, attach] = useState<HTMLElement | null>(null);
  const [cue, setCue] = useState(REST);
  useLayoutEffect(() => {
    if (scroller === null) {
      return undefined;
    }
    const report = () => {
      const next = {
        continues: scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1,
        overflows: scroller.scrollHeight - 1 > scroller.clientHeight,
        scrolled: scroller.scrollTop > 0,
      };
      setCue((was) =>
        was.scrolled === next.scrolled &&
        was.continues === next.continues &&
        was.overflows === next.overflows
          ? was
          : next,
      );
    };
    report();
    scroller.addEventListener('scroll', report, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report);
    observer?.observe(scroller);
    const content = scroller.firstElementChild;
    if (content !== null) {
      observer?.observe(content);
    }
    return () => {
      scroller.removeEventListener('scroll', report);
      observer?.disconnect();
      setCue(REST);
    };
  }, [scroller]);
  return { ...cue, attach };
}
