import { onlineManager } from '@tanstack/react-query';
import { createContext, useContext, useId, useLayoutEffect, useRef } from 'react';
import type { ComponentProps, ReactNode, RefObject } from 'react';

import { cn } from '../../lib/cn';
import { useBrowserOnline } from '../../lib/connectivity';
import { ActionButton } from '../ui/action-button';
import { Checkbox } from '../ui/checkbox';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '../ui/collapsible';
import { Drawer, DrawerBackdrop, DrawerContent, useDrawerSide } from '../ui/drawer';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldOptional,
  FORM_PROSE_CLASS,
} from '../ui/field';
import { Input } from '../ui/input';
import { Tabs, TabsList, TabsPanel, TabsTab } from '../ui/tabs';
import { Textarea } from '../ui/textarea';
import { TokenInput } from '../ui/token-input';
import { dropSecondPress } from './feed/double-press';
import { BLOCK_PROPS } from './form-block';
import { useFinalFocus } from './opener';
import type { FinalFocus } from './opener';
import { useOpening } from './opening';
import { MultiRecordPicker, RecordPicker } from './record-picker';
import {
  READING_FOOTER_CLASS,
  SHEET_FOOTER_BUTTON,
  SHEET_FOOTER_CLASS,
  SheetFrame,
  SheetHeader,
} from './sheet-chrome';

/*
 * Form sheet: use it to create or edit a record with
 * several fields, one form per kind of record for both. A Drawer that is full
 * screen on a phone, with the close in a top bar and the commit full width in
 * a bottom bar, and a 640 panel from the right from `md` up, whose footer
 * holds Cancel then the commit. The header and footer stay put while the body
 * scrolls, until large text or a short window leaves the body too little room,
 * when the whole sheet scrolls; a hairline shadow under the header says content
 * sits above the fold. The numbers are in DESIGN.md (The Form sheet, assembled).
 *
 * It opens on its first field, holds the commit disabled until the form can
 * be sent, commits once per opening (`useOpening`), and holds Escape, Cancel,
 * and the close while a commit runs. A commit that calls the host returns its
 * promise (a mutation's `mutateAsync`): the sheet closes when it resolves and
 * stays, values intact and focus back on the commit, when it rejects. Focus
 * returns to the opener on close.
 *
 * A form that creates may offer a second commit that also opens what it made
 * (New task's Create & open), an outline button just before the commit, and
 * may stay open after the commit for the next record (Create another). A form
 * whose commit makes something shown only once turns to its `result` instead.
 */

/** What a control in the body can take focus as, for the default first-field focus. */
const FOCUSABLE =
  'input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * UI SDK's opening focus selects a text input's value (focus, then `select()`);
 * the sheet puts the caret after it instead, so a first keystroke never
 * replaces a saved title. A textarea is focused without a select, which
 * leaves its caret before the first character; the sheet moves it after the
 * last, so an action prompt opens ready to add to (MMR-870). The watch ends
 * at the field's first key, press, or blur.
 */
function caretAfterOpeningSelect(field: HTMLElement) {
  if (
    !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) ||
    field.selectionStart === null
  ) {
    return;
  }
  const watch = new AbortController();
  const { signal } = watch;
  field.addEventListener(
    field instanceof HTMLTextAreaElement ? 'focus' : 'select',
    () => {
      field.setSelectionRange(field.value.length, field.value.length);
      watch.abort();
    },
    { signal },
  );
  for (const type of ['keydown', 'pointerdown', 'blur']) {
    field.addEventListener(type, () => watch.abort(), { signal });
  }
}

/** Whether the sheet's commit, or the caller's own call, is in flight, for a control in its body. */
const FormSheetBusy = createContext(false);

/**
 * True while the Form sheet around the caller holds: its commit runs, or the
 * caller reports its own call pending. A body control that acts on its own
 * disables with it, so it cannot run while a Save is in flight.
 */
export function useFormSheetBusy(): boolean {
  return useContext(FormSheetBusy);
}

