import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react';

import { cn } from '../../lib/cn';
import {
  Combobox,
  ComboboxButton,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxPlainTrigger,
  ComboboxTrigger,
} from '../ui/combobox';
import {
  Command,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from '../ui/command';
import { Dialog, DialogBackdrop, DialogClose, DialogContent } from '../ui/dialog';
import { FieldOptional, FORM_PROSE_CLASS } from '../ui/field';
import { ArrowDownIcon, ArrowUpIcon, CommandKeyIcon, EnterKeyIcon } from '../ui/icons';
import { BLOCK_PROPS } from './form-block';
import { useFinalFocus } from './opener';
import type { FinalFocus } from './opener';
import { CONTINUES_FOOT, SCROLLED_HEAD, useScrollCue } from './scroll-cue';

/*
 * Record picker: use it to pick a record found by search,
 * never a Choice. Three shapes share the one look (Listbox's rows):
 *
 * - `RecordPicker`, a form's field: a 44px control showing the chosen record's
 *   key and title, which opens a Combobox popup with its search box inside.
 * - `MultiRecordPicker`, a form's field for several records (a task's Depends
 *   on): the chosen keys as chips in a 44px box whose text searches, as
 *   the caller answers it, for more.
 * - `RecordSwitcher`, a picker anchored to a header button (the project
 *   switcher): a Combobox with its search box in the popup, over rows the
 *   caller draws, with a key that acts on the highlighted row.
 * - `RecordPalette`, the jump palette: Command in a Dialog, searched by the
 *   caller (debounced, on the server) and run by Enter or a click.
 */

/**
 * A record a picker offers: its key (mono) and its title (sans). Records that
 * name a `group` list under that group's heading, the groups in the order
 * their first record comes (a task's Parent: Initiatives, then Phases).
 */
export type PickerRecord = { id: string; title: string; group?: string };

export type RecordPickerProps = {
  /** The field's label, which names the control. */
  label: string;
  records: readonly PickerRecord[];
  value: string | null;
  onValueChange: (id: string) => void;
  /** What the closed control reads before a record is chosen: "Choose a project…". */
  placeholder: string;
  /** Names the search box inside the popup. */
  searchLabel: string;
  /** The line shown when nothing matches the search. */
  emptyText: string;
  disabled?: boolean;
  /** Help 8 below, only for a surprising choice: New task's suggested home for a bug. */
  help?: ReactNode;
  /** What went wrong with the choice (a move that failed): the edge turns invalid and the error stands 8 below. */
  error?: ReactNode;
};

/** The records in their groups, in the order each group's first record comes. */
function grouped(records: readonly PickerRecord[]): { label: string; records: PickerRecord[] }[] {
  const groups = new Map<string, PickerRecord[]>();
  for (const record of records) {
    const label = record.group ?? '';
    const members = groups.get(label);
    if (members === undefined) {
      groups.set(label, [record]);
    } else {
      members.push(record);
    }
  }
  return [...groups].map(([label, members]) => ({ label, records: members }));
}

/** One row of the open list: the key in its column, then the title. */
function PickerRow({ record }: { record: PickerRecord }) {
  return (
    <ComboboxItem
      value={record.id}
      label={record.title}
      className="min-h-9 text-[0.9375rem] leading-[1.375rem] max-md:min-h-11"
    >
      <span className="min-w-12 shrink-0 font-mono text-ink-dim [font-size-adjust:var(--mono-adjust)]">
        {record.id}
      </span>
      <span className="min-w-0 flex-1 truncate">{record.title}</span>
    </ComboboxItem>
  );
}

/** Narrows records by key or title, ignoring case. */
function matches(record: PickerRecord, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle === '' ||
    record.id.toLowerCase().includes(needle) ||
    record.title.toLowerCase().includes(needle)
  );
}

/** A record's key and title, as the source shows them: "`MMR` — Mimir". */
function RecordValue({ record }: { record: PickerRecord }) {
  return (
    <>
      <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{record.id}</span> —{' '}
      {record.title}
    </>
  );
}

