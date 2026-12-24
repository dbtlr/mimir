import { Link } from '@tanstack/react-router';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, ReactNode, RefObject } from 'react';

import { cn } from '../../../lib/cn';
import { ActionButton, HeldWhy, actionButtonVariants } from '../../ui/action-button';
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle, useDrawerSide } from '../../ui/drawer';
import { CloseIcon } from '../../ui/icons';
import { Skeleton } from '../../ui/skeleton';
import type { FinalFocus } from '../opener';
import { restsOf, useRestingBody } from '../resting-body';
import type { BlockExtent, MeasuredRests } from '../resting-body';
import { CONTINUES_FOOT, SCROLLED_HEAD, useScrollCue } from '../scroll-cue';
import { tabSequence } from '../tab-sequence';
import type { FeedLink } from './link';
import { useReportDesktopPreview } from './preview-open';
import { ShowMoreButton } from './show-more';
import { FeedStatusLine } from './status-line';
import { ThreadEvent } from './thread';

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
  /**
   * Why the action is held for something other than the console (a task whose
   * check is out of date). It wears the held look and says this to a screen
   * reader, and a press runs `onAction`, which leads to the reason (MMR-1108).
   */
  heldFor?: string;
  /** A write that runs in place: the preview stays open while it is in flight (MMR-721). */
  keepsOpen?: boolean;
};

/** A task's newest note, which leads its preview when no reason does. */
export type PreviewNote = {
  /** How long ago it was written ("9m ago"). */
  age: string;
  /** Its text in full, rendered as the record timeline renders a note, at the lead's size (`PreviewProse`). */
  body: ReactNode;
};

/** One of a task's earlier updates, one line in its preview. */
export type PreviewUpdate = {
  key: string;
  /** When it happened ("22m"). */
  time: string;
  /** The record timeline's own label for it ("Started", "Note"). */
  label: string;
  /** What the timeline shows after that label: a transition's detail, handles, and reason, or a note's text. */
  detail?: ReactNode;
};

/** The size the About block's opening text takes: the lead's 16 / 25 `ink-bright`, or the body's 14 / 23 `ink`. */
export type PreviewProse = 'lead' | 'body';

/** A task's About block: its summary and its description's first paragraph, then the rest behind a disclosure. */
export type PreviewAbout = {
  summary?: string;
  /** The description's first paragraph, whole, rendered at `prose`. */
  opening?: (prose: PreviewProse) => ReactNode;
  /**
   * The rest of the description, which "Show the full description" opens: rendered as the Work tab
   * renders it, its headings set at the text they head (DESIGN.md, Preview panel, Description headings).
   */
  rest?: ReactNode;
};

/** The read of a task's record, as its preview shows it. */
export type PreviewRecord =
  | { state: 'loading' }
  | { state: 'failed'; retry: () => void }
  | {
      state: 'read';
      /** The newest note; the feature alone leaves it out when a reason leads, as every note is then an update. */
      note?: PreviewNote;
      /** Newest first, four at most. */
      updates: readonly PreviewUpdate[];
      about?: PreviewAbout;
    };

/**
 * The feature's read of a task's record. The pattern reads no data: it hands
 * the read its blocks, and the read renders them with each state it reaches,
 * so the feature's queries run while the preview is open. `open` turns false as
 * the preview starts to close, while its content still slides away.
 */
export type PreviewRecordRead = (
  blocks: (record: PreviewRecord) => ReactNode,
  open: boolean,
) => ReactNode;

/**
 * A reply's two parts, each reading its own state. `kept` words can no longer
 * be sent, so the inspector keeps the record's own actions beside them.
 */
export type PreviewReply = { field: ReactNode; button: ReactNode; kept?: boolean };

/**
 * What a preview shows, from the
 * feature: the card's status line and title, the reason the item is here in
 * complete sentences, optional text after it (a seed's lede as the Engine
 * gives it), a task's record, the facts that matter, the card's action, and where
 * Open leads.
 */
