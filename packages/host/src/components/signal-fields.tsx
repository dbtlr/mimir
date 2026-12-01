import { PRIORITY_VALUES, SIZE_VALUES } from '@mimir/contract';
import type { Priority, Size } from '@mimir/contract';
import type { ReactNode } from 'react';

import { capitalized } from '../lib/sentence-case';
import { FormField } from './patterns/form-sheet';
import { SegmentedControl } from './ui/segmented-control';
import type { SegmentedOption } from './ui/segmented-control';

/*
 * A task's Size and Priority (ADR 0019, MMR-731), shared by the task edit
 * sheet and the authoring sheet (MMR-795) so a value reads the same when a
 * task is created and when it is edited. This module imports no page, so
 * either sheet can use it without closing an import cycle.
 */

const NONE = 'none';

const SIZE_OPTIONS: readonly SegmentedOption<Size | typeof NONE>[] = [
  { label: 'None', value: NONE },
  ...SIZE_VALUES.map((size) => ({ label: capitalized(size), value: size })),
];

const PRIORITY_OPTIONS: readonly SegmentedOption<Priority | typeof NONE>[] = [
  { label: 'None', value: NONE },
  ...PRIORITY_VALUES.map((priority) => ({ label: priority, mono: true, value: priority })),
];

type SignalFieldProps<T> = {
  /** `null` is None, the first segment. */
  value: T | null;
  onChange: (value: T | null) => void;
  error?: ReactNode;
};

/*
 * A task signal as a field Segmented Control (ADR 0019, MMR-731): None, then
 * the values. `fit` sizes each segment to its label on a phone, so "Medium"
 * and "None" never clip at 320.
 */
function SignalField<T extends string>({
  label,
  options,
  value,
  onChange,
  error,
}: SignalFieldProps<T> & { label: string; options: readonly SegmentedOption<T | typeof NONE>[] }) {
  return (
    <FormField label={label} choice error={error}>
      <SegmentedControl
        size="field"
        fit
        ariaLabel={label}
        options={options}
        value={value ?? NONE}
        onChange={(next) => {
          onChange(next === NONE ? null : next);
        }}
      />
    </FormField>
  );
}

/** Size: None, Small, Medium, Large. */
export function SizeField(props: SignalFieldProps<Size>) {
  return <SignalField label="Size" options={SIZE_OPTIONS} {...props} />;
}

/** Priority: None, then `p0` to `p3` in mono. */
export function PriorityField(props: SignalFieldProps<Priority>) {
  return <SignalField label="Priority" options={PRIORITY_OPTIONS} {...props} />;
}
