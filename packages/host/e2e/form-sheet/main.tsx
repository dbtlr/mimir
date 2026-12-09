// A page that opens the console's real Form sheet forms, Notice, Walkthrough,
// Needs you deck, Needs you page, and Tasks list in Chromium, for the layout checks a DOM
// without layout cannot make (form-sheet-focus.test.ts, walkthrough-layer.test.ts,
// feed-deck.test.ts, feed-spacing.test.ts, needs-you-deck.test.ts, needs-you-page.test.ts,
// list-page.test.ts, artifact-kind-overflow.test.ts, fit-segments.test.ts, record-picker-edge.test.ts,
// control-invalid-edge.test.ts, selected-card-edge.test.ts, now-stop-focus.test.ts,
// preview-panel.test.ts, preview-drawer.test.ts, finished-row-wrap.test.ts, brief-reader.test.ts,
// offline-demotion.test.ts, inbox-page.test.ts, record-trail.test.ts,
// section-see-all.test.ts), loading lines on a card, a drawer, and Settings ›
// Devices (skeleton-line.test.ts) and its Enter a code's edge (settings-devices-edge.test.ts),
// where a page scrolls in the shell (page-scroll.test.ts), the right sheets' last pixel column
// (right-sheet-columns.test.ts), the
// shell's phone touch targets (touch-targets.test.ts), the shell's frame under a
// notched phone's safe-area insets (safe-area-insets.test.ts), the drawer's Jump to
// (drawer-jump.test.ts), the body and label line heights (type-rhythm.test.ts), the
// theme's color-scheme under the Appearance switch (color-scheme.test.ts), and
// the Action menu's phone sheet edges (action-menu-sheet.test.ts).
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { FormField, FormSheet, FormTextInput } from '../../src/components/patterns/form-sheet';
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
import { reachableSystem } from '../../src/test/t3-fixtures';
import { ActionMenuSheetPage } from './action-menu-sheet-page';
import { ArtifactsPageHarness } from './artifacts-page';
import { AuthoringSheetPage } from './authoring-sheet-page';
import { BriefHarness } from './brief-page';
import { ColorSchemePage } from './color-scheme-page';
import { DeckPage } from './deck-page';
import { DevicesLoadingPage } from './devices-loading-page';
import { EditSheetsPage } from './edit-sheets-page';
import { FeedSpacingPage } from './feed-spacing-page';
import { FinishedRowPage } from './finished-row-page';
import { FocusQueueReturnPage } from './focus-queue-return-page';
import { InboxPageHarness } from './inbox-page';
import { InvalidEdgesPage } from './invalid-edges-page';
import { NeedsYouDeckPage } from './needs-you-deck-page';
import { NeedsYouPageHarness } from './needs-you-page';
import { NowStopPage } from './now-stop-page';
import { PreviewDrawerPage } from './preview-drawer-page';
import { PreviewPanelPage } from './preview-panel-page';
import { RecordTrailPage } from './record-trail-page';
import { RightSheetsPage } from './right-sheets-page';
import { SectionDoorsPage } from './section-doors-page';
import { SelectedCardPage } from './selected-card-page';
import { ShellFramePage } from './shell-frame-page';
import { SkeletonLinePage } from './skeleton-line-page';
import { TasksPageHarness } from './tasks-page';
import { TouchTargetsPage } from './touch-targets-page';
import { TypeRhythmPage } from './type-rhythm-page';

const params = new URLSearchParams(globalThis.location.search);
const form = params.get('form') ?? 't3';
const theme = params.get('theme') ?? 'dark';
document.documentElement.dataset.theme = theme;

function Harness() {
  const [open, setOpen] = useState(true);
  const close = () => {
    setOpen(false);
  };
  if (
    form === 'seed-filter' ||
    form === 'task-edit' ||
    form === 'container-edit' ||
    form === 'project'
  ) {
    return <EditSheetsPage sheet={form} />;
  }
  if (form === 'action-menu-sheet') {
    return <ActionMenuSheetPage />;
  }
  if (form === 'authoring') {
    return <AuthoringSheetPage />;
  }
  if (form === 'walkthrough') {
    return <WalkthroughPage />;
  }
  if (form === 'deck') {
    return <DeckPage />;
  }
  if (form === 'feed-spacing') {
    return <FeedSpacingPage />;
  }
  if (form === 'finished-row') {
    return <FinishedRowPage />;
  }
  if (form === 'record-trail') {
    return <RecordTrailPage />;
  }
  if (form === 'needs-you-deck') {
    return <NeedsYouDeckPage />;
  }
  if (form === 'focus-queue-return') {
    return <FocusQueueReturnPage />;
  }
  if (form === 'needs-you-page') {
    return <NeedsYouPageHarness />;
  }
  if (form === 'inbox-page') {
    return <InboxPageHarness />;
  }
  if (form === 'now-stop') {
    return <NowStopPage />;
  }
  if (form === 'preview-panel') {
    return <PreviewPanelPage />;
  }
  if (form === 'preview-drawer') {
    return <PreviewDrawerPage />;
  }
  if (form === 'brief') {
    return <BriefHarness />;
  }
  if (form === 'artifacts-page') {
    return <ArtifactsPageHarness />;
  }
  if (form === 'tasks-page') {
    return <TasksPageHarness />;
  }
  if (form === 'touch-targets') {
    return <TouchTargetsPage />;
  }
  if (form === 'section-doors') {
    return <SectionDoorsPage />;
  }
  if (form === 'shell-frame') {
    return <ShellFramePage />;
  }
  if (form === 'selected-card') {
    return <SelectedCardPage />;
  }
  if (form === 'invalid-edges') {
    return <InvalidEdgesPage />;
  }
  if (form === 'content-prose' || form === 'content-rows' || form === 'form-long') {
    return <RightSheetsPage sheet={form} />;
  }
  if (form === 'skeleton-line') {
    return <SkeletonLinePage />;
  }
  if (form === 'devices-loading') {
    return <DevicesLoadingPage />;
  }
  if (form === 'color-scheme') {
    return <ColorSchemePage />;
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
      <T3LaunchForm
        open={open}
        taskId="MMR-743"
        taskTitle={params.get('taskTitle') ?? 'Form sheet pattern'}
        systems={[reachableSystem()]}
        remembered={null}
        onLaunch={close}
        onClose={close}
      />
    </main>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<Harness />);
}

/** Long enough to run past three lines at the 440 measure, and to make a screen of three overflow at 1280 x 800. */
const LONG_DETAIL =
  'The rail lists every decision of the set beside the step, with the answer chosen so far, so the operator sees what is left without leaving the question. It costs 300 pixels of the width, which a phone does not have, and it repeats the progress the header already shows. Removing it leaves the header as the only place that says how far along the set is, and the check step as the only place that lists the answers together.';

/** `?details=long` gives every option a long detail, so the body overflows and a clamp would show. */
const ANSWERS =
  params.get('details') === 'long'
    ? [
        { detail: LONG_DETAIL, label: 'Keep the rail', value: 'keep' },
        { detail: LONG_DETAIL, label: 'Remove it on desktop', value: 'remove' },
        { detail: LONG_DETAIL, label: 'Remove it everywhere', value: 'remove-all' },
        { label: 'Something else', value: 'custom' },
      ]
    : [
        { label: 'Keep the rail', value: 'keep' },
        {
          detail: 'Drops the rail\nand its tests.',
          label: 'Remove it on desktop',
          value: 'remove',
        },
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
