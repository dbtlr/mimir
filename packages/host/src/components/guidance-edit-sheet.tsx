import { isBlankText } from '@mimir/helpers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { FetchQueryOptions, QueryKey } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { isConflict } from '../api/errors';
import { guidanceChangeQuery, guidanceRuleQuery } from '../api/guidance-queries';
import type { EngineChange, EngineRule, EngineRuleVersion } from '../api/guidance-queries';
import { wordingChange } from '../lib/wording-marks';
import { keptText } from './guidance-edit-kept';
import {
  NEW_CHANGE,
  RETIRED_MEANWHILE,
  alreadySaved,
  draftInput,
  editBase,
  movedReason,
  movedSince,
  reasonEdited,
  rebased,
  sameText,
  textReady,
  withReason,
} from './guidance-edit-model';
import type { EditBase, Moved, RuleText, TypedReasons } from './guidance-edit-model';
import {
  ChangeFields,
  HELD_NOTE,
  KeptLine,
  MovedCard,
  useSaveHeld,
  useShownReason,
} from './guidance-edit-parts';
import {
  ReasonMovedError,
  SaveStoppedError,
  failureNote,
  readNow,
  useSaveIntoChange,
  useSaySaved,
} from './guidance-edit-save';
import { MarkdownBody } from './markdown-body';
import { MarkKey, MarkedWording } from './marked-wording';
import { Mono } from './mono';
import {
  FormField,
  FormGrowTextArea,
  FormProseEditor,
  FormSheet,
  FormTextInput,
} from './patterns/form-sheet';
import { toast } from './patterns/notice';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import { Skeleton } from './ui/skeleton';

export type GuidanceEditSheetProps = {
  projectKey: string;
  /** The rule to edit, by its id. */
  rule: string;
  /** The change the edit is for, when a change's own page opens the sheet. */
  change?: string;
  open: boolean;
  onClose: () => void;
  /** Where focus lands on close: by default the control that opened it. */
  finalFocus?: FinalFocus;
};

/** What the operator has typed, and what it was typed over. */
type Typed = { base: EditBase; choice: string; reasons: TypedReasons; text: RuleText };

const kept = keptText<Typed>();

const UNSURE = 'The host didn’t answer, so this may have saved. Save again to make sure.';
const NOT_SENT = 'The host didn’t answer, so nothing was saved. Save again to retry.';
const REASON_LEFT = 'The wording saved, but the reason didn’t. Save again to send it.';
const MOVED_UNREAD =
  'Something changed while you were writing, and the newer text didn’t load. Save again to see it.';

/**
 * The edit sheet for one rule's wording, opened from its page, or from a change
 * that holds it. It reads the rule itself, and starts on the draft an open
 * change holds, else on the wording in force.
 *
 * Save never replaces words the operator has not seen. A draft that moved on
 * since the sheet opened stops the save: the newer text shows above the typed
 * one, and the next Save goes over it. What was typed stays through that, a
 * refusal, a dropped connection, and a close, until it is saved or cleared.
 */
export function GuidanceEditSheet(props: GuidanceEditSheetProps) {
  const opening = useOpeningKey(props.open);
  return <EditForm key={`${props.rule}:${String(opening)}`} {...props} />;
}

function startOf(rule: EngineRule | undefined, change: string | undefined): Typed | undefined {
  const base = rule === undefined ? undefined : editBase(rule);
  return (
    base && {
      base,
      choice: base.held?.change ?? change ?? NEW_CHANGE,
      reasons: {},
      text: base.text,
    }
  );
}

