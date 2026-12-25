import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/*
 * How a sheet's scrolling body rests (DESIGN.md, Sheets, panels, dialogs),
 * shared by the Form sheet and the preview panel. A scroll the operator leaves
 * mid-way stays where it is; the body adds or gives up bottom room so the end of
 * its scroll lands on a clean rest, and a control the keyboard focuses out of
 * view scrolls to a rest that shows it whole. It does not snap.
 */

/** The field gap: a resting scroll keeps this much between the header and the first label. */
export const FIELD_GAP = 24;

/**
 * A block's visible extent in the body's scroll space: its box less the
 * height a negative margin pulls back (a check row's or a collapsible
 * heading's tap row), so the rests measure its text, not its tap row.
 */
export type BlockExtent = { top: number; bottom: number };

/**
 * The scroll positions where the body rests cleanly, one per block: the block
 * a field gap below the header, or lower when that would leave a sliver of the
 * block above it showing (a heading 20 above its first label). A block that
 * opens the body, at its top padding (`topPadding`), rests at the top, so the
 * first field keeps that padding (24 on a phone, 32 from `md` up). When content
 * that is not a block follows the last one (`contentFollows`), the scroll
 * that hides that last block whole is a rest too.
 */
export function restsOf(
  blocks: readonly BlockExtent[],
  contentFollows: boolean,
  topPadding = 0,
): number[] {
  const rests: number[] = [];
  let above = Number.NEGATIVE_INFINITY;
  for (const block of blocks) {
    const opensBody = rests.length === 0 && block.top <= topPadding + 0.5;
    rests.push(opensBody ? 0 : Math.max(block.top - FIELD_GAP, above));
    above = Math.max(above, block.bottom);
  }
  if (blocks.length > 0 && contentFollows) {
    rests.push(above);
  }
  return rests;
}

/** What the end of a body's scroll is judged by, in the body's scroll space. */
export type ScrollEnd = {
  /** Where the scroll ends with the body's own end padding, before any room. */
  naturalEnd: number;
  rests: readonly number[];
  /** The body's end padding, which may shorten. */
  endPadding: number;
  /** The body's top padding; 0 when its scroll starts at a header, or its end is always a rest (the preview's), which never asks. */
  topPadding: number;
  /** The last block's top; undefined for a body with no blocks. */
  lastTop: number | undefined;
};

/** What a focused control's outline takes past its edge: 2 wide, 2 out. */
const OUTLINE_ROOM = 4;

/**
 * The bottom room a body needs so the end of its scroll rests cleanly. Most
 * often it adds: the smallest rest at or past the natural end, less that end.
 * It is zero when the natural end is a rest already, when nothing scrolls, and
 * when the scroll is so short that the first label still clears the header by
 * the field gap. When no rest is left, since the last block fits the body but
 * not with the gap and the padding too, it is negative: the padding shortens
 * down to the outline's room, then the gap over the label, so the block shows
 * whole. A block taller than the body keeps its padding.
 */
export function restingRoom({
  naturalEnd,
  rests,
  endPadding,
  topPadding,
  lastTop,
}: ScrollEnd): number {
  if (naturalEnd <= Math.max(0, topPadding - FIELD_GAP)) {
    return 0;
  }
  const after = rests.filter((rest) => rest > 0);
  if (after.some((rest) => Math.abs(rest - naturalEnd) < 1)) {
    return 0;
  }
  const next = after.filter((rest) => rest > naturalEnd).toSorted((x, y) => x - y)[0];
  if (next !== undefined) {
    return Math.ceil(next - naturalEnd);
  }
  // The scroll that brings the last content just into view, with no padding under it.
  const least = naturalEnd - endPadding;
  if (lastTop === undefined || least > lastTop) {
    return 0;
  }
  // No less than the top of the scroll, where a lone field rests: past it nothing needs the padding.
  const outlined = Math.max(0, Math.min(least + OUTLINE_ROOM, lastTop));
  return Math.min(0, Math.ceil(Math.max(outlined, ...after) - naturalEnd));
}

/**
 * Where a body's first view ends when its blocks run past the room it has
 * (`available`, in the body's scroll space): a field gap below the last block
 * that fits whole with that gap, so no bar cuts a block and the next one
 * starts just past the view. Undefined when not even the first block fits.
 */
