import { useId } from 'react';
import type { ReactNode, Ref } from 'react';

import { cn } from '../../lib/cn';
import { cardVariants } from '../ui/card';

/*
 * The state banner: the one card at the top of
 * a task's Work that says what its state asks of the reader, such as an
 * agent at work, a review waiting, or a hold. It is the Card block's surface
 * (10 radius, 12 top, 16 sides and bottom), 24 above what follows. Its head
 * is the state as a 15 / 22 600 `ink-bright` title after its state mark, and
 * how long it has held, 13 / 20 `ink-dim`, at the right. A state that waits
 * on the reader takes the attention tone: the card's edge in the violet,
 * which marks only what needs the operator, beside its state's own mark (a
 * Blocked task on you keeps Blocked's red diamond; MMR-940). A state that
 * something went wrong with takes the warning tone: the edge in red at 40%, as
 * every warning's banner draws it, beside the outline diamond.
 *
 * A seed's Your call card (MMR-814) is the banner too: the one page whose
 * verbs sit in a Work card rather than the header, in `BannerActions`.
 */

/** A banner's look: the state's mark from the feature, if it names a state, on a neutral edge, the attention tone's, or the warning tone's. */
export type StateBannerTone = { tone?: 'neutral' | 'attention' | 'warning'; dot?: ReactNode };

export function StateBanner({
  title,
  age,
  children,
  tone = 'neutral',
  dot,
  ref,
}: StateBannerTone & {
  title: string;
  /** How long the state has held ("12m ago"). */
  age?: string;
  children?: ReactNode;
  /** For a banner that takes focus from one it replaces, which it can then hold itself. */
  ref?: Ref<HTMLElement>;
}) {
  const id = useId();
  return (
    <section
      ref={ref}
      tabIndex={ref === undefined ? undefined : -1}
      aria-labelledby={id}
      className={cn(
        cardVariants(),
        'px-4 pt-3 pb-4',
        tone === 'attention' && 'border-attention/35',
        tone === 'warning' && 'border-state-red/40',
        ref !== undefined &&
          'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent data-pointed:outline-2 data-pointed:outline-offset-2 data-pointed:outline-solid data-pointed:outline-accent',
      )}
    >
      {/* The age takes the line under a title it would squeeze, as large text does on a phone. */}
      <div className="flex flex-wrap items-center gap-x-2">
        {/* The mark keeps to the first line of a title that wraps. */}
        <div className="flex min-w-0 items-start gap-2">
          {dot !== undefined && <span className="flex h-[1.375rem] items-center">{dot}</span>}
          <h2 id={id} className="min-w-0 text-section font-semibold text-pretty text-ink-bright">
            {title}
          </h2>
        </div>
        {age !== undefined && (
          <span className="ml-auto shrink-0 text-meta whitespace-nowrap text-ink-dim">{age}</span>
        )}
      </div>
      {children}
    </section>
  );
}

/**
 * Brings a banner given a `ref` into view and gives it focus, for a control that
 * answers with it. It wears the focus ring until it loses focus: the browser
 * draws none for a focus that follows a pointer's press.
 */
export function pointAtBanner(banner: HTMLElement): void {
  banner.dataset.pointed = '';
  banner.addEventListener('blur', () => delete banner.dataset.pointed, { once: true });
  banner.focus();
}

/** The banner's prose: 14 / 23 ink, 8 below what is above it. */
export function BannerText({ children }: { children: ReactNode }) {
  return <div className="mt-2 text-body leading-[1.4375rem] text-pretty text-ink">{children}</div>;
}

/** A label over the banner's prose ("Latest note"): 13 / 20 `ink-dim`, 12 below the head, 2 above its text. */
export function BannerLabel({ children }: { children: ReactNode }) {
  return <p className="mt-3 -mb-1.5 text-meta text-ink-dim">{children}</p>;
}

/** The banner's facts, under a `line` hairline 16 below the text, the first fact 16 under it. */
export function BannerFacts({ children }: { children: ReactNode }) {
  return <div className="mt-4 border-t border-line pt-4">{children}</div>;
}

/**
 * The banner's buttons (a seed's triage verbs), 16 below what is above them,
 * 12 apart and wrapping, as the record header's actions row spaces its own.
 * Buttons that all have nothing to offer leave no gap behind.
 */
export function BannerActions({ children }: { children: ReactNode }) {
  return <div className="mt-4 flex flex-wrap items-center gap-3 empty:hidden">{children}</div>;
}

/** Words that are in force or newer, quoted on a sheet: a 2px `line-bright` rule, 12 before them. */
export function Quoted({ children }: { children: ReactNode }) {
  return <div className="border-l-2 border-line-bright pl-3">{children}</div>;
}
