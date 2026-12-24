import { Link } from '@tanstack/react-router';
import type { CSSProperties, ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import { STATE_MARKS } from '../../../lib/state-marks';
import { cardVariants } from '../../ui/card';
import { StateMark } from '../../ui/state-mark';
import { DetailParts } from './detail-text';
import type { DetailPartsText } from './detail-text';
import { EntryRow } from './entry-row';
import type { RowGroupEntry } from './entry-row';
import { FEED_FOCUS_RING } from './link';
import type { FeedLink } from './link';

/**
 * How a row says its count, when not as the bare number: in words ("36
 * live", "Nothing live"), as the attention pill ("2 need you"), or not at all
 * (an archived project's row, MMR-790).
 */
export type RowGroupCount =
  | { kind: 'words'; text: string }
  | { kind: 'attention'; text: string }
  | { kind: 'none' };

export type { RowGroupEntry } from './entry-row';

/**
 * Where a row leads: a link's destination, or a press that opens a dialog (a
 * sheet of what changed, MMR-1108). A row with neither is plain, not a door.
 */
type RowGroupLead =
  | { to?: FeedLink | undefined; onPress?: undefined }
  | { onPress: () => void; to?: undefined };

/** One row in a row group: an optional key, a name, its count, and where it leads, if anywhere. */
export type RowGroupRow = RowGroupLead & {
  /** A project key, set in mono in its own column; rows that share one set an `id`. */
  key?: string;
  /** The row's identity when its name or key may repeat (a record ID), unique within the group; never shown. */
  id?: string;
  /** The row's label; a row without a key needs a name unique within the group. */
  name: string;
  count: number;
  /** How the count shows; absent, the number. */
  shows?: RowGroupCount;
  /**
   * A line under the name, 13 / 20 ink-dim: what waits behind the door ("4
   * pieces, written 07:02", MMR-869), or its parts: a word, an ID, then text
   * (`DetailParts`). A row with one sets its key, name, and chevron on the
   * name's first line.
   */
  detail?: string | DetailPartsText;
  /** The name shows whole, however many lines it takes, where a cut one would hide what holds the work. */
  uncut?: boolean;
  /** The name set back to ink-dim: a project with nothing live, or an archived one. */
  setBack?: boolean;
  /** The row's figures under the group's columns, in their order; shown from `md` up. */
  figures?: readonly number[];
  /**
   * A mark before the name in a 16 column, from the feature: a part's status
   * dot and its status in words for a screen reader (MMR-727).
   */
  lead?: ReactNode;
};

/**
 * One count column of a group laid out in columns (MMR-790). A figure above
 * zero draws as the attention figure (the Needs you mark, ink-bright 600: Need
 * you), as a strong one (ink, 500: Live), or plain (ink-dim).
 */
export type RowGroupColumn = { caption: string; tone?: 'attention' | 'strong' };

/** The captions of a group laid out in columns: the key's, the name's, then each figure's. */
export type RowGroupColumns = {
  key: string;
  name: string;
  figures: readonly RowGroupColumn[];
};

/**
 * A row group: compact rows of counts, each a
 * link when it has somewhere to go (counts by project, the "When you have a
 * minute" rows). A row with no destination is plain: no chevron, no hover
 * fill (MMR-722); beside doors it keeps the chevron's slot empty, so every
 * count shares one right edge (MMR-753). Likewise a row with no key, in a
 * group where a shown row has one, keeps the key column's slot empty, so every
 * name starts on one edge; a group where none has a key draws no key column
 * (MMR-941). A row counting zero is left out unless the group keeps it
 * (`keepZero`). A capped group ends in `more`, a row of the same shape that
 * opens the full list with a filter set; a group of no rows is that door
 * alone (a scoped page's closing "All N tasks", MMR-801). A `framed` group is a section's
 * whole block beside a framed section, in a card's frame as the Shipped
 * summary's breakdown sits in its card (MMR-722, MMR-780).
 *
 * The Projects list's options (MMR-790): a row's count `shows` in words or as
 * the attention pill, and a group with `columns` lays each row's `figures`
 * out under captions from `md` up, where they take the place of the one
 * count.
 *
 * A scoped page's options (MMR-727): a row may `lead` with a mark (a part's
 * status dot), and `after` closes the group, inside its frame, with what is
 * set apart from its rows (a Lane fold of the finished parts).
 *
 * A door's `detail` is a line under its name (MMR-869). A door may take a press
 * in place of a link, its detail as parts, and its name `uncut` (MMR-1108): a
 * task's changed rules, each opening the sheet of changed words. An entry (`kind:
 * 'entry'`, MMR-1124), the inbox's option, is a work item in place of a door:
 * it opens its preview, so the group sits in a `FeedPreview`, and it can carry
 * its own Dismiss. Focus leaves with an entry by the console's rule, for which
 * the group's `FeedSection` marks its heading.
 */
export function RowGroup({
  label,
  rows,
  more,
  framed = false,
  keepZero = false,
  columns,
  after,
}: {
  /** The list's accessible name ("Shipped by project"). */
  label: string;
  /** Doors and plain rows, or entries, which have no count and no place in `columns`. */
  rows: readonly (RowGroupRow | RowGroupEntry)[];
  /** The closing door; `shows: { kind: 'none' }` when its name already says its count ("All 12 tasks"). */
  more?: Pick<RowGroupRow, 'name' | 'count' | 'shows'> & { to: FeedLink };
  framed?: boolean;
  /** Keep the rows that count zero. */
  keepZero?: boolean;
  /**
   * Lay the rows out in columns. Only linked rows that carry figures and show
   * a count (not `none`) fit its tracks; a group with columns has no `more`.
   */
  columns?: RowGroupColumns;
  /** What closes the group under its last row, inside its frame (not with `columns`). */
  after?: ReactNode;
}) {
  const shown = rows.filter((row) => isEntry(row) || keepZero || row.count > 0);
  const layout: Layout = {
    columns,
    keyed: shown.some((row) => !isEntry(row) && row.key !== undefined),
  };
  // A plain row lines its count up with the doors' counts only when the group has doors.
  const besideDoors =
    columns === undefined &&
    ((more !== undefined && more.count > 0) || shown.some((row) => !isEntry(row) && isDoor(row)));
  const items = (
    <>
      {shown.map((row) => (
        // Keyed by the row itself, so neither a row reaching zero nor a row
        // inserted or moved remounts a focused door and drops its focus.
        <li key={rowKey(row)} className={columns === undefined ? undefined : SUBGRID}>
          <GroupRow row={row} layout={layout} besideDoors={besideDoors} />
        </li>
      ))}
      {more !== undefined && more.count > 0 && (
        <li>
          <Door row={more} layout={layout} more />
        </li>
      )}
    </>
  );
  if (columns !== undefined) {
    return <ColumnsGroup label={label} columns={columns} items={items} />;
  }
  // With every row set apart into `after`, an empty list would only draw a stray hairline above it.
  const empty = more === undefined && shown.length === 0;
  const list =
    empty && after !== undefined ? null : (
      <ul aria-label={label} className="m-0 list-none divide-y divide-line p-0">
        {items}
      </ul>
    );
  if (framed) {
    return (
      <div data-slot="row-group-frame" className={cn(cardVariants(), 'px-4')}>
        {list}
        {after}
      </div>
    );
  }
  return after === undefined ? (
    list
  ) : (
    <div>
      {list}
      {after}
    </div>
  );
}

const isEntry = (row: RowGroupRow | RowGroupEntry): row is RowGroupEntry => 'kind' in row;

const isDoor = (row: RowGroupRow) => row.to !== undefined || row.onPress !== undefined;

/** One row as what it is: an entry, a door, or with no destination a plain row. */
function GroupRow({
  row,
  layout,
  besideDoors,
}: {
  row: RowGroupRow | RowGroupEntry;
  layout: Layout;
  besideDoors: boolean;
}) {
  if (isEntry(row)) {
    return <EntryRow entry={row} />;
  }
  return isDoor(row) ? (
    <Door row={row} layout={layout} />
  ) : (
    <PlainRow row={row} layout={layout} besideDoors={besideDoors} />
  );
}

/** What a group's rows lay out by: its columns, and whether a shown row has a key. */
type Layout = { columns?: RowGroupColumns; keyed: boolean };

/** A part that spans the group's grid and lays its children on the group's own tracks. */
const SUBGRID = 'col-span-full grid grid-cols-subgrid';

/**
 * A group laid out in columns: one grid whose tracks every row shares, so the
 * key column fits the longest key and each figure lines up under its caption.
 * Below `md` the tracks are the key, the name, the one count, and the
 * chevron; from `md` up the figures take the count's place. The caption row
 * is a band in the page's ground that pins to the top of the page's scroller
 * while the rows scroll under it, as a list group's head does; the rows name
 * their figures themselves, so a screen reader skips it.
 */
function ColumnsGroup({
  label,
  columns,
  items,
}: {
  label: string;
  columns: RowGroupColumns;
  items: ReactNode;
}) {
  const tracks: CSSProperties & Record<'--row-group-figures', number> = {
    '--row-group-figures': columns.figures.length,
  };
  return (
    <div
      data-slot="row-group-table"
      style={tracks}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-3 md:grid-cols-[auto_minmax(0,1fr)_repeat(var(--row-group-figures),minmax(5.25rem,auto))_auto]"
    >
      <div
        aria-hidden="true"
        data-slot="row-group-captions"
        className={cn(
          SUBGRID,
          // The band reaches past the 20 gutters; its hairline keeps to the column, as the rows' do.
          'sticky top-0 z-10 -mx-5 min-h-9 items-center bg-well-900 px-5 max-md:hidden',
          "after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-line after:content-['']",
          'microlabel text-ink-dim',
        )}
      >
        <span>{columns.key}</span>
        <span>{columns.name}</span>
        {columns.figures.map((figure) => (
          <span key={figure.caption} className="pl-3 text-right">
            {figure.caption}
          </span>
        ))}
        <span />
      </div>
      <ul aria-label={label} className={cn(SUBGRID, 'm-0 list-none divide-y divide-line p-0')}>
        {items}
      </ul>
    </div>
  );
}

/**
 * A row's stable React key: its identity, else its project key, else its
 * name. A row with neither has a fixed label ("Seeds to triage"), unique
 * within its group. Separate namespaces keep one kind from equalling another.
 */
function rowKey(row: RowGroupRow | RowGroupEntry): string {
  if (row.id !== undefined) {
    return `id:${row.id}`;
  }
  return row.key === undefined ? `name:${row.name}` : `key:${row.key}`;
}

/** The row's height and spacing, shared by a door and a plain row. */
const ROW_HEIGHT = 'min-h-11 items-center py-2.5 md:min-h-9 md:py-1.5';

/** A row with a detail line: 12 above and below its two lines, its parts on the name's first line. */
const DETAIL_ROW_HEIGHT = 'items-start py-3';

/**
 * A row's box: a flex row, or in a group laid out in columns, a row of the
 * group's grid. A columns row scrolls into view 36 clear of the pinned
 * caption band, so the band never covers a row that takes focus.
 */
function rowBox(layout: Layout, row: RowGroupRow): string {
  return cn(
    row.detail === undefined ? ROW_HEIGHT : DETAIL_ROW_HEIGHT,
    layout.columns === undefined ? 'flex gap-3' : [SUBGRID, 'md:scroll-mt-9'],
  );
}

/** The attention pill's 6 violet dot: the pill's, not a state mark (DESIGN.md, The marks' geometry). */
function AttentionDot() {
  return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-attention" />;
}

/** The row's one count: the number, its words, or the attention pill. */
function Count({ row, columns }: { row: RowGroupRow; columns: boolean }) {
  const shows = row.shows;
  // With columns, the figures take the count's place from md up.
  const phoneOnly = columns && 'md:hidden';
  if (shows?.kind === 'none') {
    return null;
  }
  if (shows?.kind === 'attention') {
    return (
      <span
        data-slot="row-attention"
        className={cn(
          'inline-flex shrink-0 items-center gap-1.5 justify-self-end rounded-full bg-attention/12 px-2 text-xs leading-5 font-semibold whitespace-nowrap text-attention-foreground inset-ring inset-ring-attention/24',
          phoneOnly,
        )}
      >
        <AttentionDot />
        {shows.text}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'shrink-0 text-meta text-ink-dim',
        // The Projects list's counts keep to one line, set right in the count track.
        (columns || shows !== undefined) && 'text-right whitespace-nowrap tabular-nums',
        phoneOnly,
      )}
    >
      {shows?.kind === 'words' ? shows.text : row.count.toLocaleString('en-US')}
    </span>
  );
}