export function firstViewEnd(
  blocks: readonly BlockExtent[],
  available: number,
): number | undefined {
  const last = blocks.findLast((block) => block.bottom + FIELD_GAP <= available + 0.5);
  return last === undefined ? undefined : Math.floor(last.bottom + FIELD_GAP);
}

/** Where a newly focused control sits in the body's scroll space. */
export type FocusedPlace = {
  /** The rest of the block (the field) that holds it, or a field gap above the control when none does. */
  rest: number;
  /** The top of the field that holds it (its label), or the control's own top when no field holds it. */
  fieldTop: number;
  /** The control's edges, its outline included. */
  controlTop: number;
  controlBottom: number;
};

/** The body's scroll at the moment focus moves. */
export type BodyScroll = {
  scrollTop: number;
  clientHeight: number;
  maxScroll: number;
  /** The clearance a rest keeps above the footer: the body's own end padding. */
  endClearance: number;
  /**
   * The clearance above the footer a control already in view needs to stay where it is: none
   * for a focus that just moved, which stays wherever its field shows whole, and the end
   * padding for a keyboard focus whose body resized under it.
   */
  holdClearance: number;
  /** Every rest, from `restsOf`. */
  rests: readonly number[];
  /** Every block's extent, so a rest leaves no block cut by the footer; none when omitted. */
  blocks?: readonly BlockExtent[];
  /** Whether the sheet has opened and taken no key, press, or wheel since: the opening focus. */
  opening?: boolean;
};

/**
 * The scroll that brings a newly focused control's field fully into view, or
 * `null` when it already is (WCAG 2.4.11): its label and its control, outline
 * and all, clear of the footer by `holdClearance`. A field taller than the body
 * need only show its control. Otherwise it lands on a rest that shows the
 * whole field: its block a field gap below the header, the control clear of
 * the footer by the body's end padding. The rests are the top, each block's,
 * and the end, and the nearest to the current scroll wins, first of those that
 * leave every block in view clear of the footer by the end padding too, then
 * of any. A last field whose gaps shortened (`restingRoom`) rests at the end.
 * When no rest holds the field, it scrolls the least that shows it
 * whole, with the end padding when both fit. When even the control is taller
 * than the body, it shows its top. The opening focus on a field taller than
 * the body, before any key, press, or wheel, rests on the field's own rest
 * instead, its label a field gap below the header (a long action prompt opens
 * under its label, MMR-870); the operator's first input ends that.
 */
export function focusScroll(place: FocusedPlace, scroll: BodyScroll): number | null {
  const {
    scrollTop,
    clientHeight,
    maxScroll,
    endClearance,
    holdClearance,
    rests,
    blocks = [],
    opening = false,
  } = scroll;
  const { rest: own, fieldTop, controlTop, controlBottom } = place;
  const clamp = (value: number) => Math.min(Math.max(value, 0), maxScroll);
  if (opening && controlBottom - fieldTop > clientHeight) {
    const rest = clamp(own);
    return Math.abs(rest - scrollTop) < 0.5 ? null : rest;
  }
  const top =
    controlBottom - fieldTop <= clientHeight ? Math.min(fieldTop, controlTop) : controlTop;
  const clearance = controlBottom - controlTop + holdClearance <= clientHeight ? holdClearance : 0;
  if (top >= scrollTop - 0.5 && controlBottom + clearance <= scrollTop + clientHeight + 0.5) {
    return null;
  }
  const low = controlBottom + endClearance - clientHeight;
  const fits = [0, maxScroll, ...rests]
    .map(clamp)
    .filter((at) => at >= low - 0.5 && at <= own + 0.5)
    .toSorted((x, y) => Math.abs(x - scrollTop) - Math.abs(y - scrollTop));
  // A block that starts in view at `at` ends clear of the footer by the end padding.
  const clearsFooter = (at: number) =>
    blocks.every(
      (block) =>
        block.top >= at + clientHeight - 0.5 ||
        block.bottom + endClearance <= at + clientHeight + 0.5,
    );
  const fit = fits.find(clearsFooter) ?? fits[0];
  if (fit !== undefined) {
    return fit;
  }
  // The last field's gaps shortened, so its rest is the end of the scroll, past its own.
  if (own <= maxScroll && maxScroll <= fieldTop && controlBottom <= maxScroll + clientHeight) {
    return maxScroll;
  }
  const least = controlBottom - clientHeight;
  if (least > controlTop) {
    return clamp(controlTop);
  }
  const start = low <= Math.min(top, maxScroll) ? low : least;
  return clamp(Math.min(Math.max(scrollTop, start), top));
}

