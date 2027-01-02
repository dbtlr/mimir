import { isBlankText } from '@mimir/helpers';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { isConflict } from '../api/errors';
import { guidanceChangeQuery, guidanceRuleQuery } from '../api/guidance-queries';
import type { EngineChange, EngineRule } from '../api/guidance-queries';
import { keptText } from './guidance-edit-kept';
import {
  NEW_CHANGE,
  RETIRED_MEANWHILE,
  destinationAfter,
  editBase,
  movedReason,
  movedSince,
  reasonEdited,
  reasonForNew,
  withReason,
} from './guidance-edit-model';
import type { EditBase, Moved, OtherChange, TypedReasons } from './guidance-edit-model';
import {
  ChangeFields,
  HELD_NOTE,
  KeptLine,
  MovedCard,
  useSaveHeld,
  useShownReason,
} from './guidance-edit-parts';
import {
  MOVED_UNREAD,
  ReasonMovedError,
  SaveStoppedError,
  failureNote,
  readFirst,
  useSaveIntoChange,
  useSaySaved,
} from './guidance-edit-save';
import { MarkdownBody } from './markdown-body';
import { Mono } from './mono';
import { BLOCK_PROPS } from './patterns/form-block';
import { FormSheet } from './patterns/form-sheet';
import { toast } from './patterns/notice';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import { Quoted } from './patterns/state-banner';
import { FIELD_LABEL_CLASS } from './ui/field';

type Typed = { base: EditBase; choice: string; reasons: TypedReasons };

const kept = keptText<Typed>();

export type GuidanceRetireSheetProps = {
  projectKey: string;
  /** The rule as its page read it: in force, and not already being retired. */
  rule: EngineRule;
  /** The page's host read failed: Save holds until it recovers. */
  offline: boolean;
  open: boolean;
  onClose: () => void;
  finalFocus: FinalFocus;
};

/**
 * Retire a rule, from its More. Retiring is a draft like any other: the rule
 * stays in force until its change is approved. Over a rule an open change
 * already rewords, saving puts the retirement in place of that draft.
 */
export function GuidanceRetireSheet(props: GuidanceRetireSheetProps) {
  const opening = useOpeningKey(props.open);
  const [base] = useState(() => editBase(props.rule));
  const now = editBase(props.rule) ?? base;
  return now === undefined ? null : (
    <RetireForm key={`${props.rule.id}:${String(opening)}`} start={now} {...props} />
  );
}

/** What retiring says of what was saved meanwhile, which it would drop. */
function inPlaceOf(said: Moved, now: EditBase): Moved {
  if (now.retires) {
    return {
      ...said,
      says: 'Your reason is still here. Saving puts it in place of the one that change gives.',
      title: 'An open change already retires this rule',
    };
  }
  return said.replaces
    ? { ...said, says: 'Saving retires the rule there, in place of the draft that change holds.' }
    : said;
}

