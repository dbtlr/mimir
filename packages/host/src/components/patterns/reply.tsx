import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { ActionButton } from '../ui/action-button';
import type { ActionButtonProps } from '../ui/action-button';
import { Field, FieldDescription, FieldLabel, FieldOptional } from '../ui/field';
import { Textarea } from '../ui/textarea';

/*
 * Reply (DESIGN.md, Reply): use it to answer a record that waits on the
 * operator, beside the words it waits with. The field and its button are two
 * parts, since a surface pins the button in its footer and may move the field.
 */

/**
 * The reply: its label, a box that grows from one line to four, and what
 * sending does. `kept` holds words that can no longer be sent, so nothing asks
 * for them.
 */
export function ReplyField({
  help,
  value,
  onChange,
  readOnly = false,
  kept = false,
}: {
  help: ReactNode;
  value: string;
  onChange: (text: string) => void;
  /** While it is sent: the words stay selectable. */
  readOnly?: boolean;
  kept?: boolean;
}) {
  return (
    <Field>
      <FieldLabel className="flex items-baseline">
        Your reply
        {!kept && <FieldOptional />}
      </FieldLabel>
      <Textarea
        grow
        value={value}
        readOnly={readOnly || kept}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <FieldDescription>{help}</FieldDescription>
    </Field>
  );
}

/**
 * The reply's button. Its label follows the box, and it keeps the room of
 * `widest`, wrapped or not, so typing moves no button beside it.
 */
export function ReplyButton({
  label,
  widest,
  held,
  className,
  ...props
}: Omit<ActionButtonProps, 'children' | 'disabled'> & {
  label: string;
  /** The longest label it can take. */
  widest: string;
  /** It cannot send now: it stays focusable and does nothing. */
  held: boolean;
}) {
  return (
    <ActionButton
      {...props}
      aria-disabled={held ? true : undefined}
      className={cn('min-w-0 text-center whitespace-normal', className)}
    >
      {/* The widest label shares the shown one's cell, unseen and unread. */}
      <span
        data-widest={widest}
        className="grid items-center after:invisible after:col-start-1 after:row-start-1 after:content-[attr(data-widest)]"
      >
        <span className="col-start-1 row-start-1">{label}</span>
      </span>
    </ActionButton>
  );
}
