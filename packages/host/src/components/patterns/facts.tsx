import type { ComponentProps, ReactNode } from 'react';

import { cn } from '../../lib/cn';

/*
 * Facts (DESIGN.md, Record header): a record's label and value pairs, in two columns, 104 then the
 * rest, 16 apart and 14 between rows. A record page's Details sections and a
 * state banner on a task's Work hold them; the `margin` layout sets them in a
 * record's 240 margin (MMR-979), and the `sheet` layout in a sheet to read (MMR-1212).
 */

/** Where a list of facts sits: a page's column, a record's 240 margin, or a sheet to read. */
export type FactsLayout = 'column' | 'margin' | 'sheet';

/**
 * The label column: 104 in a page's column, 88 in a record's margin, so a value keeps about
 * 136 of the margin's 240. A sheet's rows are `FactRow`s, each with columns of its own; on a
 * phone they are a field gap apart, so its scroll can rest on any of them.
 */
const LABEL_COLUMN: Record<FactsLayout, string> = {
  column: 'grid-cols-[104px_minmax(0,1fr)]',
  margin: 'grid-cols-[88px_minmax(0,1fr)]',
  sheet: 'flex flex-col gap-y-6 md:gap-y-3.5',
};

/** A list of facts: render `Fact`s inside, or `FactRow`s in a sheet. */
export function Facts({
  layout = 'column',
  className,
  children,
}: {
  layout?: FactsLayout;
  className?: string;
  children: ReactNode;
}) {
  return (
    <dl className={cn('m-0 grid gap-x-4 gap-y-3.5', LABEL_COLUMN[layout], className)}>
      {children}
    </dl>
  );
}

/** One fact: its label 13 / 20 `ink-dim`, set 1 down to meet the value's first line; the value 14 / 20 `ink-bright`, a long word breaking. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-px text-meta text-ink-dim">{label}</dt>
      <dd className="m-0 min-w-0 text-label wrap-anywhere text-ink-bright">{children}</dd>
    </>
  );
}

/**
 * One fact as a row of its own, for the `sheet` layout: the label's 104 grows with the
 * text, and a value left under 120 beside it, which grows too, goes under it.
 */
export function FactRow({
  label,
  className,
  children,
  ...props
}: ComponentProps<'div'> & { label: string }) {
  return (
    <div
      {...props}
      className={cn(
        'flex flex-wrap gap-x-4 gap-y-0.5 [&>dd]:flex-[1_1_7.5rem] [&>dd]:text-pretty [&>dt]:w-26 [&>dt]:shrink-0',
        className,
      )}
    >
      <Fact label={label}>{children}</Fact>
    </div>
  );
}

/** An identifier in a fact's value (a session, a branch, a host): mono at the sans x-height. */
export function FactMono({ children }: { children: ReactNode }) {
  return <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{children}</span>;
}

/**
 * A fact's value that is a link: one target at least 44 by 44 on a phone and
 * 36 tall from `md`, its whole (wrapped) value, pulled back above and below
 * so the row keeps the list's 14 between rows; `accent-foreground`,
 * underlined on hover; a link out of the console's arrow 16.
 */
export const FACT_LINK_CLASS =
  'block w-fit min-w-11 max-w-full -my-3 py-3 text-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent md:-my-2 md:min-w-0 md:py-2 [&>svg]:size-4 [&>svg]:align-[-3px]';
