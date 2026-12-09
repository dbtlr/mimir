import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import { cn } from '../../lib/cn';
import { PagerArrow } from './feed/deck-pager';
import type { DeckTurn } from './feed/deck-pager';
import { StepBar } from './walkthrough';

/*
 * The paged reader (ADR 0019, MMR-868 refinement): a phone reads a short
 * sequence (a brief's pieces) one page to a screen. A meta row names what is
 * read and where ("1 of 4"), the Walkthrough's segmented bar in its neutral
 * tone follows, then the page, then a bar pinned to the bottom of the record
 * column's scroller with Previous and Next around the page's action. It reads
 * no data and holds no position: the feature owns the index.
 */

/** The bottom bar's bleed below the reader, over the record column's 40 bottom padding. */
const BAR_BLEED = 40;

/**
 * Hold the reader at least as tall as the scroller's view below its top, so
 * its bar rests on the scroller's bottom edge on a short page too: sticky
 * pins it only while the page overflows.
 */
function useFillScroller(reader: RefObject<HTMLDivElement | null>, paged: boolean) {
  useLayoutEffect(() => {
    const node = reader.current;
    const scroller = node?.closest('main');
    if (
      !paged ||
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
      node.style.setProperty(
        'min-height',
        `${String(Math.max(0, scroller.clientHeight - top - BAR_BLEED))}px`,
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
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      node.style.removeProperty('min-height');
    };
  }, [reader, paged]);
}

/**
 * Writes the bar's height to `--paged-reader-bar` on the reader, so the
 * page's scroll margin follows the bar when a wrapped action label grows it.
 */
function useBarHeight(
  reader: RefObject<HTMLDivElement | null>,
  bar: RefObject<HTMLDivElement | null>,
  paged: boolean,
) {
  useLayoutEffect(() => {
    const node = reader.current;
    const edge = bar.current;
    if (!paged || node === null || edge === null) {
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
  }, [reader, bar, paged]);
}

/**
 * The reader. A single page shows no position, segmented bar, or bottom bar,
 * since there is nothing to turn. Turning scrolls the meta row to the top of
 * the scroller, or as near as the page's end allows, so the turned page reads
 * from its start. The bar is sticky
 * inside the reader, so it pins once the reader's top is in view and is below
 * the fold with it before.
 *
 * It sits at the end of a record column (`RecordColumn`): the bar bleeds to
 * the column's 14 phone gutter and over its 40 bottom padding, so it rests
 * flush with the scroller's bottom edge at the end of the page as well as
 * while it pins.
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
  useFillScroller(reader, paged);
  useBarHeight(reader, bar, paged);
  const shownIndex = useRef(index);
  useLayoutEffect(() => {
    if (shownIndex.current === index) {
      return;
    }
    shownIndex.current = index;
    // Every turn, not only one whose top has passed above: in a short view the
    // meta row can be in view while the piece under it is hidden by the bar (MMR-906).
    top.current?.scrollIntoView({ block: 'start' });
  }, [index]);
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
      {paged && (
        <div
          ref={bar}
          data-slot="paged-reader-bar"
          className="sticky bottom-0 z-10 -mx-3.5 mt-8 -mb-10 flex items-center gap-3 border-t border-line bg-well-850 px-3.5 py-3"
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
      )}
    </div>
  );
}
