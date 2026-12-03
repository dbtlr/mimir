import { Link } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';

import { cn } from '../../../lib/cn';
import { ActionButton, actionButtonVariants } from '../../ui/action-button';
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle, useDrawerSide } from '../../ui/drawer';
import { CloseIcon } from '../../ui/icons';
import type { FinalFocus } from '../opener';
import { restsOf, useRestingBody } from '../resting-body';
import type { BlockExtent, MeasuredRests } from '../resting-body';
import { useScrollCue } from '../scroll-cue';
import { tabSequence } from '../tab-sequence';
import type { FeedLink } from './link';
import { useReportDesktopPreview } from './preview-open';
import { FeedStatusLine } from './status-line';

/** One fact in a preview's definition list. */
export type PreviewFact = { label: string; value: ReactNode };

/**
 * The card's one action, which the preview offers as its one solid button.
 * The panel closes as it runs, and `onAction` gets the selected card's own
 * button: when the action leaves the panel for another surface (a bundle's
 * walkthrough), that button is the surface's opener. It gets the footer
 * button that ran it too, from the press itself: a click in Safari focuses
 * no button (WebKit bug 22261), so a refused write returns focus there
 * (MMR-789).
 */
export type PreviewAction = {
  label: string;
  /** The accessible name, when the label alone does not say what it acts on ("Answer HUGI-15"). */
  name?: string;
  onAction: (cardButton: HTMLElement | null, control: HTMLElement) => void;
  /**
   * The action cannot run now (offline, or its write in flight): it stays
   * focusable and `aria-disabled`, and a press does nothing (MMR-721).
   */
  disabled?: boolean;
  /** A write that runs in place: the preview stays open while it is in flight (MMR-721). */
  keepsOpen?: boolean;
};

/**
 * What a preview shows (ADR 0019, MMR-720 and MMR-873 refinements), from the
 * feature: the card's status line and title, the reason the item is here in
 * complete sentences, optional text after it (a seed's, cut at a sentence's
 * end), the facts that matter, the card's action, and where Open leads.
 */
export type Preview = {
  lead: ReactNode;
  id?: string;
  /** What follows the ID, as the card shows it: the project's name, or a seed's origin. */
  project?: ReactNode;
  age?: string;
  title: string;
  /**
   * Why the item is here. A task's preview has one only when its card waits on
   * the operator (the needs-you set); a seed's, a bundle's, and a stopped
   * delivery's always do.
   */
  reason?: ReactNode;
  /** The text after the reason; it shows only with one. */
  text?: ReactNode;
  facts?: readonly PreviewFact[];
  open: FeedLink;
  /** The ID Open leads to when the header names no record (a delivery's bundle), for Open's name. */
  openId?: string;
  action?: PreviewAction;
};

/** Open's accessible name: "Open" and the ID it leads to, the record's own or the bundle's destination. */
function openName({ id, openId }: Preview): string | undefined {
  const target = id ?? openId;
  return target === undefined ? undefined : `Open ${target}`;
}

/**
 * A relation in a fact (a parent, a dependency, a bundle's task): plain text,
 * its ID then its title, or its ID alone when the fact carries no title.
 */
export function PreviewRelation({ id, title }: { id: string; title?: string }) {
  return (
    <span className="block not-first:mt-1">
      <span
        className={cn(
          'font-mono text-ink-dim [font-size-adjust:var(--mono-adjust)]',
          title !== undefined && 'mr-1.5',
        )}
      >
        {id}
      </span>
      {title !== undefined && <> {title}</>}
    </span>
  );
}

export type PreviewPanelProps = {
  open: boolean;
  onClose: () => void;
  preview: Preview | undefined;
  /** Which preview the panel shows, one per opener (one record can have a card in two sections); each mounts its content afresh. */
  shownKey: string | undefined;
  /** Where focus goes on close: the card that opened the preview. */
  finalFocus?: FinalFocus;
};

/** A button in the footer: on a phone it shares the row in equal tracks and wraps its label. */
const FOOTER_BUTTON =
  'max-md:h-auto max-md:min-h-11 max-md:min-w-0 max-md:px-3 max-md:py-2.5 max-md:text-center max-md:whitespace-normal';

