// A page that opens the console's real Form sheet forms, Notice, Walkthrough,
// Needs you deck, Needs you page, and Tasks list in Chromium, for the layout checks a DOM
// without layout cannot make (form-sheet-focus.test.ts, walkthrough-layer.test.ts,
// feed-deck.test.ts, needs-you-deck.test.ts, needs-you-page.test.ts,
// list-page.test.ts, fit-segments.test.ts, record-picker-edge.test.ts), the
// shell's phone touch targets (touch-targets.test.ts), the drawer's Jump to
// (drawer-jump.test.ts), and the body and label line heights (type-rhythm.test.ts).
import { useEffect, useId, useState } from 'react';
import { createRoot } from 'react-dom/client';

import {
  FormField,
  FormGroup,
  FormSheet,
  FormTextArea,
  FormTextInput,
} from '../../src/components/patterns/form-sheet';
import { NoticeHost, toast } from '../../src/components/patterns/notice';
import {
  Walkthrough,
  WalkthroughBack,
  WalkthroughBar,
  WalkthroughBarLine,
  WalkthroughBody,
  WalkthroughChoices,
  WalkthroughCommit,
  WalkthroughHeading,
  WalkthroughNext,
  WalkthroughNote,
  WalkthroughRow,
} from '../../src/components/patterns/walkthrough';
import { T3LaunchForm } from '../../src/components/t3-launch-form';
import { ActionButton } from '../../src/components/ui/action-button';
import { reachableSystem } from '../../src/test/t3-fixtures';
import { DeckPage } from './deck-page';
import { EditSheetsPage } from './edit-sheets-page';
import { NeedsYouDeckPage } from './needs-you-deck-page';
import { NeedsYouPageHarness } from './needs-you-page';
import { TasksPageHarness } from './tasks-page';
import { TouchTargetsPage } from './touch-targets-page';
import { TypeRhythmPage } from './type-rhythm-page';

const params = new URLSearchParams(globalThis.location.search);
const form = params.get('form') ?? 't3';
const theme = params.get('theme') ?? 'dark';
document.documentElement.dataset.theme = theme;

/**
 * The short form the focus and style checks measure (`form=project`): two text
 * fields, then a group whose explanation describes its one button. It keeps
 * the shape the project settings form had before projects moved to their edit
 * sheet (MMR-794), so the checks still measure the Form sheet on a short body.
 */
function ShortForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const explanationId = useId();
  return (
    <FormSheet
      open={open}
      onClose={onClose}
      title="Project settings"
      context={
        <>
          Project key <span className="ml-1 font-mono">MMR</span>
        </>
      }
      commitLabel="Save"
      onCommit={onClose}
    >
      <FormField label="Title">
        <FormTextInput name="title" defaultValue="Mimir" />
      </FormField>
      <FormField label="Description" optional>
        <FormTextArea
          name="description"
          defaultValue="The work tool: tasks, the work hierarchy, and frozen artifacts."
        />
      </FormField>
      <FormGroup
        title="Lifecycle"
        explanationId={explanationId}
        explanation="Archiving freezes the project and hides it everywhere by default — board, picker, tasks, attention. Unarchive it from its page, which the project switcher lists under Archived. Reversible any time; nothing is deleted."
      >
        <ActionButton
          size="form"
          variant="formOutline"
          aria-describedby={explanationId}
          onClick={onClose}
          className="-mt-1 self-start"
        >
          Archive project
        </ActionButton>
      </FormGroup>
    </FormSheet>
  );
}

