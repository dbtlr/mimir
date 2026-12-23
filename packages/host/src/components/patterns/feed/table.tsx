import { Link } from '@tanstack/react-router';
import { createContext, useContext, useId, useRef } from 'react';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import { isPlainClick } from '../../../lib/plain-click';
import { cardVariants } from '../../ui/card';
import { useDrawerSide } from '../../ui/drawer';
import { awaitSecondClick, pressedControl } from './double-press';
import { isNewTabPress, useInspectedRow, useInspectionLeave } from './inspector';
import type { FeedLink } from './link';
import { RecordIdLink } from './status-line';
import type { RecordLink } from './status-line';

/*
 * The desktop Tasks table: a
 * feed's cards laid out as rows of aligned columns (ID, the item, Parent,
 * Status, Updated) in one framed panel. Desktop Seeds lays out a seed's
 * columns in it (ID, Seed, Kind, Lane, What came of it, Filed; MMR-978). It stays a list of items, not a data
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

/** The inspector's panel (`FeedInspectorPanel`), which a row's first press can open over the spot it pressed. */
const INSPECTOR = '[data-slot="feed-inspector"]';

/** The columns every row and the caption row share (`styles.css`): fixed tracks, the title taking the rest. */
const TRACKS = 'feed-table-tracks';

/**
 * Which columns a table lays out: a task's (ID, Task, Parent, Status,
 * Updated), a seed's (ID, Seed, Kind, Lane, What came of it, Filed), or a
 * guidance rule's (ID, Rule, Kind, Applies to, Settled), whose rows lead to
 * their pages (`FeedTableRuleRow`).
 */
export type FeedTableColumns = 'task' | 'seed' | 'rule';

/** The rows read their table's columns, so a row draws the cells its captions name. */
const ColumnsContext = createContext<FeedTableColumns>('task');

/** The age column's name, which the captions show and each row's age cell says to assistive technology. */
const AGE_LABEL: Record<FeedTableColumns, string> = {
  rule: 'Settled',
  seed: 'Filed',
  task: 'Updated',
};

/** The captions between the ID and the age, by what a table lists. */
const CAPTIONS: Record<FeedTableColumns, readonly { label: string; col?: string }[]> = {
  rule: [
    { label: 'Rule' },
    { col: 'kind', label: 'Kind' },
    { col: 'applies', label: 'Applies to' },
  ],
  seed: [
    { label: 'Seed' },
    { col: 'kind', label: 'Kind' },
    { col: 'status', label: 'Lane' },
    { col: 'outcome', label: 'What came of it' },
  ],
  task: [{ label: 'Task' }, { col: 'parent', label: 'Parent' }, { col: 'status', label: 'Status' }],
};

/**
 * The rows in the table's frame: the card surface, a `line` hairline between
 * rows. `captions` heads the frame with the column names; it is decoration,
 * since each row names its own cells.
 */
export function FeedTable({
  captions = false,
  columns = 'task',
  children,
}: {
  captions?: boolean;
  /** The columns its rows lay out; a task's by default. */
  columns?: FeedTableColumns;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="feed-table"
      data-columns={columns}
      className={cn(cardVariants(), 'overflow-hidden')}
    >
      {captions && (
        <div
          aria-hidden="true"
          data-slot="feed-table-captions"
          className={cn(TRACKS, 'h-9 border-b border-line bg-well-800 microlabel text-ink-dim')}
        >
          <span>ID</span>
          {CAPTIONS[columns].map(({ col, label }) => (
            <span key={label} data-col={col}>
              {label}
            </span>
          ))}
          <span data-col="age" className="text-right">
            {AGE_LABEL[columns]}
          </span>
        </div>
      )}
      <ColumnsContext.Provider value={columns}>
        <ul className="m-0 list-none divide-y divide-line p-0">{children}</ul>
      </ColumnsContext.Provider>
    </div>
  );
}

/** A row's link to a record of its own beside the ID (a task's parent, a seed's spawned task), kept for Back. */
const ROW_LINK =
  'relative z-10 min-w-0 truncate rounded py-2 underline-offset-3 outline-none hover:text-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-accent';

/**
 * A link in a row's cell to another record (a task's parent, the task a seed
 * became): it takes its own press above the row's stretched target, and a
 * plain press keeps the list for Back as it leaves.
 */
