import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { ActionButton } from '../ui/action-button';
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerFooter,
  DrawerTitle,
} from '../ui/drawer';
import { DetailParts } from './feed/detail-text';
import type { DetailPartsText } from './feed/detail-text';
import type { FinalFocus } from './opener';
import { CONTINUES_FOOT, useScrollCue } from './scroll-cue';
import { PINNED_SHEET_CLASS, SHEET_FOOTER_CLASS, SheetHeader } from './sheet-chrome';

/** What a sheet to read adds: the line under its title, and the item it opens at. */
export type ContentSheetReading = {
  /** One line on what the sheet covers ("Since this task was checked on 21 December"). */
  context?: ReactNode;
  /** The `name` of the `ContentSheetItem` the sheet opens with in view, and focused. */
  openAt?: string | undefined;
};

export type ContentSheetProps = {
  open: boolean;
  onClose: () => void;
  /** Names the sheet: the record or row it shows, as text or with its key set in mono. */
  title: ReactNode;
  /** Where focus goes on close; a function may move focus itself and return nothing. */
  finalFocus?: FinalFocus;
  children: ReactNode;
} & (
  | {
      /**
       * The footer's buttons, in order; one Done that closes the sheet when none are
       * given. A button that closes it is a `ContentSheetClose`.
       */
      actions?: ReactNode;
      reading?: undefined;
    }
  | {
      /**
       * A long text to read: a pinned header and a pinned Done, and the text
       * scrolls between them (MMR-1108).
       */
      reading: ContentSheetReading;
      actions?: undefined;
    }
);

/** A footer button that closes its Content sheet: an outline button, 44 tall. */
export function ContentSheetClose({
  children,
  ...props
}: Omit<ComponentProps<typeof ActionButton>, 'variant'>) {
  return (
    <DrawerClose render={<ActionButton variant="outline" className="min-h-11 px-4" {...props} />}>
      {children}
    </DrawerClose>
  );
}

/**
 * The Sheet surface for content: a sheet from
 * the bottom below `md`, a 440 panel from the right from `md` up, that shows a
 * record's or a row's content and settings. Its settings apply as they
 * change, so by default one Done closes it; a caller may give its own footer
 * actions. Escape and an outside press close it too. Its sides keep the Form
 * sheet's padding: 20 on a phone, 32 from `md` up (DESIGN.md, Sheets).
 *
 * `reading` pins its title and its Done, for a text that runs past the sheet.
 */
export function ContentSheet({
  open,
  onClose,
  title,
  finalFocus,
  actions,
  reading,
  children,
}: ContentSheetProps) {
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DrawerBackdrop />
      {reading === undefined ? (
        <DrawerContent
          size="content"
          finalFocus={finalFocus}
          className="gap-2 px-5 py-4 md:px-8 md:py-6"
        >
          <DrawerTitle className="text-body font-semibold text-ink-bright">{title}</DrawerTitle>
          {children}
          <DrawerFooter>{actions ?? <ContentSheetClose>Done</ContentSheetClose>}</DrawerFooter>
        </DrawerContent>
      ) : (
        <ReadingContent title={title} reading={reading} finalFocus={finalFocus} onClose={onClose}>
          {children}
        </ReadingContent>
      )}
    </Drawer>
  );
}

/** Where an item opens under the header, and the least room it keeps over the footer: the Sheets rule's field gap. */
const ITEM_GAP = 24;

const itemNamed = (within: ParentNode, name: string | undefined): HTMLElement | undefined =>
  name === undefined
    ? undefined
    : [...within.querySelectorAll<HTMLElement>('[data-sheet-item]')].find(
        (item) => item.dataset.sheetItem === name,
      );

/**
 * Scrolls to the item `name`: an item whole in view at the top stays there, as
 * does the first, under what leads the text; any other rests `ITEM_GAP` below
 * the header, or where the scroll ends.
 */
function scrollToItem(scroller: HTMLElement, name: string) {
  const item = itemNamed(scroller, name);
  if (item === undefined) {
    return;
  }
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const { bottom, top } = item.getBoundingClientRect();
  const stays =
    item === scroller.querySelector('[data-sheet-item]') ||
    bottom - origin + ITEM_GAP <= scroller.clientHeight;
  scroller.scrollTop = stays ? 0 : top - origin - ITEM_GAP;
}

/**
 * Drops the drawer's own reveal of a newly focused control, a `scrollBy` on the
 * scroller (as `useRestingBody` does), until the returned undo: for a title
 * taller than the view it would scroll its first lines under the header.
 */
function dropDrawerReveal(scroller: HTMLElement): () => void {
  Object.defineProperty(scroller, 'scrollBy', { configurable: true, value: () => undefined });
  return () => {
    Reflect.deleteProperty(scroller, 'scrollBy');
  };
}