/**
 * The preview panel (ADR 0019, MMR-720 and MMR-873 refinements): a feed card's
 * key facts, its one action, and Open, in a modal Drawer at every width. Below
 * `md` a bottom sheet over the overlay scrim that fits its content up to 88% of
 * the visible viewport; from `md` up a 520 drawer from the top bar's bottom,
 * over a lighter scrim of its own, so opening it moves nothing on the page.
 * Focus goes to the title on open and back to the opener on close, and the
 * drawer holds it between. The header and footer stay put and only the body
 * scrolls, unless the pinned header would leave the body too little room
 * (`headerPins`): then the header scrolls with the body and only the footer
 * stays. It reads no data; a `FeedPreview` usually drives it.
 */
export function PreviewPanel({ open, onClose, preview, shownKey, finalFocus }: PreviewPanelProps) {
  const desktop = useDrawerSide() === 'right';
  const title = useRef<HTMLHeadingElement>(null);
  const shown = open && preview !== undefined;
  useReportDesktopPreview(shown && desktop);

  return (
    <Drawer
      open={shown}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DrawerBackdrop size="preview" />
      <DrawerContent
        size="preview"
        initialFocus={() => title.current}
        finalFocus={finalFocus}
        className="gap-0 overflow-hidden p-0 data-[side=bottom]:pb-0"
      >
        {preview !== undefined && (
          <PreviewContent
            key={shownKey}
            open={open}
            preview={preview}
            title={title}
            onClose={onClose}
          />
        )}
      </DrawerContent>
    </Drawer>
  );
}

/**
 * Shift+Tab from the title goes to the drawer's last control. The title sits
 * out of the tab order (`tabindex="-1"`), so UI SDK's focus trap does not wrap
 * from it, and the browser would carry focus out of the page.
 */
function wrapBackFromTitle(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab' || !event.shiftKey) {
    return;
  }
  const drawer = event.currentTarget.closest<HTMLElement>('[data-slot="drawer-content"]');
  const last = drawer === null ? undefined : tabSequence(drawer, { backward: true }).at(-1);
  if (last !== undefined) {
    event.preventDefault();
    last.focus();
  }
}

/** The heights `headerPins` weighs, in px. */
export type PinRoom = {
  /** The room under the grip and above the footer, inside the cap. */
  room: number;
  /** The header's height. */
  header: number;
  /** The body's full height, its padding included, as it would scroll. */
  body: number;
  /** The least the body may show: its own padding and two lines of the reason. */
  minBody: number;
};

/**
 * Whether the preview's header stays pinned above the scrolling body
 * (DESIGN.md, Preview panel, Height). It does while everything fits, and
 * while, pinned, it leaves the body at least `minBody`. Past that (a long
 * title at a large text size on a short viewport) the header scrolls with the
 * body, so the footer keeps its place whole. The room it weighs is the same
 * pinned or not, so the choice never flips back and forth.
 */
export function headerPins({ room, header, body, minBody }: PinRoom): boolean {
  return header + body <= room + 1 || room - header >= minBody;
}

