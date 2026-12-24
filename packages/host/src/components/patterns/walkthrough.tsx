import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentProps, MouseEvent, ReactNode, RefObject } from 'react';

import { cn } from '../../lib/cn';
import { useMediaQuery } from '../../lib/use-media-query';
import { ActionButton } from '../ui/action-button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { DRAWER_DESKTOP_QUERY } from '../ui/drawer';
import { Field, FieldDescription, FieldLabel } from '../ui/field';
import { iconButtonClass } from '../ui/icon-button';
import { CloseIcon } from '../ui/icons';
import { Radio, RadioGroup } from '../ui/radio';
import { Textarea } from '../ui/textarea';
import { useFinalFocus } from './opener';
import { useOpening } from './opening';
import { CONTINUES_FOOT, SCROLLED_HEAD, useScrollCue } from './scroll-cue';
import type { ScrollCue } from './scroll-cue';

/** What a Walkthrough's parts share: whether a commit holds the layer, how to run one, its heading, and the scroll cue. */
type WalkthroughState = {
  busy: boolean;
  commit: ReturnType<typeof useOpening>['commit'];
  heading: RefObject<HTMLHeadingElement | null>;
  /** The screen's body hands itself to the scroll cue. */
  scroller: ScrollCue['attach'];
  /** The body runs on below the reply bar. */
  continues: boolean;
  note: NoteFocus;
};

/**
 * Keeps focus in the screen's note across a remount: a `WalkthroughRow`
 * changing arrangement (crossing `md`, or its note no longer fitting beside
 * Back and the commit) moves the note between its own row and the row's
 * middle column, and the note, which held focus, is a new element.
 */
type NoteFocus = {
  attach: (field: HTMLTextAreaElement | null) => void;
  focused: () => void;
  blurred: () => void;
  /** Gives focus to the note again, with the caret or selection it had, when it held focus before it was remounted. */
  restore: () => void;
};

function useNoteFocus(): NoteFocus {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const held = useRef(false);
  // The caret or selection of the field a remount detached, for the new field to take.
  const selection = useRef<Parameters<HTMLTextAreaElement['setSelectionRange']>>([0, 0]);
  return useMemo(
    () => ({
      attach: (attached) => {
        const detached = field.current;
        if (attached === null && detached !== null) {
          selection.current = [
            detached.selectionStart,
            detached.selectionEnd,
            detached.selectionDirection,
          ];
        }
        field.current = attached;
      },
      // A remount delivers no blur: a detached note's focusout never reaches React's root. A blur is the user leaving.
      blurred: () => {
        held.current = false;
      },
      focused: () => {
        held.current = true;
      },
      restore: () => {
        const note = field.current;
        if (note === null) {
          held.current = false;
        } else if (held.current && note.ownerDocument.activeElement !== note) {
          note.focus();
          note.setSelectionRange(...selection.current);
        }
      },
    }),
    [],
  );
}

const WalkthroughContext = createContext<WalkthroughState | null>(null);

function useWalkthrough(): WalkthroughState {
  const state = useContext(WalkthroughContext);
  if (state === null) {
    throw new Error('A Walkthrough part renders inside a Walkthrough');
  }
  return state;
}

/** Whether a commit holds the Walkthrough: a part the feature builds disables while it does. */
export function useWalkthroughBusy(): boolean {
  return useWalkthrough().busy;
}

export type WalkthroughProps = {
  /** The header's title, which names the dialog. */
  title: ReactNode;
  /** "N of M", or the name of a step past the questions; none hides it. */
  progress?: string | null;
  /** The phone's segmented progress under the header; none hides it. */
  steps?: { count: number; current: number } | null;
  /** The Close icon button's name, such as "Close the walkthrough". */
  closeLabel: string;
  /** Close or Escape, unless a commit holds the layer. */
  onClose: () => void;
  /** A call the caller runs is in flight: commits, Back, and Close disable, and Escape holds. */
  pending?: boolean;
  /** Names the screen shown. When it changes, focus moves to the new screen's `WalkthroughHeading`. */
  screen: string;
  /** A standing state at the top of the layer, such as the offline notice. */
  banner?: ReactNode;
  /** Beside the screen from `md` up, such as a rail of the steps. */
  aside?: ReactNode;
  /** The screen: a `WalkthroughBody`, then a `WalkthroughBar`. */
  children: ReactNode;
};