/**
 * The row's figures under the group's columns, from `md` up. A zero is an en
 * dash in ink-dim. A screen reader skips the painted figure and hears each one
 * once, named for its caption ("0 going cold").
 */
function Figures({ row, columns }: { row: RowGroupRow; columns: RowGroupColumns }) {
  return columns.figures.map((column, i) => {
    const value = row.figures?.[i] ?? 0;
    const tone = value > 0 ? column.tone : undefined;
    return (
      <span
        key={column.caption}
        data-slot="row-figure"
        data-tone={tone}
        className={cn(
          // 12 of lead room past the track's gap, so a wide caption still stands clear of the one before.
          'flex items-center justify-end gap-1.5 pl-3 text-meta tabular-nums max-md:hidden',
          tone === undefined && 'text-ink-dim',
          tone === 'strong' && 'font-medium text-ink',
          tone === 'attention' && 'font-semibold text-ink-bright',
        )}
      >
        {tone === 'attention' && <StateMark mark={STATE_MARKS.signal['needs-you']} />}
        <span aria-hidden="true">{value > 0 ? value.toLocaleString('en-US') : '–'}</span>
        <span className="sr-only">{`, ${value.toLocaleString('en-US')} ${column.caption.toLowerCase()}`}</span>
      </span>
    );
  });
}

