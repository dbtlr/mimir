import { useCallback } from 'react';
import type { ReactNode, Ref, RefObject } from 'react';

import { cn } from '../../lib/cn';
import { DrawerDescription, DrawerTitle } from '../ui/drawer';
import { CloseIcon } from '../ui/icons';
import { BLOCK_SELECTOR } from './form-block';
import { restsOf, useRestingBody } from './resting-body';
import type { MeasuredRests } from './resting-body';
import { SCROLLED_HEAD } from './scroll-cue';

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

/** How far a negative margin on an element pulls its edge in, in px. */
function pulled(element: Element | null, side: 'marginTop' | 'marginBottom'): number {
  if (element === null) {
    return 0;
  }
  const margin = Number.parseFloat(getComputedStyle(element)[side]);
  return Number.isNaN(margin) ? 0 : Math.max(0, -margin);
}

/**
 * A sheet body's blocks (`BLOCK_SELECTOR`), measured in the body's scroll
 * space, and the rests they make.
 */
export function measureRests(element: HTMLElement): MeasuredRests {
  const origin = element.getBoundingClientRect().top - element.scrollTop;
  const blocks = [...element.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)];
  const extents = blocks.map((block) => {
    const rect = block.getBoundingClientRect();
    const first = block.firstElementChild;
    return {
      bottom:
        rect.bottom -
        origin -
        Math.max(pulled(block, 'marginBottom'), pulled(first, 'marginBottom')),
      top: rect.top - origin + Math.max(pulled(block, 'marginTop'), pulled(first, 'marginTop')),
    };
  });
  const content = element.lastElementChild;
  const last = blocks.at(-1);
  const contentFollows =
    content !== null &&
    last !== undefined &&
    content.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom > 1;
  const topPadding = Number.parseFloat(getComputedStyle(element).paddingTop);
  const rests = restsOf(extents, contentFollows, Number.isNaN(topPadding) ? 0 : topPadding);
  return { blocks, extents, origin, rests };
}

/**
 * The px row the body clips off its top. At a rest the next label sits 24
 * below the header, so a focused field scrolled away above would paint its 1px
 * outline on the header line; the clip hides it. Before any scroll that row is
 * padding, and focus scrolling counts it as hidden, so a focused control's
 * outline always lands below it.
 */
const BODY_TOP_CLIP = 1;

/** Point a ref the caller owns at the element it was given. */
function holdElement(ref: RefObject<HTMLDivElement | null>, element: HTMLDivElement | null) {
  ref.current = element;
}

/**
 * The scrolling body between a sheet's bars: 24 top, 32 bottom, and 20 sides
 * on a phone, 32, 40, and 32 from `md` up, its blocks 24 apart. It rests by
 * the Sheets rule (`useRestingBody`) over its blocks, and mounts with the
 * sheet's content, so it measures what is shown. The bottom padding is in px,
 * as the field gap it rests by is: at twice the text size a rem one pushed the
 * end of a short sheet's scroll past its last rest and cut a label.
 */
export function SheetBody({
  body,
  slot,
  scrollerRef,
  children,
}: {
  body: RefObject<HTMLDivElement | null>;
  /** The body's `data-slot` ("form-sheet-body"). */
  slot: string;
  /** The scroll cue's ref (`useScrollCue`), when the sheet's header or footer shows the cue. */
  scrollerRef?: (body: HTMLDivElement | null) => void;
  children: ReactNode;
}) {
  const room = useRestingBody({ body, measure: measureRests, topClip: BODY_TOP_CLIP });
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      holdElement(body, element);
      scrollerRef?.(element);
    },
    [body, scrollerRef],
  );
  return (
    <div
      ref={ref}
      data-slot={slot}
      style={{
        clipPath: `inset(${String(BODY_TOP_CLIP)}px 0 0 0)`,
        ...(room > 0 ? { paddingBottom: `calc(var(--sheet-body-end) + ${String(room)}px)` } : {}),
      }}
      className="relative min-h-0 flex-1 overflow-y-auto frame-px-5 pt-6 pb-(--sheet-body-end) [--sheet-body-end:32px] md:frame-px-8 md:pt-8 md:[--sheet-body-end:40px]"
    >
      <div className="flex flex-col gap-6">{children}</div>
    </div>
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
        'relative z-10 flex shrink-0 items-start gap-3 border-b border-line bg-well-850 frame-pr-2 pb-5 frame-pl-5 md:frame-pr-6 md:frame-pl-8',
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
      <SheetClose disabled={closeDisabled} onClick={onClose} className="-my-2 md:-my-1" />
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
