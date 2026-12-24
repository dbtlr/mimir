import {
  SegmentedControl as SdkSegmentedControl,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { cva } from 'class-variance-authority';
import { useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, RefObject } from 'react';

import { cn } from '../../lib/cn';

/*
 * The segmented control — a quiet track on the panel ground (2px inset padding).
 * The active segment is an accent wash + inset ring; the rest are dim ink that
 * warms on hover. The class helpers are exported so routed variants (e.g. a
 * Link-based lens toggle) can wear the same skin without a fixed element type.
 * Built on UI SDK's Segmented Control, which owns the radio-group
 * behavior: one tab stop, arrows move and announce the selection. Two gaps in
 * the SDK are closed here: Enter on a segment must not submit the surrounding
 * form (the SDK's hidden radios would), and Home/End jump to the first/last.
 */
export const segmentedTrackClass =
  'inline-flex gap-px rounded-lg bg-well-850 p-0.5 inset-ring inset-ring-line';

/*
 * A form's track (DESIGN.md, Sizes): the field's full width on the control
 * ground, its edge ink-faint like every control's (state-red while its
 * field is invalid), at least 50 tall on a phone (a 3px inset leaves each
 * segment a 44 tap target) and 44 from `md` up. These are minimums: the track
 * grows when a label wraps to two lines, so no label clips.
 */
const FIELD_TRACK_CLASS =
  'flex min-h-[50px] w-full gap-0.5 rounded-lg bg-well-950 p-[3px] inset-ring inset-ring-ink-faint aria-[invalid=true]:inset-ring-state-red md:min-h-11 data-wrap:flex-wrap';

/*
 * Segment text is 14/20 at 500 in sentence case (a provider's values keep their
 * own case). The selected segment is an accent wash with a full-strength ring,
 * so the state reads without hue alone; focus is a 2px ring inset inside the
 * segment that replaces the selection ring while it shows.
 */
export const segmentVariants = cva(
  'rounded-md px-2.5 py-1 text-label font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent focus-visible:inset-ring-0',
  {
    defaultVariants: { active: false, size: 'compact' },
    variants: {
      active: {
        false: 'text-ink-dim hover:text-ink-bright',
        true: 'bg-accent/12 text-accent-foreground inset-ring inset-ring-accent',
      },
      size: {
        compact: '',
        field: 'min-w-0 flex-1 truncate px-3 md:px-5',
      },
    },
  },
);

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  /** Machine vocabulary (`p0`), set in mono at the sans x-height (DESIGN.md, Type). */
  mono?: boolean;
};

/*
 * A field track whose labels run past a word (the Seeds Show, a task's
 * Grooming): on a phone each segment is sized to its label with 6 of padding a
 * side, the row still spanning the field (DESIGN.md, A form). The label sits
 * in a box at least 32 px wide, so no segment is narrower than the 44 tap
 * target; the floor is in px, as a tap target is, so it does not grow with the
 * text size. When the row cannot hold every label on one line (a 320 phone), a
 * label wraps to two lines inside its 44 tall segment, and none shrinks below
 * its longest word, so nothing clips. When even that cannot fit (200% text on
 * a phone), the track wraps onto more rows (`useWrapWhenCrowded`), each
 * segment still 44 tall, and the track grows to hold a label that wraps to two
 * lines. From `md` up the segments share the track equally.
 */
const FIT_SEGMENT_CLASS =
  'min-h-[44px] min-w-min flex-auto whitespace-normal py-0 px-1.5 md:min-h-[38px] md:flex-1 md:px-3';

const FIT_LABEL_CLASS = 'inline-block min-w-[32px] text-balance';

/*
 * Wraps a `fit` track onto more rows only when its segments, each at its
 * longest word, overflow one row. It measures the one-row layout each time the
 * track or a segment resizes, before paint, so the track never shows it.
 */
function useWrapWhenCrowded(track: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    const element = track.current;
    if (!enabled || element === null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const overflows = () => element.scrollWidth > element.clientWidth + 0.5;
    const decide = () => {
      element.removeAttribute('data-wrap');
      if (overflows()) {
        element.setAttribute('data-wrap', '');
      }
    };
    decide();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      // A row that has just outgrown its track (the text grew, a font arrived) wraps now, or
      // this frame would draw it past the sheet. The wrap resizes what is observed, so the
      // browser may report a ResizeObserver loop: it only means the rest is told next frame.
      if (!element.hasAttribute('data-wrap') && overflows()) {
        element.setAttribute('data-wrap', '');
        return;
      }
      // Whether a wrapped row fits again can wait a frame, which keeps that report rare.
      frame = requestAnimationFrame(decide);
    });
    observer.observe(element);
    for (const segment of element.children) {
      observer.observe(segment);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeAttribute('data-wrap');
    };
  }, [track, enabled]);
}

const MONO_SEGMENT_CLASS = 'font-mono [font-size-adjust:var(--mono-adjust)]';

// Runs in the capture phase so it wins over the SDK's own Enter-submits-form
// handling; Home/End select and focus the first or last option.
function handleKeyDownCapture<T extends string>(
  e: KeyboardEvent<HTMLElement>,
  options: readonly SegmentedOption<T>[],
  onChange: (value: T) => void,
) {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  // A disabled control (its own, or one a containing Field passes down)
  // changes nothing; UI SDK marks the root `data-disabled` either way.
  if ((e.key !== 'Home' && e.key !== 'End') || e.currentTarget.hasAttribute('data-disabled')) {
    return;
  }
  const index = e.key === 'Home' ? 0 : options.length - 1;
  const target = options[index];
  if (target === undefined) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  onChange(target.value);
  const segments = e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
  segments[index]?.focus();
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  segmentClassName,
  size = 'compact',
  fit = false,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** `field` spans a form field's width at the control height; `compact` sits inline. */
  size?: 'compact' | 'field';
  /** On a `field` track, size each segment to its label on a phone (at least 44), for labels past a word. */
  fit?: boolean;
  className?: string;
  /** Per-segment overrides (e.g. the authoring sheet's pill-shaped, mixed-case type selector). */
  segmentClassName?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  useWrapWhenCrowded(track, fit && size === 'field');
  return (
    <SdkSegmentedControl<T>
      ref={track}
      // Inside a Form sheet field, UI SDK's Field also ties the group to the field's label.
      aria-label={ariaLabel}
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      className={cn(size === 'field' ? FIELD_TRACK_CLASS : segmentedTrackClass, className)}
      onKeyDownCapture={(e) => {
        handleKeyDownCapture(e, options, onChange);
      }}
    >
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          className={cn(
            segmentVariants({ active: value === option.value, size }),
            fit && FIT_SEGMENT_CLASS,
            option.mono === true && MONO_SEGMENT_CLASS,
            segmentClassName,
          )}
        >
          {fit ? <span className={FIT_LABEL_CLASS}>{option.label}</span> : option.label}
        </SegmentedControlItem>
      ))}
    </SdkSegmentedControl>
  );
}