/**
 * Walkthrough: use it
 * for a guided series of answers, one screen at a time. A Dialog that covers
 * the whole console at every width; the console beneath is inert. A screen's
 * body scrolls under the fixed top and shows the scroll cue. Each screen's
 * heading takes focus as it shows, never a commit, so a key held down writes
 * nothing. Answers are a `WalkthroughChoices` (Radio: the arrow keys move the
 * selection) and a `WalkthroughNote`. A `WalkthroughCommit` runs once at a
 * time; while its promise or the caller's `pending` call runs, Close, Back,
 * and Escape hold and the answers are read-only; a refusal returns focus to
 * the commit. Close returns focus to what had it before the layer opened.
 */
export function Walkthrough({
  title,
  progress,
  steps,
  closeLabel,
  onClose,
  pending = false,
  screen,
  banner,
  aside,
  children,
}: WalkthroughProps) {
  // The layer mounts open and closes by unmounting, so this is its one opening.
  const returnTo = useFinalFocus(true, undefined);
  const { busy, commit } = useOpening(true, pending);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    heading.current?.focus();
    // When the screen changes, its new heading takes focus.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [screen]);
  const holdsFocus = useHoldFocus(heading, busy);
  const top = useRef<HTMLDivElement | null>(null);
  useLayerTopBar(top);
  const note = useNoteFocus();
  const { attach: scroller, scrolled, continues } = useScrollCue();
  const state = useMemo(
    () => ({ busy, commit, continues, heading, note, scroller }),
    [busy, commit, continues, note, scroller],
  );
  return (
    <WalkthroughContext value={state}>
      <Dialog
        open
        modal
        onOpenChange={(next, details) => {
          if (next) {
            return;
          }
          if (busy) {
            details.cancel();
          } else {
            onClose();
          }
        }}
      >
        <DialogContent
          ref={holdsFocus}
          size="full"
          initialFocus={() => heading.current}
          finalFocus={returnTo}
          className="gap-0 overflow-hidden p-0"
        >
          {/* The fixed top: the banner, the header, and a phone's segmented bar, closed by one hairline. */}
          <div
            ref={top}
            data-slot="walkthrough-top"
            data-scrolled={scrolled ? '' : undefined}
            className={cn('relative z-10 border-b border-line bg-well-950', SCROLLED_HEAD)}
          >
            {banner}
            <header className="flex items-center gap-3 frame-px-5 py-3 md:frame-px-6">
              <DialogClose aria-label={closeLabel} disabled={busy} className={iconButtonClass}>
                <CloseIcon />
              </DialogClose>
              <DialogTitle className="flex min-w-0 flex-1 items-baseline gap-2 text-base font-semibold text-ink-bright">
                {title}
              </DialogTitle>
              {progress !== null && progress !== undefined && (
                // On a phone the segmented bar shows the progress, and the title takes the room.
                <p
                  className={cn(
                    'text-meta leading-5 font-semibold whitespace-nowrap text-attention-foreground',
                    steps !== null && steps !== undefined && 'max-md:sr-only',
                  )}
                >
                  {progress}
                </p>
              )}
            </header>
            {steps !== null && steps !== undefined && (
              <StepBar {...steps} className="frame-px-5 pb-3 md:hidden" />
            )}
          </div>
          <div className="flex min-h-0 flex-1">
            {aside}
            <div className="flex min-w-0 flex-1 flex-col md:not-first:away-from-left-edge">
              {children}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </WalkthroughContext>
  );
}

/**
 * Keeps focus in the layer when what held it leaves the screen, as when a
 * refresh drops the decision whose answers had focus: once the layer's content
 * changes and focus has fallen to the body, the screen's heading takes it.
 * While a commit runs, and until its refusal has given focus back to the
 * commit, it waits. Returns the ref callback for the layer's content.
 */