/** The px of a computed length, or `fallback` when it is not one (no layout). */
function px(value: string, fallback = 0): number {
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/**
 * Measures `headerPins` as the panel resizes: the scroller's room, the
 * header, and the body's content. A panel with no layout yet (a header with
 * no height) keeps the header pinned.
 */
function useHeaderPin({
  scroller,
  header,
  body,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  header: RefObject<HTMLElement | null>;
  body: RefObject<HTMLDivElement | null>;
}): boolean {
  const [pinned, setPinned] = useState(true);
  useLayoutEffect(() => {
    const room = scroller.current;
    const head = header.current;
    const scrolling = body.current;
    if (room === null || head === null || scrolling === null) {
      return undefined;
    }
    const decide = () => {
      if (head.offsetHeight === 0) {
        setPinned(true);
        return;
      }
      const style = getComputedStyle(scrolling);
      // The bottom room the resting rules add is not the body's own: it goes when nothing scrolls.
      const restRoom = px(scrolling.dataset.room ?? '');
      const reason = scrolling.querySelector('[data-slot="preview-reason"]');
      const line = reason === null ? 0 : px(getComputedStyle(reason).lineHeight);
      const minBody = px(style.paddingTop) + px(style.paddingBottom) - restRoom + 2 * line;
      setPinned(
        headerPins({
          body: scrolling.scrollHeight - restRoom,
          header: head.offsetHeight,
          minBody,
          room: room.clientHeight,
        }),
      );
    };
    decide();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(decide);
    observer.observe(room);
    observer.observe(head);
    const content = scrolling.firstElementChild;
    if (content !== null) {
      observer.observe(content);
    }
    return () => {
      observer.disconnect();
    };
  }, [scroller, header, body]);
  return pinned;
}

/**
 * The header, body, and footer of one record's preview. The scroller holds the
 * header and the body: pinned, it clips and only the body scrolls under the
 * header; unpinned (`headerPins`), it scrolls itself, header and body together.
 * The scroll cue and the resting rules follow whichever one scrolls.
 */
function PreviewContent({
  open,
  preview,
  title,
  onClose,
}: {
  open: boolean;
  preview: Preview;
  title: RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const pinned = useHeaderPin({ body, header, scroller });
  const scrolls = pinned ? body : scroller;
  const room = useRestingBody({ body: scrolls, head: header, measure: measureRests });
  const { attach, scrolled, continues, overflows } = useScrollCue();
  const { action } = preview;

  useLayoutEffect(() => {
    attach(scrolls.current);
  }, [attach, scrolls]);

  // The title takes focus on a touch's open too, where UI SDK would focus the drawer itself.
  useEffect(() => {
    if (open) {
      title.current?.focus({ preventScroll: true });
    }
  }, [open, title]);

  return (
    <>
      <div
        ref={scroller}
        data-slot="preview-scroller"
        data-pinned={pinned ? '' : undefined}
        className={cn(
          'flex min-h-0 flex-1 flex-col overscroll-contain',
          pinned ? 'overflow-hidden' : 'overflow-y-auto',
        )}
      >
        <div className={pinned ? 'flex min-h-0 flex-1 flex-col' : undefined}>
          <header
            ref={header}
            // Unpinned, the header scrolls away itself: it casts no shadow on the body.
            data-scrolled={pinned && scrolled ? '' : undefined}
            className="relative z-10 shrink-0 border-b border-line bg-well-850 pt-3 pr-14 pb-4 pl-5 transition-shadow data-scrolled:elevation-edge md:pt-7 md:pr-16 md:pb-5 md:pl-8"
          >
            <FeedStatusLine
              lead={preview.lead}
              recordId={preview.id}
              project={preview.project}
              age={preview.age}
              className="mb-2 leading-5"
            />
            <DrawerTitle
              ref={title}
              tabIndex={-1}
              onKeyDown={wrapBackFromTitle}
              className="m-0 rounded text-dossier leading-6 font-semibold text-pretty text-ink-bright wrap-anywhere outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
            >
              {preview.title}
            </DrawerTitle>
            <button
              type="button"
              aria-label="Close preview"
              data-slot="preview-close"
              onClick={onClose}
              className="absolute top-0 right-2 inline-flex size-11 items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-line hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:top-5 md:right-5.5 md:size-9"
            >
              <CloseIcon className="size-5 md:size-4.5" />
            </button>
          </header>
          <PreviewBody bodyRef={body} pinned={pinned} room={room} overflows={overflows}>
            {preview.reason !== undefined && (
              <div data-slot="preview-prose">
                <div
                  data-slot="preview-reason"
                  className="text-base leading-[1.5625rem] text-pretty text-ink-bright [&_b]:font-semibold [&_strong]:font-semibold"
                >
                  {preview.reason}
                </div>
                {preview.text !== undefined && (
                  <div data-slot="preview-text" className="mt-3 text-body text-pretty text-ink">
                    {preview.text}
                  </div>
                )}
              </div>
            )}
            {preview.facts !== undefined && preview.facts.length > 0 && (
              // A hairline separates it from a block above; leading the body, it has none.
              <dl className="mb-0 grid grid-cols-[104px_minmax(0,1fr)] gap-x-4 gap-y-3.5 not-first:mt-5 not-first:border-t not-first:border-line not-first:pt-5">
                {preview.facts.map((fact) => (
                  <div
                    key={fact.label}
                    data-slot="preview-fact"
                    className="col-span-2 grid grid-cols-subgrid"
                  >
                    <dt className="pt-px text-meta leading-5 text-ink-dim">{fact.label}</dt>
                    <dd className="m-0 text-body leading-[1.375rem] text-ink-bright wrap-anywhere">
                      {fact.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </PreviewBody>
        </div>
      </div>
      <div
        data-slot="preview-footer"
        data-continues={continues ? '' : undefined}
        className={cn(
          'relative z-10 grid shrink-0 gap-3 border-t border-line bg-well-850 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] transition-[box-shadow,border-color] data-continues:border-ink-ghost data-continues:elevation-edge-up light:data-continues:border-line-bright md:flex md:justify-end md:px-8 md:py-4',
          action === undefined ? 'grid-cols-1' : 'grid-cols-2',
        )}
      >
        <Link
          {...preview.open}
          aria-label={openName(preview)}
          className={cn(
            actionButtonVariants({ size: 'form', variant: 'formOutline' }),
            FOOTER_BUTTON,
          )}
        >
          Open
        </Link>
        {action !== undefined && (
          <ActionButton
            size="form"
            variant="action"
            aria-label={action.name}
            aria-disabled={action.disabled === true ? true : undefined}
            onClick={(event) => {
              if (action.disabled === true) {
                return;
              }
              if (action.keepsOpen !== true) {
                onClose();
              }
              action.onAction(null, event.currentTarget);
            }}
            className={FOOTER_BUTTON}
          >
            {action.label}
          </ActionButton>
        )}
      </div>
    </>
  );
}

/** The fact list's top hairline, which a rest hides with the prose above it. */
const HAIRLINE = 1;

/**
 * The body's blocks and their rests (`restsOf`): the reason and the text after
 * it as one block, since the text carries on from the reason, then each fact.
 * The prose block runs on to the fact list's hairline, so the first fact's rest
 * hides that hairline whole, as a form's rest hides a group heading.
 */
function measureRests(element: HTMLElement): MeasuredRests {
  const origin = element.getBoundingClientRect().top - element.scrollTop;
  const prose = element.querySelector('[data-slot="preview-prose"]');
  const facts = [...element.querySelectorAll('[data-slot="preview-fact"]')];
  const list = element.querySelector('dl');
  const extentOf = (block: Element): BlockExtent => {
    const rect = block.getBoundingClientRect();
    return { bottom: rect.bottom - origin, top: rect.top - origin };
  };
  const blocks = prose === null ? facts : [prose, ...facts];
  const extents = blocks.map(extentOf);
  const [first] = extents;
  if (prose !== null && list !== null && first !== undefined) {
    first.bottom = list.getBoundingClientRect().top - origin + HAIRLINE;
  }
  const topPadding = Number.parseFloat(getComputedStyle(element).paddingTop);
  const rests = restsOf(extents, false, Number.isNaN(topPadding) ? 0 : topPadding);
  return { blocks, extents, origin, rests };
}

/**
 * The body, the part that scrolls while the header is pinned. It rests by the
 * Sheets rule (`useRestingBody`, in `PreviewContent`, which adds its bottom
 * `room`): a scroll left mid-way stays, the end of its scroll rests on a whole
 * fact, and a control the keyboard focuses out of view scrolls to a rest that
 * shows it whole. Unpinned, it scrolls with the header instead, by the same
 * rules. While its content overflows it is a named tab stop, between Close and
 * the footer, so the keyboard can scroll it (WCAG 2.1.1).
 */
function PreviewBody({
  bodyRef,
  pinned,
  room,
  overflows,
  children,
}: {
  bodyRef: RefObject<HTMLDivElement | null>;
  pinned: boolean;
  room: number;
  overflows: boolean;
  children: ReactNode;
}) {
  return (
    <div
      ref={bodyRef}
      data-slot="preview-body"
      data-room={room > 0 ? room : undefined}
      {...(overflows ? { 'aria-label': 'Details', role: 'region', tabIndex: 0 } : {})}
      style={room > 0 ? { paddingBottom: `calc(var(--preview-body-end) + ${String(room)}px)` } : {}}
      className={cn(
        'outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent px-5 pt-6 pb-(--preview-body-end) [--preview-body-end:2rem] md:px-8 md:pt-8 md:[--preview-body-end:2.5rem]',
        pinned ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain' : 'shrink-0',
      )}
    >
      <div>{children}</div>
    </div>
  );
}