export type Preview = {
  lead: ReactNode;
  id?: string;
  /** What follows the ID, as the card shows it: the project's name, or a seed's origin. */
  project?: ReactNode;
  age?: string;
  title: string;
  /** Chips under the title, 8 below it, 4 apart: how a task stands against the rules (MMR-1108). */
  chips?: ReactNode;
  /**
   * Why the item is here. A task's preview has one only when its card waits on
   * the operator (the needs-you set); a seed's, a bundle's, and a stopped
   * delivery's always do.
   */
  reason?: ReactNode;
  /** The text after the reason; it shows only with one. */
  text?: ReactNode;
  /**
   * A task's record: its newest note, earlier updates, and About block, read
   * as the preview opens. A seed's, a bundle's, and a stopped delivery's
   * previews have none.
   */
  record?: PreviewRecordRead;
  /** What the record is, in the read's loading and failed lines ("this seed’s details"); a task by default. */
  noun?: string;
  facts?: readonly PreviewFact[];
  /**
   * The answer the item takes (DESIGN.md, Reply): its field, which the frame
   * pins over the footer or sets under the reason, and its button, the
   * preview's one solid in place of an action's.
   */
  reply?: PreviewReply;
  /** It holds words nobody has sent: the preview stays open when its card leaves. */
  stays?: boolean;
  open: FeedLink;
  /** The ID Open leads to when the header names no record (a delivery's bundle), for Open's name. */
  openId?: string;
  action?: PreviewAction;
};

/**
 * Open's accessible name: "Open" and the ID it leads to, the record's own or
 * the bundle's destination. A card's ID link takes the same name (MMR-873).
 */
export function openName({ id, openId }: Pick<Preview, 'id' | 'openId'>): string | undefined {
  const target = id ?? openId;
  return target === undefined ? undefined : `Open ${target}`;
}

/**
 * A relation in a fact (a parent, a dependency, a bundle's task): plain text,
 * its ID then its title, or its ID alone when the fact carries no title. A
 * title that wraps hangs under its own first character, not under the ID.
 */
export function PreviewRelation({ id, title }: { id: string; title?: string }) {
  return (
    <span className="flex items-baseline gap-1.5 not-first:mt-1">
      <span className="shrink-0 font-mono text-ink-dim [font-size-adjust:var(--mono-adjust)]">
        {id}
      </span>
      {/* A flex item drops this space from the layout; the accessible text keeps it. */}
      {title !== undefined && (
        <>
          {' '}
          <span className="min-w-0 text-pretty">{title}</span>
        </>
      )}
    </span>
  );
}

/** The open preview panel, which a card's first press can open under the pointer (MMR-1028). */
export const PREVIEW_PANEL = '[data-feed-preview-panel]';

export type PreviewPanelProps = {
  open: boolean;
  onClose: () => void;
  preview: Preview | undefined;
  /** Which preview the panel shows, one per opener (one record can have a card in two sections); each mounts its content afresh. */
  shownKey: string | undefined;
  /** Where focus goes on close: the card that opened the preview. */
  finalFocus?: FinalFocus;
};

/** The most a pinned reply adds around its field: 16 over it and its hairline. */
const REPLY_INSET = 17;

/** A button in the footer: on a phone it shares the row in equal tracks and wraps its label. */
const FOOTER_BUTTON =
  'max-md:h-auto max-md:min-h-11 max-md:min-w-0 max-md:px-3 max-md:py-2.5 max-md:text-center max-md:whitespace-normal';

/**
 * The preview panel: a feed card's
 * key facts, a task's record, its one action, and Open, in a modal Drawer at
 * every width. Below
 * `md` a bottom sheet over the overlay scrim that fits its content up to 88% of
 * the visible viewport; from `md` up a 520 drawer from the top bar's bottom,
 * over a lighter scrim of its own, so opening it moves nothing on the page.
 * Focus goes to the title on open and back to the opener on close, and the
 * drawer holds it between. The header and footer stay put and only the body
 * scrolls, unless the pinned header would leave the body too little room
 * (`headerPins`): then the header scrolls with the body and only the footer
 * stays. It reads no data: a task's record comes through the feature's read
 * (`Preview.record`), and a `FeedPreview` usually drives it.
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
        data-feed-preview-panel=""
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
  /** The least the body may show: its own padding and two lines of the lead. */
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

/**
 * Whether the reply's field stays pinned over the footer (DESIGN.md, Reply).
 * It moves into the body, under the reason, while the phone keyboard is open
 * on it, and when pinned it would leave the body less than `minBody` under a
 * pinned header. It gives way before the header does. The field takes the same
 * room in the scroller in both places, so the choice never flips back.
 */