function useHoldFocus(heading: RefObject<HTMLHeadingElement | null>, busy: boolean) {
  const held = useRef(busy);
  // Passive, so it frees after the commit's own refocus effect, which useOpening runs first.
  useEffect(() => {
    held.current = busy;
  }, [busy]);
  return useCallback(
    (layer: HTMLElement | null) => {
      if (layer === null) {
        return undefined;
      }
      const doc = layer.ownerDocument;
      const observer = new MutationObserver(() => {
        const { activeElement, body } = doc;
        if (!held.current && (activeElement === null || activeElement === body)) {
          heading.current?.focus();
        }
      });
      observer.observe(layer, { childList: true, subtree: true });
      return () => {
        observer.disconnect();
      };
    },
    [heading],
  );
}

/**
 * The name of the CSS variable that holds how far below the viewport's top
 * the open layer's fixed top ends, at its bottom hairline. NoticeHost places a
 * phone's Notice 8 below it, as it does below the console's top bar.
 */
export const LAYER_TOP_BAR_VARIABLE = '--layer-top-bar-height';

/**
 * While the layer is open, sets `LAYER_TOP_BAR_VARIABLE` on the root from the
 * measured fixed top: the banner, when one shows, the header, and a phone's
 * segmented bar. It reads layout offsets, not the bounding box, so the
 * layer's entry scale does not skew it; the layer covers the viewport from
 * its top edge.
 */
function useLayerTopBar(top: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = top.current;
    if (node === null) {
      return undefined;
    }
    const root = node.ownerDocument.documentElement;
    const measure = () => {
      root.style.setProperty(
        LAYER_TOP_BAR_VARIABLE,
        `${String(node.offsetTop + node.offsetHeight)}px`,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty(LAYER_TOP_BAR_VARIABLE);
    };
  }, [top]);
}

/** Where a segment stands against the current step. */
function stepState(index: number, current: number): 'done' | 'current' | 'ahead' {
  if (index === current) {
    return 'current';
  }
  return index < current ? 'done' : 'ahead';
}

/**
 * The segmented bar: one segment for each step, the done ones dimmer, the
 * current one full, the ones ahead in `line-bright`. The Walkthrough's is in
 * the attention tone, violet, as part of a phone's fixed top, 12 under the
 * header's title row and 12 above the hairline, so scrolling text never meets
 * it. The paged reader's (a project's brief on a phone) is
 * in the neutral tone, `ink-bright`. Each caller places it with `className`.
 */
export function StepBar({
  count,
  current,
  tone = 'attention',
  className,
}: {
  count: number;
  current: number;
  tone?: 'attention' | 'neutral';
  className?: string;
}) {
  const neutral = tone === 'neutral';
  return (
    <div
      aria-hidden
      data-slot={neutral ? 'step-bar' : 'walkthrough-steps'}
      className={cn('flex gap-1', className)}
    >
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          data-state={stepState(index, current)}
          className={cn(
            'h-1 flex-1 rounded-sm transition-colors',
            index < current && (neutral ? 'bg-ink-bright/55' : 'bg-attention/55'),
            index === current && (neutral ? 'bg-ink-bright' : 'bg-attention'),
            // `line-bright` shows on the header's fill in both themes; `well-800` does not in light.
            index > current && 'bg-line-bright',
          )}
        />
      ))}
    </div>
  );
}

/** A screen's heading: it takes focus when the screen shows. */
export function WalkthroughHeading({ className, children, ...props }: ComponentProps<'h2'>) {
  const { heading } = useWalkthrough();
  return (
    <h2
      ref={heading}
      tabIndex={-1}
      className={cn(
        'text-header leading-7 font-bold tracking-[-0.01em] wrap-anywhere text-ink-bright outline-none',
        className,
      )}
      {...props}
    >
      {children}
    </h2>
  );
}

/**
 * The scrolling body of a screen, above its bar, on the 600px measure. Its
 * text is prose, 14 / 23; a meta line in it sets its own 13 / 20. It feeds
 * the scroll cue: the fixed top's shadow once it has scrolled, and the bar's
 * edge while it runs on below.
 */
export function WalkthroughBody({ children }: { children: ReactNode }) {
  const { scroller } = useWalkthrough();
  return (
    <div
      ref={scroller}
      data-slot="walkthrough-body"
      className="flex-1 overflow-y-auto frame-px-5 pt-6 pb-8 md:frame-px-12 md:pt-8 md:pb-10"
    >
      <div className="flex flex-col text-body md:max-w-[600px]">{children}</div>
    </div>
  );
}