/**
 * The popups a body control opens inside the body's DOM: a Select's list
 * (a top-layer popover on a phone), a Record picker's popup, a menu, or a
 * dialog nested in the sheet. Focus inside one moves nothing in the body.
 */
const POPUP_SELECTOR = [
  '[data-slot=select-viewport]',
  '[data-slot=select-content]',
  '[data-slot=combobox-content]',
  '[data-slot=popover-content]',
  '[data-slot=menu-content]',
  '[role=menu]',
  '[role=dialog]',
  '[role=alertdialog]',
].join(', ');

/** `element.matches`, false for a selector this DOM cannot parse (jsdom's `:popover-open`). */
function matchesSafely(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

/** Whether focus at `focused` sits in a popup opened from the body, rather than on a body control. */
export function inPopup(focused: Element, body: Element): boolean {
  for (
    let node: Element | null = focused;
    node !== null && node !== body;
    node = node.parentElement
  ) {
    if (matchesSafely(node, POPUP_SELECTOR) || matchesSafely(node, ':popover-open')) {
      return true;
    }
  }
  return false;
}

/** The keys whose default action scrolls the body, smoothly in Chromium. */
const SCROLL_KEYS = new Set([' ', 'ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/** How long a fold's end pin lasts: a fold's height animation is well over by then. */
const PIN_MS = 1000;

/** The keys that scroll the body down; the rest of SCROLL_KEYS scroll it up. */
const DOWN_KEYS = new Set([' ', 'ArrowDown', 'End', 'PageDown']);

/** Controls that take every scroll key for themselves: text, lists, and ranges. */
const TAKES_SCROLL_KEYS =
  'textarea, select, [contenteditable]:not([contenteditable="false"]), input[type="range"], [role="listbox"], [role="menu"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="grid"], [role="tree"]';

/** Input types that type text, which takes every scroll key but the page keys. */
const NOT_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'reset',
  'submit',
]);

/** Whether the focused `target` takes `key` itself (a caret, a choice, a press), so the body does not scroll. */
function takesKey(target: Element, key: string): boolean {
  if (target.closest(TAKES_SCROLL_KEYS) !== null) {
    return true;
  }
  if (target instanceof HTMLInputElement && !NOT_TEXT_INPUTS.has(target.type)) {
    return key !== 'PageDown' && key !== 'PageUp';
  }
  const role = target.getAttribute('role');
  const choice =
    (target instanceof HTMLInputElement && target.type === 'radio') ||
    role === 'radio' ||
    role === 'tab';
  if (choice && key !== 'PageDown' && key !== 'PageUp') {
    return true;
  }
  return (
    key === ' ' &&
    target.closest(
      'button, summary, input, [role="button"], [role="checkbox"], [role="switch"], [role="tab"], [role="radio"]',
    ) !== null
  );
}

/**
 * Whether a key scrolls `body`: a scroll key with no modifier, that the focused
 * control does not take, toward an end the body has not reached (MMR-838).
 */
export function keyScrollsBody(event: KeyboardEvent, body: HTMLElement): boolean {
  if (!SCROLL_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) {
    return false;
  }
  // A key pressed outside the body (the header's Close) scrolls something else, if anything.
  if (!(event.target instanceof Node) || !body.contains(event.target)) {
    return false;
  }
  if (event.target instanceof Element && takesKey(event.target, event.key)) {
    return false;
  }
  const down = DOWN_KEYS.has(event.key) && !(event.key === ' ' && event.shiftKey);
  return down ? body.scrollTop < body.scrollHeight - body.clientHeight - 0.5 : body.scrollTop > 0.5;
}

/** The input that last came before a focus move: a key, a pointer press, or none yet. */
export type LastInput = 'key' | 'pointer' | null;

/**
 * Whether a focus move came from the keyboard, so the body may scroll for it.
 * A pointer press never counts, even on a text box that draws its ring for
 * any focus: the scroll would move the target out from under the pointer
 * before the release lands. A key counts, and so does a focus with no input
 * before it that the browser marks `:focus-visible` (focus returned in code).
 */
export function isKeyboardFocus(focused: Element, last: LastInput): boolean {
  if (last === 'pointer') {
    return false;
  }
  return last === 'key' || matchesSafely(focused, ':focus-visible');
}

/** How far a focused control's outline reaches past its box, in px: its width plus its offset. */
function ringReach(element: Element): number {
  const style = getComputedStyle(element);
  if (style.outlineStyle === '' || style.outlineStyle === 'none') {
    return 0;
  }
  const reach =
    Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset || '0');
  return Number.isNaN(reach) ? 0 : Math.max(0, reach);
}

