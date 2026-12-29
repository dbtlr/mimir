import { useState } from 'react';

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '../ui/combobox';
import { FormTextInput, useFormSheetBusy } from './form-sheet';

/** A value the field can fill in, and what tells it apart (the providers that offer a model). */
export type Suggestion = { value: string; detail?: string };

const MONO = 'font-mono [font-size-adjust:var(--mono-adjust)]';

/**
 * An exact identifier typed as it is, with the ones known here as suggestions
 * (a model ID). Unlike a Record picker, the text is the value: nothing typed is
 * refused or replaced for being absent from the list, and with no `suggestions`
 * it is a plain text box. Typing narrows the list and the chevron shows all of
 * it. Goes inside a `FormField`, which names it.
 */
export function FormSuggestInput({
  value,
  onValueChange,
  suggestions,
  showLabel,
  emptyText,
}: {
  value: string;
  onValueChange: (value: string) => void;
  suggestions: readonly Suggestion[] | undefined;
  /** Names the chevron: "Show models T3 lists". */
  showLabel: string;
  /** The line shown when nothing matches what is typed. */
  emptyText: string;
}) {
  const busy = useFormSheetBusy();
  const [narrowed, setNarrowed] = useState(false);
  const listed = suggestions !== undefined && suggestions.length > 0;
  const [focused, setFocused] = useState(false);
  const [lists, setLists] = useState(listed);
  // The two controls are different elements, so a list that arrives, or goes, while the
  // operator types waits for them to leave the field rather than take its focus.
  if (!focused && lists !== listed) {
    setLists(listed);
  }
  const holding = {
    onBlur: () => {
      setFocused(false);
    },
    onFocus: () => {
      setFocused(true);
    },
  };
  if (!lists) {
    return (
      <FormTextInput
        {...holding}
        value={value}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={MONO}
        onChange={(event) => {
          onValueChange(event.target.value);
        }}
      />
    );
  }
  const typed = value.trim().toLowerCase();
  const all = suggestions ?? [];
  const shown = narrowed ? all.filter((each) => each.value.toLowerCase().includes(typed)) : all;
  return (
    <Combobox
      allowCustomValue
      filter={false}
      readOnly={busy}
      value={value === '' ? null : value}
      query={value}
      itemToLabel={(id) => id}
      onQueryChange={(next, { reason }) => {
        // Any other reason is the list putting its own label back, which would drop typed text.
        if (reason === 'input-change') {
          setNarrowed(true);
          onValueChange(next);
        }
      }}
      onOpenChange={(open, { reason }) => {
        if (!open || reason !== 'input-change') {
          setNarrowed(false);
        }
      }}
      onValueChange={(next) => {
        onValueChange(typeof next === 'string' ? next : '');
      }}
    >
      <div className="relative">
        <ComboboxInput
          {...holding}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          className={`${MONO} pr-11 max-md:pr-13`}
        />
        <ComboboxTrigger aria-label={showLabel} className="max-md:right-0 max-md:size-11" />
      </div>
      <ComboboxContent className="max-h-[min(15.9375rem,var(--available-height))] gap-1 border-ink-faint bg-well-800 p-1 light:shadow-menu">
        <ComboboxEmpty>{shown.length === 0 ? emptyText : null}</ComboboxEmpty>
        <ComboboxList>
          {shown.map(({ detail, value: id }) => (
            <ComboboxItem
              key={id}
              value={id}
              label={id}
              className="min-h-9 gap-x-3 gap-y-0 text-[0.9375rem] leading-[1.375rem] max-md:min-h-11"
            >
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
                <span className={`${MONO} min-w-0 wrap-anywhere`}>{id}</span>
                {detail !== undefined && (
                  <span className="text-meta leading-5 text-ink-dim">{detail}</span>
                )}
              </span>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
