import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, Ref, RefObject } from 'react';

import { cn } from '../../lib/cn';
import { DrawerDescription, DrawerTitle } from '../ui/drawer';
import { CloseIcon } from '../ui/icons';
import { BLOCK_SELECTOR } from './form-block';
import { headerPins } from './header-pins';
import { FIELD_GAP, firstViewEnd, restsOf, useRestingBody } from './resting-body';
import type { MeasuredRests } from './resting-body';
import { CONTINUES_FOOT, SCROLLED_HEAD, useScrollCue } from './scroll-cue';

/*
 * The chrome the Form sheet, the Filter sheet, and the Content sheet's reading
 * option share (DESIGN.md, Sheets): the pinned header and its close, the
 * form's scrolling body that rests on whole blocks, the footer bar, and the
 * surface of a content-sized sheet with pinned bars.
 */

/**
 * The surface of a content-sized sheet whose bars are pinned: no padding of its
 * own, and on a phone the grip 12 from the top, the sheet seam over the scrim,
 * and in light the upward shadow, as on the preview's bottom sheet.
 */
export const PINNED_SHEET_CLASS =
  'gap-0 p-0 data-[side=bottom]:border-sheet-seam data-[side=bottom]:pt-4 data-[side=bottom]:pb-0 light:data-[side=bottom]:elevation-sheet-up';

/** The px of a computed length, or `fallback` when it is not one (no layout). */
function px(value: string, fallback = 0): number {
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/** How far a negative margin on an element pulls its edge in, in px. */
function pulled(element: Element | null, side: 'marginTop' | 'marginBottom'): number {
  return element === null ? 0 : Math.max(0, -px(getComputedStyle(element)[side]));
}

/** A sheet body's own end padding, whatever room its scroll adds or takes. */
const endPaddingOf = (body: Element): number =>
  px(getComputedStyle(body).getPropertyValue('--sheet-body-end'), FIELD_GAP);

/**
 * A sheet's blocks (`BLOCK_SELECTOR`), measured in the scroll space of
 * `element`, and the rests they make. `element` is the body, or the scroller
 * around it when the whole sheet scrolls: that scroll ends at the footer, which
 * is a rest, so it takes no room.
 */
export function measureRests(element: HTMLElement): MeasuredRests {
  const origin = element.getBoundingClientRect().top - element.scrollTop;
  // The grip's ground covers the top of a bottom sheet that scrolls whole.
  const ground = element.parentElement?.querySelector<HTMLElement>(
    ':scope > [data-slot="sheet-grip-ground"]',
  );
  const topCover = ground?.offsetHeight ?? 0;
  const blocks = [...element.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)];
  const extents = blocks.map((block) => {
    const rect = block.getBoundingClientRect();
    const first = block.firstElementChild;
    return {
      bottom:
        rect.bottom -
        origin -
        Math.max(pulled(block, 'marginBottom'), pulled(first, 'marginBottom')),
      top:
        rect.top -
        origin -
        topCover +
        Math.max(pulled(block, 'marginTop'), pulled(first, 'marginTop')),
    };
  });
  const body = element.querySelector('[data-sheet-body]') ?? element;
  const content = body.lastElementChild;
  const last = blocks.at(-1);
  const contentFollows =
    content !== null &&
    last !== undefined &&
    content.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom > 1;
  const topPadding = px(getComputedStyle(element).paddingTop);
  const rests = restsOf(extents, contentFollows, topPadding);
  const measured = { blocks, extents, origin, topCover, topPadding };
  if (body !== element) {
    const naturalEnd = element.scrollHeight - element.clientHeight;
    // No bar stands under a field here, so one whole in view needs no clearance to stay.
    return { ...measured, endPadding: 0, naturalEnd, rests: [...rests, naturalEnd] };
  }
  const endPadding = endPaddingOf(body);
  const contentEnd = (content?.getBoundingClientRect().bottom ?? origin) - origin;
  const naturalEnd = Math.round(contentEnd + endPadding) - element.clientHeight;
  return { ...measured, endPadding, naturalEnd, rests };
}

/**
 * The px row the body clips off its top. At a rest the next label sits 24
 * below the header, so a focused field scrolled away above would paint its 1px
 * outline on the header line; the clip hides it. Before any scroll that row is
 * padding, and focus scrolling counts it as hidden, so a focused control's
 * outline always lands below it.
 */
const BODY_TOP_CLIP = 1;

/** One field of one line, in rem: its 20 label, 8, and its 44 control. */
const LEAST_FIELD = 4.5;

/** Where a scroll stands: the first field in view, and how far its top is from the view's. */
type Place = { block: Element; offset: number };