/**
 * What a focused control draws, and how far its ring reaches past that: its own box, or its label's
 * for an input hidden to a pixel (a filter's pill), whose pill draws the ring.
 */
function drawnBy(focused: HTMLElement): { box: DOMRect; ring: number } {
  const label =
    focused instanceof HTMLInputElement && focused.offsetWidth <= 1
      ? focused.labels?.[0]
      : undefined;
  if (label === undefined) {
    return { box: focused.getBoundingClientRect(), ring: ringReach(focused) };
  }
  return {
    box: label.getBoundingClientRect(),
    ring: Math.max(...[...label.children].map((part) => ringReach(part))),
  };
}

/**
 * How the body keeps its focused control in view: `moved` for a keyboard focus
 * that just moved, which stays wherever its field shows whole and otherwise
 * rests clear of the footer by the end padding; `clear` for a keyboard focus
 * whose body resized, which also stays only that clear; `whole` for a pointer's
 * focus whose body resized, whose control need only show whole.
 */
type FocusKeep = 'moved' | 'clear' | 'whole';

/** A body's blocks, the extents and rests they make in its scroll space, and that space's origin. */
export type MeasuredRests = Omit<ScrollEnd, 'lastTop'> & {
  blocks: readonly Element[];
  extents: readonly BlockExtent[];
  origin: number;
  /** The px of the view's top that something lies over, which the extents' tops already leave out. */
  topCover?: number;
};

/** Measures a body's blocks and their rests; each sheet knows its own blocks. */
export type MeasureRests = (element: HTMLElement) => MeasuredRests;

/**
 * Brings the body's focused control into view, outline and all, when focus
 * sits on a body control, as `keep` says, judged from the body's scroll at
 * `scrollTop` (its current scroll unless given): a control whole in view there
 * leaves the body at `scrollTop`. The rows the body clips off its top
 * (`topClip`) count as hidden, so the outline clears them.
 */
function keepFocusInView({
  element,
  keep,
  measure,
  topClip,
  scrollTop = element.scrollTop,
  head,
  opening = false,
}: {
  element: HTMLElement;
  keep: FocusKeep;
  measure: MeasureRests;
  topClip: number;
  scrollTop?: number;
  head: HTMLElement | null;
  opening?: boolean;
}) {
  const focused = element.ownerDocument.activeElement;
  if (
    !(focused instanceof HTMLElement) ||
    focused === element ||
    !element.contains(focused) ||
    head?.contains(focused) === true ||
    inPopup(focused, element)
  ) {
    return;
  }
  const {
    blocks,
    endPadding: endClearance,
    extents,
    origin,
    rests,
    topCover = 0,
  } = measure(element);
  // A focused region that holds the blocks (a body under a header that scrolls with it) is
  // the scroll's own tab stop, not a control in it: focusing it moves nothing. A focusable
  // block itself (a choice row) is a control, so the hold must be strict.
  if (blocks.some((block) => block !== focused && focused.contains(block))) {
    return;
  }
  const { box: control, ring } = drawnBy(focused);
  const holder = blocks.findIndex((block) => block.contains(focused));
  const controlTop = control.top - ring - topClip - topCover - origin;
  const field = keep === 'whole' ? undefined : extents[holder];
  const target =
    focusScroll(
      {
        controlBottom: control.bottom + ring - origin,
        controlTop,
        fieldTop: field?.top ?? controlTop,
        rest: rests[holder] ?? control.top - origin - FIELD_GAP,
      },
      {
        blocks: extents,
        clientHeight: element.clientHeight,
        endClearance: keep === 'whole' ? 0 : endClearance,
        holdClearance: keep === 'clear' ? endClearance : 0,
        maxScroll: element.scrollHeight - element.clientHeight,
        opening,
        rests,
        scrollTop,
      },
    ) ?? scrollTop;
  if (Math.abs(target - element.scrollTop) >= 0.5) {
    element.scrollTop = target;
  }
}