export function replyPins({
  room,
  header,
  body,
  minBody,
  field,
  typing,
}: PinRoom & { field: number; typing: boolean }): boolean {
  return !typing && (header + body <= room + 1 || room - header - field >= minBody);
}

/** The px of a computed length, or `fallback` when it is not one (no layout). */
function px(value: string, fallback = 0): number {
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/**
 * Measures `replyPins`, then `headerPins`, as the panel resizes: the
 * scroller's room, the header, the reply, and the body's content. A panel with no layout yet (a header with
 * no height) keeps the header pinned.
 */
function useHeaderPin({
  scroller,
  header,
  body,
  reply,
  typing,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  header: RefObject<HTMLElement | null>;
  body: RefObject<HTMLDivElement | null>;
  /** The reply's field, without the insets its place gives it; null in a preview with none. */
  reply: RefObject<HTMLDivElement | null>;
  /** The phone keyboard is open on the reply. */
  typing: boolean;
}): { header: boolean; reply: boolean } {
  const [pinned, setPinned] = useState({ header: true, reply: !typing });
  useLayoutEffect(() => {
    const room = scroller.current;
    const head = header.current;
    const scrolling = body.current;
    if (room === null || head === null || scrolling === null) {
      return undefined;
    }
    const set = (next: { header: boolean; reply: boolean }) => {
      setPinned((was) => (was.header === next.header && was.reply === next.reply ? was : next));
    };
    const decide = () => {
      if (head.offsetHeight === 0) {
        set({ header: true, reply: !typing });
        return;
      }
      const style = getComputedStyle(scrolling);
      // The lead is the first block's 16 / 25 text: the reason, the leading note, or About's opening.
      const lead = scrolling.querySelector('[data-lead]');
      const line = lead === null ? 0 : px(getComputedStyle(lead).lineHeight);
      // Under a pinned reply the body's end room is a spacer above it, not padding.
      const end = scrolling.querySelector<HTMLElement>('[data-body-end]')?.offsetHeight ?? 0;
      const minBody = px(style.paddingTop) + px(style.paddingBottom) + end + 2 * line;
      const field = reply.current?.offsetHeight ?? 0;
      const rooms = {
        body: scrolling.scrollHeight,
        header: head.offsetHeight,
        minBody,
        room: room.clientHeight,
      };
      const replyPinned = replyPins({ ...rooms, field: field + REPLY_INSET, typing });
      set({
        header: headerPins({
          ...rooms,
          minBody: minBody + (replyPinned && field > 0 ? field + REPLY_INSET : 0),
        }),
        reply: replyPinned,
      });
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
    if (reply.current !== null) {
      observer.observe(reply.current);
    }
    return () => {
      observer.disconnect();
    };
  }, [scroller, header, body, reply, typing]);
  return pinned;
}

/**
 * Whether a preview has a block to show: a reason, a task's record, or a
 * fact. One with none leaves the body out, so the drawer holds its header and
 * Open alone.
 */
function hasBlocks(preview: Preview): boolean {
  return (
    preview.reason !== undefined ||
    preview.record !== undefined ||
    (preview.facts !== undefined && preview.facts.length > 0)
  );
}

/**
 * The header, body, and footer of one record's preview in the drawer: the
 * status line, the title the drawer is named by, and Close in the header;
 * Open and the card's action in the footer.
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
  const { action, reply } = preview;
  const heldId = useId();

  // The title takes focus on every open, a touch's included. UI SDK before 0.1.0-beta.18
  // focused the drawer itself on a touch's open; this effect does not rely on either.
  useEffect(() => {
    if (open) {
      title.current?.focus({ preventScroll: true });
    }
  }, [open, title]);

  return (
    <PreviewFrame
      open={open}
      preview={preview}
      headerClassName="pt-3 frame-pr-14 pb-4 frame-pl-5 md:pt-7 md:frame-pr-16 md:pb-5 md:frame-pl-8"
      header={
        <>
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
          {preview.chips !== undefined && (
            <div data-slot="preview-chips" className="mt-2 flex flex-wrap gap-1">
              {preview.chips}
            </div>
          )}
          <button
            type="button"
            aria-label="Close preview"
            data-slot="preview-close"
            onClick={onClose}
            className="absolute top-0 frame-right-2 inline-flex size-11 items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-line hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:top-5 md:frame-right-5.5 md:size-9"
          >
            <CloseIcon className="size-5 md:size-4.5" />
          </button>
        </>
      }
      renderFooter={(continues, replyPinned) => (
        <div
          data-slot="preview-footer"
          data-continues={continues && !replyPinned ? '' : undefined}
          className={cn(
            'relative z-10 grid shrink-0 gap-3 bg-well-850 frame-px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:flex md:flex-wrap md:justify-end md:frame-px-8 md:pt-4 md:pb-[calc(1rem+env(safe-area-inset-bottom))]',
            CONTINUES_FOOT,
            // Under a pinned reply its buttons sit 16 below the help, with no line between. It
            // stands no taller than with its line, or unpinning would make room to pin again.
            replyPinned ? 'pt-[13px]' : 'border-t border-line pt-3',
            action === undefined && reply === undefined ? 'grid-cols-1' : 'grid-cols-2',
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
              aria-disabled={
                action.disabled === true || action.heldFor !== undefined ? true : undefined
              }
              aria-describedby={action.heldFor === undefined ? undefined : heldId}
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
          {action?.heldFor !== undefined && <HeldWhy id={heldId}>{action.heldFor}</HeldWhy>}
          {reply?.button}
        </div>
      )}
    />
  );
}

/**
 * What the inspector shows in place of its header when the header would crowd
 * the body: a bar pinned above the scroller,
 * and the rest of the header, which scrolls with the body under it.
 */
export type CrowdedHeader = {
  /** The pinned bar's contents: the plain ID, Open task and Close. */
  bar: ReactNode;
  /** What scrolls above the body: the status, the title and where it sits. */
  header: ReactNode;
  /** The scrolling header's insets. */
  className: string;
};

/**
 * Keeps focus on a control that moves between the header and the crowded bar
 * as they swap (MMR-1015). The swap remounts it in its other place, which
 * drops focus to the page; the control in the new place with the same
 * `data-bar-control` takes it back. Returns the focus handler for both places.
 */
function useFocusAcrossSwap(
  bar: boolean,
  scroller: RefObject<HTMLElement | null>,
): (event: FocusEvent<HTMLElement>) => void {
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    const name = was?.dataset.barControl;
    const active = document.activeElement;
    if (was === null || was.isConnected || name === undefined) {
      return;
    }
    if (active !== null && active !== document.body) {
      return;
    }
    // The bar and the scroller share the panel; the control is in one or the other.
    scroller.current?.parentElement
      ?.querySelector<HTMLElement>(`[data-bar-control="${name}"]`)
      ?.focus({ preventScroll: true });
    // The swap is what remounts the control, so it runs after each one.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [bar, scroller]);
  return (event) => {
    focused.current = event.target instanceof HTMLElement ? event.target : null;
  };
}

/**
 * A preview's scroller, which holds its header and its body, and the footer
 * under them: the frame the drawer and the desktop inspector share. Pinned (`headerPins`),
 * the scroller clips and only the
 * body scrolls under the header; unpinned, it scrolls itself, header and body
 * together. With `crowded`, unpinned keeps a bar pinned above the scroller
 * instead (MMR-1015), so the record and its controls stay in view at both
 * ends. The scroll cue and the resting rules follow whichever one
 * scrolls. The caller draws the header's contents and the footer; `compact`
 * sets the inspector's tighter body insets.
 */
export function PreviewFrame({
  open = true,
  preview,
  header,
  headerClassName,
  renderFooter,
  compact = false,
  scrollerClassName,
  crowded,
}: {
  /** False while a closing drawer still shows its content. */
  open?: boolean;
  preview: Preview;
  header: ReactNode;
  /** The header's insets. */
  headerClassName: string;
  /** The footer, told whether the body continues past its bottom edge, and whether a reply is pinned over it. */
  renderFooter?: (continues: boolean, replyPinned: boolean) => ReactNode;
  compact?: boolean;
  /** The scroller's own size rules, as the room it keeps beside a footer. */
  scrollerClassName?: string;
  /** The pinned bar and scrolling header that replace the header when it would crowd the body. */
  crowded?: CrowdedHeader;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const phone = useDrawerSide() === 'bottom';
  const [focused, setFocused] = useState(false);
  const typing = phone && focused;
  const pins = useHeaderPin({ body, header: headerRef, reply: field, scroller, typing });
  const pinned = pins.header;
  const replyPinned = preview.reply !== undefined && pins.reply;
  const scrolls = pinned ? body : scroller;
  useRestingBody({ body: scrolls, head: headerRef, measure: measureRests });
  const { attach, scrolled, continues, overflows } = useScrollCue();
  const blocks = hasBlocks(preview);

  useLayoutEffect(() => {
    attach(scrolls.current);
  }, [attach, scrolls]);

  // A box that moves while it has focus stays in view, whole with its help.
  useLayoutEffect(() => {
    if (!replyPinned && field.current?.contains(document.activeElement) === true) {
      field.current.scrollIntoView({ block: 'nearest' });
    }
  }, [replyPinned]);

  const bar = !pinned && crowded !== undefined;
  const rememberFocus = useFocusAcrossSwap(bar, scroller);

  return (
    <>
      {bar && (
        <div
          data-slot="inspector-bar"
          data-scrolled={scrolled ? '' : undefined}
          onFocus={rememberFocus}
          className={cn(
            'relative z-10 flex shrink-0 items-center gap-2 border-b border-line bg-well-850 py-2 pr-2 pl-4',
            SCROLLED_HEAD,
          )}
        >
          {crowded.bar}
        </div>
      )}
      <div
        ref={scroller}
        data-slot="preview-scroller"
        data-pinned={pinned ? '' : undefined}
        className={cn(
          'flex min-h-0 flex-1 flex-col overscroll-contain [overflow-anchor:none]',
          pinned ? 'overflow-hidden' : 'overflow-y-auto',
          scrollerClassName,
        )}
      >
        <div className={pinned ? 'flex min-h-0 flex-1 flex-col' : undefined}>
          <header
            ref={headerRef}
            onFocus={rememberFocus}
            // Unpinned, the header scrolls away itself: it casts no shadow on the body.
            data-scrolled={pinned && scrolled ? '' : undefined}
            className={cn(
              'relative z-10 shrink-0 bg-well-850',
              SCROLLED_HEAD,
              bar ? crowded.className : headerClassName,
              // With no body, the footer's hairline is the only one under the header.
              blocks && 'border-b border-line',
            )}
          >
            {bar ? crowded.header : header}
          </header>
          {blocks && (
            <PreviewBody
              bodyRef={body}
              pinned={pinned}
              overflows={overflows}
              compact={compact}
              reply={
                preview.reply && {
                  continues,
                  field: preview.reply.field,
                  onFocused: setFocused,
                  pinned: replyPinned,
                  ref: field,
                }
              }
            >
              {preview.record === undefined ? (
                <PreviewBlocks preview={preview} />
              ) : (
                preview.record(
                  (record) => <PreviewBlocks preview={preview} record={record} />,
                  open,
                )
              )}
            </PreviewBody>
          )}
        </div>
      </div>
      {renderFooter?.(continues, replyPinned)}
    </>
  );
}

/** The `line` hairline between two blocks, 20 above and 20 below it; the first block has none. */
const BLOCK = 'not-first:mt-5 not-first:border-t not-first:border-line not-first:pt-5';

/** A lead's text: 16 / 25 `ink-bright`, the reason's, a leading note's, or a leading About's. */
const LEAD_TEXT = 'text-base leading-[1.5625rem] text-pretty text-ink-bright';

/** A Preview block heading ("About this task", a leading note's "Note"): 13 / 20, 600, `ink-dim`. */
const BLOCK_HEADING = 'm-0 text-meta font-semibold text-ink-dim';

/**
 * The body's blocks (DESIGN.md, Preview panel, Blocks), each left out when it
 * is empty. Without a record: the reason and the text after it, then the
 * facts. A task's record adds, once read, the newest note when no reason
 * leads, the earlier updates, and About this task, before the facts; with no
 * reason and no note, About leads without its heading, then the updates.
 * While the record loads or after its read failed, that state stands in for
 * everything after the reason.
 */
function PreviewBlocks({ preview, record }: { preview: Preview; record?: PreviewRecord }) {
  const reason = preview.reason !== undefined && (
    <div data-slot="preview-prose" data-preview-block="" className={BLOCK}>
      <div data-rest="">
        <div
          data-slot="preview-reason"
          data-lead=""
          className={cn(LEAD_TEXT, '[&_b]:font-semibold [&_strong]:font-semibold')}
        >
          {preview.reason}
        </div>
        {preview.text !== undefined && (
          <div data-slot="preview-text" className="mt-3 text-body text-pretty text-ink">
            {preview.text}
          </div>
        )}
      </div>
    </div>
  );
  const facts = <PreviewFacts facts={preview.facts} />;
  if (record === undefined) {
    return (
      <>
        {reason}
        {facts}
      </>
    );
  }
  switch (record.state) {
    case 'loading': {
      return (
        <>
          {reason}
          <PreviewLoading noun={preview.noun ?? 'task'} />
        </>
      );
    }
    case 'failed': {
      return (
        <>
          {reason}
          <PreviewFailed noun={preview.noun ?? 'task'} retry={record.retry} />
        </>
      );
    }
    case 'read': {
      const { note, about } = record;
      const aboutLeads = preview.reason === undefined && note === undefined;
      const aboutBlock = about !== undefined &&
        (about.summary !== undefined || about.opening !== undefined) && (
          <PreviewAboutBlock key="about" about={about} leads={aboutLeads} />
        );
      const updates = <PreviewUpdates key="updates" updates={record.updates} />;
      return (
        <>
          {reason}
          {note !== undefined && <PreviewNoteBlock note={note} />}
          {/* Keyed, so a first note arriving reorders the two without closing an opened description. */}
          {aboutLeads ? [aboutBlock, updates] : [updates, aboutBlock]}
          {facts}
        </>
      );
    }
    default: {
      const _exhaustive: never = record;
      return _exhaustive;
    }
  }
}

/** The newest note in full under its label line: "Note" and its age, 8 apart, 8 above the text. */
function PreviewNoteBlock({ note }: { note: PreviewNote }) {
  return (
    <div data-slot="preview-note" data-preview-block="" className={BLOCK}>
      <div data-rest="">
        <div className="flex items-baseline gap-2">
          <h3 className={BLOCK_HEADING}>Note</h3>
          <span className="text-meta text-ink-dim">{note.age}</span>
        </div>
        <div data-lead="" className={cn('mt-2', LEAD_TEXT)}>
          {note.body}
        </div>
      </div>
    </div>
  );
}

/** The earlier updates, newest first, one line each, 8 apart; nothing when there are none. */
function PreviewUpdates({ updates }: { updates: readonly PreviewUpdate[] }) {
  if (updates.length === 0) {
    return null;
  }
  return (
    <div data-slot="preview-updates" data-preview-block="" className={BLOCK}>
      <ul
        data-rest=""
        aria-label="Earlier updates"
        className="m-0 flex list-none flex-col gap-2 p-0"
      >
        {updates.map((update) => (
          <li key={update.key}>
            <ThreadEvent compact time={update.time}>
              <span className="font-medium text-ink-bright">{update.label}</span>
              {update.detail !== undefined && <> {update.detail}</>}
            </ThreadEvent>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * About this task: its heading 12 above the summary, 14 / 23 `ink-bright`,
 * then the description's first paragraph, 14 / 23 `ink`, 12 below it. Leading,
 * it has no heading and its opening text (the summary, else the paragraph)
 * takes the lead's 16 / 25. "Show the full description" opens the rest in
 * place, at once, and turns into "Show less".
 */
function PreviewAboutBlock({ about, leads }: { about: PreviewAbout; leads: boolean }) {
  const [open, setOpen] = useState(false);
  const restId = useId();
  const { summary, opening, rest } = about;
  const summaryLeads = leads && summary !== undefined;
  const openingLeads = leads && summary === undefined;
  return (
    <div data-slot="preview-about" data-preview-block="" className={BLOCK}>
      <div data-rest="">
        {!leads && <h3 className={cn(BLOCK_HEADING, 'mb-3')}>About this task</h3>}
        {summary !== undefined && (
          <p
            data-lead={summaryLeads ? '' : undefined}
            className={cn(
              'm-0',
              summaryLeads ? LEAD_TEXT : 'text-body text-pretty text-ink-bright',
            )}
          >
            {summary}
          </p>
        )}
        {opening !== undefined && (
          <div
            data-lead={openingLeads ? '' : undefined}
            className={cn(summary !== undefined && 'mt-3', openingLeads && LEAD_TEXT)}
          >
            {opening(openingLeads ? 'lead' : 'body')}
          </div>
        )}
        {rest !== undefined && (
          <>
            {/* The rest mounts only while it shows, so a closed preview never parses it. */}
            <div id={restId} hidden={!open} className="mt-3">
              {open && rest}
            </div>
            <ShowMoreButton
              expanded={open}
              aria-controls={restId}
              className="mt-1 ml-0"
              onClick={() => {
                setOpen((shown) => !shown);
              }}
            >
              {open ? 'Show less' : 'Show the full description'}
            </ShowMoreButton>
          </>
        )}
      </div>
    </div>
  );
}

/** While the record loads: a 10-tall label line, then three 14-tall text lines, in the place of the blocks it will fill. */
function PreviewLoading({ noun }: { noun: string }) {
  return (
    <div data-slot="preview-loading" data-preview-block="" className={BLOCK}>
      <div data-rest="" role="status" className="flex flex-col">
        <span className="sr-only">Loading this {noun}’s details.</span>
        <Skeleton aria-hidden variant="line" className="h-2.5 w-24" />
        <Skeleton aria-hidden variant="line" className="mt-6 h-3.5 w-full" />
        <Skeleton aria-hidden variant="line" className="mt-3 h-3.5 w-[94%]" />
        <Skeleton aria-hidden variant="line" className="mt-3 h-3.5 w-3/5" />
      </div>
    </div>
  );
}

/** The read failed: what happened, that Open still works, and Try again, which reads again. */
function PreviewFailed({ noun, retry }: { noun: string; retry: () => void }) {
  return (
    <div data-slot="preview-failed" data-preview-block="" className={BLOCK}>
      <div data-rest="">
        <p className="m-0 text-body text-pretty text-state-red">
          This {noun}’s details did not load.
        </p>
        <p className="m-0 mt-2 text-body text-pretty text-ink">Open still leads to its page.</p>
        <div className="mt-5">
          <ActionButton size="form" variant="formOutline" className="md:h-9" onClick={retry}>
            Try again
          </ActionButton>
        </div>
      </div>
    </div>
  );
}

/**
 * The facts as a definition list: a 104 label column and the value column, 16
 * apart, 14 between facts. A hairline separates it from a block above; leading
 * the body, it has none.
 */
function PreviewFacts({ facts }: { facts: readonly PreviewFact[] | undefined }) {
  if (facts === undefined || facts.length === 0) {
    return null;
  }
  return (
    <dl
      data-preview-block=""
      className={cn('mb-0 grid grid-cols-[104px_minmax(0,1fr)] gap-x-4 gap-y-3.5', BLOCK)}
    >
      {facts.map((fact) => (
        <div
          key={fact.label}
          data-slot="preview-fact"
          data-rest=""
          className="col-span-2 grid grid-cols-subgrid"
        >
          <dt className="pt-px text-meta leading-5 text-ink-dim">{fact.label}</dt>
          <dd className="m-0 text-body leading-[1.375rem] text-ink-bright wrap-anywhere">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A block's top hairline, which a rest hides with the block above it. */
const HAIRLINE = 1;

/**
 * The body's rests (`restsOf`), one per resting block: the reason with the
 * text after it, since the text carries on from the reason; the leading note;
 * the updates; About, its heading with its text; then each fact. A block runs
 * on to the hairline of the block after it, so that block's rest hides the
 * hairline whole, as a form's rest hides a group heading.
 */
function measureRests(element: HTMLElement): MeasuredRests {
  const origin = element.getBoundingClientRect().top - element.scrollTop;
  const blocks: Element[] = [];
  const extents: BlockExtent[] = [];
  for (const group of element.querySelectorAll('[data-preview-block]')) {
    const above = extents.at(-1);
    if (above !== undefined) {
      above.bottom = group.getBoundingClientRect().top - origin + HAIRLINE;
    }
    for (const block of group.querySelectorAll('[data-rest]')) {
      const rect = block.getBoundingClientRect();
      blocks.push(block);
      extents.push({ bottom: rect.bottom - origin, top: rect.top - origin });
    }
  }
  const topPadding = Number.parseFloat(getComputedStyle(element).paddingTop);
  const rests = restsOf(extents, false, Number.isNaN(topPadding) ? 0 : topPadding);
  // The end of the scroll is a rest too, so the body adds no room past its padding.
  return {
    blocks,
    extents,
    origin,
    rests: [...rests, element.scrollHeight - element.clientHeight],
  };
}

/**
 * The body, the part that scrolls while the header is pinned. It rests by the
 * Sheets rule (`useRestingBody`, in `PreviewContent`): a scroll left mid-way
 * stays, and a control the keyboard focuses out of view scrolls to a rest that
 * shows it whole; it adds no room past its bottom padding, so its end is the
 * last fact's. Scroll anchoring is off, so opening the description below the
 * view's top moves nothing. Unpinned, it scrolls with the header instead, by
 * the same rules. While its content overflows it is a named tab stop, between
 * Close and the footer, so the keyboard can scroll it (WCAG 2.1.1).
 */
function PreviewBody({
  bodyRef,
  pinned,
  overflows,
  compact,
  reply,
  children,
}: {
  bodyRef: RefObject<HTMLDivElement | null>;
  pinned: boolean;
  overflows: boolean;
  /** The inspector's insets: 16 at the sides and top, 20 below. */
  compact: boolean;
  reply: BodyReply | undefined;
  children: ReactNode;
}) {
  const inset = compact ? 'px-4 pt-4 pb-5' : 'frame-px-5 pt-6 pb-8 md:frame-px-8 md:pt-8 md:pb-10';
  return (
    <div
      ref={bodyRef}
      data-slot="preview-body"
      {...(overflows ? { 'aria-label': 'Details', role: 'region', tabIndex: 0 } : {})}
      className={cn(
        'outline-none [overflow-anchor:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
        inset,
        pinned ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain' : 'shrink-0',
        reply !== undefined && 'flex flex-col',
        reply?.pinned === true && 'pb-0 md:pb-0',
      )}
    >
      {reply === undefined ? (
        <div>{children}</div>
      ) : (
        <div
          className={cn(
            'flex shrink-0 grow flex-col',
            // In the body, the reply follows the reason and the other blocks follow the reply.
            !reply.pinned && '[&>[data-preview-block]:not(:first-child)]:order-2',
          )}
        >
          {children}
          {reply.pinned && (
            <div aria-hidden data-body-end="" className={compact ? 'h-5' : 'h-8 md:h-10'} />
          )}
          <PreviewReplyField reply={reply} compact={compact} />
        </div>
      )}
    </div>
  );
}

/** A reply as the body places it. */
type BodyReply = {
  field: ReactNode;
  pinned: boolean;
  /** The body runs on under the pinned field, whose top edge then carries the footer's cue. */
  continues: boolean;
  onFocused: (focused: boolean) => void;
  ref: RefObject<HTMLDivElement | null>;
};

/**
 * The reply's field, last in the body in both its places. Pinned, it sticks to
 * the body's bottom edge, flush with the footer it reads as part of; else it
 * sits 16 under the reason, by its order alone, so moving it never remounts
 * the box and the phone keyboard stays open.
 */
function PreviewReplyField({ reply, compact }: { reply: BodyReply; compact: boolean }) {
  return (
    <div
      data-slot="preview-reply"
      data-pinned={reply.pinned ? '' : undefined}
      data-continues={reply.pinned && reply.continues ? '' : undefined}
      onFocus={() => {
        reply.onFocused(true);
      }}
      onBlur={() => {
        reply.onFocused(false);
      }}
      className={cn(
        reply.pinned
          ? cn(
              'sticky bottom-0 z-10 mt-auto border-t border-line bg-well-850 pt-3 pb-[3px]',
              CONTINUES_FOOT,
              compact
                ? '-mx-4 px-4'
                : 'mr-[calc(-1.25rem-var(--frame-inset-right))] ml-[calc(-1.25rem-var(--frame-inset-left))] frame-px-5 md:mr-[calc(-2rem-var(--frame-inset-right))] md:ml-[calc(-2rem-var(--frame-inset-left))] md:frame-px-8 md:pt-4 md:pb-0',
            )
          : 'order-1 pt-4',
      )}
    >
      <div ref={reply.ref} className="scroll-mb-8">
        {reply.field}
      </div>
    </div>
  );
}