/**
 * The bar at the foot of a screen: a hairline above, the fixed top's `line`, and
 * the commit in it. While the body runs on below it, the hairline steps to
 * the overflow cue's edge and the bar casts the upward shadow.
 */
export function WalkthroughBar({ children }: { children: ReactNode }) {
  const { continues } = useWalkthrough();
  return (
    <footer
      data-slot="walkthrough-bar"
      data-continues={continues ? '' : undefined}
      className={cn(
        'relative z-10 border-t border-line bg-well-950 frame-px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:frame-px-12 md:pt-4 md:pb-[calc(1rem+env(safe-area-inset-bottom))]',
        CONTINUES_FOOT,
      )}
    >
      <div className="flex flex-col gap-2 md:max-w-[600px]">{children}</div>
    </footer>
  );
}

/**
 * A line of the bar above its row, in the meta voice: what the answer does,
 * or why the commit waits.
 */
export function WalkthroughBarLine({ children }: { children: ReactNode }) {
  return <p className="text-meta leading-5 text-pretty text-ink-dim">{children}</p>;
}

/**
 * A row of the bar: `back`, then the `note` when there is one, then the
 * commit (`children`), in that order in the DOM and on screen, so Tab
 * follows what the eye reads. From `md` up they share one row of three
 * columns while the note's column there holds its placeholder on one line.
 * Below `md`, and from `md` up when that column would be narrower (beside the
 * rail on a narrow desktop, or a phone held sideways), the note is a row of
 * its own, first, and Back and the commit share the row under it: the commit
 * fills it below `md` and keeps its third column from `md` up. The
 * arrangements place the note in the DOM where it shows, never reordered by
 * CSS. Both render one structure, the note's own row (or nothing) and then
 * the row of Back, the note (or nothing), and the commit, so Back and the
 * commit are never remounted and keep focus across a change of arrangement
 * (MMR-784). Only the note moves, so a note that had focus takes it back,
 * its draft kept by the caller. A screen with nothing to go back to leaves
 * `back` out, and with it the note, which the row measures between the two: the
 * commit then fills the row below `md` and keeps its column from `md` up.
 */
export function WalkthroughRow({
  back,
  note,
  children,
}: { children: ReactNode } & (
  | { back: ReactNode; note?: ReactNode }
  | { back?: undefined; note?: undefined }
)) {
  const desktop = useMediaQuery(DRAWER_DESKTOP_QUERY);
  const { note: noteFocus } = useWalkthrough();
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const noteFits = useNoteFitsBeside(desktop ? actions : null);
  // After every render: a switch that remounted the note leaves it held but unfocused.
  useLayoutEffect(() => {
    noteFocus.restore();
  });
  const beside = desktop && noteFits && back !== undefined;
  // Every slot stays in place, empty or not, so React keeps Back and the commit across a switch.
  // The note beside takes its three columns itself: `desktop` is 768px, but `md` is 48rem, which a
  // larger browser font size moves past 768px.
  return (
    <>
      {beside ? null : note}
      <div
        ref={setActions}
        className={cn(
          'grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2 md:grid-cols-[auto_minmax(0,1fr)_auto]',
          back === undefined && 'grid-cols-[minmax(0,1fr)]',
          beside && 'grid-cols-[auto_minmax(0,1fr)_auto]',
        )}
      >
        {back}
        {beside ? note : null}
        {children}
      </div>
    </>
  );
}

/**
 * Whether the bar's note, between Back and the commit in `actions` (the row
 * that holds them), would show its placeholder on one line there: the row's
 * width less Back's, the commit's, and the two gaps. Back and the commit keep
 * their widths whether the note sits between them or above them, so the
 * answer holds once the note moves. True until it is measured.
 */
