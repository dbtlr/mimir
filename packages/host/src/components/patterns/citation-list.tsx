import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { cn } from '../../lib/cn';
import { Skeleton } from '../ui/skeleton';
import { useCardPreview } from './feed/feed-preview';
import { FEED_FOCUS_RING } from './feed/link';
import { ShowMoreButton } from './feed/show-more';

/*
 * The margin citation list (ADR 0019, MMR-868 refinement): the records a piece
 * of prose rests on, each by its ID and its title. From 768 up it is a 240
 * margin beside the prose, behind a hairline; on a phone it follows the prose
 * as rows. An ID opens its record in the preview drawer, so the list sits
 * inside a `FeedPreview`, which maps each ID to its preview. It reads no data:
 * the feature hands it each record's state.
 */

/** One cited record: resolved with its title, gone from the board, not answered yet, or its read failed. */
export type Citation =
  | { id: string; state: 'found'; title: string }
  | { id: string; state: 'missing' }
  | { id: string; state: 'loading' }
  | { id: string; state: 'unread' };

/** Where the list sits: the desktop's margin, or a phone's rows under the prose. */
export type CitationLayout = 'margin' | 'rows';

/** How many records show before the disclosure: four in the margin, three as rows. */
const SHOWN: Record<CitationLayout, number> = { margin: 4, rows: 3 };

/** What stands in a missing record's title. */
export const MISSING_TITLE = 'No longer on the board';

/** What stands in a title whose read failed. */
export const UNREAD_TITLE = 'Didn’t load';

/** What stands in each unresolved record's title. */
const PLACEHOLDER = { missing: MISSING_TITLE, unread: UNREAD_TITLE } as const;

/** "1 more record", "3 more records". */
export function moreLabel(count: number): string {
  return `${String(count)} more record${count === 1 ? '' : 's'}`;
}

/** The record's title, or what stands in its place. */
function CitationTitle({ citation, layout }: { citation: Citation; layout: CitationLayout }) {
  if (citation.state === 'loading') {
    return <Skeleton className={cn('mt-1 h-3.5', layout === 'margin' ? 'w-4/5' : 'w-3/4')} />;
  }
  return (
    <span
      className={cn(
        'line-clamp-2 min-w-0 text-pretty',
        citation.state === 'found' ? 'text-ink group-hover/cite:text-ink-bright' : 'text-ink-dim',
      )}
    >
      {citation.state === 'found' ? citation.title : PLACEHOLDER[citation.state]}
    </span>
  );
}

const ROW_LAYOUT: Record<CitationLayout, string> = {
  margin: 'flex flex-col py-1.5 text-meta leading-5',
  rows: 'flex min-h-11 items-start gap-2 border-t border-line py-2.5 text-label',
};

const ID_LAYOUT: Record<CitationLayout, string> = {
  margin: 'block',
  rows: 'w-20 shrink-0',
};

/** One record: a button that opens its preview, or a plain row while it cannot. */
function CitationRow({ citation, layout }: { citation: Citation; layout: CitationLayout }) {
  const { open, selected } = useCardPreview(citation.id);
  const id = (
    <span
      className={cn(
        'font-mono [font-size-adjust:var(--mono-adjust)]',
        ID_LAYOUT[layout],
        citation.state === 'found'
          ? 'text-accent-foreground underline underline-offset-3'
          : 'text-ink-dim',
      )}
    >
      {citation.id}
    </span>
  );
  const body = (
    <>
      {id}
      {/* A flex item drops this space from the layout; the accessible name keeps it. */}{' '}
      <CitationTitle citation={citation} layout={layout} />
    </>
  );
  if (citation.state !== 'found') {
    return (
      <li data-slot="citation" data-state={citation.state} className={ROW_LAYOUT[layout]}>
        {body}
      </li>
    );
  }
  return (
    <li data-slot="citation" data-state="found">
      <button
        type="button"
        data-selected={selected ? '' : undefined}
        onClick={(event) => {
          open(event.currentTarget);
        }}
        className={cn(
          'group/cite w-full cursor-pointer rounded-sm text-left',
          ROW_LAYOUT[layout],
          FEED_FOCUS_RING,
          // In the margin the row runs to the rule, so its ring and the selected
          // record's wash and accent edge clear the ID by the margin's 16; as
          // rows, the ring sits outside the row, in the gutter.
          layout === 'margin' ? '-ml-4 w-[calc(100%+1rem)] pl-4' : 'focus-visible:outline-offset-2',
          'data-selected:bg-accent/10 data-selected:shadow-[inset_2px_0_0_var(--color-accent)]',
        )}
      >
        {body}
      </button>
    </li>
  );
}

/**
 * Keeps the disclosure in view once it has moved: opening the list pushes it
 * down past the rows it shows, under a phone's pinned bar, while it holds
 * focus. Its scroll margin (the paged reader's) keeps it and its ring clear.
 */
export function useKeepInView(button: RefObject<HTMLButtonElement | null>, expanded: boolean) {
  const shown = useRef(expanded);
  useLayoutEffect(() => {
    if (shown.current === expanded) {
      return;
    }
    shown.current = expanded;
    const node = button.current;
    if (node !== null && node === document.activeElement) {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [button, expanded]);
}

/**
 * The records a piece rests on, under "Rests on": four in the margin and
 * three as rows, the rest behind "N more records", which opens them in place.
 */
export function CitationList({
  citations,
  layout,
  className,
}: {
  citations: readonly Citation[];
  layout: CitationLayout;
  className?: string;
}) {
  const headId = useId();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  useKeepInView(more, expanded);
  const cap = SHOWN[layout];
  const hidden = Math.max(0, citations.length - cap);
  const shown = expanded ? citations : citations.slice(0, cap);
  return (
    <section
      aria-labelledby={headId}
      data-slot="citation-list"
      data-layout={layout}
      className={cn(layout === 'margin' && 'border-l border-line pl-4', className)}
    >
      <h4
        id={headId}
        className={cn(
          'text-meta leading-5 font-normal text-ink-dim',
          layout === 'margin' ? 'mb-1.5' : 'mb-1',
        )}
      >
        Rests on
      </h4>
      <ul id={listId} className="m-0 list-none p-0">
        {shown.map((citation) => (
          <CitationRow key={citation.id} citation={citation} layout={layout} />
        ))}
      </ul>
      {hidden > 0 && (
        <ShowMoreButton
          ref={more}
          // Its text lines up with the rows' IDs, not 4 left of them. In the
          // margin it runs to the rule, as the rows do, so its ring clears the words.
          className={layout === 'margin' ? '-ml-4 pl-4' : 'ml-0'}
          expanded={expanded}
          aria-controls={listId}
          onClick={() => {
            setExpanded((open) => !open);
          }}
        >
          {expanded ? 'Show less' : moreLabel(hidden)}
        </ShowMoreButton>
      )}
    </section>
  );
}
