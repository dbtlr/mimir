import type { GuidanceDraftInput } from '@mimir/contract';
import { useQueryClient } from '@tanstack/react-query';
import type { FetchQueryOptions, QueryClient, QueryKey } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { refusedByHost } from '../api/errors';
import {
  GUIDANCE_OFFLINE,
  useEditChange,
  useOpenChange,
  useSaveDraft,
} from '../api/guidance-mutations';
import { guidanceChangeQuery } from '../api/guidance-queries';
import type { EngineChange } from '../api/guidance-queries';
import { changeLink } from '../lib/record-url';
import { NEW_CHANGE, reasonEdited } from './guidance-edit-model';
import type { TypedReason } from './guidance-edit-model';
import { toast } from './patterns/notice';

/*
 * Saving a rule's draft into a change, as every guidance sheet does it: a new
 * change opened with the draft in one write, or an open change given the draft
 * and then, when it was edited, its reason.
 */

/** The change's reason is newer than the one the operator edited. */
export class ReasonMovedError extends Error {
  override name = 'ReasonMovedError';
  readonly latest: string;
  constructor(latest: string) {
    super('the reason moved on');
    this.latest = latest;
  }
}

/** A save that stopped, and why its footer says so; nothing, when the sheet or a Notice already does. */
export class SaveStoppedError extends Error {
  override name = 'SaveStoppedError';
  readonly note: string | undefined;
  constructor(note?: string) {
    super(note ?? 'the save stopped');
    this.note = note;
  }
}

/**
 * What the footer says of a save that failed: nothing for a refusal, which its
 * Notice explains, and `unsure` for an answer that never came, since the write
 * may have landed.
 */
export function failureNote(error: unknown, unsure: string): string | undefined {
  if (error instanceof SaveStoppedError) {
    return error.note;
  }
  const refused =
    refusedByHost(error) || (error instanceof Error && error.message === GUIDANCE_OFFLINE);
  return refused ? undefined : unsure;
}

/** Reads a record from the host now, whatever the cache holds. It fails offline rather than wait. */
export const readNow = <Data, Key extends QueryKey>(
  qc: QueryClient,
  query: FetchQueryOptions<Data, Error, Data, Key>,
): Promise<Data> => qc.fetchQuery({ ...query, networkMode: 'always', retry: false, staleTime: 0 });

export type ChangeSave = {
  /** `NEW_CHANGE`, or the open change's id. */
  choice: string;
  /** Undefined when the draft held already reads as typed. */
  draft: GuidanceDraftInput | undefined;
  /** What a new change is called. */
  title: string;
  reason: TypedReason | undefined;
};

/**
 * The save. It answers with the change as it stands, or undefined when nothing
 * had to be written. A `conflict` rejects without a toast, for the sheet to say
 * what moved; every other refusal toasts its cause and rejects. `onDraft` hears
 * of a draft that landed before the reason is sent, which can still fail.
 */
export function useSaveIntoChange(project: string) {
  const qc = useQueryClient();
  const quiet = { onConflict: () => undefined };
  const open = useOpenChange(quiet);
  const saveDraft = useSaveDraft(quiet);
  const editChange = useEditChange(quiet);
  return async (
    { choice, draft, reason, title }: ChangeSave,
    onDraft: (change: EngineChange) => void = () => undefined,
  ): Promise<EngineChange | undefined> => {
    if (choice === NEW_CHANGE) {
      return draft === undefined
        ? undefined
        : open.mutateAsync({ drafts: [draft], project, reason: reason?.text.trim() ?? '', title });
    }
    const saved =
      draft === undefined ? undefined : await saveDraft.mutateAsync({ draft, id: choice });
    if (saved !== undefined) {
      onDraft(saved);
    }
    if (!reasonEdited(reason)) {
      return saved;
    }
    const change = saved ?? (await readNow(qc, guidanceChangeQuery(choice)));
    if (change.reason.trim() === reason.text.trim()) {
      return change;
    }
    // The contract gives a reason no guard of its own, so an edit made meanwhile is caught here.
    if (change.reason.trim() !== reason.from.trim()) {
      throw new ReasonMovedError(change.reason);
    }
    return editChange.mutateAsync({ id: choice, reason: reason.text.trim() });
  };
}

/** Says which change a rule joined, with the way to it: its check is the next step. */
export function useSaySaved(): (change: EngineChange) => void {
  const navigate = useNavigate();
  return ({ id, title }) => {
    toast.success(`Draft saved in “${title}”.`, {
      action: { label: 'Open the change', onClick: () => void navigate(changeLink(id)) },
    });
  };
}