export type FormSheetProps = {
  open: boolean;
  /** Called when the operator backs out, or after the commit returns or resolves. */
  onClose: () => void;
  /** Return true to keep the sheet open after Escape dismisses an inner popup. */
  onEscape?: () => boolean;
  /** Names the form: "File a seed", "New project", "Launch in T3". */
  title: ReactNode;
  /**
   * The record the form acts on, under the title, only when it edits or acts on
   * an existing one: "Project key `MMR`", "`MMR-743` Form sheet pattern".
   */
  context?: ReactNode;
  /**
   * Names what the commit does: "File seed", "Create project", "Save",
   * "Launch". Left out while there is nothing to send, when the footer holds
   * an outline Done in its place.
   */
  commitLabel?: string;
  /**
   * Sends the form. A host call returns its promise (a mutation's
   * `mutateAsync`); it must not reopen this sheet before it returns.
   */
  onCommit: () => void | Promise<void>;
  /**
   * A second way to send the form, such as Create & open: an outline button
   * before the commit that waits and holds with it, and closes the sheet when
   * its work returns or resolves, as the commit does.
   */
  secondaryCommit?: { label: string; onCommit: () => void | Promise<void> };
  /**
   * The commit leaves the sheet open when it returns or resolves, so the
   * operator can file the next record (Create another); the caller resets its
   * fields. The second commit still closes it.
   */
  stayOpenOnCommit?: boolean;
  /** The form cannot be sent yet: its required fields are empty. */
  commitDisabled?: boolean;
  /**
   * Holds the commit while the console is offline, in place of disabling it:
   * `aria-disabled`, still focusable and doing nothing, so focus on it survives
   * the drop. The caller's `note` says why (Reason's `commitHeld`).
   */
  commitHeld?: boolean;
  /** A call the caller runs outside the commit is in flight: the commit disables and the sheet holds. */
  pending?: boolean;
  /** One line on what the commit leads to; it sits with the commit and describes it. */
  note?: ReactNode;
  /** `error` sets the note in the danger ink: what a commit that partly failed did not save. */
  noteTone?: 'default' | 'error';
  /** The desktop footer's back-out button: Cancel, or Close once part of a commit has saved. */
  cancelLabel?: string;
  /**
   * The form is a text to read before it is answered (a task's agreement): it
   * opens on its title, not on a field far below what the answer is about, and
   * from `md` its note keeps a row of its own, so an answer that comes or goes
   * beside it moves nothing.
   */
  reading?: boolean;
  /** The field focus starts on, when it is not the first (Seed, after Kind). */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes on close, for an opener that is not a trigger the sheet knows. */
  finalFocus?: FinalFocus;
  /**
   * What the commit made, in the form's place, when it can be shown only once
   * (an access grant's token). In the sheet, only Done and Close leave it:
   * Escape, an outside press, a swipe, and Android's back do not. A browser's
   * Back still leaves the page, and Forward can bring the step back. Pass
   * `stayOpenOnCommit` with it, so the commit turns the sheet to it.
   */
  result?: FormSheetResult | undefined;
  /** The fields, in order: FormField, FormCheckRow, then any FormGroup. */
  children: ReactNode;
};

/** The step a Form sheet turns to once its commit made something: its own title, context line, and body. */
export type FormSheetResult = { title: ReactNode; context?: ReactNode; children: ReactNode };