function RetireForm({
  projectKey,
  rule: { id },
  offline,
  open,
  onClose,
  finalFocus,
  start,
}: GuidanceRetireSheetProps & { start: EditBase }) {
  const qc = useQueryClient();
  const [recalled] = useState(() => kept.recall(id));
  const [form, setForm] = useState<Typed>(
    () => recalled ?? { base: start, choice: start.held?.change ?? NEW_CHANGE, reasons: {} },
  );
  const [moved, setMoved] = useState<{ said: Moved; turn: number }>();
  const [failure, setFailure] = useState<string>();
  const reasonBox = useRef<HTMLTextAreaElement>(null);
  const reason = useShownReason(form.choice, form.reasons);
  const held = useSaveHeld([]) || offline;
  const save = useSaveIntoChange(projectKey);
  const saySaved = useSaySaved();
  const { base } = form;
  const { version } = base;

  const update = (next: Typed) => {
    setForm(next);
    if (Object.values(next.reasons).some(reasonEdited)) {
      kept.keep(id, next);
    } else {
      kept.drop(id);
    }
  };
  const say = (said: Moved) => {
    setMoved((last) => ({ said, turn: (last?.turn ?? 0) + 1 }));
  };

  const stopOn = async (now: EngineRule, said: Moved, named?: OtherChange): Promise<never> => {
    const next = editBase(now) ?? { ...base, held: null };
    const choice = destinationAfter(base, next, form.choice, named);
    let { reasons } = form;
    let shown = said;
    if (choice !== form.choice) {
      if (next.held === null) {
        reasons = { ...reasons, [choice]: reasonForNew(reasons[choice], reason) };
      } else if (reasons[choice] === undefined && reasonEdited(reason)) {
        const holder = await readFirst(qc, guidanceChangeQuery(next.held.change), MOVED_UNREAD);
        reasons = { ...reasons, [choice]: { from: holder.reason, text: reason.text } };
        shown = withReason(said, holder.reason);
      }
    }
    update({ base: next, choice, reasons });
    say(shown);
    throw new SaveStoppedError();
  };

  /**
   * The change that already retires the rule for the reason given here, so
   * nothing is left to save: an earlier save landed though its answer never
   * came, or somebody else retired it and no reason was typed.
   */
  const retiredAlready = async (now: EditBase): Promise<EngineChange | undefined> => {
    if (!now.retires || now.held === null) {
      return undefined;
    }
    const holder = await readFirst(qc, guidanceChangeQuery(now.held.change), MOVED_UNREAD);
    return !reasonEdited(reason) || holder.reason.trim() === reason.text.trim()
      ? holder
      : undefined;
  };

  const send = async (): Promise<EngineChange | undefined> => {
    // Read first, to say what moved before a save that the host would refuse.
    const now = await readFirst(qc, guidanceRuleQuery(id));
    if (base.held !== null && now.held_by !== base.held.change) {
      return settle();
    }
    if (base.held === null) {
      const next = editBase(now);
      if (now.state === 'retired' || next === undefined) {
        return stopOn(now, RETIRED_MEANWHILE);
      }
      const done = await retiredAlready(next);
      if (done !== undefined) {
        return done;
      }
      if (movedSince(base, next, undefined) !== undefined) {
        return settle();
      }
    }
    try {
      return await save({
        choice: form.choice,
        draft: {
          action: 'retire',
          rule: id,
          ...(base.held === null
            ? { base_version: base.version?.version }
            : { edit: base.held.edit }),
        },
        reason,
        title: base.version?.title ?? id,
      });
    } catch (error) {
      if (error instanceof ReasonMovedError) {
        const latest = { from: error.latest, text: reason.text };
        update({ ...form, reasons: { ...form.reasons, [form.choice]: latest } });
        say(movedReason(error.latest));
        throw new SaveStoppedError();
      }
      if (!isConflict(error)) {
        throw error;
      }
      return settle(error);
    }
  };

  /** Reads a save that was refused, or would be, against the rule and its change as they stand. */
  const settle = async (refusal?: Error): Promise<EngineChange | undefined> => {
    const now = await readFirst(qc, guidanceRuleQuery(id), MOVED_UNREAD);
    const next = editBase(now);
    if (next === undefined) {
      return stopOn(now, RETIRED_MEANWHILE);
    }
    const done = await retiredAlready(next);
    if (done !== undefined) {
      return done;
    }
    const named =
      form.choice === NEW_CHANGE
        ? undefined
        : await readFirst(qc, guidanceChangeQuery(form.choice), MOVED_UNREAD);
    const said = movedSince(base, next, named);
    if (said === undefined) {
      if (refusal !== undefined) {
        toast.error(refusal.message);
      }
      throw new SaveStoppedError();
    }
    return stopOn(now, inPlaceOf(said, next), named);
  };

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      finalFocus={finalFocus}
      initialFocus={reasonBox}
      title="Retire this rule"
      context={
        <>
          <Mono>{id}</Mono> {version?.title}
        </>
      }
      commitLabel={moved?.said.replaces === true ? 'Save over it' : 'Save draft'}
      commitDisabled={moved?.said.blocked === true || !reason.ready || isBlankText(reason.text)}
      commitHeld={held}
      note={
        held
          ? HELD_NOTE
          : (failure ?? (
              <>
                {base.held !== null && !base.retires && (
                  <>
                    Saving drops the wording drafted for it.
                    <br />
                  </>
                )}
                v{version?.version} stays in force until you approve the change.
              </>
            ))
      }
      noteTone={failure !== undefined && !held ? 'error' : 'default'}
      onCommit={async () => {
        setFailure(undefined);
        const dropSaved = kept.saving(id);
        try {
          const saved = await send();
          dropSaved();
          if (saved !== undefined) {
            saySaved(saved);
          }
        } catch (error) {
          setFailure(failureNote(error));
          throw error;
        }
      }}
    >
      {recalled !== undefined && moved === undefined && reasonEdited(reason) && (
        <KeptLine
          onStartOver={() => {
            update({ base: start, choice: start.held?.change ?? NEW_CHANGE, reasons: {} });
          }}
        />
      )}
      {moved !== undefined && <MovedCard key={moved.turn} moved={moved.said} />}
      <div {...BLOCK_PROPS}>
        <p className={`${FIELD_LABEL_CLASS} mt-0 mb-2`}>It says now</p>
        <Quoted>
          <MarkdownBody size="body">{version?.wording ?? ''}</MarkdownBody>
        </Quoted>
      </div>
      <ChangeFields
        projectKey={projectKey}
        choice={form.choice}
        locked={base.held !== null}
        onChoice={(choice) => {
          update({ ...form, choice });
        }}
        reason={reason}
        reasonRef={reasonBox}
        onReason={(next) => {
          update({ ...form, reasons: { ...form.reasons, [form.choice]: next } });
        }}
      />
    </FormSheet>
  );
}