export function FeedTableLink({
  to,
  className,
  children,
}: {
  to: FeedLink;
  className?: string;
  children: ReactNode;
}) {
  const leave = useInspectionLeave();
  return (
    <Link
      {...to}
      onClick={(event) => {
        if (isPlainClick(event)) {
          leave(event.currentTarget);
        }
      }}
      className={cn(ROW_LINK, className)}
    >
      {children}
    </Link>
  );
}

/** A row's parent: its title, and where it leads when it is a record of its own. */
export type FeedTableParent = { title: string; to?: FeedLink };

/**
 * One row of the table, a feed card in columns: the ID as the link to the
 * record, the title as the button that inspects the row, stretched over the
 * row, then the parent, the status, and the age. A single pointer press on
 * the ID inspects too; a modified press, or a key, leaves it to the link.
 * ↑ and ↓ on the title or ID move the selection; a double press on either,
 * or Enter on the title, opens the record, and so does a double press whose
 * second press lands on the inspector its first press opened over the spot
 * (MMR-1016); Ctrl or Cmd on the title passes
 * the press to the ID's link, which opens a new tab (MMR-973). The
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
  kind,
  outcome,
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
  /** A seed's kind chip, in its own column. */
  kind?: ReactNode;
  /** Where a seed's spawned work stands ("Became MMR-456"), in its own column. */
  outcome?: ReactNode;
  /** How long ago the item last moved ("50m"), or a seed's age since it was filed. */
  age: string;
  /** The row chips (size, grooming, stale) after the title, where the table has room for them. */
  chips?: ReactNode;
  /** A row set back, its title demoted to ink-dim: a going-cold task. */
  cold?: boolean;
}) {
  const idCell = useId();
  const kindCell = useId();
  const statusCell = useId();
  const chipsCell = useId();
  const columns = useContext(ColumnsContext);
  const { selected, shown, select, move, open, leave, rowRef } = useInspectedRow(previewKey);
  const hasChips = chips !== undefined && chips !== null && chips !== false;
  const hasKind = columns === 'seed' && kind !== undefined && kind !== null && kind !== false;
  // The title's description: its ID, a seed's kind, its status, and its chips, each the row shows.
  const describedBy = [idCell, hasKind && kindCell, statusCell, hasChips && chipsCell]
    .filter((cell) => cell !== false)
    .join(' ');
  const idRef = useRef<HTMLAnchorElement>(null);
  // ↑ and ↓ on the row's own controls move the selection; a modified arrow, or one at either end, is the page's.
  const onArrow = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    if (step !== undefined && !modified && move(step === 1 ? 1 : -1)) {
      event.preventDefault();
    }
  };
  // A double press opens the full record once; its first press has already selected the row.
  const onDoubleClick = (event: ReactMouseEvent) => {
    if (isPlainClick(event)) {
      open(event.currentTarget, true);
    }
  };
  // A pointer's first press inspects at once, and the inspector it opens can cover the spot it
  // pressed, so a double click's second press there that misses the row is its double press, even
  // on one of the inspector's controls, which appeared under the pointer mid-gesture; a control
  // elsewhere keeps its press. One that stays on the row is the row's own dblclick (MMR-1016).
  const pressed = (event: ReactMouseEvent<HTMLElement>) => {
    select();
    const from = event.currentTarget;
    const row = rowRef.current;
    awaitSecondClick(
      { item: from, x: event.clientX, y: event.clientY },
      (target) =>
        row !== null &&
        !row.contains(target) &&
        (pressedControl(target) === null || target?.closest(INSPECTOR) !== null),
      () => {
        open(from, true);
      },
    );
  };
  return (
    <li
      ref={rowRef}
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
          ref={idRef}
          recordId={id}
          link={link}
          onKeyDown={onArrow}
          onDoubleClick={onDoubleClick}
          onClick={(event) => {
            // A pointer's plain press inspects; a modified one opens a new tab, and Enter (detail 0) follows the link.
            if (!isPlainClick(event)) {
              return;
            }
            if (event.detail > 0) {
              event.preventDefault();
              // A double press's second press leaves the selection to its first.
              if (event.detail === 1) {
                pressed(event);
              }
            } else {
              leave(event.currentTarget);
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
          aria-describedby={describedBy}
          onClick={(event) => {
            // Ctrl or Cmd opens the ID's link in a new tab, as a press on the link itself would.
            if (isNewTabPress(event)) {
              // The press goes on to the link with its modifiers, so the browser opens the tab itself.
              idRef.current?.dispatchEvent(
                new MouseEvent('click', {
                  bubbles: true,
                  button: 0,
                  cancelable: true,
                  ctrlKey: event.ctrlKey,
                  metaKey: event.metaKey,
                  shiftKey: event.shiftKey,
                }),
              );
              return;
            }
            // A double press's second press leaves the selection to its first; a key press (detail 0) selects.
            if (event.detail === 1) {
              pressed(event);
            } else if (event.detail === 0) {
              select();
            }
          }}
          onDoubleClick={onDoubleClick}
          onKeyDown={(event) => {
            // Enter opens the full record; Space keeps the button's press, which inspects.
            if (event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey) {
              event.preventDefault();
              if (!event.repeat) {
                open(event.currentTarget, false);
              }
              return;
            }
            onArrow(event);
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
          <span id={chipsCell} data-col="chips" className="shrink-0 gap-1">
            {chips}
          </span>
        )}
      </span>
      {columns === 'task' && (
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
              <FeedTableLink to={parent.to}>{parent.title}</FeedTableLink>
            ))}
        </span>
      )}
      {columns === 'seed' && (
        <span
          id={kindCell}
          data-slot="feed-table-kind"
          data-col="kind"
          className="flex min-w-0 whitespace-nowrap"
        >
          {kind}
        </span>
      )}
      <span
        id={statusCell}
        data-slot="feed-table-status"
        data-col="status"
        className="whitespace-nowrap"
      >
        {lead}
      </span>
      {columns === 'seed' && (
        <span
          data-slot="feed-table-outcome"
          data-col="outcome"
          className="min-w-0 truncate text-meta text-ink-dim"
        >
          {outcome}
        </span>
      )}
      <span
        data-slot="feed-table-age"
        data-col="age"
        className="text-right text-meta whitespace-nowrap text-ink-dim tabular-nums"
      >
        <span className="sr-only">{AGE_LABEL[columns]} </span>
        {age}
      </span>
    </li>
  );
}