export function FormSheet({
  open,
  onClose,
  onEscape,
  title,
  context,
  commitLabel,
  onCommit,
  secondaryCommit,
  stayOpenOnCommit = false,
  commitDisabled = false,
  commitHeld,
  pending = false,
  note,
  noteTone = 'default',
  cancelLabel = 'Cancel',
  reading = false,
  initialFocus,
  finalFocus,
  result,
  children,
}: FormSheetProps) {
  const desktop = useDrawerSide() === 'right';
  const returnTo = useFinalFocus(open, finalFocus);
  const online = useBrowserOnline();
  // A caller that holds the commit offline keeps it focusable; every other form disables it.
  const disabled = commitDisabled || (commitHeld === undefined && !online);
  const { busy, commit } = useOpening(open, pending, disabled);
  const body = useRef<HTMLDivElement>(null);
  const commitButton = useRef<HTMLButtonElement>(null);
  const secondaryButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const noteId = useId();
  const shows = result !== undefined;
  const shown = result ?? { children, context, title };

  // The commit that held focus has gone. The title takes it, not the result's first
  // button, so a held Enter presses nothing and a screen reader hears what was made.
  useLayoutEffect(() => {
    if (shows) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [shows]);

  const sendable = () =>
    commitLabel !== undefined &&
    !busy &&
    !disabled &&
    commitHeld !== true &&
    onlineManager.isOnline();

  const send = () => {
    if (!sendable()) {
      return;
    }
    void commit(commitButton.current, onCommit, stayOpenOnCommit ? () => undefined : onClose);
  };

  const sendSecondary = () => {
    if (secondaryCommit === undefined || !sendable()) {
      return;
    }
    void commit(secondaryButton.current, secondaryCommit.onCommit, onClose);
  };

  const firstField = () => {
    const field =
      initialFocus?.current ??
      (reading ? heading.current : body.current?.querySelector<HTMLElement>(FOCUSABLE));
    if (field === null || field === undefined) {
      return null;
    }
    caretAfterOpeningSelect(field);
    return field;
  };

  // A sheet to read groups its buttons wherever it is a panel, whatever the text size. The group is
  // as wide as its buttons, so they grow only once they stack, when each fills its row.
  const fills = reading && desktop;
  const actions = fills
    ? 'ml-auto flex max-w-full flex-wrap gap-x-3 gap-y-2'
    : 'contents md:flex md:flex-wrap md:justify-end md:gap-x-3 md:gap-y-2';
  const header = (scrolled: boolean) => (
    <SheetHeader
      slot="form-sheet-header"
      title={shown.title}
      context={shown.context}
      scrolled={scrolled}
      onClose={onClose}
      closeDisabled={busy}
      titleRef={heading}
      titleTabIndex={shows || reading ? -1 : undefined}
      className="pt-5 md:pt-7"
    />
  );
  const frame = (footer: ComponentProps<typeof SheetFrame>['footer']) => (
    <SheetFrame body={body} slot="form-sheet-body" header={header} footer={footer}>
      <FormSheetBusy.Provider value={busy}>{shown.children}</FormSheetBusy.Provider>
    </SheetFrame>
  );

  return (
    <Drawer
      open={open}
      dismissible={!shows}
      onOpenChange={(next, details) => {
        if (next) {
          return;
        }
        if ((details.reason === 'escape-key' && onEscape?.() === true) || busy) {
          details.cancel();
        } else {
          onClose();
        }
      }}
    >
      <DrawerBackdrop />
      <DrawerContent
        size="form"
        initialFocus={firstField}
        finalFocus={returnTo}
        // The status bar's inset is the panel's, so a sheet that scrolls whole stays out from under it.
        className="gap-0 overflow-hidden p-0 pt-[env(safe-area-inset-top)] data-[side=bottom]:pb-0 md:pt-0"
      >
        {shows ? (
          frame(
            <div data-slot="form-sheet-footer" className={SHEET_FOOTER_CLASS}>
              <ActionButton
                size="form"
                variant="formOutline"
                onClick={onClose}
                className={SHEET_FOOTER_BUTTON}
              >
                Done
              </ActionButton>
            </div>,
          )
        ) : (
          <form
            noValidate
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            {frame((continues) => (
              <div
                data-slot="form-sheet-footer"
                data-continues={reading && continues ? '' : undefined}
                className={reading ? READING_FOOTER_CLASS : SHEET_FOOTER_CLASS}
              >
                {note !== undefined && (
                  <p
                    id={noteId}
                    className={cn(
                      'basis-full text-meta leading-5 text-pretty',
                      // A row of its own, its words on the form's one measure for prose.
                      reading ? 'pr-[max(0px,100%-27.5rem)]' : 'md:min-w-40 md:flex-1 md:pr-4',
                      noteTone === 'error' ? 'text-state-red' : 'text-ink-dim',
                    )}
                  >
                    {note}
                  </p>
                )}
                {/* From `md` the buttons keep together: where the note leaves too little room, they
                  take the row under it as one, rather than one of them dropping alone. */}
                <div data-slot="form-sheet-actions" className={actions}>
                  {commitLabel === undefined && (
                    <ActionButton
                      size="form"
                      variant="formOutline"
                      aria-describedby={note === undefined ? undefined : noteId}
                      onClick={onClose}
                      className={SHEET_FOOTER_BUTTON}
                    >
                      Done
                    </ActionButton>
                  )}
                  {desktop && commitLabel !== undefined && (
                    <ActionButton
                      size="form"
                      variant="formOutline"
                      disabled={busy}
                      onClick={onClose}
                      className={cn(fills && 'grow')}
                    >
                      {cancelLabel}
                    </ActionButton>
                  )}
                  {/* The two that commit wrap as a pair, so Cancel is the one that moves off their row. */}
                  <div className={cn(actions, fills && 'grow')}>
                    {secondaryCommit !== undefined && (
                      <ActionButton
                        ref={secondaryButton}
                        size="form"
                        variant="formOutline"
                        aria-busy={busy}
                        aria-disabled={commitHeld === true ? true : undefined}
                        aria-describedby={note === undefined ? undefined : noteId}
                        disabled={busy || disabled}
                        onClick={sendSecondary}
                        className={cn(SHEET_FOOTER_BUTTON, fills && 'grow')}
                      >
                        {secondaryCommit.label}
                      </ActionButton>
                    )}
                    {commitLabel !== undefined && (
                      <ActionButton
                        ref={commitButton}
                        type="submit"
                        size="form"
                        aria-busy={busy}
                        aria-disabled={commitHeld === true ? true : undefined}
                        aria-describedby={note === undefined ? undefined : noteId}
                        disabled={busy || disabled}
                        onClick={({ clientX: x, clientY: y, detail }) => {
                          // The sheet stays, so a double press's second would land on what comes next:
                          // on Done, which stands where this button did. A key's click has no detail.
                          if (stayOpenOnCommit && detail > 0) {
                            dropSecondPress({ x, y });
                          }
                        }}
                        className={cn(SHEET_FOOTER_BUTTON, fills && 'grow')}
                      >
                        {commitLabel}
                      </ActionButton>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </form>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/**
 * Asks the sheet's form to send itself, as Enter in a field does: the Seed's
 * Enter files. A form that cannot be sent ignores it.
 */
export function requestFormCommit(from: HTMLElement) {
  const form = from.closest('form');
  form?.requestSubmit();
}

export type FormFieldProps = {
  label: string;
  /** Disable a Select or Segmented Control while the form holds a commit. */
  choice?: boolean;
  /** Marks the field optional, beside its label. A required field has no marker. */
  optional?: boolean;
  /** A text button at the label line's end that acts on the field's value: Clear, or Use default. */
  action?: ReactNode;
  /** Help, only for a surprising input: a format, or behavior its label does not say. */
  help?: ReactNode;
  /**
   * What went wrong with this field's value, such as a write that failed
   * ("Not moved: …"): the field turns invalid and the error stands 8 below
   * the control, in the help's place.
   */
  error?: ReactNode;
  /** The control: FormTextInput, FormTextArea, a Select, or a Segmented Control. */
  children: ReactNode;
  className?: string;
};

/**
 * One field: its label (14/20 ink 500), its control 8 below, and its help 8
 * below that (13/20 ink-dim, at most 440 wide). Fields sit 24 apart.
 */
export function FormField({
  label,
  choice = false,
  optional = false,
  action,
  help,
  error,
  children,
  className,
}: FormFieldProps) {
  const busy = useFormSheetBusy();
  const failed = error !== undefined && error !== null;
  return (
    <Field
      {...BLOCK_PROPS}
      disabled={choice && busy}
      invalid={failed ? true : undefined}
      className={cn(BLOCK_PROPS.className, className)}
    >
      {/* The action is beside the label, not in it, so it never joins the control's name. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <FieldLabel className="flex items-baseline">
          {label}
          {optional && <FieldOptional />}
        </FieldLabel>
        {action}
      </div>
      {children}
      {failed ? (
        <FieldError match className="max-w-[440px] text-pretty">
          {error}
        </FieldError>
      ) : (
        help !== undefined && <FieldDescription>{help}</FieldDescription>
      )}
    </Field>
  );
}

/** A one-line text box at the control height. */
export function FormTextInput({ readOnly, ...props }: ComponentProps<typeof Input>) {
  const busy = useFormSheetBusy();
  return <Input {...props} readOnly={busy || readOnly} />;
}

/**
 * A text box three lines tall that scrolls past them. It draws no resize grip:
 * the grip, a browser's own mark in the control's corner, reads as stray on a
 * sheet whose width is fixed.
 */
export function FormTextArea({ className, readOnly, ...props }: ComponentProps<typeof Textarea>) {
  const busy = useFormSheetBusy();
  return (
    <Textarea {...props} readOnly={busy || readOnly} className={cn('resize-none', className)} />
  );
}

/**
 * A text box that grows with its text. With `lines`, it starts one line tall
 * and grows to them, then scrolls (the Composer's grow Textarea; a task's
 * Summary grows to three). Without, it starts three lines tall and grows with
 * no cap (the Description editor).
 */
export function FormGrowTextArea({
  lines,
  className,
  readOnly,
  ...props
}: ComponentProps<typeof Textarea> & { lines?: 3 }) {
  const busy = useFormSheetBusy();
  return (
    <Textarea
      {...props}
      grow
      readOnly={busy || readOnly}
      className={cn(lines === 3 ? 'max-h-22' : 'max-h-none min-h-22', className)}
    />
  );
}

/**
 * A tag field: Token Input at the form's size, its chips 32 with 44 remove
 * targets on a phone. Its value is the tag list; it holds while the sheet
 * commits.
 */
export function FormTokenInput({ disabled, ...props }: ComponentProps<typeof TokenInput>) {
  const busy = useFormSheetBusy();
  return <TokenInput {...props} size="field" disabled={busy || disabled} />;
}

export type FormProseEditorProps = ComponentProps<typeof Textarea> & {
  /** The rendered prose, shown on the second tab in the editor's place. */
  preview: ReactNode;
  /** Names the second tab, when what it shows is not a preview: a rule's "What changed". */
  previewLabel?: string;
};

/**
 * Long prose with Write and Preview as tabs joined to the editor's top edge: Write is a
 * text box that grows with its text, Preview
 * the caller's rendering of it, in the same place, under the name the caller
 * gives it. The editor stays mounted on
 * Preview, so the field's label keeps naming it and the draft keeps its caret.
 */
export function FormProseEditor({
  preview,
  previewLabel = 'Preview',
  className,
  ...props
}: FormProseEditorProps) {
  return (
    <Tabs defaultValue="write" className="group/prose flex flex-col">
      <TabsList joined aria-label={`Write or ${previewLabel.toLowerCase()}`}>
        <TabsTab value="write">Write</TabsTab>
        <TabsTab value="preview">{previewLabel}</TabsTab>
      </TabsList>
      {/* A block textarea: inline, it would sit on the panel's text baseline and add 5 below. */}
      <TabsPanel value="write" keepMounted className="pt-0">
        <FormGrowTextArea {...props} className={cn('block rounded-t-none', className)} />
      </TabsPanel>
      {/* Preview takes the invalid edge of the editor it stands in for, which stays mounted. */}
      <TabsPanel
        value="preview"
        className="min-h-22 rounded-b-md border border-line-bright bg-well-850 px-4 pt-3 pb-3 group-has-[[aria-invalid=true]]/prose:border-state-red"
      >
        {preview}
      </TabsPanel>
    </Tabs>
  );
}

/** A record picker that holds its selection while the sheet commits. */
export function FormRecordPicker({ disabled, ...props }: ComponentProps<typeof RecordPicker>) {
  const busy = useFormSheetBusy();
  return <RecordPicker {...props} disabled={busy || disabled} />;
}

/** A picker of several records that holds its chips and search while the sheet commits. */
export function FormMultiRecordPicker({
  disabled,
  ...props
}: ComponentProps<typeof MultiRecordPicker>) {
  const busy = useFormSheetBusy();
  return <MultiRecordPicker {...props} disabled={busy || disabled} />;
}

/**
 * A lone checkbox row ("Plan first"): 44 tall on a phone and 36 from `md` up,
 * its extra height pulled back so its text sits 24 below the control above.
 * With a `detail`, it is one row of a list of records (the rules an exception
 * departs from, MMR-1110): its label wraps, the detail is under it, and the box
 * stays on the first line.
 */
export function FormCheckRow({
  label,
  detail,
  checked,
  onCheckedChange,
  disabled,
}: {
  label: string;
  /** A line under the label that tells two apart, as a record's ID. */
  detail?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const busy = useFormSheetBusy();
  const listed = detail !== undefined;
  return (
    <div
      {...BLOCK_PROPS}
      className={cn(
        BLOCK_PROPS.className,
        'flex gap-3',
        listed
          ? 'items-start'
          : '-my-[0.6875rem] min-h-11 items-center md:-my-[0.4375rem] md:min-h-9',
      )}
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={busy || disabled}
        onCheckedChange={(next) => {
          onCheckedChange(next === true);
        }}
        className={cn('bg-well-950', listed && 'mt-[0.6875rem]')}
      />
      <label
        htmlFor={id}
        className={cn(
          'text-[0.9375rem] leading-[1.375rem] text-ink-bright',
          listed && 'min-w-0 flex-1 py-2 text-pretty wrap-anywhere',
        )}
      >
        {label}
        {listed && <span className="block text-meta leading-5 text-ink-dim"> {detail}</span>}
      </label>
    </div>
  );
}

export type FormGroupProps = {
  title: string;
  /** A paragraph under the heading, at the form's prose measure. */
  explanation?: ReactNode;
  /** The explanation's id, so a control in the group can be described by it. */
  explanationId?: string;
  /** Folds the group behind its heading, closed at first: rarely used settings (Advanced). */
  collapsible?: boolean;
  /**
   * A collapsible group's open state, when the form must open it itself (a
   * retry that writes what the group holds); left out, the heading alone folds it.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Marks the whole group optional, beside its heading, as a field's marker sits beside its label. */
  optional?: boolean;
  /** The heading's level, one under the heading that holds the group. */
  level?: 3 | 4;
  children?: ReactNode;
};

/**
 * A group of fields at the end of the body: 32 below the last field, a `line`
 * hairline, then 24 to its 16/600 heading. A destructive group is the last
 * one, in DOM order as on screen.
 */
export function FormGroup({
  title,
  explanation,
  explanationId,
  collapsible = false,
  open,
  onOpenChange,
  optional = false,
  level = 3,
  children,
}: FormGroupProps) {
  const Heading = `h${level}` as const;
  const ownId = useId();
  const proseId = explanationId ?? ownId;
  const heading = 'text-base leading-6 font-semibold text-ink-bright';
  const label = optional ? (
    <span className="flex items-baseline">
      {title}
      <FieldOptional />
    </span>
  ) : (
    title
  );
  const prose =
    explanation === undefined ? null : (
      <p id={proseId} className={cn(FORM_PROSE_CLASS, '-mt-2')}>
        {explanation}
      </p>
    );
  if (collapsible) {
    return (
      <Collapsible
        className="mt-2 border-t border-line pt-6"
        open={open}
        onOpenChange={(next) => onOpenChange?.(next)}
      >
        <div {...BLOCK_PROPS}>
          <CollapsibleTrigger
            chevron="end"
            className={cn(
              heading,
              '-my-2.5 min-h-11 w-auto py-0 hover:text-ink-bright md:-my-1.5 md:min-h-9',
            )}
          >
            {label}
          </CollapsibleTrigger>
        </div>
        <CollapsiblePanel>
          <div className="flex flex-col gap-6 pt-5">
            {prose}
            {children}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    );
  }
  return (
    <section
      aria-labelledby={`${proseId}-heading`}
      className="mt-2 flex flex-col gap-5 border-t border-line pt-6"
    >
      <Heading
        {...BLOCK_PROPS}
        id={`${proseId}-heading`}
        className={cn(BLOCK_PROPS.className, heading)}
      >
        {label}
      </Heading>
      {prose}
      {/* The heading sits 20 above its first field; one field and the next, 24 (DESIGN.md, A form). */}
      <div className="flex flex-col gap-6">{children}</div>
    </section>
  );
}
