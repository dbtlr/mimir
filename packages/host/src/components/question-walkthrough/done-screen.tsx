import type { Grooming } from '@mimir/contract';
import { Link } from '@tanstack/react-router';

import { nodeLink } from '../../lib/record-url';
import { markState, useOpenerMark } from '../../lib/walkthrough-mark';
import { BackLink } from '../decisions-walkthrough/page-link';
import { CopyText } from '../decisions-walkthrough/parts';
import { WalkthroughBody, WalkthroughHeading } from '../patterns/walkthrough';
import { doneHeading, doneLead, nextQuestionLine } from './copy';
import { answeredCount, outcomeOf } from './model';
import type { QuestionChoice } from './model';
import { OutcomeWord } from './parts';
import { stepHeading } from './split';

/** The next question waiting: the task's ID and how many questions its note splits into. */
export type NextQuestion = { task: string; count: number };

const LINK_CLASS =
  'rounded-sm font-semibold text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent max-md:inline-flex max-md:min-h-11 max-md:items-center';

/** A task's page address, which the link back compares with the opener. */
function taskPath(task: string): string {
  const { params } = nodeLink(task);
  return `/p/${params.key}/${params.seq}`;
}

/**
 * The link back to the task's page: it goes back when the walkthrough opened
 * from that page, and otherwise replaces the walkthrough (MMR-704 refinement).
 */
export function BackToTask({ task }: { task: string }) {
  return (
    <BackLink target={{ link: nodeLink(task), path: taskPath(task) }} className={LINK_CLASS}>
      {/* One inline run: the phone link is a flex box, which would drop the space before the ID. */}
      <span>
        Back to <span className="font-mono">{task}</span>
      </span>
    </BackLink>
  );
}

/**
 * The next question waiting, with Answer it, which replaces this walkthrough
 * with that task's and carries the mark over, so leaving the last one returns
 * to where the first one opened.
 */
function NextWaiting({ next }: { next: NextQuestion }) {
  const state = markState(useOpenerMark());
  return (
    <p className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-lg bg-attention/10 px-4 py-3 text-body text-ink-bright">
      <span>
        <CopyText parts={nextQuestionLine(next.task, next.count)} />
      </span>
      <Link
        {...nodeLink(next.task)}
        search={{ mode: 'questions' }}
        replace
        state={state}
        className={LINK_CLASS}
      >
        Answer it
      </Link>
    </p>
  );
}

/**
 * What a Send did (ADR 0019, MMR-958 refinement: After Send): the answers
 * saved and the call set, each question with its outcome, the next question
 * waiting, and the link back to the task.
 */
export function QuestionDone({
  task,
  steps,
  choices,
  state,
  next,
}: {
  task: string;
  steps: readonly string[];
  choices: readonly QuestionChoice[];
  state: Grooming;
  next: NextQuestion | null;
}) {
  const answered = answeredCount(choices);
  return (
    <section aria-label="Result" className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <WalkthroughHeading className="mb-3">{doneHeading(answered)}</WalkthroughHeading>
        <p className="mb-2 max-w-[52ch] text-body text-ink">
          <CopyText parts={doneLead(task, answered, state)} />
        </p>
        <ul aria-label="Questions" className="mb-2 flex flex-col gap-1 text-body">
          {steps.map((question, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- two questions may read alike; the split's order is their identity
            <li key={index} className="whitespace-pre-line text-ink-dim wrap-anywhere">
              <OutcomeWord outcome={outcomeOf(choices[index]!, state)} />
              {stepHeading(question).heading}
            </li>
          ))}
        </ul>
        {next !== null && <NextWaiting next={next} />}
        <p className="mt-5 text-body">
          <BackToTask task={task} />
        </p>
      </WalkthroughBody>
    </section>
  );
}
