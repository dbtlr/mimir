import { useState } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { ActionButton } from '../ui/action-button';
import type { ActionButtonProps } from '../ui/action-button';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../ui/dialog';
import { Field, FieldLabel, FieldOptional } from '../ui/field';
import { Textarea } from '../ui/textarea';
import { ignoreHeldEnter } from './feed/deliberate-open';
import { useFinalFocus } from './opener';
import type { FinalFocus } from './opener';
import { useOpening } from './opening';

/** One answer a Reason dialog offers. */
export type ReasonCommit = {
  label: string;
  /** Names the commit when its label can change while the dialog is open, so its button keeps focus. */
  key?: string;
  /**
   * Runs with the trimmed text. A promise holds the dialog open until it
   * settles. It must not reopen this dialog before it returns.
   */
  onCommit: (text: string) => void | Promise<void>;
  /** A destructive commit passes `destructiveOutline`; the default is the solid action. */
  variant?: ActionButtonProps['variant'];
};

export type ReasonProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  /** What the words are for, under the title. */
  description?: ReactNode;
  /** Content between the title and the description, such as the question being answered. */
  lead?: ReactNode;
  /**
   * The text box's visible label, which also names it. Defaults to "Reason". An
   * optional reason adds the form's optional marker beside it; the box has no
   * placeholder, since the label carries the field (DESIGN.md, Color roles).
   */
  label?: string;
  /** A required reason keeps every commit disabled until it holds non-blank text. */
  required?: boolean;
  /** One commit, or two where the dialog offers two answers. */
  commits: ReasonCommit[];
  /**
   * Further controls between the description and the text box, which the words then explain;
   * they decide `commitDisabled` and disable while busy. A Choice pattern only, never raw
   * inputs: the rules an exception departs from (MMR-1110).
   */
  children?: ReactNode;
  /** Opens on the first of those controls, which the operator answers before the words, in place of the text box. */
  controlsFirst?: boolean;
  /** Disables every commit for a reason beyond the text, such as offline or a missing choice. */
  commitDisabled?: boolean;
  /**
   * Holds every commit while the console is offline: `aria-disabled`, still
   * focusable and doing nothing, so focus on a commit survives the drop and
   * nothing queues for reconnect.
   */
  commitHeld?: boolean;
  /**
   * Close after a commit returns or resolves (the default). A caller that
   * closes itself once the result renders passes `false` and `pending`.
   */
  closeOnCommit?: boolean;
  /** A call the caller runs is in flight: commits disable and the dialog holds. */
  pending?: boolean;
  /** Room for a thumb, as Destructive confirm's: 20 of padding, and buttons 44 tall on a phone and 36 from 768. */
  roomy?: boolean;
  /** Where focus goes on close, for an opener that is not a trigger the dialog knows. */
  finalFocus?: FinalFocus;
  /** Hears each edit of the text, for a caller that keeps the words when it must hold the commit. */
  onType?: (text: string) => void;
};

/**
 * Reason: use it for an action that takes words before it
 * runs, and is its own confirm: parking, blocking, abandoning, returning,
 * rejecting, answering. The text is optional, or required to enable the
 * commit. A dialog offers one commit, or two where it has two answers. A
 * commit that ends something wears the destructive variant. The dialog opens
 * on the text box and holds while a commit is pending; a failed commit keeps
 * the dialog and the text, and focus returns to the commit, which a key still
 * held from the press before never presses again.
 */
export function Reason({
  open,
  onClose,
  title,
  description,
  lead,
  label = 'Reason',
  required = false,
  commits,
  children,
  controlsFirst = false,
  commitDisabled = false,
  commitHeld = false,
  closeOnCommit = true,
  pending = false,
  roomy = false,
  finalFocus,
  onType,
}: ReasonProps) {
  const returnTo = useFinalFocus(open, finalFocus);
  const { busy, commit, key } = useOpening(open, pending, commitDisabled);
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (next) {
          return;
        }
        if (busy) {
          details.cancel();
        } else {
          onClose();
        }
      }}
    >
      <DialogBackdrop />
      <DialogContent finalFocus={returnTo} className={roomy ? 'p-5' : undefined}>
        <ReasonBody
          // Each opening remounts the body, so it starts with an empty box even when the dialog
          // reopens during its exit transition, before the body unmounted.
          key={key}
          title={title}
          description={description}
          lead={lead}
          label={label}
          required={required}
          commits={commits}
          controlsFirst={controlsFirst}
          commitDisabled={commitDisabled}
          commitHeld={commitHeld}
          closeOnCommit={closeOnCommit}
          busy={busy}
          commit={commit}
          roomy={roomy}
          onClose={onClose}
          onType={onType}
        >
          {children}
        </ReasonBody>
      </DialogContent>
    </Dialog>
  );
}

/** The dialog's content, remounted with each opening so it starts with an empty box. */
function ReasonBody({
  title,
  description,
  lead,
  label,
  required,
  commits,
  children,
  controlsFirst,
  commitDisabled,
  commitHeld,
  closeOnCommit,
  busy,
  commit,
  roomy,
  onClose,
  onType,
}: Pick<ReasonProps, 'title' | 'description' | 'lead' | 'label' | 'children' | 'onType'> & {
  required: boolean;
  commits: ReasonCommit[];
  controlsFirst: boolean;
  commitDisabled: boolean;
  commitHeld: boolean;
  closeOnCommit: boolean;
  busy: boolean;
  commit: ReturnType<typeof useOpening>['commit'];
  roomy: boolean;
  onClose: () => void;
}) {
  const size = roomy ? 'header' : 'sm';
  const [text, setText] = useState('');
  const trimmed = text.trim();
  return (
    <>
      <DialogTitle>{title}</DialogTitle>
      {lead}
      {description !== undefined && <DialogDescription>{description}</DialogDescription>}
      {children !== undefined && (
        <fieldset disabled={busy} className="min-w-0">
          {children}
        </fieldset>
      )}
      <Field>
        {/* Visible while you type, as a placeholder was not (MMR-1023). */}
        <FieldLabel className="flex items-baseline">
          {label}
          {!required && <FieldOptional />}
        </FieldLabel>
        <Textarea
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- a Reason dialog opens on its text box
          autoFocus={!controlsFirst}
          // UI SDK opens on the first control unless one is marked, so controls above the box would take it.
          data-autofocus={children !== undefined && !controlsFirst ? '' : undefined}
          value={text}
          readOnly={busy}
          onChange={(event) => {
            setText(event.target.value);
            onType?.(event.target.value);
          }}
        />
      </Field>
      <DialogFooter className={cn('flex-wrap', roomy && 'gap-3')}>
        <DialogClose disabled={busy} render={<ActionButton size={size} variant="outline" />}>
          Cancel
        </DialogClose>
        {commits.map((entry) => (
          <ActionButton
            key={entry.key ?? entry.label}
            size={size}
            variant={entry.variant}
            // A label that is a sentence wraps where large text leaves one line too short.
            className={roomy ? 'max-w-full py-2 whitespace-normal' : undefined}
            aria-busy={busy}
            aria-disabled={commitHeld ? true : undefined}
            disabled={busy || commitDisabled || (required && trimmed === '')}
            onKeyDown={ignoreHeldEnter}
            onClick={(event) => {
              if (commitHeld) {
                return;
              }
              void commit(
                event.currentTarget,
                () => entry.onCommit(trimmed),
                () => {
                  if (closeOnCommit) {
                    onClose();
                  }
                },
              );
            }}
          >
            {entry.label}
          </ActionButton>
        ))}
      </DialogFooter>
    </>
  );
}