/** How far below the top of `scroller`'s view `block` starts; negative once it has gone past. */
const offsetIn = (scroller: Element, block: Element): number =>
  block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

/** The place `scroller` stands at; none at its top, where a sheet stays, its header in view. */
function placeIn(scroller: Element): Place | null {
  const { top } = scroller.getBoundingClientRect();
  const block =
    scroller.scrollTop === 0
      ? undefined
      : [...scroller.querySelectorAll(BLOCK_SELECTOR)].find(
          (each) => each.getBoundingClientRect().bottom > top,
        );
  return block === undefined ? null : { block, offset: offsetIn(scroller, block) };
}

/** The parts of a sheet that `useSheetPins` measures. */
type SheetParts = Record<
  'scroller' | 'header' | 'bodyRef' | 'footer',
  RefObject<HTMLDivElement | null>
>;

/**
 * The height of a sheet's fields to the end of the last one's tap row, which a negative margin can
 * set past the content's own box: the same whether or not that margin is dropped below.
 */
function heightOf(content: Element): number {
  const { bottom, top } = content.getBoundingClientRect();
  const last = content.lastElementChild?.getBoundingClientRect().bottom ?? bottom;
  return Math.max(bottom, last) - top;
}

/**
 * Whether a sheet's header and footer stay put (DESIGN.md, Sheets, Large
 * text): they do while they leave the body its least view, the gap a rest
 * keeps, one field of one line, and the end padding. A sheet with no layout
 * yet keeps them. As that changes, `restore` gives the part that scrolls next
 * the scroll that keeps the fields where they were, until that part scrolls.
 */
function useSheetPins({ scroller: scrollerRef, header, bodyRef, footer }: SheetParts): {
  pinned: boolean;
  restore: (pinned: boolean) => void;
} {
  const [pinned, setPinned] = useState(true);
  const place = useRef<Place | null>(null);
  const was = useRef(true);
  useLayoutEffect(() => {
    const room = scrollerRef.current;
    const head = header.current;
    const fields = bodyRef.current;
    const foot = footer.current;
    const content = fields?.firstElementChild;
    if (room === null || head === null || fields === null || foot === null || !content) {
      return undefined;
    }
    // The place at the last scroll of whichever part scrolls, by its field: the resize that changes
    // the choice can wrap the fields anew, so a count of pixels would name another place.
    let last: Place | null = null;
    const sizeNow = () => `${String(room.clientWidth)}x${String(room.clientHeight)}`;
    let size = sizeNow();
    const readScroll = () => {
      place.current = null;
      // A resize clamps the scroll before the sheet is judged; that is not the operator's place.
      if (sizeNow() === size) {
        last = placeIn(was.current ? fields : room);
      }
    };
    const pin = (next: boolean) => {
      if (next !== was.current) {
        place.current = last;
        was.current = next;
      }
      size = sizeNow();
      setPinned(next);
    };
    const decide = () => {
      if (head.offsetHeight === 0) {
        pin(true);
        return;
      }
      // A first view that ends early (`useFirstView`) shortens the sheet; the room is what it could take.
      const cap = fields.style.maxHeight;
      fields.style.maxHeight = '';
      const available = room.clientHeight - foot.offsetHeight;
      fields.style.maxHeight = cap;
      const end = endPaddingOf(fields);
      const rem = px(getComputedStyle(fields.ownerDocument.documentElement).fontSize);
      pin(
        headerPins({
          body: px(getComputedStyle(fields).paddingTop) + heightOf(content) + end,
          header: head.offsetHeight,
          minBody: FIELD_GAP + LEAST_FIELD * rem + end,
          room: available,
        }),
      );
    };
    decide();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    fields.addEventListener('scroll', readScroll, { passive: true });
    room.addEventListener('scroll', readScroll, { passive: true });
    const observer = new ResizeObserver(decide);
    for (const part of [room, head, foot, content]) {
      observer.observe(part);
    }
    return () => {
      fields.removeEventListener('scroll', readScroll);
      room.removeEventListener('scroll', readScroll);
      observer.disconnect();
    };
  }, [scrollerRef, header, bodyRef, footer]);
  const restore = useCallback(
    (at: boolean) => {
      const next = at ? bodyRef.current : scrollerRef.current;
      if (next !== null && place.current !== null) {
        const { block, offset } = place.current;
        next.scrollTop += offsetIn(next, block) - offset;
      }
    },
    [bodyRef, scrollerRef],
  );
  return { pinned, restore };
}

/**
 * Ends the body of a sheet that fits its content a field gap below the last
 * field that fits whole, when the fields run past the sheet's cap, so the
 * first view never cuts a field at the footer and the next shows on scroll.
 */