/**
 * Opens the scroller at the item `name`, and holds it there while the text
 * settles (a font, a wording that loads), until the operator's first input.
 */
function useOpenAt(scroller: HTMLElement | null, name: string | undefined) {
  useLayoutEffect(() => {
    if (scroller === null || name === undefined) {
      return undefined;
    }
    const place = () => scrollToItem(scroller, name);
    place();
    const restoreReveal = dropDrawerReveal(scroller);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(scroller);
    if (scroller.firstElementChild !== null) {
      observer?.observe(scroller.firstElementChild);
    }
    const input = new AbortController();
    const release = () => {
      observer?.disconnect();
      restoreReveal();
      input.abort();
    };
    for (const type of ['keydown', 'pointerdown', 'wheel']) {
      scroller.ownerDocument.addEventListener(type, release, {
        capture: true,
        passive: true,
        signal: input.signal,
      });
    }
    return release;
  }, [name, scroller]);
}

/**
 * The reading option's bars and the text between them. While the text overflows
 * it is a named tab stop, so the keyboard can scroll it (WCAG 2.1.1). It keeps
 * 80 of height at least: where the bars would leave it less (large text on a
 * phone held sideways), the whole sheet scrolls, so Done stays in reach.
 */
function ReadingContent({
  title,
  reading,
  finalFocus,
  onClose,
  children,
}: {
  title: ReactNode;
  reading: ContentSheetReading;
  finalFocus: FinalFocus | undefined;
  onClose: () => void;
  children: ReactNode;
}) {
  const { attach, scrolled, continues, overflows } = useScrollCue();
  const { openAt } = reading;
  const body = useRef<HTMLDivElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const hold = useCallback(
    (element: HTMLDivElement | null) => {
      body.current = element;
      setScroller(element);
      attach(element);
    },
    [attach],
  );
  useOpenAt(scroller, openAt);
  const openedHeading = () =>
    body.current === null ? null : (itemNamed(body.current, openAt)?.querySelector('h3') ?? null);
  return (
    <DrawerContent
      size="content"
      initialFocus={openAt === undefined ? undefined : openedHeading}
      finalFocus={finalFocus}
      // At 88% of the viewport its top can sit on part of a pixel, where the layer UI SDK's
      // `will-change` holds draws text and hairlines soft (the preview drops it too).
      className={cn(PINNED_SHEET_CLASS, 'will-change-auto!')}
    >
      <SheetHeader
        slot="content-sheet-header"
        title={title}
        context={reading.context}
        scrolled={scrolled}
        onClose={onClose}
        className="pt-3 md:pt-7"
      />
      <div
        ref={hold}
        data-slot="content-sheet-body"
        {...(overflows ? { 'aria-label': 'Details', role: 'region', tabIndex: 0 } : {})}
        className="min-h-20 flex-1 overflow-y-auto overscroll-contain frame-px-5 pt-6 pb-8 outline-none [overflow-anchor:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent md:frame-px-8 md:pt-8 md:pb-10"
      >
        <div>{children}</div>
      </div>
      <div
        data-slot="content-sheet-footer"
        data-continues={continues ? '' : undefined}
        className={cn('relative z-10', SHEET_FOOTER_CLASS, CONTINUES_FOOT)}
      >
        <DrawerClose
          render={<ActionButton size="form" variant="formOutline" className="max-md:flex-1" />}
        >
          Done
        </DrawerClose>
      </div>
    </DrawerContent>
  );
}

/**
 * One item of a reading sheet's text: a 16 / 24 title, its detail's parts, then
 * its text 12 under them, 32 below the item before it. The sheet opens at it by
 * `name`, and its title takes the opening focus.
 */
export function ContentSheetItem({
  name,
  title,
  detail,
  children,
}: {
  /** Unique within the sheet (a record's ID); never shown. */
  name: string;
  title: string;
  /** Its detail's parts, or one plain line ("Saved 18 December"). */
  detail?: DetailPartsText | string;
  children: ReactNode;
}) {
  const heading = useId();
  return (
    <article
      data-sheet-item={name}
      aria-labelledby={heading}
      className="[[data-sheet-item]+&]:mt-8"
    >
      <h3
        id={heading}
        tabIndex={-1}
        className="m-0 rounded-sm text-base leading-6 font-semibold text-pretty wrap-anywhere text-ink-bright outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
      >
        {title}
      </h3>
      {detail !== undefined && (
        <p className="m-0 text-meta leading-5 text-ink-dim">
          {typeof detail === 'string' ? detail : <DetailParts {...detail} />}
        </p>
      )}
      <div className="mt-3">{children}</div>
    </article>
  );
}
