import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  FormField,
  FormGrowTextArea,
  FormProseEditor,
  FormTextInput,
  FormTokenInput,
  requestFormCommit,
} from './patterns/form-sheet';
import { TaskDescription } from './task-page';

/*
 * The fields every edit sheet shares (ADR 0019, MMR-731, MMR-793, MMR-794):
 * Title, Summary, Description, and Tags, each drawn and behaving the same on
 * the task, container, and project sheets. A task's Size and Priority live in
 * signal-fields.tsx, which the authoring sheet shares (MMR-795).
 */

type TextFieldProps = {
  value: string;
  onChange: (value: string) => void;
  error?: ReactNode;
};

/** Title: required, and the field the sheet focuses on open. */
export function TitleField({ value, onChange, error }: TextFieldProps) {
  return (
    <FormField label="Title" error={error}>
      <FormTextInput
        required
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </FormField>
  );
}

/** Summary: optional, one line growing to three; Enter saves. */
export function SummaryField({ value, onChange, error }: TextFieldProps) {
  return (
    <FormField label="Summary" optional error={error}>
      <FormGrowTextArea
        lines={3}
        value={value}
        onChange={(event) => {
          // A summary is one line: a pasted run of line breaks becomes one space, as the
          // Engine stores it. The pattern holds no `\s*` around the break, so a long run of
          // spaces cannot backtrack.
          onChange(event.target.value.replaceAll(/[\r\n]+/g, ' '));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            requestFormCommit(event.currentTarget);
          }
        }}
      />
    </FormField>
  );
}

/**
 * Description: optional prose with Write and Preview. Every sheet previews it
 * as the task page shows a description (TaskDescription); a container's
 * Details tab sets the same Markdown at its own, smaller size.
 */
export function DescriptionField({ value, onChange, error }: TextFieldProps) {
  return (
    <FormField label="Description" optional error={error}>
      <FormProseEditor
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        preview={<TaskDescription text={value} />}
      />
    </FormField>
  );
}

/** Tags: optional chips. The box holds its own chips, starting from the tags the sheet opened on. */
export function TagsField({
  value,
  onChange,
  error,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  error?: ReactNode;
}) {
  const [opening] = useState(value);
  return (
    <FormField label="Tags" optional help="Press Enter or type a comma to add a tag." error={error}>
      <FormTokenInput defaultValue={opening} onValueChange={onChange} />
    </FormField>
  );
}