/**
 * Puts a body's scroll on its end rest when it is on no rest: the smallest rest
 * at or past the natural end, or that end plus the room when none is. The rest
 * itself, since the room's whole-pixel end can sit a sliver past it (MMR-843).
 * Returns the scroll it leaves.
 */
function restAtEnd(
  element: HTMLElement,
  rests: readonly number[],
  naturalEnd: number,
  room: number,
): number {
  if (rests.some((rest) => Math.abs(rest - element.scrollTop) < 1)) {
    return element.scrollTop;
  }
  const endRest = rests.filter((rest) => rest > naturalEnd - 1).toSorted((x, y) => x - y)[0];
  element.scrollTop = endRest ?? naturalEnd + room;
  return element.scrollTop;
}

/**
 * Scrolls the body the least that shows a focused control in its scrolling
 * header whole, outline and all. The browser reveals a control Tab reaches,
 * but not one a focus trap's wrap focuses, and the drawer's reveal is dropped
 * for the head, so a wrap from the footer to Close lands here. `cover` is what
 * lies over the top of the view, which the control must clear too.
 */
function revealInHead(element: HTMLElement, focused: Element, cover: number) {
  const view = element.getBoundingClientRect();
  const top = view.top + element.clientTop + cover;
  const bottom = view.top + element.clientTop + element.clientHeight;
  const control = focused.getBoundingClientRect();
  const ring = ringReach(focused);
  if (control.top - ring < top) {
    element.scrollTop -= top - (control.top - ring);
  } else if (control.bottom + ring > bottom) {
    element.scrollTop += Math.min(control.bottom + ring - bottom, control.top - ring - top);
  }
}

/**
 * Keeps a sheet's scrolling body resting cleanly (DESIGN.md, Sheets): it
 * returns the bottom room the body adds when the natural end of its scroll
 * would cut a block under the header (or, below zero, the padding it gives up
 * to show the last block whole), and when the keyboard moves focus to a
 * control whose field (label and control, outline and all) is not wholly in
 * view, it scrolls to the nearest rest that shows it whole; a field already in
 * view stays where it is, and it checks again when a scroll still moving at the
 * focus move settles. A pointer's focus, and focus inside a popup a control
 * opens, move nothing. It does not snap: a mandatory snap could rest the
 * focused field under a bar, and a scroll left mid-way stays where it is. The
 * body's one child is its content, which it measures as it resizes.
 */