function useFirstView(bodyRef: RefObject<HTMLDivElement | null>, on: boolean) {
  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (element === null || !on || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const fit = () => {
      // Measure the room the sheet gives the body uncapped, then cap it.
      element.style.maxHeight = '';
      const available = element.clientHeight;
      const end =
        element.scrollHeight > available
          ? firstViewEnd(measureRests(element).extents, available)
          : undefined;
      element.style.maxHeight = end === undefined ? '' : `${String(end)}px`;
    };
    fit();
    // A fit inside the observer's own callback resizes what it observes, which raises
    // a ResizeObserver loop error, so the observer fits on the next frame.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    const content = element.firstElementChild;
    if (content !== null) {
      observer.observe(content);
    }
    const view = element.ownerDocument.defaultView;
    view?.addEventListener('resize', fit);
    // The sheet is sized to the visible viewport, which can change alone (a zoom, a bar).
    view?.visualViewport?.addEventListener('resize', fit);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      view?.removeEventListener('resize', fit);
      view?.visualViewport?.removeEventListener('resize', fit);
      // A sheet that crosses `md` while open becomes a full-height panel, uncapped.
      element.style.maxHeight = '';
    };
  }, [bodyRef, on]);
}

/**
 * A sheet's header, its scrolling body, and its footer. The body is 24 top, 32
 * bottom, and 20 sides on a phone, 32, 40, and 32 from `md` up, its blocks 24
 * apart, and it rests by the Sheets rule (`useRestingBody`) over them. The
 * bottom padding is in px, as the field gap it rests by is: at twice the text
 * size a rem one pushed the end of a short sheet's scroll past its last rest
 * and cut a label.
 *
 * The header and footer stay put while the body has its least view
 * (`useSheetPins`); else the whole sheet scrolls. Only classes change between
 * the two, so a field keeps its focus and its text.
 */
export function SheetFrame({
  body,
  slot,
  header,
  footer,
  fitsContent = false,
  children,
}: {
  body: RefObject<HTMLDivElement | null>;
  /** The body's `data-slot` ("form-sheet-body"). */
  slot: string;
  /** The header; a function is told whether text has scrolled under it (the scroll cue). */
  header: ReactNode | ((scrolled: boolean) => ReactNode);
  /** The footer; a function is told whether text runs on under it (the scroll cue). */
  footer: ReactNode | ((continues: boolean) => ReactNode);
  /** The sheet is as tall as its content, up to a cap (a phone's Filter sheet), so its first view ends between fields. */
  fitsContent?: boolean;
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const { pinned, restore } = useSheetPins({
    bodyRef: body,
    footer: foot,
    header: head,
    scroller,
  });
  const scrolls = pinned ? body : scroller;
  const topClip = pinned ? BODY_TOP_CLIP : 0;
  const room = useRestingBody({
    body: scrolls,
    head: pinned ? undefined : head,
    measure: measureRests,
    topClip,
  });
  // Again once the pinned body has its end room: near the end the place is past its scroll until then.
  useLayoutEffect(() => {
    restore(pinned);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the room is what the second run waits for
  }, [restore, pinned, room]);
  useFirstView(body, fitsContent && pinned);
  const { attach, continues, scrolled } = useScrollCue();
  useLayoutEffect(() => {
    attach(scrolls.current);
  }, [attach, scrolls]);
  return (
    <>
      {fitsContent && !pinned && (
        // The grip's ground, over the scroller's top only while text is scrolled under it: at the
        // top it would cover the header's Close and its ring.
        <div
          aria-hidden
          data-slot="sheet-grip-ground"
          className={cn(
            'pointer-events-none relative z-20 -mb-3 h-3 shrink-0',
            scrolled && 'border-b border-ink-ghost bg-well-850 light:border-line-bright',
          )}
        />
      )}
      <div
        ref={scroller}
        data-slot="sheet-scroller"
        data-pinned={pinned ? '' : undefined}
        className={cn('flex min-h-0 flex-1 flex-col', !pinned && 'overflow-y-auto')}
      >
        <div className={pinned ? 'flex min-h-0 flex-1 flex-col' : undefined}>
          <div ref={head} className="shrink-0">
            {typeof header === 'function' ? header(pinned && scrolled) : header}
          </div>
          <div
            ref={body}
            data-slot={slot}
            data-sheet-body=""
            style={
              pinned
                ? {
                    clipPath: `inset(${String(topClip)}px 0 0 0)`,
                    ...(room === 0
                      ? {}
                      : { paddingBottom: `calc(var(--sheet-body-end) + ${String(room)}px)` }),
                  }
                : undefined
            }
            className={cn(
              'relative frame-px-5 pt-6 pb-(--sheet-body-end) [--sheet-body-end:32px] md:frame-px-8 md:pt-8 md:[--sheet-body-end:40px]',
              pinned && 'min-h-0 flex-1 overflow-y-auto',
            )}
          >
            {/* The end padding is measured from a last choice row's tap row. Pinned, the end's room
              covers the row's pulled-back margin; a sheet that scrolls whole adds none. */}
            <div
              className={cn(
                'flex flex-col gap-6',
                !pinned && '[&>[data-form-block]:last-child]:mb-0',
              )}
            >
              {children}
            </div>
          </div>
          <div ref={foot} className="shrink-0">
            {typeof footer === 'function' ? footer(pinned && continues) : footer}
          </div>
        </div>
      </div>
    </>
  );
}

/** A sheet's close in its header: a 44 target with a 20 glyph on a phone, 36 and 18 from `md` up. */
export function SheetClose({
  onClick,
  disabled,
  className,
}: {
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label="Close"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-line hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40 md:size-9',
        className,
      )}
    >
      <CloseIcon className="size-5 md:size-[18px]" />
    </button>
  );
}

