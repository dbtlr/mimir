import { bindDrag, dragThreshold } from '@ui-sdk/core';
import type { BindDragOptions } from '@ui-sdk/core';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';

import { cn } from '../../lib/cn';

/*
 * The SwipeTrack primitive: a row of slides that shows one at a time with the
 * next one peeking at the right edge, turned by a swipe, a mouse or pen drag,
 * or a tap on the peek, for the phone Needs you deck (ADR 0019, MMR-721).
 * UI SDK's Carousel pages by native scroll snap, which settles with the
 * browser's own slide even under reduced motion, springs a drag back at the
 * ends, rests the last slide at the end of the content, and makes the peek
 * `inert`, which swallows the tap that should turn it. So this follows the
 * pointer with UI SDK's `bindDrag` and moves the row with a transform: one
 * slide per swipe, no spring at either end, no slide under reduced motion.
 */

/** Which way a swipe or a tap turned the track: back one slide, or on one. */
export type SwipeTurn = -1 | 1;

export type SwipeTrackProps = {
  /** The slide shown, counted from 0; the caller owns it. */
  index: number;
  count: number;
  /** The identity of the slide at `index`, so a new slide in the same place slides in from the right. */
  itemKey: string;
  /** Asked to turn one slide; the caller moves `index`, or does nothing at an end. */
  onTurn: (turn: SwipeTurn) => void;
  /** A drag began or ended (after its turn), so the caller can hold its slides still meanwhile. */
  onDragChange?: (dragging: boolean) => void;
  /** Whether a swipe or a tap on the peek may turn the track now. */
  enabled?: boolean;
  /** Moves to a new `index` at once, without the turn's slide, as focus brought from outside does. */
  instant?: boolean;
  /** How much of the next slide shows, in px. */
  peek: number;
  /** The gap between slides, in px. */
  gap: number;
  className?: string;
  /** The slides, each `w-(--swipe-slide) shrink-0`. */
  children: ReactNode;
};

/**
 * Shows the slide at `index` with the next slide's first `peek` px at the
 * right edge; the last slide rests where the others do, with nothing beside
 * it. A horizontal swipe or a mouse or pen drag moves the row with the
 * pointer, and once it passes half a slide, letting go turns it one slide; a
 * mostly vertical gesture scrolls the page. A drag never moves past either
 * end. A tap on the peek, or the gap before it (the tap target is
 * `peek + gap` wide), turns it on one and never reaches the peeking slide.
 * Turns slide to rest with no overshoot, and at once under reduced motion.
 */