/** A row's key, name, and count, in that order, and its figures when the group has columns. */
function RowText({
  row,
  layout,
  more = false,
}: {
  row: RowGroupRow;
  layout: Layout;
  more?: boolean;
}): ReactNode {
  const { columns, keyed } = layout;
  let ink = 'text-ink';
  if (more) {
    // The door's underline answers a hover anywhere on its row.
    ink = 'text-accent-foreground group-hover:underline';
  } else if (row.setBack === true) {
    ink = 'text-ink-dim';
  }
  const head = (
    <>
      {(keyed || columns !== undefined) && (
        <>
          <span
            data-slot="row-key"
            aria-hidden={row.key === undefined ? true : undefined}
            className={cn(
              'min-w-12 shrink-0 font-mono text-mono-id text-ink-dim',
              // On the name's first line, whose 22 line box sits 2 lower than the key's 20.
              (row.detail !== undefined || row.lead !== undefined) && 'pt-0.5',
            )}
          >
            {row.key}
          </span>
          {row.key !== undefined && ' '}
        </>
      )}
      {row.detail === undefined ? (
        <Name name={row.name} ink={ink} balance={columns !== undefined} grow uncut={row.uncut} />
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <Name name={row.name} ink={ink} balance={false} grow={false} uncut={row.uncut} />{' '}
          <span data-slot="row-detail" className="text-meta leading-5 text-pretty text-ink-dim">
            {typeof row.detail === 'string' ? row.detail : <DetailParts {...row.detail} />}
          </span>
        </span>
      )}
    </>
  );
  return (
    <>
      {row.lead === undefined ? (
        head
      ) : (
        // The lead shares the name's box, so its top is the name's text top
        // however the row centres a one-line name or grows for a wrapped one;
        // 6 below it, a 10 mark centres on the first 22 line (DESIGN.md, Lead mark).
        <span data-slot="row-lead-head" className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex w-4 shrink-0 justify-center pt-1.5">{row.lead}</span> {head}
        </span>
      )}
      {row.shows?.kind !== 'none' && ' '}
      <Count row={row} columns={columns !== undefined} />
      {columns !== undefined && <Figures row={row} columns={columns} />}
    </>
  );
}

