import { useEffect, useState } from 'react';

import { toast } from '../components/patterns/notice';
import { QuestionWalkthrough } from '../components/question-walkthrough/walkthrough';
import type { QuestionRead } from '../components/question-walkthrough/walkthrough';
import { aboutOf } from '../components/task-preview-record';
import { ActionButton } from '../components/ui/action-button';
import { Section } from './section';

/*
 * The question walkthrough's real view over a
 * fixture task, in each state the operator can reach: several questions with
 * a context, one question, a question that changes while open, offline, a
 * refused Send, and a Send with no next question waiting. A Send takes a
 * moment, as a write would. The Chromium harness serves it too
 * (e2e/needs-you-deck.test.ts).
 */

/** The states the kit opens the walkthrough in. */
export type QuestionScenario = 'questions' | 'one' | 'changed' | 'offline' | 'refused' | 'last';

const NOTES: Record<'many' | 'one', string> = {
  many: [
    'The console answers a question in the Reason dialog: one box for every question in the note, with the grooming call beside it.',
    '',
    '1. Does a question join the decisions walkthrough (one set, one Send) or get its own walkthrough in the same style?',
    '2. Does a card tap skip the preview and open the walkthrough, for question cards only or for decision cards too?',
    '   - Question cards only',
    '   - Every card',
    '3. Do the work page rows and the focus queue move too, so the Reason dialog retires?',
    '4. Does a block on you, which has no card action today, get the same treatment?',
  ].join('\n'),
  one: 'A block on you has no card action today, so the operator reads the reason and acts somewhere else. What should its card offer: an answer that unblocks it, or a link to where the work waits?',
};

const TASK = {
  description:
    'Answer a task’s questions one step at a time, then make the grooming call.\n\nToday a question is answered in the small Reason dialog: one box for every question in the note, with the grooming call beside it. A note with four questions gets one answer that has to cover all four.',
  summary:
    'A question is answered in its own walkthrough, drawn in the decisions walkthrough’s style.',
};

const ASKED = new Date(Date.now() - 2 * 60 * 60_000);
const SYNCED = Date.now() - 4 * 60_000;
const WRITE_MS = 600;

function wait(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/**
 * The walkthrough over the fixture in one scenario. `onClose` leaves it, as
 * Close does in the console.
 */
export function QuestionWalkthroughDemo({
  scenario,
  task = 'MMR-958',
  onClose,
}: {
  scenario: QuestionScenario;
  task?: string;
  onClose: () => void;
}) {
  const note = scenario === 'one' ? NOTES.one : NOTES.many;
  const [live, setLive] = useState<string | null>(note);
  const [pending, setPending] = useState(false);
  // A question that changes while open: the live read moves on once the steps show.
  useEffect(() => {
    if (scenario !== 'changed') {
      return undefined;
    }
    const moved = setTimeout(() => {
      setLive('1. A newer question?');
    }, 0);
    return () => {
      clearTimeout(moved);
    };
  }, [scenario]);
  const read: QuestionRead = {
    at: ASKED,
    conn: { lastSync: SYNCED, offline: scenario === 'offline' },
    failed: false,
    fresh: true,
    next: scenario === 'last' ? null : { count: 1, task: 'MMR-959' },
    question: live,
    settled: true,
    // No read backs a sample, so nothing is marked.
    source: { dataUpdatedAt: 0, fetchStatus: 'idle', isError: false },
  };
  return (
    <QuestionWalkthrough
      task={task}
      title="A question is answered in its own walkthrough, drawn in the decisions walkthrough’s style"
      about={aboutOf(TASK)}
      read={read}
      pending={pending}
      groom={async () => {
        setPending(true);
        try {
          await wait(WRITE_MS);
          if (scenario === 'refused') {
            toast.error('The host refused the write: the task is not waiting on an answer.');
            throw new Error('refused');
          }
          setLive(null);
        } finally {
          setPending(false);
        }
      }}
      onClose={onClose}
    />
  );
}

const SCENARIOS: readonly { scenario: QuestionScenario; label: string }[] = [
  { label: 'Four questions', scenario: 'questions' },
  { label: 'One question', scenario: 'one' },
  { label: 'Changed while open', scenario: 'changed' },
  { label: 'Offline', scenario: 'offline' },
  { label: 'Send refused', scenario: 'refused' },
  { label: 'No next question', scenario: 'last' },
];

export function QuestionWalkthroughKit() {
  const [open, setOpen] = useState<QuestionScenario | null>(null);
  return (
    <Section title="Question walkthrough">
      <p className="m-0 text-meta text-ink-dim">
        The walkthrough’s real view over a fixture task. Each button opens it in one state; Send
        takes a moment, then shows the done screen.
      </p>
      <div className="flex flex-wrap gap-2">
        {SCENARIOS.map(({ scenario, label }) => (
          <ActionButton
            key={scenario}
            size="sm"
            variant="outline"
            onClick={() => {
              setOpen(scenario);
            }}
          >
            {label}
          </ActionButton>
        ))}
      </div>
      {open !== null && (
        <QuestionWalkthroughDemo
          key={open}
          scenario={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </Section>
  );
}
