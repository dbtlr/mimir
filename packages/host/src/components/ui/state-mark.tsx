import type { StatusWord } from '@mimir/contract';
import type { CSSProperties, ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { FAMILY_COLOR, markPulses, statusMark } from '../../lib/state-marks';
import type { MarkShape, StateMark as Mark } from '../../lib/state-marks';

/*
 * The state mark (ADR 0019, MMR-940 refinement; DESIGN.md, State marks): a
 * 10px shape in its family's hue before a state's word. Decorative: the word
 * beside it names the state.
 */

/** Each shape on a 10 grid: strokes are 1.5 and sit inside the box. */
const SHAPES: Record<MarkShape, ReactNode> = {
  bars: (
    <>
      <rect width="3.4" height="10" rx="1" />
      <rect x="6.6" width="3.4" height="10" rx="1" />
    </>
  ),
  centre: (
    <>
      <circle cx="5" cy="5" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle data-part="centre" cx="5" cy="5" r="1.25" />
    </>
  ),
  dash: <rect y="3.5" width="10" height="3" rx="1.5" />,
  diamond: (
    <path d="M4.646 .854Q5 .5 5.354 .854L9.146 4.646Q9.5 5 9.146 5.354L5.354 9.146Q5 9.5 4.646 9.146L.854 5.354Q.5 5 .854 4.646Z" />
  ),
  'diamond-outline': (
    <path
      fillRule="evenodd"
      d="M4.646 .854Q5 .5 5.354 .854L9.146 4.646Q9.5 5 9.146 5.354L5.354 9.146Q5 9.5 4.646 9.146L.854 5.354Q.5 5 .854 4.646ZM5 2.621L2.621 5L5 7.379L7.379 5Z"
    />
  ),
  half: (
    <>
      <circle cx="5" cy="5" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5 0A5 5 0 0 0 5 10Z" />
    </>
  ),
  ring: <circle cx="5" cy="5" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />,
  solid: <circle cx="5" cy="5" r="5" />,
};

/**
 * A state's 10 mark in its family's hue. The amber half pulses unless motion
 * is reduced or the mark is `still`, as a history row's is: only a live state
 * moves (ADR 0019 §8).
 */
export function StateMark({
  mark,
  still = false,
  className,
}: {
  mark: Mark;
  still?: boolean;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      data-slot="state-mark"
      data-shape={mark.shape}
      data-family={mark.family}
      viewBox="0 0 10 10"
      fill="currentColor"
      className={cn(
        'inline-block size-2.5 shrink-0 overflow-visible',
        !still && markPulses(mark) && 'animate-pulse-dot rounded-full motion-reduce:animate-none',
        className,
      )}
      style={{ color: FAMILY_COLOR[mark.family] }}
    >
      {SHAPES[mark.shape]}
    </svg>
  );
}

/** A task status's mark. */
export function StatusMark({ status, className }: { status: StatusWord; className?: string }) {
  return <StateMark mark={statusMark(status)} className={className} />;
}

/**
 * A delivery member bar's segment: its state's shape drawn as a pattern in the
 * family hue (DESIGN.md, The marks' geometry). The patterns live in
 * `styles.css` under `[data-slot='state-segment']`.
 */
export function StateSegment({
  mark,
  grow,
  segmentKey,
}: {
  mark: Mark;
  grow: number;
  segmentKey?: string;
}) {
  const style: CSSProperties & { '--mark': string } = {
    '--mark': FAMILY_COLOR[mark.family],
    flexBasis: 0,
    flexGrow: grow,
  };
  return (
    <span
      data-slot="state-segment"
      data-segment={segmentKey}
      data-shape={mark.shape}
      data-family={mark.family}
      style={style}
    />
  );
}
