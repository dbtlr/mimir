import { GUIDANCE_RULE_KIND_VALUES } from '@mimir/contract';
import type { GuidanceRuleKind } from '@mimir/contract';
import { isBlankText } from '@mimir/helpers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { isConflict } from '../api/errors';
import { useEditRule } from '../api/guidance-mutations';
import {
  guidanceChangeHistoryQuery,
  guidanceChangeQuery,
  guidanceChangesQuery,
  guidanceRuleQuery,
  guidanceRulesQuery,
} from '../api/guidance-queries';
import type { EngineChange, EngineRule } from '../api/guidance-queries';
import { projectsQuery } from '../api/shell-queries';
import { RULE_KIND_WORD } from '../lib/guidance-list';
import { keptText } from './guidance-edit-kept';
import {
  NEW_CHANGE,
  closedMeanwhile,
  draftInput,
  editBase,
  movedReason,
  sameText,
  textReady,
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
import {
  FormField,
  FormGrowTextArea,
  FormProseEditor,
  FormSheet,
  FormTextInput,
} from './patterns/form-sheet';
import type { FinalFocus } from './patterns/opener';
import { useOpeningKey } from './patterns/opening';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';

type Typed = {
  choice: string;
  kind: GuidanceRuleKind | null;
  reasons: TypedReasons;
  text: RuleText;
};

/** What one save sent that got no answer, so it may have landed. */
type Sent = { choice: string; reason: string; text: RuleText };

/** The proposal such a save made, and the change it is in. */
type Landed = { base: EditBase; change: EngineChange; rule: EngineRule; sent: Sent };

/** Whether the console put the rule in the change: an agent's write names its session, and the operator's none. */
const addedHere = (change: EngineChange, rule: string): boolean =>
  change.history?.some(
    (row) => row.kind === 'member' && row.rule_id === rule && row.session === null,
  ) === true;

const EMPTY: Typed = {
  choice: NEW_CHANGE,
  kind: null,
  reasons: {},
  text: { applies_to: '', title: '', why: '', wording: '' },
};

const isEmpty = ({ kind, reasons, text }: Typed): boolean =>
  kind === null &&
  Object.values(text).every(isBlankText) &&
  Object.values(reasons).every((reason) => reason.text.trim() === reason.from.trim());

const kept = keptText<Typed>();

/**
 * The saves that got no answer, kept past a close as the text is, so a later one
 * still finds what landed. An emptied form forgets them: what is typed next is
 * another rule, never new words for the one that landed.
 */
const unanswered = keptText<readonly Sent[]>();

export type GuidanceProposeSheetProps = {
  projectKey: string;
  open: boolean;
  onClose: () => void;
  finalFocus?: FinalFocus;
};

/**
 * Propose a rule: the edit sheet's form with what a new rule needs, its title,
 * its kind, and why it exists. A new change takes the rule's title. What was
 * typed stays through a refusal, a drop, and a close, as an edit's does.
 */
export function GuidanceProposeSheet(props: GuidanceProposeSheetProps) {
  const opening = useOpeningKey(props.open);
  return <ProposeForm key={`${props.projectKey}:${String(opening)}`} {...props} />;
}

function ProposeForm({ projectKey, open, onClose, finalFocus }: GuidanceProposeSheetProps) {
  const qc = useQueryClient();
  const [recalled] = useState(() => kept.recall(projectKey));
  const [form, setForm] = useState(recalled ?? EMPTY);
  const [cleared, setCleared] = useState<{ form: Typed; sends: readonly Sent[] }>();
  const [moved, setMoved] = useState<{ said: Moved; turn: number }>();
  const [failure, setFailure] = useState<string>();
  const titleBox = useRef<HTMLInputElement>(null);
  const changes = useQuery({ ...guidanceChangesQuery(projectKey), enabled: open });
  const projects = useQuery(projectsQuery);
  const reason = useShownReason(form.choice, form.reasons);
  const held = useSaveHeld([changes]);
  const save = useSaveIntoChange(projectKey);
  const editRule = useEditRule();
  const saySaved = useSaySaved();
  const { kind, text } = form;

  const update = (next: Typed) => {
    setForm(next);
    if (isEmpty(next)) {
      kept.drop(projectKey);
      unanswered.drop(projectKey);
    } else {
      kept.keep(projectKey, next);
    }
  };
  const edit = (next: Partial<RuleText>) => {
    update({ ...form, text: { ...text, ...next } });
  };
  const say = (said: Moved) => {
    setMoved((last) => ({ said, turn: (last?.turn ?? 0) + 1 }));
  };

  /**
   * The proposal an unanswered save made, if it landed. It holds the words sent
   * and came from the console: one that only looks like it is somebody else's.
   */
  const findLanded = async (): Promise<Landed | undefined> => {
    const sends = unanswered.recall(projectKey) ?? [];
    if (sends.length === 0) {
      return undefined;
    }
    const { rules } = await readFirst(qc, guidanceRulesQuery(projectKey, 'proposed'));
    const alike = rules.filter(
      (row) => row.held_by !== null && sends.some((sent) => sent.text.title.trim() === row.title),
    );
    const read = await Promise.all(
      alike.map(({ id }) => readFirst(qc, guidanceRuleQuery(id), MOVED_UNREAD)),
    );
    for (const rule of read) {
      const base = editBase(rule);
      const into = base?.held?.change;
      const sent = sends.findLast(
        ({ choice, text: words }) =>
          (choice === NEW_CHANGE || choice === into) &&
          base !== undefined &&
          sameText(words, base.text),
      );
      if (base !== undefined && into !== undefined && sent !== undefined) {
        const change = await readFirst(qc, guidanceChangeHistoryQuery(into), MOVED_UNREAD);
        if (addedHere(change, rule.id)) {
          return { base, change, rule, sent };
        }
      }
    }
    return undefined;
  };

  /** Puts what is typed now over the proposal that landed. */
  const saveOver = async (
    { base, change, rule, sent }: Landed,
    as: GuidanceRuleKind,
  ): Promise<EngineChange> => {
    if (form.choice !== change.id && form.choice !== sent.choice) {
      update({ ...form, choice: change.id });
      say({
        replaces: false,
        says: 'Your first save put it there. Your text is still here, and saving puts it there too.',
        title: `“${change.title}” already holds this rule`,
      });
      throw new SaveStoppedError();
    }
    if (rule.kind !== as) {
      await editRule.mutateAsync({ id: rule.id, kind: as });
    }
    const saved = await save({
      choice: change.id,
      draft: draftInput(rule.id, base, text),
      reason: {
        // A reason these saves sent is the operator's own to replace; any other is newer.
        from: unanswered.recall(projectKey)?.some((each) => each.reason === change.reason)
          ? change.reason
          : reason.from,
        text: reason.text,
      },
      title: change.title,
    });
    return saved ?? change;
  };

  const send = async (as: GuidanceRuleKind): Promise<EngineChange | undefined> => {
    const title = text.title.trim();
    const landed = await findLanded();
    try {
      return await (landed === undefined
        ? save({
            choice: form.choice,
            draft: {
              action: 'add',
              applies_to: text.applies_to.trim(),
              kind: as,
              title,
              why: text.why.trim(),
              wording: text.wording.trim(),
            },
            reason,
            title,
          })
        : saveOver(landed, as));
    } catch (error) {
      if (error instanceof ReasonMovedError) {
        const latest = { from: error.latest, text: reason.text };
        update({ ...form, reasons: { ...form.reasons, [form.choice]: latest } });
        say(movedReason(error.latest));
        throw new SaveStoppedError();
      }
      if (isConflict(error)) {
        // A new rule meets no other draft, so its change has closed, or the proposal that landed moved on.
        const change = await readFirst(
          qc,
          guidanceChangeQuery(landed?.change.id ?? form.choice),
          MOVED_UNREAD,
        );
        const reasons = { ...form.reasons, [NEW_CHANGE]: { from: '', text: reason.text } };
        update({ ...form, choice: NEW_CHANGE, reasons });
        say(closedMeanwhile(change));
        throw new SaveStoppedError();
      }
      throw error;
    }
  };

  const commit = async () => {
    if (kind === null) {
      return;
    }
    setFailure(undefined);
    const dropSaved = kept.saving(projectKey);
    try {
      const saved = await send(kind);
      dropSaved();
      unanswered.drop(projectKey);
      if (saved !== undefined) {
        saySaved(saved);
      }
    } catch (error) {
      const note = failureNote(error);
      setFailure(note);
      if (note !== undefined && !(error instanceof SaveStoppedError)) {
        unanswered.keep(projectKey, [
          ...(unanswered.recall(projectKey) ?? []),
          { choice: form.choice, reason: reason.text.trim(), text },
        ]);
      }
      throw error;
    }
  };

  return (
    <FormSheet
      open={open}
      onClose={onClose}
      finalFocus={finalFocus}
      initialFocus={titleBox}
      title="Propose a rule"
      context={
        <>
          Project <Mono>{projectKey}</Mono>{' '}
          {projects.data?.find((project) => project.id === projectKey)?.title}
        </>
      }
      commitLabel={moved?.said.replaces === true ? 'Save over it' : 'Save draft'}
      commitDisabled={
        kind === null || !textReady(text) || !reason.ready || isBlankText(reason.text)
      }
      commitHeld={held}
      note={held ? HELD_NOTE : (failure ?? 'It applies only after a check and your approval.')}
      noteTone={failure !== undefined && !held ? 'error' : 'default'}
      onCommit={commit}
    >
      {recalled !== undefined && moved === undefined && cleared === undefined && (
        <KeptLine
          onStartOver={() => {
            setCleared({ form, sends: unanswered.recall(projectKey) ?? [] });
            update(EMPTY);
          }}
        />
      )}
      {cleared !== undefined && isEmpty(form) && (
        <KeptLine
          onUndo={() => {
            setCleared(undefined);
            update(cleared.form);
            unanswered.keep(projectKey, cleared.sends);
          }}
        />
      )}
      {moved !== undefined && <MovedCard key={moved.turn} moved={moved.said} />}
      <FormField label="Title">
        <FormTextInput
          ref={titleBox}
          value={text.title}
          onChange={(event) => {
            edit({ title: event.target.value });
          }}
        />
      </FormField>
      <FormField label="Kind" choice>
        <Select<GuidanceRuleKind>
          value={kind}
          onValueChange={(next) => {
            update({ ...form, kind: next });
          }}
        >
          <SelectTrigger className="min-w-[min(11rem,100%)]">
            {kind === null ? 'Choose a kind…' : RULE_KIND_WORD[kind]}
          </SelectTrigger>
          <SelectContent label="Kind">
            {GUIDANCE_RULE_KIND_VALUES.map((value) => (
              <SelectItem key={value} value={value} label={RULE_KIND_WORD[value]}>
                {RULE_KIND_WORD[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label="Wording">
        <FormProseEditor
          value={text.wording}
          onChange={(event) => {
            edit({ wording: event.target.value });
          }}
          preview={
            isBlankText(text.wording) ? (
              <p className="m-0 text-body text-ink-dim">Nothing to preview yet.</p>
            ) : (
              <MarkdownBody size="body">{text.wording}</MarkdownBody>
            )
          }
        />
      </FormField>
      <FormField label="Applies to">
        <FormTextInput
          value={text.applies_to}
          onChange={(event) => {
            edit({ applies_to: event.target.value });
          }}
        />
      </FormField>
      <FormField label="Why it exists">
        <FormGrowTextArea
          value={text.why}
          onChange={(event) => {
            edit({ why: event.target.value });
          }}
        />
      </FormField>
      <div className="mt-2 flex flex-col gap-6 border-t border-line pt-6">
        <ChangeFields
          projectKey={projectKey}
          choice={form.choice}
          onChoice={(choice) => {
            update({ ...form, choice });
          }}
          reason={reason}
          onReason={(next) => {
            update({ ...form, reasons: { ...form.reasons, [form.choice]: next } });
          }}
        />
      </div>
    </FormSheet>
  );
}
