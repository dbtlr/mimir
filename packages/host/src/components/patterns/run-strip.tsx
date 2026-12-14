import { cn } from '../../lib/cn';
import { FAMILY_COLOR } from '../../lib/state-marks';
import type { MarkFamily, StateMark as Mark } from '../../lib/state-marks';
import { StateMark, StateSegment } from '../ui/state-mark';

/*
 * The run strip (ADR 0019, MMR-816 refinement; DESIGN.md, Record header): a
 * record header part under the status line of a page whose record is a run,
 * on every tab, so how far the run has got never hides behind one. No card
 * surface: it reads as the header. Two blocks, stacked 16 apart on a phone
 * and side by side 24 apart from 768: the time, its line over a 6 bar; and
 * the members, their line over the member bar with its legend in words
 * under it. Each line is 13 / 20 `ink-dim` with its figure 600 `ink-bright`;
 * a bar sits 8 under its line and the legend 8 under its bar. The bars are
 * drawing only: the words say everything they show.
 */

/** One status in the distribution: its count, its word in the legend, and its state mark. */
export type RunStripSegment = { key: string; count: number; label: string; mark: Mark };

/** The time line: the elapsed figure, the words after it, what sits at the right, and the bar. */
export type RunStripTime = {
  figure: string;
  words?: string;
  aside?: string;
  /** The share of the budget used, 0 to 1, and the family hue it fills in; none when there is no budget. */
  bar?: { share: number; family: MarkFamily };
};

/** The members: their line ("6 of 15" done), and each status present, in the bar's order. */
export type RunStripMembers = {
  figure: string;
  words: string;
  segments: readonly RunStripSegment[];
};

/** A line: its figure in bright 600, then its words, and an aside at the right. */
function StripLine({ figure, words, aside }: { figure: string; words?: string; aside?: string }) {
  return (
    <p className="m-0 flex items-baseline justify-between gap-3 text-meta text-ink-dim">
      <span className="min-w-0">
        <strong className="font-semibold text-ink-bright">{figure}</strong>
        {words !== undefined && ` ${words}`}
      </span>
      {aside !== undefined && <span className="shrink-0 text-right">{aside}</span>}
    </p>
  );
}

/**
 * The member bar: 10 tall, 2 between segments, each as wide as its count and
 * drawing its state's pattern (DESIGN.md, State marks). With no segment it is
 * the empty `well-800` track.
 */
function SegmentBar({
  segments,
  className,
}: {
  segments: readonly Pick<RunStripSegment, 'key' | 'count' | 'mark'>[];
  className?: string;
}) {
  return (
    <div
      aria-hidden
      data-slot="segment-bar"
      className={cn(
        'flex h-2.5 gap-0.5 overflow-hidden rounded-[2px]',
        segments.length === 0 && 'bg-well-800',
        className,
      )}
    >
      {segments.map((s) => (
        <StateSegment key={s.key} segmentKey={s.key} mark={s.mark} grow={s.count} />
      ))}
    </div>
  );
}

/** The time bar: a 6 track filled to the budget's share, at most whole, as a plain fill in a family hue. */
function TimeBar({ share, family }: { share: number; family: MarkFamily }) {
  const percent = Math.min(100, Math.max(0, share * 100));
  return (
    <div
      aria-hidden
      data-slot="time-bar"
      className="mt-2 h-1.5 overflow-hidden rounded-full bg-well-800"
    >
      <div
        data-family={family}
        className="h-full rounded-full"
        style={{ background: FAMILY_COLOR[family], width: `${String(percent)}%` }}
      />
    </div>
  );
}

export function RunStrip({
  time,
  members,
  className,
}: {
  time: RunStripTime;
  members: RunStripMembers;
  className?: string;
}) {
  const shown = members.segments.filter((s) => s.count > 0);
  return (
    <div
      role="group"
      aria-label="Run progress"
      data-slot="run-strip"
      className={cn('grid min-w-0 grid-cols-1 gap-y-4 md:grid-cols-2 md:gap-x-6', className)}
    >
      <div className="min-w-0">
        <StripLine figure={time.figure} words={time.words} aside={time.aside} />
        {time.bar !== undefined && <TimeBar share={time.bar.share} family={time.bar.family} />}
      </div>
      <div className="min-w-0">
        <StripLine figure={members.figure} words={members.words} />
        <SegmentBar segments={shown} className="mt-2" />
        {shown.length > 0 && (
          <ul
            aria-label="Members by status"
            className="m-0 mt-2 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-meta text-ink-dim"
          >
            {shown.map((s) => (
              <li key={s.key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <StateMark mark={s.mark} />
                {s.count.toLocaleString('en-US')} {s.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