export function RecordPicker({
  label,
  records,
  value,
  onValueChange,
  placeholder,
  searchLabel,
  emptyText,
  disabled = false,
  help,
  error,
}: RecordPickerProps) {
  const labelId = useId();
  const valueId = useId();
  const errorId = useId();
  const helpId = useId();
  const failed = error !== undefined && error !== null;
  const helpedId = !failed && help !== undefined && help !== null ? helpId : undefined;
  const [query, setQuery] = useState('');
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const returnFocus = useRef(false);
  const chosen = records.find((record) => record.id === value);
  const shown = records.filter((record) => matches(record, query));
  return (
    <div {...BLOCK_PROPS} className={cn(BLOCK_PROPS.className, 'flex flex-col gap-2')}>
      <span
        id={labelId}
        className={cn(
          'flex items-baseline text-label font-medium',
          failed ? 'text-state-red' : 'text-ink',
        )}
      >
        {label}
      </span>
      <Combobox
        value={value}
        disabled={disabled}
        filter={false}
        autoHighlight
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
        }}
        onOpenChange={(open, { reason }) => {
          returnFocus.current = !open && (reason === 'item-press' || reason === 'escape-key');
          if (open) {
            setQuery('');
          }
        }}
        onOpenChangeComplete={(open) => {
          if (!open && returnFocus.current) {
            button?.focus();
          }
        }}
        itemToLabel={(id) => records.find((record) => record.id === id)?.title ?? id}
        onValueChange={(next) => {
          if (typeof next === 'string') {
            onValueChange(next);
          }
        }}
      >
        {/* Named by its label and the value it shows, so a screen reader hears the choice. */}
        <ComboboxButton
          ref={setButton}
          aria-labelledby={`${labelId} ${valueId}`}
          aria-haspopup="listbox"
          aria-invalid={failed ? true : undefined}
          aria-describedby={failed ? errorId : helpedId}
        >
          {chosen === undefined ? (
            <span id={valueId} className="text-ink-dim">
              {placeholder}
            </span>
          ) : (
            <span id={valueId}>
              <RecordValue record={chosen} />
            </span>
          )}
        </ComboboxButton>
        <ComboboxContent
          anchor={button}
          className="w-(--anchor-width) gap-1 border-ink-faint bg-well-800 p-1 light:shadow-menu"
        >
          <ComboboxInput
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the search box takes focus as the popup opens
            autoFocus
            aria-label={searchLabel}
            placeholder={searchLabel}
            className="min-h-10 pr-3"
          />
          <ComboboxEmpty>{shown.length === 0 ? emptyText : null}</ComboboxEmpty>
          <ComboboxList>
            {grouped(shown).map((group) =>
              group.label === '' ? (
                group.records.map((record) => <PickerRow key={record.id} record={record} />)
              ) : (
                <ComboboxGroup key={group.label}>
                  <ComboboxGroupLabel>{group.label}</ComboboxGroupLabel>
                  {group.records.map((record) => (
                    <PickerRow key={record.id} record={record} />
                  ))}
                </ComboboxGroup>
              ),
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {failed && (
        <p id={errorId} className="max-w-[440px] text-meta leading-5 text-pretty text-state-red">
          {error}
        </p>
      )}
      {helpedId !== undefined && (
        <p id={helpedId} className={FORM_PROSE_CLASS}>
          {help}
        </p>
      )}
    </div>
  );
}

export type MultiRecordPickerProps = {
  /** The field's label, which names the search box. */
  label: string;
  /** Marks the field optional, beside its label. */
  optional?: boolean;
  /** Help 8 below the box, only for behavior its label does not say. */
  help?: ReactNode;
  /** What went wrong with the choice (a write that failed): the edge turns invalid and the error stands 8 below, in the help's place. */
  error?: ReactNode;
  /** The chosen records, in the order they were chosen. */
  value: readonly PickerRecord[];
  onValueChange: (records: PickerRecord[]) => void;
  /** The box's text. The caller searches by it; each choice clears it. */
  query: string;
  onQueryChange: (query: string) => void;
  /** The records the caller found for `query`, shown as given; a chosen one carries the check. */
  records: readonly PickerRecord[];
  /** `records` answer an older query, or none yet: the popup says so in place of `emptyText`. */
  searching?: boolean;
  /** The line shown when nothing matches the search. */
  emptyText: string;
  /**
   * A press on the box opens the list before anything is typed, and a chevron
   * says so: for a list short enough to read whole (an access grant's
   * Projects). `records` then answers an empty `query` with all of them.
   */
  openOnPress?: boolean;
  disabled?: boolean;
};