/**
 * A guidance rule's row, which leads to its page and is not inspected: the
 * title is the row's one link, stretched over it. The title is never cut, so
 * the row grows with it; what the rule applies to ends in an ellipsis.
 */
export function FeedTableRuleRow({
  id,
  to,
  title,
  kind,
  applies,
  settled,
  cold = false,
}: {
  id: string;
  to: FeedLink;
  title: string;
  kind: string;
  applies: string;
  /** The day its version settled ("18 December"). */
  settled: string;
  /** A row set back, its title demoted to ink-dim: a retired rule. */
  cold?: boolean;
}) {
  const cells = useId();
  return (
    <li
      data-slot="feed-table-row"
      data-key={id}
      className={cn(TRACKS, 'feed-table-row relative transition-colors hover:bg-well-800')}
    >
      <span
        id={`${cells}-id`}
        data-slot="feed-table-id"
        className="font-mono text-mono-id whitespace-nowrap text-ink-dim"
      >
        {id}
      </span>
      <span data-slot="feed-table-title" className="min-w-0">
        <Link
          {...to}
          aria-describedby={`${cells}-id ${cells}-kind ${cells}-applies`}
          className={cn(
            'text-title font-medium text-pretty wrap-anywhere outline-none',
            "after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-solid focus-visible:after:outline-accent",
            cold ? 'text-ink-dim' : 'text-ink-bright',
          )}
        >
          {title}
        </Link>
      </span>
      <span
        id={`${cells}-kind`}
        data-col="kind"
        className="text-meta whitespace-nowrap text-ink-dim"
      >
        {kind}
      </span>
      <span
        id={`${cells}-applies`}
        data-col="applies"
        className="min-w-0 truncate text-meta text-ink-dim"
      >
        {applies}
      </span>
      <span data-col="age" className="text-right text-meta whitespace-nowrap text-ink-dim">
        <span className="sr-only">{AGE_LABEL.rule} </span>
        {settled}
      </span>
    </li>
  );
}
