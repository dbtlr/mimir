import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import type { StateMark as StateMarkValue } from '../../../lib/state-marks';
import { Card } from '../../ui/card';
import { StateMark } from '../../ui/state-mark';

/*
 * A record's timeline rows (ADR 0019, MMR-728 refinement), hung on the
 * thread a `thread` day fold draws: each row keeps a 16 column whose dot sits
 * on the thread, as the Finished row's does, and its content 8 after it, so
 * an event's words and a note's card line up with the day label. An event is
 * its words, wrapping when they run long, and not a link; a note is a card on
 * the thread.
 */

/*
 * A thread row's mark sits on a `well-900` square 3 wider than itself on
 * every side, which hides the thread behind it, so a ring, a dash, or a
 * diamond reads clear of the line (MMR-940).
 */

/**
 * A 7 dot on the thread: `className` gives the fill, `ink-dim` for an event
 * that moves no state; without one the dot is hollow, as a note's is.
 */
export function ThreadDot({ className }: { className?: string }) {
  return (
    <span aria-hidden className="mt-1 flex bg-well-900 p-[3px]">
      <span
        className={cn(
          'size-[7px] shrink-0 rounded-full',
          className ?? 'inset-ring-[1.5px] inset-ring-ink-dim',
        )}
      />
    </span>
  );
}

/** A state's 10 mark on the thread, centred on the row's first 20 line; a past state's mark stands still. */
export function ThreadMark({ mark }: { mark: StateMarkValue }) {
  return (
    <span aria-hidden className="mt-0.5 flex bg-well-900 p-[3px]">
      <StateMark mark={mark} still />
    </span>
  );
}

/** The 16 dot column and the content 8 after it. */
function ThreadRow({ dot, children }: { dot: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-2">
      <span aria-hidden className="relative z-[1] flex items-start justify-center">
        {dot}
      </span>
      {children}
    </div>
  );
}

/**
 * One event: its words (14 / 20, the feature sets the lead in `ink-bright`
 * and the detail in `ink-dim`), then its time in 13 mono `ink-dim` at the
 * right. A long event wraps, and the time holds to its first line.
 *
 * The `compact` option is one line off the thread, as a preview's earlier
 * updates list them (DESIGN.md, Preview panel): no dot, the time first in
 * a 44 column, 12 before the words at 14 / 23, which end in an ellipsis
 * where the line does.
 */
export function ThreadEvent(
  props:
    | { compact?: false; dot: ReactNode; time: string; children: ReactNode }
    | { compact: true; time: string; children: ReactNode },
) {
  const { time, children } = props;
  if (props.compact === true) {
    return (
      <div
        data-slot="thread-event"
        className="grid grid-cols-[44px_minmax(0,1fr)] items-baseline gap-x-3 text-body text-ink"
      >
        <time className="font-mono text-meta whitespace-nowrap text-ink-dim">{time}</time>
        <div className="truncate">{children}</div>
      </div>
    );
  }
  const { dot } = props;
  return (
    <ThreadRow dot={dot}>
      <div className="flex items-baseline gap-2 py-px text-label text-ink">
        <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
        <time className="shrink-0 font-mono text-meta whitespace-nowrap text-ink-dim">{time}</time>
      </div>
    </ThreadRow>
  );
}

/**
 * One note: a hollow dot, then a card (the Card block's surface, 10 top, 16
 * sides, 14 bottom) headed by its kind and its time in 13 `ink-dim`, 6 above
 * the body. `footer` follows the body, such as a long note's Show all.
 */
export function ThreadNote({
  label = 'Note',
  time,
  footer,
  children,
}: {
  label?: string;
  time: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <ThreadRow dot={<ThreadDot />}>
      <Card className="min-w-0 px-4 pt-2.5 pb-3.5">
        <div className="mb-1.5 flex justify-between gap-2 text-meta text-ink-dim">
          <span>{label}</span>
          <time className="font-mono whitespace-nowrap">{time}</time>
        </div>
        {children}
        {footer}
      </Card>
    </ThreadRow>
  );
}