/**
 * Several records found by search (a task's Depends on): a multiple Combobox
 * whose chosen keys sit as chips in the box, before the text that searches.
 * The list opens while the box holds text, or with `openOnPress` on a press;
 * choosing a row toggles it and
 * clears the text, Backspace in the empty box removes the last chip, and each
 * chip's remove names its key.
 */
export function MultiRecordPicker({
  label,
  optional = false,
  help,
  error,
  value,
  onValueChange,
  query,
  onQueryChange,
  records,
  searching = false,
  emptyText,
  openOnPress = false,
  disabled = false,
}: MultiRecordPickerProps) {
  const helpId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const known = new Map([...records, ...value].map((record) => [record.id, record]));
  const failed = error !== undefined && error !== null;
  const hasHelp = !failed && help !== undefined && help !== null;
  const helpedId = hasHelp ? helpId : undefined;
  return (
    <Combobox
      multiple
      value={value.map((record) => record.id)}
      disabled={disabled}
      filter={false}
      autoHighlight
      query={query}
      onQueryChange={(next) => {
        onQueryChange(next);
      }}
      open={open && (openOnPress || query.trim() !== '')}
      onOpenChange={(next) => {
        setOpen(next);
      }}
      itemToLabel={(id) => id}
      onValueChange={(ids) => {
        onValueChange(ids.flatMap((id) => known.get(id) ?? []));
      }}
    >
      <div {...BLOCK_PROPS} className={cn(BLOCK_PROPS.className, 'flex flex-col gap-2')}>
        <ComboboxLabel className={cn('flex items-baseline', failed && 'text-state-red')}>
          {label}
          {optional && <FieldOptional />}
        </ComboboxLabel>
        <ComboboxChips
          ref={setBox}
          size="field"
          className={openOnPress ? 'relative pr-11' : undefined}
        >
          {value.map((record) => (
            <ComboboxChip key={record.id} value={record.id} size="field">
              <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{record.id}</span>
              <ComboboxChipRemove size="field" aria-label={`Remove ${record.id}`} />
            </ComboboxChip>
          ))}
          <ComboboxChipsInput
            size="field"
            aria-invalid={failed ? true : undefined}
            aria-describedby={failed ? errorId : helpedId}
          />
          {openOnPress && (
            <ComboboxTrigger
              aria-label={`Show ${label.toLowerCase()}`}
              className="max-md:right-0 max-md:size-11"
            />
          )}
        </ComboboxChips>
        {failed && (
          <p id={errorId} className="max-w-[440px] text-meta leading-5 text-pretty text-state-red">
            {error}
          </p>
        )}
        {hasHelp && (
          <p id={helpId} className={FORM_PROSE_CLASS}>
            {help}
          </p>
        )}
      </div>
      {/* With rows to show, at least three rows tall (44 on a phone, 32 from md), so
          a box low in the form opens its list above itself rather than into a
          sliver under it; an empty or searching list keeps its own height (MMR-846). */}
      <ComboboxContent
        anchor={box}
        className={cn(
          'gap-1 border-ink-faint bg-well-800 p-1 light:shadow-menu',
          records.length > 0 && !searching && 'min-h-37 md:min-h-32',
          // Six and a half rows, or five and a half of a phone's: the cut one says the list goes on.
          openOnPress && 'max-h-[min(15.9375rem,var(--available-height))]',
        )}
      >
        <ComboboxEmpty>
          {(records.length === 0 || searching) && (searching ? 'Searching…' : emptyText)}
        </ComboboxEmpty>
        <ComboboxList>
          {/* The last search's rows hide while the next runs, so none is picked stale. */}
          {!searching && records.map((record) => <PickerRow key={record.id} record={record} />)}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/** A key the switcher's search box runs on the highlighted record: the project switcher's Alt+P pin. */
export type SwitcherShortcut = {
  /** What `aria-keyshortcuts` names: "Alt+P". */
  keys: string;
  matches: (event: KeyboardEvent<HTMLInputElement>) => boolean;
  run: (id: string) => void;
};

/** What starts an action row's value, which no record's key can: a key holds no space. */
const ACTION = 'action: ';

export type RecordSwitcherProps = {
  /** The record the page shows. It is the chosen one: it carries the check, and the list opens on it. */
  value: string;
  /** A row was chosen, the chosen one included, so a pick can lead somewhere even when it changes nothing. */
  onPick: (id: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The search box's text; the caller narrows its rows by it. Each open clears it. */
  query: string;
  onQueryChange: (query: string) => void;
  /** Names the search box. */
  searchLabel: string;
  /** Names the list. */
  listLabel: string;
  /** The header button's content: the current record. */
  button: ReactNode;
  buttonClassName?: string;
  shortcut?: SwitcherShortcut;
  /** Runs a `RecordSwitcherAction` row chosen by Enter or a press, with its `action` key; the popup stays open. */
  onAction?: (action: string) => void;
  /** Under the list, scrolling with it: a message in place of rows, a status line. */
  after?: ReactNode;
  /** The popup's foot, below a hairline, which stays put while the list scrolls. */
  footer?: ReactNode;
  /** `RecordSwitcherItem` rows, in `RecordSwitcherGroup`s or not. */
  children: ReactNode;
};

/** The popup's full height, as its `max-h` class sets it. */
const SWITCHER_POPUP_HEIGHT = 480;

/**
 * Before the popup opens: when the button sits too low for the popup to open
 * whole below it (a short screen, where the sidebar's or drawer's rows above
 * push it down), scroll the button to its scroller's top, so the list opens
 * under it with the screen's height, not over it in what is left above.
 */
function makeRoomBelow(anchor: HTMLElement | null) {
  if (
    anchor !== null &&
    window.innerHeight - anchor.getBoundingClientRect().bottom < SWITCHER_POPUP_HEIGHT
  ) {
    anchor.scrollIntoView({ block: 'start' });
  }
}

/**
 * A Record picker anchored to a header button (the project switcher): a
 * Combobox whose search box sits in the popup, over rows the caller draws and
 * narrows. The popup is non-modal, opens on its search box, closes on Escape
 * or an outside press, and returns focus to the button. The list holds only
 * rows, `RecordSwitcherAction`s among them, which the arrows reach; Tab from
 * the search box reaches the foot's controls with the popup open; Shift+Tab,
 * or Tab past the last of them, closes it.
 */
export function RecordSwitcher({
  value,
  onPick,
  open,
  onOpenChange,
  query,
  onQueryChange,
  searchLabel,
  listLabel,
  button,
  buttonClassName,
  shortcut,
  onAction,
  after,
  footer,
  children,
}: RecordSwitcherProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const highlighted = useRef<string | null>(null);
  // Choosing the chosen row changes no value, so only the close that follows reports it.
  const changed = useRef(false);
  // An action row ran: the close its choice asks for next is refused.
  const acted = useRef(false);
  // The search box unmounts with the popup, so a pick or Escape hands focus back to the button.
  const returnFocus = useRef(false);
  const { attach: scrollerRef, scrolled, continues } = useScrollCue();
  return (
    <Combobox
      value={value}
      open={open}
      filter={false}
      autoHighlight="always"
      query={query}
      onQueryChange={(next, details) => {
        // A pick writes the row's label into the box as the popup closes; only typing narrows, and
        // the rest is refused, so UI SDK does not wait for it.
        if (details.reason === 'input-change') {
          onQueryChange(next);
        } else {
          details.cancel();
        }
      }}
      onHighlight={(id) => {
        highlighted.current = typeof id === 'string' ? id : null;
      }}
      onValueChange={(next, details) => {
        if (typeof next !== 'string') {
          return;
        }
        // An action row is no record: the chosen one stays chosen, and the popup open.
        if (next.startsWith(ACTION)) {
          details.cancel();
          acted.current = true;
          onAction?.(next.slice(ACTION.length));
          return;
        }
        changed.current = true;
        onPick(next);
      }}
      onOpenChange={(next, details) => {
        if (
          !next &&
          ((details.reason === 'item-press' && acted.current) ||
            (details.reason === 'focus-out' && tabsIntoPopup(details.event, popup.current)))
        ) {
          acted.current = false;
          details.cancel();
          return;
        }
        returnFocus.current =
          !next && (details.reason === 'item-press' || details.reason === 'escape-key');
        if (next) {
          changed.current = false;
          onQueryChange('');
          makeRoomBelow(anchor);
        } else if (details.reason === 'item-press' && !changed.current) {
          onPick(value);
        }
        onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next && returnFocus.current) {
          returnFocus.current = false;
          anchor?.focus();
        }
      }}
    >
      <ComboboxPlainTrigger ref={setAnchor} className={buttonClassName}>
        {button}
      </ComboboxPlainTrigger>
      <ComboboxContent
        ref={popup}
        anchor={anchor}
        align="start"
        // The Combobox closes when focus leaves its search box; past a control Tab reached, close here.
        onBlur={(event) => {
          const to = event.relatedTarget;
          if (to !== null && !event.currentTarget.contains(to)) {
            onOpenChange(false);
          }
        }}
        className="max-h-[min(480px,var(--available-height))] w-[min(360px,calc(100vw-2rem))] gap-1 overflow-hidden border-ink-faint bg-well-800 p-1 light:shadow-menu"
      >
        {/*
         * The head: no hairline at rest. Scrolled, its rule shows 8 below the search box, so it never
         * doubles the box's own edge; -mb-1 takes back the popup's gap, so the list starts under it.
         */}
        <div
          data-slot="switcher-head"
          data-scrolled={scrolled ? '' : undefined}
          className={cn(
            'relative z-10 -mb-1 shrink-0 border-b border-transparent pb-2',
            SCROLLED_HEAD,
          )}
        >
          <ComboboxInput
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the search box takes focus as the popup opens
            autoFocus
            aria-label={searchLabel}
            aria-keyshortcuts={shortcut?.keys}
            placeholder={searchLabel}
            onKeyDown={(event) => {
              if (
                shortcut !== undefined &&
                !event.nativeEvent.isComposing &&
                shortcut.matches(event)
              ) {
                event.preventDefault();
                if (highlighted.current !== null && !highlighted.current.startsWith(ACTION)) {
                  shortcut.run(highlighted.current);
                }
              }
            }}
            className="pr-3"
          />
        </div>
        {/*
         * No tab stop: Chromium makes a scroller with nothing focusable in it one (MMR-809). A press
         * on it still leaves focus in the search box, as the popup keeps it there on any press. No
         * scroll padding: UI SDK reveals a hovered row too, so padding walked the list away under
         * the pointer (MMR-800 review).
         */}
        <div ref={scrollerRef} tabIndex={-1} className="min-h-0 overflow-y-auto">
          <ComboboxList aria-label={listLabel}>{children}</ComboboxList>
          {after}
        </div>
        {footer !== undefined && (
          <div
            data-continues={continues ? '' : undefined}
            className={cn('relative z-10 shrink-0 border-t border-line pt-1', CONTINUES_FOOT)}
          >
            {footer}
          </div>
        )}
      </ComboboxContent>
    </Combobox>
  );
}

const TABBABLE = 'button:enabled, a[href], input:enabled, [tabindex]:not([tabindex="-1"])';

/**
 * Whether a close is Tab from the search box toward a control further down the
 * popup (a foot's action), which Tab should reach with the popup still
 * open. Shift+Tab lands on the header button, outside the popup, and closes it.
 */
function tabsIntoPopup(event: Event | undefined, popup: HTMLElement | null): boolean {
  if (
    !(event instanceof globalThis.KeyboardEvent) ||
    event.key !== 'Tab' ||
    popup === null ||
    !(event.target instanceof Node)
  ) {
    return false;
  }
  const from = event.target;
  return [...popup.querySelectorAll(TABBABLE)].some(
    (control) => (from.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
}

/** A labelled run of a switcher's rows, under a menu group heading. */
export function RecordSwitcherGroup({
  label,
  labelHidden = false,
  children,
}: {
  label: string;
  /** Names the group for a screen reader alone, where the row above already says it. */
  labelHidden?: boolean;
  children: ReactNode;
}) {
  return (
    <ComboboxGroup>
      <ComboboxGroupLabel className={labelHidden ? 'sr-only' : undefined}>
        {label}
      </ComboboxGroupLabel>
      {children}
    </ComboboxGroup>
  );
}

/**
 * A switcher row that runs the caller's `onAction` with its `action` key,
 * picking no record and keeping the popup open, so Enter or a second press
 * runs it again (the switcher's "Show archived"). It is a row like any other,
 * which the arrows reach; the switcher's shortcut skips it.
 */
export function RecordSwitcherAction({
  action,
  ...props
}: { action: string } & Omit<ComponentProps<typeof RecordSwitcherItem>, 'value'>) {
  return <RecordSwitcherItem value={`${ACTION}${action}`} {...props} />;
}

/**
 * One switcher row: the caller draws its content. `label` is the text a pick
 * writes into the search box. A 44 tap row on a phone, 32 from `md` up,
 * whatever it holds; every row keeps the check's slot, so the rows' ends line up.
 */
export function RecordSwitcherItem({
  value,
  label,
  className,
  children,
  ...props
}: {
  value: string;
  label: string;
  children: ReactNode;
} & Omit<ComponentProps<'div'>, 'children' | 'onChange'>) {
  return (
    <ComboboxItem
      value={value}
      label={label}
      reserveCheck
      className={cn('min-h-8 py-0.5 text-meta max-md:min-h-11 max-md:py-0', className)}
      {...props}
    >
      {children}
    </ComboboxItem>
  );
}

/** A key a hint names: the arrows, Enter, and ⌘ draw as icons; any other key reads as its name ("Ctrl", "Esc"). */
export type HintKey = 'up' | 'down' | 'enter' | 'command' | (string & {});

/** One key hint under the palette's rows: the keys, then what they do. */
export type PaletteHint = { keys: readonly HintKey[]; action: string };

const NO_HINTS: readonly PaletteHint[] = [];

const KEY_ICONS: Record<string, typeof ArrowUpIcon> = {
  command: CommandKeyIcon,
  down: ArrowDownIcon,
  enter: EnterKeyIcon,
  up: ArrowUpIcon,
};

/** A hint's keys, each an icon from the icon set or its name, then its action. */
function Hint({ hint }: { hint: PaletteHint }) {
  return (
    <span className="inline-flex items-center gap-1">
      {hint.keys.map((key) => {
        const KeyIcon = KEY_ICONS[key];
        return KeyIcon === undefined ? (
          <span key={key}>{key}</span>
        ) : (
          <KeyIcon key={key} className="size-3.5 md:size-3.5" />
        );
      })}
      <span className="ml-0.5">{hint.action}</span>
    </span>
  );
}

/** One row of a palette: a record to open or an action to run. */
export type PaletteChoice = {
  key: string;
  /** Runs the row; `newTab` asks a record to open in a new browser tab (Ctrl or ⌘). */
  run: (newTab: boolean) => void;
  content: ReactNode;
};

export type PaletteGroup = { label: string; count?: number; choices: PaletteChoice[] };

export type RecordPaletteProps = {
  open: boolean;
  onClose: () => void;
  /** Names the dialog and its search box. */
  label: string;
  query: string;
  onQueryChange: (query: string) => void;
  /** The rows, grouped; the caller searches, so they are shown as given. */
  groups: PaletteGroup[];
  /**
   * The rows answer an older query: Enter waits for the fresh rows and a click
   * on a row does nothing, so neither opens what the old query found.
   */
  waiting?: boolean;
  /** A line under the rows, such as "No records match" or a failed search. */
  notice?: ReactNode;
  /** The key hints under the results, on a desktop. */
  hints?: readonly PaletteHint[];
  /** Runs once the palette has finished closing, for an action that opens its own dialog. */
  onClosed?: () => void;
  finalFocus?: FinalFocus;
};

/**
 * The jump palette's Record picker: a search box over grouped rows, Command in
 * a Dialog. A centred box from `md` up and the whole screen on a phone, where a
 * Cancel closes it. The first row is highlighted, and the highlight follows its
 * row while results refresh.
 */
export function RecordPalette({
  open,
  onClose,
  label,
  query,
  onQueryChange,
  groups,
  waiting = false,
  notice,
  hints = NO_HINTS,
  onClosed,
  finalFocus,
}: RecordPaletteProps) {
  const returnTo = useFinalFocus(open, finalFocus);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          onClosed?.();
        }
      }}
    >
      <DialogBackdrop />
      <DialogContent
        aria-label={label}
        initialFocus={() => input.current}
        finalFocus={returnTo}
        className="inset-0 top-0 left-0 h-dvh max-h-none w-full translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none border-0 bg-well-850 p-0 md:inset-auto md:top-16 md:left-1/2 md:h-auto md:max-h-[min(560px,80dvh)] md:w-[min(620px,calc(100vw-2rem))] md:-translate-x-1/2 md:rounded-lg md:border md:border-line-bright light:md:shadow-overlay"
      >
        {open && (
          <PaletteBody
            label={label}
            input={input}
            query={query}
            onQueryChange={onQueryChange}
            groups={groups}
            waiting={waiting}
            notice={notice}
            hints={hints}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PaletteBody({
  label,
  input,
  query,
  onQueryChange,
  groups,
  waiting,
  notice,
  hints,
}: Pick<RecordPaletteProps, 'label' | 'query' | 'onQueryChange' | 'groups' | 'notice'> & {
  input: RefObject<HTMLInputElement | null>;
  waiting: boolean;
  hints: readonly PaletteHint[];
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const shown = groups.filter((group) => group.choices.length > 0);
  const choices = shown.flatMap((group) => group.choices);
  // The highlight follows its row while results refresh, and falls back to the first.
  const active = choices.find((choice) => choice.key === activeKey) ?? choices[0];

  // Enter pressed while waiting is held for the fresh rows. The value is its new-tab flag.
  const heldEnter = useRef<boolean | null>(null);
  const runHeldEnter = useEffectEvent(() => {
    const newTab = heldEnter.current;
    heldEnter.current = null;
    if (newTab !== null) {
      active?.run(newTab);
    }
  });
  useEffect(() => {
    if (!waiting) {
      runHeldEnter();
    }
  }, [waiting]);

  function holdEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !waiting) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    heldEnter.current = event.metaKey || event.ctrlKey;
  }

  return (
    <Command
      filter={false}
      loop
      value={active?.key ?? null}
      onValueChange={(next) => {
        setActiveKey(next);
      }}
      query={query}
      onQueryChange={(next) => {
        onQueryChange(next);
        setActiveKey(null);
        heldEnter.current = null;
      }}
      className="min-h-0 flex-1"
    >
      {/* One rule under the search row, Cancel included; the input's own rule gives way to it. */}
      <div className="flex items-center border-b border-line">
        <div className="min-w-0 flex-1 [&>div]:border-b-0">
          <CommandInput
            ref={input}
            aria-label={label}
            placeholder={label}
            onKeyDownCapture={holdEnter}
          />
        </div>
        <DialogClose className="mr-2 inline-flex min-h-11 items-center rounded px-2 text-meta text-ink-dim transition-colors hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent md:hidden">
          Cancel
        </DialogClose>
      </div>
      <CommandList
        aria-busy={waiting}
        className={cn('transition-opacity', waiting && 'opacity-60')}
      >
        {shown.map((group) => (
          <CommandGroup key={group.label} className="py-1">
            <CommandGroupLabel>
              {group.label}
              {group.count !== undefined && ` · ${String(group.count)}`}
            </CommandGroupLabel>
            {group.choices.map((choice) => (
              <CommandItem
                key={choice.key}
                value={choice.key}
                // Every phone tap target is at least 44 (DESIGN.md, Control sizes), as the Record picker's rows are.
                className="max-md:min-h-11"
                onSelect={(event) => {
                  event.preventDefault();
                  // A row left from the previous query opens nothing, as Enter would not.
                  if (waiting) {
                    return;
                  }
                  const modified =
                    (event instanceof MouseEvent || event instanceof globalThis.KeyboardEvent) &&
                    (event.metaKey || event.ctrlKey);
                  choice.run(modified);
                }}
              >
                {choice.content}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandEmpty className="hidden" />
      </CommandList>
      {notice !== undefined && <p className="px-4 py-3 text-meta text-ink-dim">{notice}</p>}
      {hints.length > 0 && (
        <CommandFooter className="max-md:hidden">
          {hints.map((hint) => (
            <Hint key={hint.action} hint={hint} />
          ))}
        </CommandFooter>
      )}
    </Command>
  );
}