function useNoteFitsBeside(actions: HTMLElement | null): boolean {
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const back = actions?.firstElementChild;
    const commit = actions?.lastElementChild;
    if (actions === null || !(back instanceof HTMLElement) || !(commit instanceof HTMLElement)) {
      return undefined;
    }
    // Layout widths, which the layer's entry transform does not scale. With no note
    // shown, both arrangements draw Back and the commit alike, so the last answer stands.
    const measure = () => {
      const field = actions.closest('[data-slot="walkthrough-bar"]')?.querySelector('textarea');
      if (field == null) {
        return;
      }
      const gap = Number.parseFloat(getComputedStyle(actions).columnGap) || 0;
      const column = actions.clientWidth - back.offsetWidth - commit.offsetWidth - 2 * gap;
      setFits(column >= oneLineWidth(field));
    };
    measure();
    // The console's face loads after the first measure, and a fallback's placeholder is wider.
    const { fonts } = actions.ownerDocument;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- jsdom has no FontFaceSet
    fonts?.addEventListener('loadingdone', measure);
    // The row's width, and the commit's label, which follows the selected answer.
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(actions);
    observer?.observe(commit);
    return () => {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- jsdom has no FontFaceSet
      fonts?.removeEventListener('loadingdone', measure);
      observer?.disconnect();
    };
  }, [actions]);
  return fits;
}

/** The width `field` needs to show its placeholder on one line: the text, its padding, and its borders. */
function oneLineWidth(field: HTMLTextAreaElement): number {
  const style = getComputedStyle(field);
  const probe = field.ownerDocument.createElement('span');
  probe.textContent = field.placeholder;
  probe.style.cssText = 'position: absolute; visibility: hidden; white-space: pre';
  probe.style.font = style.font;
  probe.style.letterSpacing = style.letterSpacing;
  field.ownerDocument.body.append(probe);
  const text = probe.getBoundingClientRect().width;
  probe.remove();
  return (
    Math.ceil(text) +
    [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce(
      (sum, part) => sum + (Number.parseFloat(part) || 0),
      0,
    )
  );
}

/** Back, an icon button with the 44px target; it holds while a commit runs. */
export function WalkthroughBack({
  className,
  disabled,
  onClick,
  ...props
}: ComponentProps<'button'>) {
  const { busy } = useWalkthrough();
  return (
    <button
      type="button"
      aria-label="Back"
      disabled={busy || disabled === true}
      className={cn(
        'inline-flex size-11 items-center justify-center rounded-lg text-ink inset-ring inset-ring-ink-faint hover:inset-ring-ink-dim hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40',
        className,
      )}
      onClick={(event) => {
        if (!isRepeatClick(event)) {
          onClick?.(event);
        }
      }}
      {...props}
    >
      <BackGlyph />
    </button>
  );
}

/** A left arrow on a 16px grid, in `currentColor`. */
function BackGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      width={16}
      height={16}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d="M13 8H3.5M7.5 4L3.5 8l4 4" />
    </svg>
  );
}

/** The screen's one solid action: full width beside Back below `md`, 220 wide in the third column from `md` up. */
const SOLID_CLASS = 'md:col-start-3 md:min-w-[220px]';

// The next screen can appear between clicks. Keyboard activation has detail 0.
export function isRepeatClick(event: MouseEvent): boolean {
  return event.detail > 1;
}

export type WalkthroughCommitProps = Omit<ComponentProps<'button'>, 'onClick'> & {
  /**
   * Writes. A write returns its promise (a mutation's `mutateAsync`), which
   * holds the layer until it settles; a rejection keeps the screen and returns
   * dropped focus here. The caller's call reports why.
   */
  onCommit: () => void | Promise<void>;
  /** The label while the write runs, such as "Sending…"; it names the button then. */
  pendingLabel: ReactNode;
};

/**
 * The screen's one solid action when it writes: it runs once at a time, holds
 * the layer while it runs, and reads `pendingLabel` until it settles.
 */
export function WalkthroughCommit({
  className,
  disabled,
  onCommit,
  pendingLabel,
  children,
  ...props
}: WalkthroughCommitProps) {
  const { busy, commit } = useWalkthrough();
  return (
    <ActionButton
      size="form"
      aria-busy={busy}
      disabled={busy || disabled === true}
      className={cn(SOLID_CLASS, className)}
      onClick={(event) => {
        if (!isRepeatClick(event)) {
          void commit(event.currentTarget, onCommit, () => undefined);
        }
      }}
      {...props}
    >
      {busy ? pendingLabel : children}
    </ActionButton>
  );
}

/**
 * The screen's one solid action when it only moves on and writes nothing,
 * such as "Confirm and continue". Each press moves one screen, and the second
 * click of a double click is ignored; it holds while a commit runs.
 */
