import { useState } from 'react';

import { useInvalidateOnWrite } from '../api/mutations';
import { useMoveNode, useTag, useUntag, useUpdateNode } from '../api/node-mutations';
import type { UpdateNodeInput } from '../api/node-mutations';
import type { ContentWrite, EditModel, MoveWrite, TagWrite } from './record-edit';

/** What a Save that partly failed left: each failed field's error, the footer note, and whether any of it saved. */
type Outcome<Field extends string> = {
  errors: Partial<Record<Field, string>>;
  note: string;
  savedAny: boolean;
};

/**
 * An edit sheet's Save (ADR 0019, MMR-731), shared by the task, container, and
 * project sheets: the draft and its snapshot, and a Save that sends only what
 * changed, one write after another, and closes on the refetched record. A Save
 * that partly fails keeps the sheet open: each failed field shows its error,
 * the footer says what saved, Cancel reads Close once anything has, and what
 * saved joins the snapshot so the next Save sends only what failed. Spread
 * `sheet` onto the Form sheet.
 */
export function useRecordEdit<Draft extends object, Write, Field extends string>({
  model,
  initial,
  send,
}: {
  model: EditModel<Draft, Write, Field>;
  /** The record's saved values, read once when the sheet opens. */
  initial: () => Draft;
  /** Sends one write; its hook runs `silent`, since the sheet reports each failure itself. */
  send: (write: Write) => Promise<unknown>;
}) {
  const [baseline, setBaseline] = useState(initial);
  const [draft, setDraft] = useState(baseline);
  const [outcome, setOutcome] = useState<Outcome<Field> | null>(null);
  const invalidate = useInvalidateOnWrite();

  const change = (next: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...next }));
    // A changed value is not the one that failed, so its error goes.
    setOutcome((current) => {
      if (current === null) {
        return current;
      }
      const errors = { ...current.errors };
      for (const [key, field] of Object.entries<Field>(model.errorField)) {
        if (key in next) {
          delete errors[field];
        }
      }
      return { ...current, errors };
    });
  };

  async function save() {
    const saved: Write[] = [];
    const failed: { write: Write; reason: unknown }[] = [];
    // One write at a time, so no two race at the record; each runs whether or not the last saved.
    for (const write of model.writes(baseline, draft)) {
      try {
        await send(write);
        saved.push(write);
      } catch (reason: unknown) {
        failed.push({ reason, write });
      }
    }
    // The sheet closes on the refetched record, so a reopen never starts from the stale one.
    if (saved.length > 0) {
      await invalidate();
    }
    if (failed.length === 0) {
      return;
    }
    setBaseline(model.settle(baseline, draft, saved));
    const reset = model.afterSave?.(saved) ?? {};
    if (Object.keys(reset).length > 0) {
      change(reset);
    }
    const errors: Partial<Record<Field, string>> = {};
    for (const { write, reason } of failed) {
      const { field, message } = model.writeError(write, reason);
      errors[field] ??= message;
    }
    setOutcome({
      errors,
      note: model.saveReport(
        saved,
        failed.map((f) => f.write),
      ),
      savedAny: (outcome?.savedAny ?? false) || saved.length > 0,
    });
    throw new Error('Part of the edit did not save.');
  }

  return {
    change,
    draft,
    /** The error a failed write left on `field`. */
    error: (field: Field) => outcome?.errors[field],
    sheet: {
      cancelLabel: outcome?.savedAny === true ? 'Close' : 'Cancel',
      note: outcome?.note,
      noteTone: 'error' as const,
      onCommit: save,
    },
  };
}

/** A write every node's sheet sends the same way: its content update, a tag change, or a move. */
export type NodeWrite = ContentWrite<string, UpdateNodeInput> | TagWrite | MoveWrite;

/**
 * Sends the node `id`'s content, tag, untag, and move writes for an edit
 * sheet. Each runs `silent`: the sheet reports each failure on its field and
 * in its footer, so its writes raise no toast. A project's tags go through it
 * too, since a project key is a tag target as a node id is.
 */
export function useNodeWrites(id: string): (write: NodeWrite) => Promise<unknown> {
  const quiet = { silent: true };
  const update = useUpdateNode(id, quiet);
  const tag = useTag(id, quiet);
  const untag = useUntag(id, quiet);
  const move = useMoveNode(id, quiet);
  return (write) => {
    switch (write.kind) {
      case 'content': {
        return update.mutateAsync(write.fields);
      }
      case 'tag': {
        return tag.mutateAsync(write.name);
      }
      case 'untag': {
        return untag.mutateAsync(write.name);
      }
      case 'move': {
        return move.mutateAsync(write.to);
      }
      default: {
        const exhaustive: never = write;
        return exhaustive;
      }
    }
  };
}
