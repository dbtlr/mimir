import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { ActionButton } from '../ui/action-button';
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle, useDrawerSide } from '../ui/drawer';
import { FIELD_LABEL_CLASS } from '../ui/field';
import { SegmentedControl } from '../ui/segmented-control';
import type { SegmentedOption } from '../ui/segmented-control';
import { BLOCK_PROPS } from './form-block';
import { useFinalFocus } from './opener';
import type { FinalFocus } from './opener';
import {
  PINNED_SHEET_CLASS,
  SHEET_FOOTER_BUTTON,
  SHEET_FOOTER_CLASS,
  SheetClose,
  SheetFrame,
} from './sheet-chrome';

/*
 * The Filter sheet (DESIGN.md, List page): a list
 * page's filters on one scrolling page, which apply only when its commit is
 * pressed. A Sheet like the Content sheet: a bottom sheet below `md` and a 440
 * panel from the right from `md` up, modal at every width, closed by Escape,
 * an outside press, or its close, with focus back on the chip that opened it.
 * Its header and footer stay put while the body scrolls, until large text or a
 * short window leaves the body too little room, when the whole sheet scrolls. The footer holds
 * Clear, which resets the fields and applies nothing, and the commit, which
 * names what it will show ("Show 5 tasks").
 *
 * Its choices are pills: one choice is a radio group, several are a group of
 * checkboxes. Both are native inputs, so the arrow keys move a radio group's
 * choice and Space toggles a checkbox, and each pill is 36 tall in a 44 tap
 * area on a phone.
 */

export function FilterSheet({
  open,
  onClose,
  title,
  finalFocus,
  commitLabel,
  commitDisabled = false,
  onCommit,
  onClear,
  children,
}: {
  open: boolean;
  /** Backs out: Escape, an outside press, or the close. Nothing applies. */
  onClose: () => void;
  /** Names the sheet ("Filter tasks"). */
  title: string;
  /** Where focus goes on close: by default the control that opened it. */
  finalFocus?: FinalFocus;
  /** Names what the commit shows ("Show 5 tasks"). */
  commitLabel: string;
  /** The fields select nothing the list could show. */
  commitDisabled?: boolean;
  /** Applies the fields; the sheet closes after. */
  onCommit: () => void;
  /** Resets the fields to the list's defaults, without applying them. */
  onClear: () => void;
  /** The fields, in order: FilterPills and FilterSegments. */
  children: ReactNode;
}) {
  const returnTo = useFinalFocus(open, finalFocus);
  const body = useRef<HTMLDivElement>(null);
  // On a phone the sheet fits its content up to 88% of the viewport; from `md` up it is full height.
  const fitsContent = useDrawerSide() === 'bottom';
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DrawerBackdrop />
      <DrawerContent
        size="content"
        finalFocus={returnTo}
        className={cn(PINNED_SHEET_CLASS, 'overflow-hidden')}
      >
        <SheetFrame
          body={body}
          slot="filter-sheet-body"
          fitsContent={fitsContent}
          header={
            <header
              data-slot="filter-sheet-header"
              className="flex shrink-0 items-center gap-3 border-b border-line pt-3 pr-2 pb-3 pl-5 md:pt-5 md:pr-6 md:pb-5 md:pl-8"
            >
              <DrawerTitle className="min-w-0 flex-1 text-dossier leading-6 font-semibold text-ink-bright">
                {title}
              </DrawerTitle>
              {/* The close's tap target reaches into the header's padding, so the header is the
              title's line and its 12 (20 from `md` up) above and below. */}
              <SheetClose onClick={onClose} className="-my-2.5 md:-my-1.5" />
            </header>
          }
          footer={
            <div data-slot="filter-sheet-footer" className={SHEET_FOOTER_CLASS}>
              <ActionButton
                size="form"
                variant="formOutline"
                onClick={onClear}
                className={SHEET_FOOTER_BUTTON}
              >
                Clear
              </ActionButton>
              <ActionButton
                size="form"
                disabled={commitDisabled}
                onClick={() => {
                  onCommit();
                  onClose();
                }}
                className={SHEET_FOOTER_BUTTON}
              >
                {commitLabel}
              </ActionButton>
            </div>
          }
        >
          {children}
        </SheetFrame>
      </DrawerContent>
    </Drawer>
  );
}

/** One pill's value and label; `name` is its accessible name when the label is a glyph ("S" for Small). */
export type FilterOption<T extends string> = { value: T; label: ReactNode; name?: string };

/**
 * The pill's tap area and its 36 pill, which draws the state and the focus
 * ring. On a phone the area is 44 tall and reaches 4 past each side, half the
 * 8 between pills, so even a 36 pill ("S") has a 44 square to tap.
 */
