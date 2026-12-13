import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import { cardVariants } from '../../ui/card';
import { useDrawerSide } from '../../ui/drawer';
import { useInspectedRow } from './inspector';
import type { FeedLink } from './link';
import { RecordIdLink } from './status-line';
import type { RecordLink } from './status-line';

/*
 * The desktop Tasks table (ADR 0050, MMR-971 and MMR-972 refinements): a
 * feed's cards laid out as rows of aligned columns (ID, the item, Parent,
 * Status, Updated) in one framed panel. It stays a list of items, not a data
 * grid: each row is a list item whose title is the button that inspects it,
 * stretched over the row, with the ID and the parent as real links above it.
 * A phone keeps the card stack.
 *
 * The tracks, gaps, insets and row height live in `styles.css` (the desktop
 * Tasks workspace), keyed on the list's width rather than the table's, so the
 * inspector narrowing the table never moves an ID, a title or a row. Opening
 * it drops Parent, then Updated, and the chips, and lets a title take two
 * lines in the same height.
 */

/** Tasks uses the table and inspector from the drawer's desktop breakpoint (768px). */
export function useFeedTable(): boolean {
  return useDrawerSide() === 'right';
}

/** The columns every row and the caption row share (`styles.css`): fixed tracks, the title taking the rest. */
const TRACKS = 'feed-table-tracks';

/**
 * The rows in the table's frame: the card surface, a `line` hairline between
 * rows. `captions` heads the frame with the column names; it is decoration,
 * since each row names its own cells.
 */
export function FeedTable({
  captions = false,
  children,
}: {
  captions?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-slot="feed-table" className={cn(cardVariants(), 'overflow-hidden')}>
      {captions && (
        <div
          aria-hidden="true"
          data-slot="feed-table-captions"
          className={cn(TRACKS, 'h-9 border-b border-line bg-well-800 microlabel text-ink-dim')}
        >
          <span>ID</span>
          <span>Task</span>
          <span data-col="parent">Parent</span>
          <span data-col="status">Status</span>
          <span data-col="age" className="text-right">
            Updated
          </span>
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
 * record, the title as the button that inspects the row, stretched over the
 * row, then the parent, the status, and the age. A single pointer press on
 * the ID inspects too; a modified press, or a key, leaves it to the link. The
 * title and parent keep one line and end in an ellipsis; the ID, status word,
 * and age always show whole. The selected row takes the selected marker,
 * whether or not the inspector shows it: a 3 `accent` bar at its leading edge
 * over the card's 7% accent wash, drawn without moving a thing.
 */
export function FeedTableRow({
  previewKey,
  id,
  link,
  title,
  lead,
  parent,
  age,
  chips,
  cold = false,
}: {
  /** The row's key in its feed's inspection. */
  previewKey: string;
  id: string;
  /** Where the ID leads, and its name ("Open MMR-10"). */
  link: RecordLink;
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
  const { selected, shown, select } = useInspectedRow(previewKey);
  const hasChips = chips !== undefined && chips !== null && chips !== false;
  return (
    <li
      data-slot="feed-table-row"
      data-key={previewKey}
      data-selected={selected ? '' : undefined}
      className={cn(
        TRACKS,
        'feed-table-row group/card relative transition-colors hover:bg-well-800',
        'data-selected:bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-well-850))] data-selected:shadow-[inset_3px_0_0_var(--color-accent)]',
      )}
    >
      <span
        id={idCell}
        data-slot="feed-table-id"
        className="text-mono-id whitespace-nowrap text-ink-dim"
      >
        <RecordIdLink
          recordId={id}
          link={link}
          onClick={(event) => {
            // A pointer's plain press inspects; a modified one, or Enter (detail 0), follows the link.
            const plain =
              event.button === 0 &&
              event.detail > 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey;
            if (plain) {
              event.preventDefault();
              select();
            }
          }}
        />
      </span>
      <span data-slot="feed-table-title" className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          data-slot="feed-table-target"
          aria-current={selected ? 'true' : undefined}
          aria-expanded={shown}
          aria-describedby={
            hasChips ? `${idCell} ${statusCell} ${chipsCell}` : `${idCell} ${statusCell}`
          }
          onClick={select}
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
          <span id={chipsCell} data-col="chips" className="shrink-0 gap-1">
            {chips}
          </span>
        )}
      </span>
      <span
        data-slot="feed-table-parent"
        data-col="parent"
        className="flex min-w-0 text-meta text-ink-dim"
      >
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
        data-col="status"
        className="whitespace-nowrap"
      >
        {lead}
      </span>
      <span
        data-slot="feed-table-age"
        data-col="age"
        className="text-right text-meta whitespace-nowrap text-ink-dim tabular-nums"
      >
        <span className="sr-only">Updated </span>
        {age}
      </span>
    </li>
  );
}
