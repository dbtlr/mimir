import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '../../lib/cn';
import { PagerArrow } from './feed/deck-pager';
import type { DeckTurn } from './feed/deck-pager';
import { usePinnedFoot } from './pinned-foot';
import { StepBar } from './walkthrough';

/*
 * The paged reader (ADR 0019, MMR-868 refinement): a phone reads a short
 * sequence (a brief's pieces) one page to a screen. A meta row names what is
 * read and where ("1 of 4"), the Walkthrough's segmented bar in its neutral
 * tone follows, then the page, then a bar pinned to the bottom of the record
 * column's scroller with Previous and Next around the page's action. Inside a
 * record column the bar renders into the column's pinned foot, so it pins even
 * while the reader's top is below the fold (MMR-906). It reads no data and
 * holds no position: the feature owns the index.
 */

/** The inline bar's bleed below the reader, over the record column's 40 bottom padding. */
const BAR_BLEED = 40;

/** The pinned foot's gap above the bar, under the reader (`PinnedFootColumn`'s 32). */
const FOOT_GAP = 32;

/**
 * Hold the reader at least as tall as the scroller's view below its top, less
 * what follows it to the bar's bottom, so the bar rests on the scroller's
 * bottom edge on a short page too: sticky pins it only while the page overflows.
 */
function useFillScroller(
  reader: RefObject<HTMLDivElement | null>,
  bar: RefObject<HTMLDivElement | null>,
  paged: boolean,
  foot: HTMLElement | null | undefined,
) {
  useLayoutEffect(() => {
    const node = reader.current;
    const scroller = node?.closest('main');
    if (
      !paged ||
      foot === null ||
      node === null ||
      node === undefined ||
      scroller === null ||
      scroller === undefined
    ) {
      return undefined;
    }
    const fill = () => {
      const top =
        node.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      // In the foot the bar follows the reader; inline it ends the reader and bleeds below it.
      const after = foot === undefined ? BAR_BLEED : FOOT_GAP + (bar.current?.offsetHeight ?? 0);
      node.style.setProperty(
        'min-height',
        `${String(Math.max(0, scroller.clientHeight - top - after))}px`,
      );
    };
    fill();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    // The view's height, and the content above the reader (a banner, a cue), move the
    // fill. A fill inside the observer's callback resizes the content it observes, which
    // raises a ResizeObserver loop error, so the observer fills on the next frame.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fill);
    });
    observer.observe(scroller);
    if (scroller.firstElementChild !== null) {
      observer.observe(scroller.firstElementChild);
    }
    if (bar.current !== null) {
      observer.observe(bar.current);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      node.style.removeProperty('min-height');
    };
  }, [reader, bar, paged, foot]);
}

/**
 * Writes the bar's height to `--paged-reader-bar` on the reader, so the
 * page's scroll margin follows the bar when a wrapped action label grows it.
 */
function useBarHeight(
  reader: RefObject<HTMLDivElement | null>,
  bar: RefObject<HTMLDivElement | null>,
  paged: boolean,
  foot: HTMLElement | null | undefined,
) {
  useLayoutEffect(() => {
    const node = reader.current;
    const edge = bar.current;
    // While the foot mounts the bar is not drawn; once it is, the bar is a new node there.
    if (!paged || foot === null || node === null || edge === null) {
      return undefined;
    }
    const write = () => {
      node.style.setProperty('--paged-reader-bar', `${String(edge.offsetHeight)}px`);
    };
    write();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(write);
    observer.observe(edge);
    return () => {
      observer.disconnect();
      node.style.removeProperty('--paged-reader-bar');
    };
  }, [reader, bar, paged, foot]);
}

/**
 * The reader. A single page shows no position, segmented bar, or bottom bar,
 * since there is nothing to turn. Turning to a page whose top has scrolled
 * out of view brings the meta row back to the top of the scroller.
 *
 * It sits at the end of a record column (`RecordColumn`), whose pinned foot
 * holds the bar: the foot bleeds to the column's gutter and over its 40
 * bottom padding, so the bar rests flush with the scroller's bottom edge at
 * the end of the page as well as while it pins. Outside a column the bar
 * ends the reader inline, with the same bleed.
 */
export function PagedReader({
  meta,
  index,
  count,
  onTurn,
  previousLabel,
  nextLabel,
  action,
  children,
}: {
  /** What is read, and when ("Thursday, written 07:02"). */
  meta: ReactNode;
  index: number;
  count: number;
  onTurn: (turn: DeckTurn) => void;
  /** The arrows' names, after what a page is ("Previous piece", "Next piece"). */
  previousLabel: string;
  nextLabel: string;
  /** The page's own action, between the arrows; none keeps the arrows in place. */
  action?: ReactNode;
  /** The page at `index`, and anything that follows it (the strip after the last). */
  children: ReactNode;
}) {
  const top = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const paged = count > 1;
  const foot = usePinnedFoot();
  useFillScroller(reader, bar, paged, foot);
  useBarHeight(reader, bar, paged, foot);
  const shownIndex = useRef(index);
  useLayoutEffect(() => {
    if (shownIndex.current === index) {
      return;
    }
    shownIndex.current = index;
    const node = top.current;
    const scroller = node?.closest('main');
    if (node === null || node === undefined || scroller === null || scroller === undefined) {
      return;
    }
    if (node.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
      node.scrollIntoView({ block: 'start' });
    }
  }, [index]);
  const bottomBar = (
    <div
      ref={bar}
      data-slot="paged-reader-bar"
      className={cn(
        'flex items-center gap-3 border-t border-line bg-well-850 px-3.5 py-3',
        foot === undefined && 'sticky bottom-0 z-10 -mx-3.5 mt-8 -mb-10',
      )}
    >
      <PagerArrow turn={-1} label={previousLabel} atEnd={index === 0} onTurn={onTurn} />
      {/*
       * The action wraps its label in the slot rather than pushing the arrows
       * out. It sets its own alignment: a drawer it opens renders inside it.
       */}
      <div className="flex min-w-0 flex-1 justify-center *:min-w-0 *:whitespace-normal">
        {action}
      </div>
      <PagerArrow turn={1} label={nextLabel} atEnd={index === count - 1} onTurn={onTurn} />
    </div>
  );
  return (
    <div ref={reader} data-slot="paged-reader" className="flex flex-col">
      <div ref={top} className="flex scroll-mt-4 items-center justify-between gap-2">
        <p className="m-0 text-meta leading-5 text-ink-dim">{meta}</p>
        {paged && (
          <p
            aria-live="polite"
            className="m-0 shrink-0 text-meta leading-5 text-ink-dim tabular-nums"
          >
            <span className="font-semibold text-ink-bright">{index + 1}</span> of {count}
          </p>
        )}
      </div>
      {paged && <StepBar count={count} current={index} tone="neutral" className="mt-1" />}
      {/*
        A control the page scrolls to (a focused citation) stops above the
        pinned bar: the bar's height (69 with a one-line action, measured) and
        its ring's 4, with a hair to spare.
      */}
      <div
        data-slot="paged-reader-page"
        className={cn(
          'mt-4 flex-1',
          paged &&
            '[&_:is(a,button)]:scroll-mb-[calc(var(--paged-reader-bar,4.3125rem)+0.4375rem)]',
        )}
      >
        {children}
      </div>
      {paged && foot === undefined && bottomBar}
      {paged && foot != null && createPortal(bottomBar, foot)}
    </div>
  );
}