const PILL_TARGET = cn(
  'group/pill relative inline-flex min-h-11 cursor-pointer items-center md:min-h-9',
  "max-md:before:absolute max-md:before:inset-y-0 max-md:before:-inset-x-1 max-md:before:content-['']",
);
const PILL = cn(
  'inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full px-3 text-label font-medium whitespace-nowrap text-ink-bright inset-ring inset-ring-ink-faint transition-colors',
  'group-hover/pill:inset-ring-ink-dim',
  'group-has-checked/pill:bg-accent/12 group-has-checked/pill:font-semibold group-has-checked/pill:text-accent-foreground group-has-checked/pill:inset-ring-accent',
  'group-has-focus-visible/pill:outline-2 group-has-focus-visible/pill:outline-offset-2 group-has-focus-visible/pill:outline-solid group-has-focus-visible/pill:outline-accent',
);

/**
 * A field of pills: one choice (`radio`) or several (`checkbox`). A long set
 * shows its first `limit` pills, and those checked, then "N more", which shows
 * the rest in place and moves focus to the first of them.
 */
export function FilterPills<T extends string>({
  label,
  kind,
  options,
  value,
  onChange,
  limit,
  mono = false,
}: {
  label: string;
  kind: 'radio' | 'checkbox';
  options: readonly FilterOption<T>[];
  /** The checked values; a radio group has one. */
  value: readonly T[];
  onChange: (value: T[]) => void;
  /** How many pills show before "N more"; every pill when absent. */
  limit?: number;
  /** The labels are machine vocabulary (p0, S), set in mono. */
  mono?: boolean;
}) {
  const name = useId();
  const labelId = useId();
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const capped = limit !== undefined && !expanded && options.length > limit;
  const shown = capped
    ? options.filter((option, index) => index < limit || value.includes(option.value))
    : options;
  const hidden = options.length - shown.length;
  // The first pill "N more" revealed, until the effect below moves focus to
  // it; the button unmounts as it is pressed.
  const revealed = useRef<T | null>(null);
  useEffect(() => {
    if (expanded && revealed.current !== null) {
      const first = [...(list.current?.querySelectorAll('input') ?? [])].find(
        (input) => input.value === revealed.current,
      );
      first?.focus();
      revealed.current = null;
    }
  }, [expanded]);
  return (
    <div
      {...BLOCK_PROPS}
      role={kind === 'radio' ? 'radiogroup' : 'group'}
      aria-labelledby={labelId}
      className={cn(BLOCK_PROPS.className, 'flex flex-col gap-2')}
    >
      <span id={labelId} className={FIELD_LABEL_CLASS}>
        {label}
      </span>
      <div ref={list} className="-my-1 flex flex-wrap gap-x-2 md:my-0 md:gap-y-2">
        {shown.map((option) => {
          const checked = value.includes(option.value);
          return (
            <label key={option.value} className={PILL_TARGET}>
              <input
                type={kind}
                name={name}
                value={option.value}
                checked={checked}
                aria-label={option.name}
                onChange={(event) => {
                  if (kind === 'radio') {
                    onChange([option.value]);
                  } else {
                    onChange(
                      event.target.checked
                        ? options
                            .map((o) => o.value)
                            .filter((v) => v === option.value || value.includes(v))
                        : value.filter((v) => v !== option.value),
                    );
                  }
                }}
                className="peer sr-only"
              />
              <span
                aria-hidden={option.name === undefined ? undefined : true}
                className={cn(PILL, mono && 'font-mono')}
              >
                {option.label}
              </span>
            </label>
          );
        })}
        {hidden > 0 && (
          // The button owns the whole tap area: under a wrapper, the area's ::before would sit over it and take the tap.
          <button
            type="button"
            onClick={() => {
              revealed.current = options.find((o) => !shown.includes(o))?.value ?? null;
              setExpanded(true);
            }}
            className={cn(PILL_TARGET, 'outline-none')}
          >
            <span
              className={cn(
                PILL,
                'group-focus-visible/pill:outline-2 group-focus-visible/pill:outline-offset-2 group-focus-visible/pill:outline-solid group-focus-visible/pill:outline-accent',
              )}
            >
              {hidden} more
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * A field of a few one-word choices on one row, such as Sort: a Segmented
 * Control. `fit` sizes each segment to its label, with 6 of padding a side on
 * a phone and 44 at least, so a row of five (the Seeds list's Show) fits at
 * 390 where equal shares would cut the longest label.
 */
export function FilterSegments<T extends string>({
  label,
  options,
  value,
  onChange,
  fit = false,
}: {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  fit?: boolean;
}) {
  const labelId = useId();
  return (
    <div {...BLOCK_PROPS} className={cn(BLOCK_PROPS.className, 'flex flex-col gap-2')}>
      <span id={labelId} className={FIELD_LABEL_CLASS}>
        {label}
      </span>
      <SegmentedControl
        size="field"
        ariaLabel={label}
        options={options}
        value={value}
        onChange={onChange}
        fit={fit}
      />
    </div>
  );
}