function EditForm({
  projectKey,
  rule: id,
  change,
  open,
  onClose,
  finalFocus,
}: GuidanceEditSheetProps) {
  const qc = useQueryClient();
  const read = useQuery({ ...guidanceRuleQuery(id), enabled: open });
  const [recalled] = useState(() => kept.recall(id));
  // Until something is typed the form follows the read, so a newer draft that arrives shows at once.
  const [typed, setTyped] = useState(recalled);
  const [cleared, setCleared] = useState<Typed>();
  const [moved, setMoved] = useState<{ said: Moved; turn: number }>();
  const [failure, setFailure] = useState<string>();
  const start = startOf(read.data, change);
  const form = typed ?? start;
  const reason = useShownReason(form?.choice ?? NEW_CHANGE, form?.reasons ?? {});
  const held = useSaveHeld([read]);
  const saySaved = useSaySaved();
  const wording = useWordingFocus(open, form !== undefined);

  /** The change an edit goes to until the operator picks another. */
  const homeOf = (base: EditBase) => base.held?.change ?? change ?? NEW_CHANGE;
  const update = (next: Typed) => {
    setTyped(next);
    const { base, choice, reasons, text } = next;
    const same =
      sameText(base.text, text) &&
      choice === homeOf(base) &&
      !Object.values(reasons).some(reasonEdited);
    if (same) {
      kept.drop(id);
    } else {
      kept.keep(id, next);
    }
  };
  const say = (said: Moved) => {
    setCleared(undefined);
    setMoved((last) => ({ said, turn: (last?.turn ?? 0) + 1 }));
  };
  /** Drops what was typed for the saved text, which Undo brings back. */
  const startOver = (from: Typed) => {
    setCleared(from);
    setMoved(undefined);
    update({ ...from, choice: homeOf(from.base), reasons: {}, text: from.base.text });
    setTyped(undefined);
    wording.current?.focus();
  };
  const edit = (next: Partial<RuleText>) => {
    if (form !== undefined) {
      update({ ...form, text: { ...form.text, ...next } });
    }
  };
  const save = useSaveIntoChange(projectKey);

  /** Puts the typed text over the rule as it is now, says what moved, and stops the save. */
  const stopOn = async (from: Typed, now: EngineRule, said: Moved): Promise<never> => {
    const base = editBase(now) ?? { ...from.base, held: null, retires: false };
    const choice = base.held?.change ?? NEW_CHANGE;
    let { reasons } = from;
    let shown = said;
    if (choice !== from.choice && reasons[choice] === undefined) {
      if (base.held === null) {
        // The reason of a change that has closed is where the new one's starts.
        reasons = { ...reasons, [choice]: { from: '', text: reason.text } };
      } else if (reasonEdited(reason)) {
        const holder = await readFirst(guidanceChangeQuery(base.held.change), MOVED_UNREAD);
        reasons = { ...reasons, [choice]: { from: holder.reason, text: reason.text } };
        shown = withReason(said, holder.reason);
      }
    }
    update({ base, choice, reasons, text: rebased(from.text, from.base, base) });
    say(shown);
    throw new SaveStoppedError();
  };

  /** Reads before it writes; a read that fails stops the save with `note`. */
  const readFirst = async <Data, Key extends QueryKey>(
    query: FetchQueryOptions<Data, Error, Data, Key>,
    note: string,
  ): Promise<Data> => {
    try {
      return await readNow(qc, query);
    } catch {
      throw new SaveStoppedError(note);
    }
  };

  const send = async (from: Typed): Promise<EngineChange | undefined> => {
    let over = from;
    if (from.base.held === null) {
      // The contract guards a draft held, not a rule joining a change, so the rule is read first.
      const now = await readFirst(guidanceRuleQuery(id), NOT_SENT);
      const base = editBase(now);
      if (now.state === 'retired') {
        return stopOn(from, now, RETIRED_MEANWHILE);
      }
      if (base !== undefined && alreadySaved(from.text, base)) {
        // An earlier save landed though its answer never came; its reason may still be to send.
        over = { ...from, base, choice: base.held?.change ?? from.choice };
      } else {
        const said = base === undefined ? undefined : movedSince(from.base, base, undefined);
        if (said !== undefined) {
          return stopOn(from, now, said);
        }
      }
    }
    let landed = false;
    try {
      return await save(
        {
          choice: over.choice,
          draft: draftInput(id, over.base, over.text),
          reason,
          title: over.text.title.trim(),
        },
        (saved) => {
          const draft = saved.drafts.find((each) => each.rule === id);
          if (draft !== undefined) {
            // If the reason then fails, the next Save sends the reason alone.
            landed = true;
            const at = { change: saved.id, edit: draft.edit };
            over = { ...over, base: { ...over.base, held: at, retires: false, text: over.text } };
            update({ ...over, reasons: { ...over.reasons, [over.choice]: reason } });
          }
        },
      );
    } catch (error) {
      if (error instanceof ReasonMovedError) {
        const latest = { from: error.latest, text: reason.text };
        update({ ...over, reasons: { ...over.reasons, [over.choice]: latest } });
        say(movedReason(error.latest));
        throw new SaveStoppedError();
      }
      if (landed && !isConflict(error)) {
        throw new SaveStoppedError(REASON_LEFT);
      }
      if (isConflict(error)) {
        return settle(over, error);
      }
      throw error;
    }
  };

  /** Reads a refused save against the rule and its change as they stand. */
  const settle = async (from: Typed, refusal: Error): Promise<EngineChange | undefined> => {
    const now = await readFirst(guidanceRuleQuery(id), MOVED_UNREAD);
    if (now.state === 'retired') {
      return stopOn(from, now, RETIRED_MEANWHILE);
    }
    const base = editBase(now) ?? { ...from.base, held: null, retires: false };
    if (alreadySaved(from.text, base) && base.held?.edit !== from.base.held?.edit) {
      return send({ ...from, base, choice: base.held?.change ?? from.choice });
    }
    const named =
      from.choice === NEW_CHANGE
        ? undefined
        : await readFirst(guidanceChangeQuery(from.choice), MOVED_UNREAD);
    const said = movedSince(from.base, base, named);
    if (said === undefined) {
      toast.error(refusal.message);
      throw new SaveStoppedError();
    }
    return stopOn(from, now, said);
  };

  const commit = async () => {
    if (form === undefined) {
      return;
    }
    setFailure(undefined);
    let saved: EngineChange | undefined;
    try {
      saved = await send(form);
    } catch (error) {
      setFailure(failureNote(error, UNSURE));
      throw error;
    }
    kept.drop(id);
    if (saved !== undefined && change === undefined && form.base.held === null) {
      saySaved(saved);
    }
  };

  const base = form?.base;
  const locked = base?.held != null;
  const version = base?.version ?? null;
  const title = base?.held != null && !base.retires ? 'Edit the draft' : 'Edit wording';
  const unchanged = form !== undefined && !locked && sameText(form.base.text, form.text);

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      finalFocus={finalFocus}
      title={title}
      context={
        <>
          <Mono>{id}</Mono> {version?.title ?? form?.base.text.title}
        </>
      }
      commitLabel={moved?.said.replaces === true ? 'Save over it' : 'Save draft'}
      commitDisabled={
        form === undefined ||
        moved?.said.blocked === true ||
        unchanged ||
        !textReady(form.text) ||
        !reason.ready ||
        isBlankText(reason.text)
      }
      commitHeld={held}
      note={held ? HELD_NOTE : (failure ?? footerNote(version, locked))}
      noteTone={failure !== undefined && !held ? 'error' : 'default'}
      initialFocus={wording}
      onCommit={commit}
    >
      {form === undefined ? (
        <Unready failed={read.isError} rule={read.data} />
      ) : (
        <>
          {moved === undefined && cleared === undefined && recalled !== undefined && (
            <KeptLine
              onStartOver={() => {
                startOver(form);
              }}
            />
          )}
          {cleared !== undefined && typed === undefined && (
            <KeptLine
              onUndo={() => {
                setCleared(undefined);
                update(cleared);
              }}
            />
          )}
          {moved !== undefined && (
            <MovedCard
              key={moved.turn}
              moved={moved.said}
              {...(moved.said.newer === undefined || !moved.said.replaces
                ? {}
                : {
                    onDiscard: () => {
                      startOver(form);
                    },
                  })}
            />
          )}
          {version === null && (
            <FormField label="Title">
              <FormTextInput
                value={form.text.title}
                onChange={(event) => {
                  edit({ title: event.target.value });
                }}
              />
            </FormField>
          )}
          <FormField label="Wording">
            <FormProseEditor
              ref={wording}
              value={form.text.wording}
              onChange={(event) => {
                edit({ wording: event.target.value });
              }}
              {...(version === null ? {} : { previewLabel: 'What changed' })}
              preview={<Changed version={version} wording={form.text.wording} />}
            />
          </FormField>
          <FormField label="Applies to">
            <FormTextInput
              value={form.text.applies_to}
              onChange={(event) => {
                edit({ applies_to: event.target.value });
              }}
            />
          </FormField>
          {version === null && (
            <FormField label="Why it exists">
              <FormGrowTextArea
                value={form.text.why}
                onChange={(event) => {
                  edit({ why: event.target.value });
                }}
              />
            </FormField>
          )}
          <ChangeFields
            projectKey={projectKey}
            choice={form.choice}
            locked={locked}
            onChoice={(choice) => {
              update({ ...form, choice });
            }}
            reason={reason}
            onReason={(next) => {
              update({ ...form, reasons: { ...form.reasons, [form.choice]: next } });
            }}
          />
        </>
      )}
    </FormSheet>
  );
}