export function useRestingBody({
  body,
  measure,
  topClip = 0,
  head,
}: {
  body: RefObject<HTMLElement | null>;
  measure: MeasureRests;
  /** The px the body clips off its top edge, which a focused control's outline must clear. */
  topClip?: number;
  /**
   * A header that scrolls with the body (the preview's, or a Form or Filter sheet's). A keyboard
   * focus in it scrolls the body only the least that shows the control whole,
   * with no rest, and the drawer's own reveal is dropped, so the title focused
   * on open stays put.
   */
  head?: RefObject<HTMLElement | null>;
}): number {
  const [room, setRoom] = useState(0);
  const roomRef = useRef(0);

  useLayoutEffect(() => {
    const element = body.current;
    if (element === null) {
      return undefined;
    }
    const owner = element.ownerDocument;
    // The input before each focus move, read on capture so a popup that stops a key still counts it.
    let lastInput: LastInput = null;
    // Whether the body has taken no key, press, or wheel since it mounted: its opening focus.
    let opening = true;
    // Whether the focused body control took focus from the keyboard, for a later resize.
    let keyboardFocus = false;
    // Whether a focus move is being dispatched, while the drawer's own reveal is dropped (below).
    let focusMoving = false;
    // The body's scroll before the browser's own focus scroll: read as focus leaves its
    // last control (`focusout` comes before that scroll), and at each key and each scroll
    // event for a focus that arrives from nowhere. A scroll event comes a frame after its
    // scroll, so not yet for a focus move's.
    let settledScroll = element.scrollTop;
    // A keyboard smooth scroll (PageDown, Space, an arrow) carries on past a Tab that
    // focuses a field it still shows whole, and a script's write does not cancel it. So a
    // keyboard focus that arrives while a scroll key's scroll may still be moving
    // (`keyScrolling`, from that key to the next `scrollend`) arms `restOnSettle`, and the
    // field is judged again when the scroll settles. Only a key that scrolls the body counts
    // (`keyScrollsBody`): not one the focused control takes, such as Home in a text field or
    // Space on a checkbox, nor one toward an end the body has reached. The operator's next
    // scroll key, press, or wheel disarms it, and so does a settle that leaves the field
    // where it is; typing into the focused field does not.
    let keyScrolling = false;
    let restOnSettle = false;
    // Whether shrinking content clamped a scroll that was at the end, so the resizes of
    // that fold keep it on the end rest (MMR-843): until `PIN_MS` pass, the operator's
    // next key, press, or wheel, or a scroll the pin did not make moves the body.
    let pinnedToEnd = false;
    let pinnedAt = 0;
    let pinWrote = Number.NaN;
    // Whether the body's scroll was at its end at its last scroll or resize.
    let atEnd = false;
    const readEnd = () => {
      atEnd = element.scrollTop >= element.scrollHeight - element.clientHeight - 1;
    };
    const readScroll = () => {
      settledScroll = element.scrollTop;
      const clamped = element.scrollTop >= element.scrollHeight - element.clientHeight - 1;
      if (pinnedToEnd && !clamped && Math.abs(element.scrollTop - pinWrote) >= 1) {
        pinnedToEnd = false;
      }
      readEnd();
    };
    const stopKeyScroll = () => {
      keyScrolling = false;
      restOnSettle = false;
    };
    const onKey = (event: KeyboardEvent) => {
      lastInput = 'key';
      opening = false;
      focusMoving = false;
      if (keyScrollsBody(event, element)) {
        restOnSettle = false;
        keyScrolling = true;
      }
      pinnedToEnd = false;
      settledScroll = element.scrollTop;
    };
    const onPointer = () => {
      lastInput = 'pointer';
      opening = false;
      focusMoving = false;
      stopKeyScroll();
      pinnedToEnd = false;
    };
    const onWheel = () => {
      opening = false;
      stopKeyScroll();
      pinnedToEnd = false;
    };
    const onScrollEnd = () => {
      keyScrolling = false;
      if (!restOnSettle) {
        return;
      }
      const before = element.scrollTop;
      keepFocusInView({
        element,
        head: head?.current ?? null,
        keep: 'moved',
        measure,
        topClip,
      });
      // A settle that moved the body waits for its own `scrollend` to judge the field again.
      restOnSettle = Math.abs(element.scrollTop - before) >= 0.5;
    };
    // Chromium has already scrolled a control that Tab focuses out of view, to its
    // centre, when `focusin` arrives, and that centre is no rest. So the rule judges
    // the move from the scroll before it: a field whole in view there stays there,
    // and one that was not moves to a rest. Focus inside a popup moves nothing;
    // focus back on its trigger takes the usual rule.
    const onFocusIn = (event: FocusEvent) => {
      const focused = event.target;
      if (!(focused instanceof Element)) {
        return;
      }
      if (inPopup(focused, element)) {
        return;
      }
      keyboardFocus = isKeyboardFocus(focused, lastInput);
      restOnSettle = keyboardFocus && keyScrolling;
      if (keyboardFocus && head?.current?.contains(focused) === true) {
        revealInHead(element, focused, measure(element).topCover ?? 0);
      } else if (keyboardFocus) {
        keepFocusInView({
          element,
          head: head?.current ?? null,
          keep: 'moved',
          measure,
          opening,
          scrollTop: settledScroll,
          topClip,
        });
      }
    };
    // The drawer reveals a newly focused control too, 16 from the body's edge and
    // smoothly, in the same focus dispatch: it would move a pressed control from under
    // the pointer and the form behind a popup. The rule above has decided that move, so
    // the body drops the drawer's scroll while focus moves, from the document's capture
    // of `focusin` to the window's, and takes it otherwise (a phone keyboard's rise).
    // It drops it always while focus sits in the head, which `revealInHead` reveals.
    const startFocusMove = () => {
      focusMoving = true;
    };
    const endFocusMove = () => {
      focusMoving = false;
    };
    const view = owner.defaultView;
    Object.defineProperty(element, 'scrollBy', {
      configurable: true,
      value: (...args: unknown[]) => {
        const focused = owner.activeElement;
        const inHead = focused !== null && head?.current?.contains(focused) === true;
        if (!focusMoving && !inHead) {
          // oxlint-disable-next-line typescript/unbound-method -- applied to the body itself
          Reflect.apply(Element.prototype.scrollBy, element, args);
        }
      },
    });
    owner.addEventListener('keydown', onKey, true);
    owner.addEventListener('pointerdown', onPointer, true);
    owner.addEventListener('mousedown', onPointer, true);
    owner.addEventListener('focusin', startFocusMove, true);
    view?.addEventListener('focusin', endFocusMove);
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('scroll', readScroll, { passive: true });
    element.addEventListener('scrollend', onScrollEnd);
    owner.addEventListener('wheel', onWheel, { capture: true, passive: true });
    owner.addEventListener('focusout', readScroll, true);
    const stopListening = () => {
      element.removeEventListener('scroll', readScroll);
      element.removeEventListener('scrollend', onScrollEnd);
      owner.removeEventListener('wheel', onWheel, true);
      owner.removeEventListener('focusout', readScroll, true);
      owner.removeEventListener('keydown', onKey, true);
      owner.removeEventListener('pointerdown', onPointer, true);
      owner.removeEventListener('mousedown', onPointer, true);
      owner.removeEventListener('focusin', startFocusMove, true);
      view?.removeEventListener('focusin', endFocusMove);
      element.removeEventListener('focusin', onFocusIn);
      Reflect.deleteProperty(element, 'scrollBy');
    };
    if (typeof ResizeObserver === 'undefined') {
      return stopListening;
    }
    // The body's scroll height at the last resize, to tell content that shrank.
    let lastHeight = element.scrollHeight;
    const onResize = () => {
      if (element.clientHeight === 0) {
        return;
      }
      const { extents, ...end } = measure(element);
      const { naturalEnd, rests } = end;
      const next = restingRoom({ ...end, lastTop: extents.at(-1)?.top });
      if (next !== roomRef.current) {
        roomRef.current = next;
        setRoom(next);
      }
      // Content that shrinks under a body scrolled to its end (a fold closing there) has
      // the browser clamp the scroll to the new end, which is no rest, so a block shows cut
      // under the header (MMR-843). Such a clamp pins the body to its end rest (the rest
      // itself, since the room's whole-pixel end can sit a sliver past it) through the
      // resizes that follow, since a fold closes over several frames and the rests move
      // with it, until the operator's next key, press, or wheel.
      const height = element.scrollHeight;
      if (atEnd && height < lastHeight && element.scrollTop >= height - element.clientHeight - 1) {
        pinnedToEnd = true;
        pinnedAt = performance.now();
      }
      lastHeight = height;
      if (pinnedToEnd && performance.now() - pinnedAt > PIN_MS) {
        pinnedToEnd = false;
      }
      if (pinnedToEnd) {
        pinWrote = restAtEnd(element, rests, naturalEnd, next);
      }
      // A body that shrinks (a phone's keyboard) or a field that grows keeps focus in view:
      // clear of the footer for a keyboard focus, and only whole for a pointer's.
      keepFocusInView({
        element,
        head: head?.current ?? null,
        keep: keyboardFocus ? 'clear' : 'whole',
        measure,
        opening,
        topClip,
      });
      readEnd();
    };
    onResize();
    const observer = new ResizeObserver(onResize);
    observer.observe(element);
    const content = element.firstElementChild;
    if (content !== null) {
      observer.observe(content);
    }
    return () => {
      stopListening();
      observer.disconnect();
    };
  }, [body, measure, topClip, head]);

  return room;
}
