import type { GuidanceDraftInput } from '@mimir/contract';
import { useQueryClient } from '@tanstack/react-query';
import type { FetchQueryOptions, QueryClient, QueryKey } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { isConflict, refusedByHost } from '../api/errors';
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

export const UNSURE = 'The host didn’t answer, so this may have saved. Save again to make sure.';
export const MOVED_UNREAD =
  'Something changed while you were writing, and the newer text didn’t load. Save again to see it.';

/**
 * What the footer says of a save that failed: nothing for a refusal, which its
 * Notice explains, and `unsure` for an answer that never came, since the write
 * may have landed.
 */
export function failureNote(error: unknown, unsure = UNSURE): string | undefined {
  if (error instanceof SaveStoppedError) {
    return error.note;
  }
  const refused =
    refusedByHost(error) || (error instanceof Error && error.message === GUIDANCE_OFFLINE);
  return refused ? undefined : unsure;
}

const NOT_SENT = 'The host didn’t answer, so nothing was saved. Save again to retry.';

/**
 * Reads a record from the host now, whatever the cache holds, before a write
 * that depends on it. A read that fails stops the save, and `note` says so.
 */
export async function readFirst<Data, Key extends QueryKey>(
  qc: QueryClient,
  query: FetchQueryOptions<Data, Error, Data, Key>,
  note = NOT_SENT,
): Promise<Data> {
  try {
    return await qc.fetchQuery({ ...query, networkMode: 'always', retry: false, staleTime: 0 });
  } catch {
    throw new SaveStoppedError(note);
  }
}

export type ChangeSave = {
  /** `NEW_CHANGE`, or the open change's id. */
  choice: string;
  /** Undefined when the draft held already reads as typed. */
  draft: GuidanceDraftInput | undefined;
  /** What a new change is called. */
  title: string;
  reason: TypedReason;
};

const DRAFT_LEFT = 'The reason saved, but the draft didn’t. Save again to send it.';

/**
 * The save. It answers with the change as it stands, or undefined when nothing
 * had to be written. The reason goes first: sent again it is no edit, so a save
 * pressed twice never drafts a rule twice. A `conflict` rejects without a
 * toast, for the sheet to say what moved; every other refusal toasts its cause
 * and rejects.
 */
export function useSaveIntoChange(project: string) {
  const qc = useQueryClient();
  const quiet = { onConflict: () => undefined };
  const open = useOpenChange(quiet);
  const saveDraft = useSaveDraft(quiet);
  const editChange = useEditChange(quiet);

  /** Saves an edited reason; whether it had to be written. */
  const saveReason = async (id: string, reason: TypedReason): Promise<boolean> => {
    if (!reasonEdited(reason)) {
      return false;
    }
    const typed = reason.text.trim();
    /** The revision to save over, or undefined when the change already gives the typed reason. */
    const unsaved = async (note?: string): Promise<number | undefined> => {
      const { reason: latest, revision } = await readFirst(qc, guidanceChangeQuery(id), note);
      if (latest.trim() === typed) {
        return undefined;
      }
      if (latest.trim() !== reason.from.trim()) {
        throw new ReasonMovedError(latest);
      }
      return revision;
    };
    const revision = await unsaved();
    if (revision === undefined) {
      return false;
    }
    try {
      await editChange.mutateAsync({ id, reason: typed, revision });
    } catch (error) {
      // An edit landed after that read. A reason that did not move leaves the refusal to the sheet.
      if (isConflict(error) && (await unsaved(MOVED_UNREAD)) === undefined) {
        return false;
      }
      throw error;
    }
    return true;
  };

  return async ({
    choice,
    draft,
    reason,
    title,
  }: ChangeSave): Promise<EngineChange | undefined> => {
    if (choice === NEW_CHANGE) {
      return draft === undefined
        ? undefined
        : open.mutateAsync({ drafts: [draft], project, reason: reason.text.trim(), title });
    }
    const reasonSaved = await saveReason(choice, reason);
    if (draft === undefined) {
      return undefined;
    }
    try {
      return await saveDraft.mutateAsync({ draft, id: choice });
    } catch (error) {
      if (reasonSaved && refusedByHost(error) && !isConflict(error)) {
        throw new SaveStoppedError(DRAFT_LEFT);
      }
      throw error;
    }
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