/**
 * The wording box, which takes focus once a rule that was not cached arrives.
 * The sheet opened without a field to start on, so focus is on its own controls.
 */
function useWordingFocus(open: boolean, ready: boolean) {
  const wording = useRef<HTMLTextAreaElement>(null);
  const waited = useRef(false);
  useEffect(() => {
    if (!open) {
      return;
    }
    if (!ready) {
      waited.current = true;
      return;
    }
    if (waited.current) {
      waited.current = false;
      const field = wording.current;
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    }
  }, [open, ready]);
  return wording;
}

function footerNote(version: EngineRuleVersion | null, locked: boolean) {
  if (version === null) {
    return 'It applies only after a check and your approval.';
  }
  const inForce = `v${String(version.version)}`;
  return locked ? (
    <>
      Changing the wording means a new check.
      <br />
      {inForce} stays in force.
    </>
  ) : (
    `${inForce} stays in force until you approve the change.`
  );
}

/** The sheet's body while the rule has no text to edit: it is on its way, it did not come, or it was retired. */
function Unready({ failed, rule }: { failed: boolean; rule: EngineRule | undefined }) {
  if (rule !== undefined) {
    return (
      <p className="m-0 text-body text-ink">
        {rule.state === 'retired'
          ? 'This rule is retired, so it has no wording to edit.'
          : 'The change that proposed this rule has closed, so it has no draft to edit.'}
      </p>
    );
  }
  return failed ? (
    <p className="m-0 text-meta text-state-red">Couldn’t load the rule. It retries on its own.</p>
  ) : (
    <div aria-busy className="flex flex-col gap-2">
      <Skeleton className="h-5 w-1/4" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/** What changed: the wording as typed, with its words marked against the ones in force. A new rule has only a preview. */
function Changed({ version, wording }: { version: EngineRuleVersion | null; wording: string }) {
  if (version === null) {
    return isBlankText(wording) ? (
      <p className="m-0 text-body text-ink-dim">Nothing to preview yet.</p>
    ) : (
      <MarkdownBody size="body">{wording}</MarkdownBody>
    );
  }
  const { added, removed } = wordingChange(version.wording, wording);
  return added + removed === 0 ? (
    <>
      <p className="mt-0 mb-3 text-meta leading-5 text-ink-dim">
        No words changed from v{version.version}.
      </p>
      <MarkdownBody size="body">{wording}</MarkdownBody>
    </>
  ) : (
    <>
      <MarkKey className="mb-3" />
      <MarkedWording against={version.wording} show="both">
        {wording}
      </MarkedWording>
    </>
  );
}