/**
 * A sheet's pinned header: a 21 / 28 title that wraps, a context line 4 under
 * it, and the close, centred on the title's first line. The caller's
 * `className` sets its top padding, which depends on the sheet's top edge.
 */
export function SheetHeader({
  slot,
  title,
  context,
  scrolled,
  onClose,
  closeDisabled,
  titleRef,
  titleTabIndex,
  className,
}: {
  /** The header's `data-slot` ("form-sheet-header"). */
  slot: string;
  title: ReactNode;
  context?: ReactNode;
  /** The scroll cue: text has scrolled under the header (`useScrollCue`). */
  scrolled: boolean;
  onClose: () => void;
  closeDisabled?: boolean;
  titleRef?: Ref<HTMLHeadingElement>;
  titleTabIndex?: number | undefined;
  className: string;
}) {
  return (
    <header
      data-slot={slot}
      data-scrolled={scrolled ? '' : undefined}
      className={cn(
        'relative z-10 flex shrink-0 items-start gap-[12px] border-b border-line bg-well-850 frame-pr-2 pb-5 frame-pl-5 md:frame-pr-6 md:frame-pl-8',
        className,
        SCROLLED_HEAD,
      )}
    >
      <div className="min-w-0 flex-1">
        <DrawerTitle
          ref={titleRef}
          tabIndex={titleTabIndex}
          className="rounded-sm text-header leading-7 font-semibold tracking-[-0.01em] wrap-anywhere text-ink-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {title}
        </DrawerTitle>
        {context !== undefined && (
          <DrawerDescription className="mt-1 text-meta leading-5 text-ink-dim [&_.font-mono]:text-inherit">
            {context}
          </DrawerDescription>
        )}
      </div>
      {/* Large text grows the glyph, never the target past 44, so the title keeps the room. Its
        margins centre it on the title's first line and keep the glyph on the content's edge. */}
      <SheetClose
        disabled={closeDisabled}
        onClick={onClose}
        className="mr-[calc(1.375rem-22px)] my-[calc((1.75rem-44px)/2)] size-[44px] md:mr-0 md:my-[calc((1.75rem-min(2.25rem,44px))/2)] md:size-[min(2.25rem,44px)]"
      />
    </header>
  );
}

/**
 * A sheet's footer bar: a `line` hairline above, 12 top and 12 plus the
 * home-indicator inset below on a phone, its buttons 12 apart; from `md` up 16 top
 * and 16 plus that inset below (a phone held sideways has one), the buttons
 * at the right. They wrap where large text leaves one row too short.
 */
export const SHEET_FOOTER_CLASS =
  'flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-well-850 frame-px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:justify-end md:frame-px-8 md:pt-4 md:pb-[calc(1rem+env(safe-area-inset-bottom))]';

/** The footer of a sheet to read, for the element with `data-continues`: text that runs on under it says so. */
export const READING_FOOTER_CLASS = cn(SHEET_FOOTER_CLASS, 'relative z-10', CONTINUES_FOOT);

/**
 * A button in a sheet's footer: one that does not fit beside the others takes
 * its own row, and a label longer than that row wraps. On a phone the buttons
 * of a row share it in equal parts.
 */
export const SHEET_FOOTER_BUTTON =
  'h-auto min-h-11 max-w-full py-2.5 text-center whitespace-normal max-md:min-w-fit max-md:flex-1';
