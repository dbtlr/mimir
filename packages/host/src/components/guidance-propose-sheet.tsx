import { GUIDANCE_RULE_KIND_VALUES } from '@mimir/contract';
import type { GuidanceRuleKind } from '@mimir/contract';
import { isBlankText } from '@mimir/helpers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { isConflict } from '../api/errors';
import {
  guidanceChangeQuery,
  guidanceChangesQuery,
  guidanceRulesQuery,
} from '../api/guidance-queries';
import type { EngineChange } from '../api/guidance-queries';
import { projectsQuery } from '../api/shell-queries';
import { RULE_KIND_WORD } from '../lib/guidance-list';
import { keptText } from './guidance-edit-kept';
import { NEW_CHANGE, closedMeanwhile, movedReason, textReady } from './guidance-edit-model';
import type { Moved, RuleText, TypedReasons } from './guidance-edit-model';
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
  const [cleared, setCleared] = useState<Typed>();
  const [moved, setMoved] = useState<{ said: Moved; turn: number }>();
  const [failure, setFailure] = useState<string>();
  const titleBox = useRef<HTMLInputElement>(null);
  const [mayHaveSaved, setMayHaveSaved] = useState(false);
  const changes = useQuery({ ...guidanceChangesQuery(projectKey), enabled: open });
  const projects = useQuery(projectsQuery);
  const reason = useShownReason(form.choice, form.reasons);
  const held = useSaveHeld([changes]);
  const save = useSaveIntoChange(projectKey);
  const saySaved = useSaySaved();
  const { kind, text } = form;

  const update = (next: Typed) => {
    setForm(next);
    if (isEmpty(next)) {
      kept.drop(projectKey);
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

  /** The change this rule joined by a save whose answer never came, if it did. */
  const landed = async (): Promise<EngineChange | undefined> => {
    if (!mayHaveSaved) {
      return undefined;
    }
    const { rules } = await readFirst(qc, guidanceRulesQuery(projectKey, 'proposed'));
    const rule = rules.find(
      (each) =>
        each.title === text.title.trim() &&
        each.applies_to === text.applies_to.trim() &&
        each.held_by !== null,
    );
    return rule?.held_by == null
      ? undefined
      : readFirst(qc, guidanceChangeQuery(rule.held_by), MOVED_UNREAD);
  };

  const send = async (as: GuidanceRuleKind): Promise<EngineChange | undefined> => {
    const title = text.title.trim();
    try {
      return (
        (await landed()) ??
        (await save({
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
        }))
      );
    } catch (error) {
      if (error instanceof ReasonMovedError) {
        const latest = { from: error.latest, text: reason.text };
        update({ ...form, reasons: { ...form.reasons, [form.choice]: latest } });
        say(movedReason(error.latest));
        throw new SaveStoppedError();
      }
      if (isConflict(error)) {
        // A new rule meets no other draft, so its change has closed.
        const change = await readFirst(qc, guidanceChangeQuery(form.choice), MOVED_UNREAD);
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
    try {
      const saved = await send(kind);
      kept.drop(projectKey);
      if (saved !== undefined) {
        saySaved(saved);
      }
    } catch (error) {
      const note = failureNote(error);
      setFailure(note);
      setMayHaveSaved(mayHaveSaved || (note !== undefined && !(error instanceof SaveStoppedError)));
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
            setCleared(form);
            update(EMPTY);
          }}
        />
      )}
      {cleared !== undefined && isEmpty(form) && (
        <KeptLine
          onUndo={() => {
            setCleared(undefined);
            update(cleared);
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
