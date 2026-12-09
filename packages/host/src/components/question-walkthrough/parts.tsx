import type { Grooming } from '@mimir/contract';
import { useId, useState } from 'react';

import { cn } from '../../lib/cn';
import { ago } from '../../lib/time';
import type { Instant } from '../../lib/time';
import { CopyText, MetaLine } from '../decisions-walkthrough/parts';
import { MarkdownBody } from '../markdown-body';
import type { PreviewAbout } from '../patterns/feed/preview-panel';
import { ShowMoreButton } from '../patterns/feed/show-more';
import { WalkthroughChoices, WalkthroughHeading, WalkthroughNote } from '../patterns/walkthrough';
import { CALL_CHOICES, OUTCOME_WORD, filledHelp, leaveOpenDetail, sendBox } from './copy';
import type { GroomingCall, Outcome, QuestionChoice } from './model';
import { stepHeading } from './split';

/*
 * The pieces the question walkthrough's screens share (ADR 0019, MMR-958
 * refinement): a question with its meta line, About this task, its context,
 * and its two choices; the grooming call; the box that says what Send does;
 * and the outcome word. The layer, headings, bars, and commits are the
 * Walkthrough pattern's.
 */

/** A question's place in the task: the task's ID, and when it was asked. */
export type Asked = { task: string; at: Instant | undefined };

/** "Answered" in the `done` green, "Left open" in attention violet, "Dropped" in `ink-dim`. */
export function OutcomeWord({ outcome }: { outcome: Outcome }) {
  return (
    <span
      className={cn(
        'mr-1.5 font-semibold',
        outcome === 'answered' && 'text-status-done-foreground',
        outcome === 'left-open' && 'text-attention-foreground',
        outcome === 'dropped' && 'text-ink-dim',
      )}
    >
      {OUTCOME_WORD[outcome]}
    </span>
  );
}

/** The line over a question: an attention dot and "Question", its age, and the task's ID. */
function QuestionMeta({ asked }: { asked: Asked }) {
  return (
    <MetaLine>
      <span className="flex items-center gap-1.5 font-semibold text-attention-foreground">
        <span aria-hidden className="inline-block size-[7px] shrink-0 rounded-full bg-attention" />
        Question
      </span>
      {asked.at !== undefined && <span>Asked {ago(asked.at)}</span>}
      <span className="font-mono">{asked.task}</span>
    </MetaLine>
  );
}

/**
 * About this task: a disclosure, closed when the step shows. Open, it shows
 * the task's summary and its description's opening, with the rest behind
 * "Show the full description", in the preview's About roles. Absent when the
 * task has neither.
 */