/** A row's name, two lines at most unless it is `uncut`; it takes the row's spare width unless a detail line's column holds it. */
function Name({
  name,
  ink,
  balance,
  grow,
  uncut = false,
}: {
  name: string;
  ink: string;
  balance: boolean;
  grow: boolean;
  uncut?: boolean | undefined;
}) {
  return (
    <span
      data-slot="row-name"
      className={cn(
        'min-w-0 text-title font-medium wrap-anywhere',
        // The clamp sits on an unpadded box, so no part of a third line shows.
        uncut ? 'text-pretty' : 'line-clamp-2',
        grow && 'flex-1',
        balance && 'md:text-balance',
        ink,
      )}
    >
      {name}
    </span>
  );
}

/** A door's chevron box: a plain row beside doors keeps one empty. */
const CHEVRON = 'size-3.5 shrink-0 text-ink-dim';

function PlainRow({
  row,
  layout,
  besideDoors,
}: {
  row: RowGroupRow;
  layout: Layout;
  besideDoors: boolean;
}) {
  return (
    <div className={rowBox(layout, row)}>
      <RowText row={row} layout={layout} />
      {besideDoors && <span aria-hidden="true" data-slot="row-chevron-slot" className={CHEVRON} />}
    </div>
  );
}

/**
 * A row that leads somewhere: a link, or a button when it takes a press. The
 * button spans what the link's block box does, the column and 4 past each side.
 */
function Door({ row, layout, more = false }: { row: RowGroupRow; layout: Layout; more?: boolean }) {
  const className = cn(
    // -mx-1 with px-1: the text sits on the column's edge while the hover
    // fill and focus ring reach 4 past it; the hairlines stay in the column.
    rowBox(layout, row),
    'group -mx-1 rounded-md px-1 text-ink-bright no-underline',
    'transition-colors hover:bg-well-800',
    FEED_FOCUS_RING,
  );
  const children = (
    <>
      <RowText row={row} layout={layout} more={more} />
      <svg
        aria-hidden="true"
        // Centred on the name's first 22 line when a detail line follows it.
        className={cn(CHEVRON, row.detail !== undefined && 'mt-1')}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.6"
        viewBox="0 0 14 14"
      >
        <path d="M5 3l4 4-4 4" />
      </svg>
    </>
  );
  const { onPress } = row;
  if (onPress !== undefined) {
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onPress}
        className={cn(className, 'w-[calc(100%+--spacing(2))] cursor-pointer text-left')}
      >
        {children}
      </button>
    );
  }
  return (
    <Link {...row.to} className={className}>
      {children}
    </Link>
  );
}
