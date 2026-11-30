import type { SeedKind } from '@mimir/contract';
import { useState } from 'react';

import type { EngineSeedDetail } from '../api/browse-queries';
import { useUpdateSeed } from '../api/seed-mutations';
import type { UpdateSeedInput } from '../api/seed-mutations';
import { proseEdit } from '../lib/prose';
import { FormField, FormProseEditor, FormSheet, FormTextInput } from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import { SEED_KIND_OPTIONS } from './seed-capture';
import { TaskDescription } from './task-page';
import { SegmentedControl } from './ui/segmented-control';

/** What the edit sheet reads of a seed. */
type EditedSeed = Pick<EngineSeedDetail, 'description' | 'id' | 'kind' | 'title'>;

/**
 * Only the fields an edit changed. A seed filed before the title cap keeps
 * its long title through an edit of its kind or body, because an unchanged
 * title is never sent back for the server to re-check.
 */
function changedFields(
  seed: EditedSeed,
  next: { title: string; kind: SeedKind; description: string },
): UpdateSeedInput {
  const fields: UpdateSeedInput = {};
  if (next.title !== seed.title.trim()) {
    fields.title = next.title;
  }
  if (next.kind !== seed.kind) {
    fields.kind = next.kind;
  }
  // The draft is trimmed, so the saved body is too: a stored trailing newline is no edit.
  if (next.description !== (seed.description ?? '').trim()) {
    const description = proseEdit(next.description, seed.description);
    if (description !== undefined) {
      fields.description = description;
    }
  }
  return fields;
}

export type SeedEditSheetProps = {
  seed: EditedSeed;
  open: boolean;
  onClose: () => void;
  /** Where focus lands when the sheet closes: More, which opened it. */
  finalFocus: FinalFocus;
  /** The page's host read failed: Save holds on the draft until it recovers. */
  offline?: boolean;
};

/**
 * A live seed's title, kind, and description, edited in a Form sheet opened
 * from More › Edit (MMR-814). Each opening starts on the saved values; Save
 * sends only what changed since it opened, and an edit that changed nothing closes without a
 * write. A refused write toasts its cause and keeps the sheet on the draft,
 * and Save holds on the draft while the page reads offline.
 */
export function SeedEditSheet(props: SeedEditSheetProps) {
  const opening = useOpeningKey(props.open);
  return <SeedEditForm key={`${props.seed.id}:${String(opening)}`} {...props} />;
}

function SeedEditForm({ seed, open, onClose, finalFocus, offline }: SeedEditSheetProps) {
  // The values the sheet opened on. The page refetches the seed while the
  // sheet is open, so Save compares against these, never the live seed: a
  // rename by another writer is not the operator's change to send back.
  const [baseline] = useState(seed);
  const [title, setTitle] = useState(seed.title);
  const [kind, setKind] = useState<SeedKind>(seed.kind);
  const [description, setDescription] = useState(seed.description ?? '');
  const update = useUpdateSeed(seed.id);

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="Edit seed"
      context={
        <>
          <span className="font-mono">{seed.id}</span> {seed.title}
        </>
      }
      commitLabel="Save"
      commitDisabled={offline === true || title.trim() === ''}
      onCommit={async () => {
        const fields = changedFields(baseline, {
          description: description.trim(),
          kind,
          title: title.trim(),
        });
        if (Object.keys(fields).length > 0) {
          await update.mutateAsync(fields);
        }
      }}
      finalFocus={finalFocus}
    >
      <FormField label="Title">
        <FormTextInput
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </FormField>
      <FormField label="Kind" choice>
        <SegmentedControl<SeedKind>
          size="field"
          ariaLabel="Kind"
          options={SEED_KIND_OPTIONS}
          value={kind}
          onChange={setKind}
        />
      </FormField>
      <FormField label="Description" optional>
        <FormProseEditor
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
          preview={<TaskDescription text={description} />}
        />
      </FormField>
    </FormSheet>
  );
}
