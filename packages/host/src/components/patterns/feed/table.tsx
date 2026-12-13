import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import { cardVariants } from '../../ui/card';
import { useDrawerSide } from '../../ui/drawer';
import { useCardPreview } from './feed-preview';
import type { FeedLink } from './link';
import { RecordIdLink } from './status-line';

/*
 * The desktop Tasks table (ADR 0050, MMR-971 refinement): a feed's cards laid
 * out as rows of aligned columns (ID, the item, Parent, Status, Updated) in
 * one framed panel per group. It stays a list of items, not a data grid: each
 * row is a list item whose title is the card's own preview button, stretched
 * over the row, with the ID and the parent as real links above it. A phone
 * keeps the card stack.
 */

/** Whether a feed lays its items out as a table: from 768 up, where the preview is a side drawer. */
export function useFeedTable(): boolean {
  return useDrawerSide() === 'right';
}

/**
 * The columns every row and the caption row share, so they line up across
 * groups: fixed tracks, with the item's title taking the rest. The table
 * measures itself in rem so larger browser text also triggers reflow. Below
 * 40rem the fixed tracks would leave less than 12rem for the title. Give it
 * the full middle line between ID/status and parent/age.
 */
const TRACKS = cn(
  'grid grid-cols-[5rem_minmax(0,1fr)_8.5rem_6.75rem_4.5rem] items-center gap-x-2 px-2.5',
  '@max-[40rem]:grid-cols-[minmax(0,1fr)_auto] @max-[40rem]:py-2',
  '@min-[62.5rem]:grid-cols-[5rem_minmax(0,1fr)_minmax(10rem,22%)_7.5rem_4.5rem] @min-[62.5rem]:gap-x-3 @min-[62.5rem]:px-4',
);

/**
 * One group's rows in the table's frame: the card surface, a `line` hairline
 * between rows. `captions` heads the frame with the column names, once for
 * the list; it is decoration, since each row names its own cells.
 */
export function FeedTable({
  captions = false,
  children,
}: {
  captions?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-slot="feed-table" className={cn(cardVariants(), '@container overflow-hidden')}>
      {captions && (
        <div
          aria-hidden="true"
          data-slot="feed-table-captions"
          className={cn(
            TRACKS,
            'h-9 border-b border-line bg-well-800 microlabel text-ink-dim @max-[40rem]:hidden',
          )}
        >
          <span>ID</span>
          <span>Task</span>
          <span>Parent</span>
          <span>Status</span>
          <span className="text-right">Updated</span>
        </div>
      )}
      <ul className="m-0 list-none divide-y divide-line p-0">{children}</ul>
    </div>
  );
}

/** A row's parent: its title, and where it leads when it is a record of its own. */
export type FeedTableParent = { title: string; to?: FeedLink };

/**
 * One row of the table, a feed card in columns: the ID as the link to the
 * record (named as the preview's Open is), the title as the button that opens
 * the card's preview, stretched over the row, then the parent, the status,
 * and the age. The title and parent keep one line and end in an ellipsis; the
 * ID, status word, and age always show whole. The row whose preview is open
 * takes the selected marker: a 3 `accent` bar at its leading edge over the
 * card's 7% accent wash, drawn without moving a thing.
 */
export function FeedTableRow({
  previewKey,
  id,
  title,
  lead,
  parent,
  age,
  chips,
  cold = false,
}: {
  /** The key the row's `FeedPreview` asks its preview for. */
  previewKey: string;
  id: string;
  title: string;
  /** What the item is: a task's status badge. */
  lead: ReactNode;
  parent?: FeedTableParent;
  /** How long ago the item last moved ("50m"). */
  age: string;
  /** The row chips (size, grooming, stale) after the title, where the table has room for them. */
  chips?: ReactNode;
  /** A row set back, its title demoted to ink-dim: a going-cold task (ADR 0019 §7). */
  cold?: boolean;
}) {
  const idCell = useId();
  const statusCell = useId();
  const chipsCell = useId();
  const { selected, open, link } = useCardPreview(previewKey);
  const hasChips = chips !== undefined && chips !== null && chips !== false;
  return (
    <li
      data-slot="feed-table-row"
      data-selected={selected ? '' : undefined}
      className={cn(
        TRACKS,
        'group/card relative min-h-12 transition-colors hover:bg-well-800 @min-[62.5rem]:min-h-13',
        'data-selected:bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-well-850))] data-selected:shadow-[inset_3px_0_0_var(--color-accent)]',
      )}
    >
      <span
        id={idCell}
        data-slot="feed-table-id"
        className="text-mono-id whitespace-nowrap text-ink-dim"
      >
        {link === undefined ? (
          <span className="font-mono">{id}</span>
        ) : (
          <RecordIdLink recordId={id} link={link} />
        )}
      </span>
      <span
        data-slot="feed-table-title"
        className="flex min-w-0 items-center gap-2 @max-[40rem]:col-span-full"
      >
        <button
          type="button"
          data-slot="feed-table-target"
          aria-haspopup="dialog"
          aria-expanded={selected}
          aria-describedby={
            hasChips ? `${idCell} ${statusCell} ${chipsCell}` : `${idCell} ${statusCell}`
          }
          onClick={(event) => {
            open(event.currentTarget);
          }}
          // The ring is drawn inside the stretched overlay, so it rings the whole row inside the frame.
          className={cn(
            'min-w-0 cursor-pointer truncate text-left text-title font-medium outline-none',
            "after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-solid focus-visible:after:outline-accent",
            cold ? 'text-ink-dim' : 'text-ink-bright',
          )}
        >
          {title}
        </button>
        {hasChips && (
          <span id={chipsCell} className="hidden shrink-0 gap-1 @min-[62.5rem]:flex">
            {chips}
          </span>
        )}
      </span>
      <span data-slot="feed-table-parent" className="flex min-w-0 text-meta text-ink-dim">
        {parent !== undefined && <span className="sr-only">Parent </span>}
        {parent !== undefined &&
          (parent.to === undefined ? (
            <span className="min-w-0 truncate">{parent.title}</span>
          ) : (
            <Link
              {...parent.to}
              className="relative z-10 min-w-0 truncate rounded py-2 underline-offset-3 outline-none hover:text-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-accent"
            >
              {parent.title}
            </Link>
          ))}
      </span>
      <span
        id={statusCell}
        data-slot="feed-table-status"
        className="whitespace-nowrap @max-[40rem]:col-start-2 @max-[40rem]:row-start-1"
      >
        {lead}
      </span>
      <span
        data-slot="feed-table-age"
        className="text-right text-meta whitespace-nowrap text-ink-dim tabular-nums"
      >
        <span className="sr-only">Updated </span>
        {age}
      </span>
    </li>
  );
}