export function WalkthroughNext({
  className,
  disabled,
  onClick,
  ...props
}: ComponentProps<'button'>) {
  const { busy } = useWalkthrough();
  return (
    <ActionButton
      size="form"
      disabled={busy || disabled === true}
      className={cn(SOLID_CLASS, className)}
      onClick={(event) => {
        if (!isRepeatClick(event)) {
          onClick?.(event);
        }
      }}
      {...props}
    />
  );
}

/** One answer a `WalkthroughChoices` offers. */
export type WalkthroughChoice = {
  value: string;
  /** The option's text, which names its radio; flags beside it may join the name. */
  label: ReactNode;
  /** More about the option, under it, shown whole: it describes the radio. */
  detail?: ReactNode;
};

/**
 * The answers: a Radio group, one row per choice, whose arrow keys move the
 * selection. The whole row is the radio's label, so a tap anywhere on it, the
 * detail included, chooses it. Read-only while a commit runs.
 */
export function WalkthroughChoices({
  label,
  choices,
  value,
  onChange,
}: {
  /** Names the group, such as "Your answer to MMR-q7". */
  label: string;
  choices: readonly WalkthroughChoice[];
  /** The chosen value; null chooses none, so the operator picks. */
  value: string | null;
  onChange: (value: string) => void;
}) {
  const { busy } = useWalkthrough();
  const group = useId();
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      readOnly={busy}
      onClickCapture={(event) => {
        if (isRepeatClick(event)) {
          // A label would forward the click to its radio with detail 0.
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      // 20 below the prose above it, whether or not a why is there.
      className="mt-5 flex flex-col border-t border-line"
    >
      {choices.map((choice, index) => {
        const chosen = choice.value === value;
        const textId = `${group}-${String(index)}`;
        const detailId = `${textId}-detail`;
        const hasDetail = choice.detail !== undefined && choice.detail !== null;
        return (
          <label
            key={choice.value}
            className="flex min-h-11 cursor-pointer items-start gap-3 border-b border-line px-1 py-3 has-[:focus-visible]:rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-accent md:min-h-9"
          >
            <Radio
              value={choice.value}
              aria-labelledby={textId}
              aria-describedby={hasDetail ? detailId : undefined}
              // The row draws the focus ring, so the radio's own would frame inside a frame.
              className="mt-[0.1875rem] focus-visible:outline-none"
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span
                id={textId}
                className={cn(
                  'flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[0.9375rem] leading-[1.375rem] wrap-anywhere',
                  chosen ? 'text-ink-bright' : 'text-ink',
                )}
              >
                {choice.label}
              </span>
              {hasDetail && (
                <span
                  id={detailId}
                  // Whole, chosen or not, at the meta measure: reading an option never takes selecting it.
                  className="max-w-[440px] text-meta leading-5 text-pretty whitespace-pre-line text-ink-dim wrap-anywhere"
                >
                  {choice.detail}
                </span>
              )}
            </span>
          </label>
        );
      })}
    </RadioGroup>
  );
}

/**
 * A text box for a note or an answer of the operator's own: one line tall,
 * growing to four lines, then scrolling (Textarea `grow`). Its label names it;
 * read-only while a commit runs. `box` starts it three lines tall and lets it
 * grow to eight, for an answer that may run to paragraphs. `shown` makes it a
 * Field: its label above it, and `help`, when given, under it.
 */
export function WalkthroughNote({
  label,
  placeholder,
  value,
  onChange,
  box = false,
  shown = false,
  help,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  box?: boolean;
  shown?: boolean;
  help?: ReactNode;
}) {
  const { busy, note } = useWalkthrough();
  const field = (
    <Textarea
      ref={(element) => {
        note.attach(element);
      }}
      onFocus={() => {
        note.focused();
      }}
      onBlur={() => {
        note.blurred();
      }}
      grow
      aria-label={shown ? undefined : label}
      placeholder={placeholder}
      value={value}
      readOnly={busy}
      onChange={(event) => onChange(event.target.value)}
      className={box ? 'max-h-[calc(12.25rem+2px)] min-h-22' : undefined}
    />
  );
  if (!shown) {
    return field;
  }
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      {field}
      {help !== undefined && <FieldDescription>{help}</FieldDescription>}
    </Field>
  );
}
