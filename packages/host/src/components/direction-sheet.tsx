import { useRef, useState } from 'react';

import { useUpdateDirection } from '../api/node-mutations';
import type { DirectionTarget } from '../api/node-mutations';
import { proseEdit } from '../lib/prose';
import { MarkdownBody } from './markdown-body';
import { FormField, FormProseEditor, FormSheet } from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';

/** The subject's on-screen handle — the project key or the node id. */
function subjectId(subject: DirectionTarget): string {
  return subject.kind === 'project' ? subject.key : subject.id;
}

/** A direction as the Details tab shows it, and as the sheet's Preview shows the draft. */
export function DirectionProse({ text }: { text: string }) {
  const direction = text.trim();
  return direction === '' ? (
    <p className="text-body text-ink">No direction set.</p>
  ) : (
    <MarkdownBody className="max-w-[70ch]">{direction}</MarkdownBody>
  );
}

export type DirectionSheetProps = {
  subject: DirectionTarget;
  /** The record's title, named beside its handle in the sheet's context line. */
  title: string;
  next: string | undefined;
  open: boolean;
  onClose: () => void;
  /** Where focus lands when the sheet closes; the opener may be gone by then. */
  finalFocus: FinalFocus;
};

/**
 * The whole-text rewrite of a project's, initiative's, or phase's direction,
 * opened from its More (MMR-726) as a Form sheet (MMR-818). Each opening
 * starts on the saved text. Save is a whole-text replace with no version
 * token, so the last writer wins; an untouched Save writes nothing. A refused write toasts
 * its cause and keeps the sheet open on the draft.
 */
export function DirectionSheet(props: DirectionSheetProps) {
  const opening = useOpeningKey(props.open);
  return <DirectionForm key={`${subjectId(props.subject)}:${String(opening)}`} {...props} />;
}

function DirectionForm({ subject, title, next, open, onClose, finalFocus }: DirectionSheetProps) {
  // The text this opening started from: Save compares against it, not the live `next`,
  // which the page's poll refreshes, so an untouched Save never replays a stale text.
  const [opening] = useState(next);
  const [draft, setDraft] = useState(opening ?? '');
  const update = useUpdateDirection(subject);
  // The Write and Preview tabs come before the text in the body; the sheet opens on the text.
  const editor = useRef<HTMLTextAreaElement>(null);

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="Edit direction"
      context={
        <>
          <span className="font-mono">{subjectId(subject)}</span> {title}
        </>
      }
      commitLabel="Save"
      // mutateAsync settles after the hook's awaited invalidation, so the page shows the
      // refetched prose rather than flashing the replaced text; a rejection keeps the sheet.
      onCommit={async () => {
        if (draft === (opening ?? '')) {
          return;
        }
        await update.mutateAsync(proseEdit(draft, opening));
      }}
      note="Replaces the whole text. Agents rewrite this at session end."
      initialFocus={editor}
      finalFocus={finalFocus}
    >
      <FormField label="Direction">
        <FormProseEditor
          ref={editor}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          preview={<DirectionProse text={draft} />}
        />
      </FormField>
    </FormSheet>
  );
}