function AboutTask({ about }: { about: PreviewAbout | undefined }) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const id = useId();
  if (about === undefined || (about.summary === undefined && about.opening === undefined)) {
    return null;
  }
  const { summary, opening, rest } = about;
  return (
    <div className="mt-1">
      <ShowMoreButton
        expanded={open}
        aria-controls={id}
        className="ml-0"
        onClick={() => {
          setOpen((shown) => !shown);
        }}
      >
        About this task
      </ShowMoreButton>
      <div id={id} hidden={!open} className="mt-2 border-t border-line pt-4">
        {open && (
          <>
            {summary !== undefined && (
              <p className="m-0 text-body text-pretty text-ink-bright">{summary}</p>
            )}
            {opening !== undefined && (
              <div className={cn(summary !== undefined && 'mt-3')}>{opening('body')}</div>
            )}
            {rest !== undefined && (
              <>
                <div id={`${id}-rest`} hidden={!full} className="mt-3">
                  {full && rest}
                </div>
                <ShowMoreButton
                  expanded={full}
                  aria-controls={`${id}-rest`}
                  className="mt-1 ml-0"
                  onClick={() => {
                    setFull((shown) => !shown);
                  }}
                >
                  {full ? 'Show less' : 'Show the full description'}
                </ShowMoreButton>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The question note's text outside its list, under its heading. */
function QuestionContext({ context }: { context: string }) {
  return (
    <div className="mt-4 border-l-2 border-line-bright pl-3">
      <p className="mb-1 text-meta leading-5 font-semibold text-ink-dim">From the question note</p>
      <MarkdownBody breaks size="body" className="max-w-[62ch]">
        {context}
      </MarkdownBody>
    </div>
  );
}

/** The notice in place of the choices once the question changed while open. */
export function NoLongerWaits() {
  return (
    <p role="status" className="mt-5 rounded-lg border border-line bg-well-850 p-3 text-ink-dim">
      This question no longer waits on you
    </p>
  );
}

const LEAVE_OPEN = 'open';
const ANSWER_IT = 'answer';

/**
 * One question: its meta line, the question as the screen's heading with any
 * detail under it, About this task, the note's context, and the two choices,
 * Leave it open then Answer it, whose box opens below the group. Nothing is
 * chosen on arrival unless a draft holds a choice.
 */
export function QuestionBlock({
  question,
  asked,
  about,
  context,
  choice,
  gone,
  oneQuestion,
  onChange,
}: {
  question: string;
  asked: Asked;
  about: PreviewAbout | undefined;
  context: string | null;
  choice: QuestionChoice;
  /** The question changed while open: the notice shows in place of the choices. */
  gone: boolean;
  oneQuestion: boolean;
  onChange: (patch: Partial<QuestionChoice>) => void;
}) {
  const { heading, detail } = stepHeading(question);
  return (
    <>
      <QuestionMeta asked={asked} />
      <WalkthroughHeading className="mb-3 whitespace-pre-line">{heading}</WalkthroughHeading>
      {detail !== null && (
        <MarkdownBody breaks size="body" className="mb-3 max-w-[62ch]">
          {detail}
        </MarkdownBody>
      )}
      <AboutTask about={about} />
      {context !== null && <QuestionContext context={context} />}
      {gone ? (
        <NoLongerWaits />
      ) : (
        <>
          <WalkthroughChoices
            label={`Your answer to ${asked.task}`}
            value={choice.choice}
            onChange={(value) => onChange({ choice: value === ANSWER_IT ? 'answer' : 'open' })}
            choices={[
              { detail: leaveOpenDetail(oneQuestion), label: 'Leave it open', value: LEAVE_OPEN },
              { label: 'Answer it', value: ANSWER_IT },
            ]}
          />
          {choice.choice === 'answer' && (
            <div className="border-b border-line pt-4 pb-5">
              <WalkthroughNote
                shown
                box
                label="Your answer"
                value={choice.answer}
                onChange={(answer) => onChange({ answer })}
              />
            </div>
          )}
        </>
      )}
    </>
  );
}

/**
 * Your grooming call: three rows, nothing chosen on arrival unless a draft
 * holds a call, and Still needs answers last, whose "Questions still open"
 * box opens below the group.
 */
export function GroomingCallBlock({
  call,
  onCall,
  onOpenQuestions,
}: {
  call: GroomingCall;
  onCall: (state: Grooming) => void;
  onOpenQuestions: (open: string) => void;
}) {
  return (
    <div className="mt-8">
      <h3 className="text-[15px] leading-[22px] font-semibold text-ink-bright">
        Your grooming call
      </h3>
      <WalkthroughChoices
        label="Your grooming call"
        value={call.state}
        onChange={(value) => {
          const state = CALL_CHOICES.find((choice) => choice.value === value)?.value;
          if (state !== undefined) {
            onCall(state);
          }
        }}
        choices={CALL_CHOICES.map(({ value, label, detail }) => ({ detail, label, value }))}
      />
      {call.state === 'needs_answers' && (
        <div className="border-b border-line pt-4 pb-5">
          <WalkthroughNote
            shown
            box
            label="Questions still open"
            value={call.open}
            onChange={onOpenQuestions}
            help={call.filled === null ? undefined : filledHelp(call.filled)}
          />
        </div>
      )}
    </div>
  );
}

/** The box under the call: what Send does, the same for every call. */
export function SendBox({ task, answered }: { task: string; answered: number }) {
  return (
    <p className="mt-5 rounded-lg border border-line bg-well-850 px-4 py-3 text-pretty text-ink">
      <CopyText parts={sendBox(task, answered)} />
    </p>
  );
}