function Harness() {
  const [open, setOpen] = useState(true);
  const close = () => {
    setOpen(false);
  };
  if (form === 'seed-filter' || form === 'task-edit') {
    return <EditSheetsPage sheet={form} />;
  }
  if (form === 'walkthrough') {
    return <WalkthroughPage />;
  }
  if (form === 'deck') {
    return <DeckPage />;
  }
  if (form === 'needs-you-deck') {
    return <NeedsYouDeckPage />;
  }
  if (form === 'needs-you-page') {
    return <NeedsYouPageHarness />;
  }
  if (form === 'tasks-page') {
    return <TasksPageHarness />;
  }
  if (form === 'touch-targets') {
    return <TouchTargetsPage />;
  }
  if (form === 'type-rhythm') {
    return <TypeRhythmPage />;
  }
  if (form === 'two-commit') {
    return (
      <FormSheet
        open={open}
        onClose={close}
        title="Promote seed"
        commitLabel="Promote"
        onCommit={close}
        secondaryCommit={{ label: 'Promote & open', onCommit: close }}
        note={
          <>
            The seed stays in the queue as <i>promoted</i>.
          </>
        }
      >
        <FormField label="Title">
          <FormTextInput />
        </FormField>
      </FormSheet>
    );
  }
  if (form === 'notice') {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            toast.error('T3 opened a thread but could not finish the launch', {
              action: { label: 'Retry', onClick: () => undefined },
              cancel: { label: 'Open in T3', onClick: () => undefined },
            });
          }}
        >
          Show notice
        </button>
        <NoticeHost />
      </>
    );
  }
  return (
    <main className="p-4">
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </button>
      {form === 't3' ? (
        <T3LaunchForm
          open={open}
          taskId="MMR-743"
          taskTitle={params.get('taskTitle') ?? 'Form sheet pattern'}
          systems={[reachableSystem()]}
          remembered={null}
          onLaunch={close}
          onClose={close}
        />
      ) : (
        <ShortForm open={open} onClose={close} />
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Harness />);
}

const ANSWERS = [
  { label: 'Keep the rail', value: 'keep' },
  { detail: 'Drops the rail and its tests.', label: 'Remove it on desktop', value: 'remove' },
  { label: 'Something else', value: 'custom' },
];

const QUESTIONS = ['Keep the rail beside the steps?', 'Group the refused answers?'];

/** The event a check dispatches on `window` to drop what the screen asks about, as a refresh would. */
const DROP_EVENT = 'walkthrough-drop';

/**
 * A console page under a Walkthrough opened over it: two questions, each with
 * answers and a note, then a check screen whose Send counts its writes in
 * the page's `data-writes`.
 */
function WalkthroughPage() {
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(() => QUESTIONS.map(() => 'keep'));
  const [note, setNote] = useState('');
  const [dropped, setDropped] = useState(false);
  const [writes, setWrites] = useState(0);
  useEffect(() => {
    const drop = () => {
      setDropped(true);
    };
    globalThis.addEventListener(DROP_EVENT, drop);
    return () => {
      globalThis.removeEventListener(DROP_EVENT, drop);
    };
  }, []);
  const onCheck = step === QUESTIONS.length;
  return (
    <main className="p-4" data-writes={writes}>
      <h1 className="text-page">The page beneath</h1>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Walkthrough
          title="Deliver the console"
          progress={onCheck ? 'Check and send' : `${String(step + 1)} of 2`}
          steps={{ count: 3, current: step }}
          closeLabel="Close the walkthrough"
          onClose={() => setOpen(false)}
          screen={String(step)}
          aside={<nav aria-label="Decisions" className="w-[300px] max-md:hidden" />}
        >
          {onCheck ? (
            <>
              <WalkthroughBody>
                <WalkthroughHeading className="mb-3">Check your answers</WalkthroughHeading>
                <ul>
                  {QUESTIONS.map((question, index) => ({ index, question }))
                    .slice(dropped ? 1 : 0)
                    .map(({ question, index }) => (
                      <li key={question} className="flex items-start justify-between gap-3 py-4">
                        <div>
                          <p className="text-pretty">{question}</p>
                          <p>
                            Confirmed {ANSWERS.find(({ value }) => value === answers[index])?.label}
                          </p>
                        </div>
                        <button type="button" onClick={() => setStep(index)}>
                          Change
                        </button>
                      </li>
                    ))}
                </ul>
              </WalkthroughBody>
              <WalkthroughBar>
                <WalkthroughRow back={<WalkthroughBack onClick={() => setStep(step - 1)} />}>
                  <WalkthroughCommit
                    pendingLabel="Sending…"
                    onCommit={() => {
                      setWrites((count) => count + 1);
                    }}
                  >
                    Send 2 answers
                  </WalkthroughCommit>
                </WalkthroughRow>
              </WalkthroughBar>
            </>
          ) : (
            <>
              <WalkthroughBody>
                <WalkthroughHeading className="mb-3">{QUESTIONS[step]}</WalkthroughHeading>
                <p>It took Keep the rail and kept building.</p>
                {dropped ? (
                  <p role="status" className="mt-5">
                    This decision no longer waits on you
                  </p>
                ) : (
                  <WalkthroughChoices
                    label={`Your answer to MMR-q${String(step + 1)}`}
                    choices={ANSWERS}
                    value={answers[step]}
                    onChange={(value) =>
                      setAnswers((current) =>
                        current.map((answer, index) => (index === step ? value : answer)),
                      )
                    }
                  />
                )}
              </WalkthroughBody>
              <WalkthroughBar>
                <WalkthroughBarLine>Confirming changes nothing.</WalkthroughBarLine>
                <WalkthroughRow
                  back={<WalkthroughBack disabled={step === 0} onClick={() => setStep(step - 1)} />}
                  note={
                    !dropped && (
                      <WalkthroughNote
                        label="Add a note for the agent (optional)"
                        placeholder="Add a note for the agent (optional)"
                        value={note}
                        onChange={setNote}
                      />
                    )
                  }
                >
                  <WalkthroughNext onClick={() => setStep(step + 1)}>
                    {step === QUESTIONS.length - 1 ? 'Confirm and review' : 'Confirm and continue'}
                  </WalkthroughNext>
                </WalkthroughRow>
              </WalkthroughBar>
            </>
          )}
        </Walkthrough>
      )}
    </main>
  );
}
