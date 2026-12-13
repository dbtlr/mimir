import { Children, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { moreLabel, useKeepInView } from './citation-list';
import { ShowMoreButton } from './feed/show-more';

/*
 * The record margin (ADR 0019, MMR-979 refinement): a record read as prose
 * beside a 240 margin, the Brief tab's layout (MMR-868) for a record page
 * from 1024. The prose takes at most 600 and the margin sits 48 right of it
 * behind a `line` rule, 16 inside it, holding the record's groups (an
 * artifact's Attached to and Details; MMR-980, a task's Status, Record, and
 * Run, and a seed's Details) one under another.
 */

/** The prose at most 600 and the 240 margin 48 right of it: the Brief tab's piece grid too. */
export const PROSE_MARGIN_GRID = 'grid grid-cols-[minmax(0,600px)_240px] justify-between gap-x-12';

/**
 * A record's prose beside its margin. `label` names the margin's landmark. On
 * a page with tabs (MMR-980) the prose is the selected tab's panel, and the
 * margin stays beside every tab. With no `margin` (below 1024) the prose
 * stands alone in the same tree, so a change of width keeps it mounted.
 */
export function RecordMargin({
  label,
  margin,
  className,
  children,
}: {
  label: string;
  /** The margin's groups, each a `MarginGroup`; none leaves the prose alone. */
  margin: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const beside = margin !== undefined && margin !== null && margin !== false;
  return (
    <div
      data-slot={beside ? 'record-margin' : undefined}
      className={cn(beside && [PROSE_MARGIN_GRID, 'items-start'], className)}
    >
      <div className="min-w-0">{children}</div>
      {beside && (
        <aside aria-label={label} className="min-w-0 border-l border-line pl-4">
          {margin}
        </aside>
      )}
    </div>
  );
}

/**
 * One group in the margin: its head in the margin's voice (13 / 20, 600,
 * `ink-dim`), a count 8 after it at 400, then its content 8 below. A group
 * after another sits 20 below a `line` hairline that is 20 below the one above.
 */
export function MarginGroup({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="not-first:mt-5 not-first:border-t not-first:border-line not-first:pt-5"
    >
      {/* A flex row, so the gap before the count is 8 and the space only keeps the name readable. */}
      <h2
        id={id}
        className="mb-2 flex items-baseline gap-2 text-meta leading-5 font-semibold text-ink-dim"
      >
        {title}
        {count !== undefined && (
          <>
            {' '}
            <span className="font-normal">{count.toLocaleString('en-US')}</span>
          </>
        )}
      </h2>
      {children}
    </section>
  );
}

/** Rows the margin shows before its disclosure, as the margin citation list does. */
const MARGIN_ROWS = 4;

/**
 * A margin group's rows (each a link keyed by its record, such as a
 * RelationRow's `margin` form): four, then the rest behind "N more records",
 * the feed's disclosure, which opens them in place and turns to "Show less".
 * Its words sit 24 in, on the rows' titles, and it keeps a 36 target.
 */
export function MarginRows({ children }: { children: ReactNode }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  useKeepInView(more, expanded);
  const rows = Children.toArray(children);
  const hidden = Math.max(0, rows.length - MARGIN_ROWS);
  return (
    <>
      <div id={listId}>{expanded ? rows : rows.slice(0, MARGIN_ROWS)}</div>
      {hidden > 0 && (
        <ShowMoreButton
          ref={more}
          className="ml-0 pl-6"
          expanded={expanded}
          aria-controls={listId}
          onClick={() => {
            setExpanded((open) => !open);
          }}
        >
          {expanded ? 'Show less' : moreLabel(hidden)}
        </ShowMoreButton>
      )}
    </>
  );
}