export function SwipeTrack({
  index,
  count,
  itemKey,
  onTurn,
  onDragChange,
  enabled = true,
  instant = false,
  peek,
  gap,
  className,
  children,
}: SwipeTrackProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  // Ends the drag in progress as its own end would, without a turn: a new press or an unmount.
  const letGo = useRef<(() => void) | undefined>(undefined);
  const shown = useRef({ index, itemKey });
  // The latest render's slides and callbacks: a refetch can land between a press and
  // its drag, so the drag reads what it shows, never what the press saw.
  const latest = useRef({ count, index, onDragChange, onTurn });
  useLayoutEffect(() => {
    latest.current = { count, index, onDragChange, onTurn };
  });

  useEffect(
    () => () => {
      letGo.current?.();
    },
    [],
  );

  // A refetch that moves the shown slide repositions at once; a new slide in
  // the same place (the one shown left) slides in from the right as a turn does.
  useLayoutEffect(() => {
    const row = track.current;
    const before = shown.current;
    shown.current = { index, itemKey };
    if (row === null || (before.index === index && before.itemKey === itemKey)) {
      return;
    }
    if (before.itemKey === itemKey || instant) {
      jump(row, () => undefined);
    } else if (before.index === index) {
      jump(row, () => {
        row.style.setProperty('--swipe-drag', `${String(stepOf(row, gap))}px`);
      });
      row.style.setProperty('--swipe-drag', '0px');
    }
  }, [index, itemKey, gap, instant]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const row = track.current;
    const element = viewport.current;
    if (!enabled || event.button !== 0 || row === null || element === null || count < 2) {
      return;
    }
    letGo.current?.();
    const startX = event.clientX;
    const startY = event.clientY;
    const step = stepOf(row, gap);
    // How far the row may move each way, set when the drag starts.
    let most = 0;
    let least = 0;
    let moved = 0;
    let started = false;
    // Puts the row back and reports the drag's end, once, if it began.
    const release = (turn?: SwipeTurn) => {
      letGo.current = undefined;
      if (!started) {
        return;
      }
      started = false;
      delete row.dataset.dragging;
      row.style.setProperty('--swipe-drag', '0px');
      if (turn !== undefined) {
        latest.current.onTurn(turn);
      }
      latest.current.onDragChange?.(false);
    };
    const drag: BindDragOptions = {
      onEnd: (_event, canceled) => {
        const turns = !canceled && Math.abs(moved) > step / 2;
        release(turns ? turnOf(moved) : undefined);
      },
      onMove: ({ x }) => {
        moved = Math.min(-least, Math.max(-most, x - startX));
        row.style.setProperty('--swipe-drag', `${String(moved)}px`);
      },
      onStart: (move) => {
        // A mostly vertical drag is a scroll; a finger's never reaches here (`touch-action: pan-y`).
        if (Math.abs(move.clientY - startY) > Math.abs(move.clientX - startX)) {
          return false;
        }
        // A refetch since the press can leave one slide, with nothing to turn to.
        const now = latest.current;
        if (now.count < 2) {
          return false;
        }
        // Past either end the row stays put: no stretch, so nothing springs back (ADR 0019 §8).
        most = now.index < now.count - 1 ? step : 0;
        least = now.index > 0 ? -step : 0;
        started = true;
        row.dataset.dragging = '';
        now.onDragChange?.(true);
        return true;
      },
      threshold: dragThreshold,
    };
    const stop = bindDrag(element, event.nativeEvent, drag);
    letGo.current = () => {
      stop();
      release();
    };
  };

  const style: CSSProperties & Record<`--${string}`, string | number> = {
    '--swipe-gap': `${String(gap)}px`,
    '--swipe-index': index,
    '--swipe-slide': `calc(100cqw - ${String(peek + gap)}px)`,
  };

  return (
    <div
      ref={viewport}
      data-slot="swipe-viewport"
      style={style}
      onPointerDown={onPointerDown}
      className={cn(
        // The viewport clips the row, so it holds 4 of room around the shown slide, taken back
        // by its margin, for a focus ring (2 at 2 offset, DESIGN.md) to show whole. On the
        // right the gap and the peek hold that room, unless there is neither.
        'relative @container -my-1 -ml-1 overflow-hidden py-1 pl-1',
        // A swipe takes horizontal touch and leaves the page its scroll; a lone slide takes
        // none. Neither zooms: the stylesheet's lock holds on every element.
        count > 1 && 'touch-pan-y',
        peek + gap === 0 && '-mr-1 pr-1',
        className,
      )}
    >
      <div
        ref={track}
        data-slot="swipe-track"
        className="flex items-stretch gap-(--swipe-gap) transition-transform duration-200 ease-out select-none data-dragging:transition-none data-jump:transition-none motion-reduce:transition-none"
        style={{
          transform:
            'translateX(calc(var(--swipe-index) * -1 * (var(--swipe-slide) + var(--swipe-gap)) + var(--swipe-drag, 0px)))',
        }}
      >
        {children}
      </div>
      {enabled && index < count - 1 && (
        // The peek's tap target, over the peeking slide and the gap before it, so a
        // tap turns the track and never reaches the slide's own controls. It keeps
        // focus where it was, so the turn can carry focus held in the old slide.
        // Keys turn the track by the caller's pager and arrow keys.
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div
          aria-hidden="true"
          data-slot="swipe-peek"
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            onTurn(1);
          }}
          className="absolute inset-y-0 right-0 z-20 cursor-pointer"
          style={{ width: peek + gap }}
        />
      )}
    </div>
  );
}

/** The turn a drag by `moved` px asks for: a drag to the left turns on one. */
function turnOf(moved: number): SwipeTurn {
  return moved < 0 ? 1 : -1;
}

/** How far one turn moves the row: a slide and the gap after it. */
function stepOf(row: HTMLElement, gap: number): number {
  const first = row.firstElementChild;
  return (first instanceof HTMLElement ? first.offsetWidth : row.offsetWidth) + gap;
}

/** Applies `place` without a transition, then lets the next change slide again. */
function jump(row: HTMLElement, place: () => void) {
  row.dataset.jump = '';
  place();
  // Reading layout commits the jump before the transition comes back.
  row.getBoundingClientRect();
  delete row.dataset.jump;
}
