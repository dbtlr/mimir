import type { BriefPiece, EngineBrief } from '@mimir/contract';
import { isBlankText } from '@mimir/helpers';
import { useId, useState } from 'react';

import { browserTimeZone } from '../api/queries';
import { useLaunchPieceT3 } from '../api/t3-queries';
import { briefDay } from '../lib/brief';
import { cn } from '../lib/cn';
import type { HeldAttempt, HeldAttempts } from '../lib/t3-attempt';
import { launchDefaults, recallChoice } from '../lib/t3-defaults';
import { FormField, FormGrowTextArea } from './patterns/form-sheet';
import { T3LaunchForm } from './t3-launch-form';
import { ThreadStartMissing, messageTooLong, useStartThread, useThreadStart } from './thread-start';
import type { ReachableSystem, ThreadStartWords } from './thread-start';
import { ActionButton, HELD_OUTLINE } from './ui/action-button';

/*
 * A daily brief piece's action. The button, labelled with the action statement, opens the
 * action drawer: Launch in T3's Form sheet titled with the statement, the
 * action prompt shown whole in an editable field before the launch settings.
 * Start thread sends exactly the text in the field as a new T3 thread's first
 * message, titled with the statement; nothing is filed on the board. When T3
 * cannot start a thread, the button is disabled and a line under it says what
 * is missing, as Start in T3's row does, with Reconnect T3 or Try again where
 * the console can mend it.
 */

const PIECE_WORDS: ThreadStartWords = {
  again: 'Start thread again',
  goal: 'start a thread',
  gone: 'This piece no longer has an action to start.',
  orAgain: 'start again',
  text: 'prompt',
};

/**
 * The drawer for one opening: its own copy of the prompt and its note.
 * `attempts` reads and keeps the attempt a retry reuses, held by the button
 * across openings (and above a pager's remounts), so a start sent again
 * unchanged after T3 did not answer reaches the same thread.
 */
function PieceSheet({
  brief,
  index,
  piece,
  open,
  systems,
  origin,
  attempts,
  onClose,
}: {
  brief: EngineBrief;
  index: number;
  piece: BriefPiece & { action_statement: string };
  open: boolean;
  systems: ReachableSystem[];
  origin: string | null;
  attempts: { held: () => HeldAttempt | null; keep: (attempt: HeldAttempt | null) => void };
  onClose: () => void;
}) {
  const project = brief.project_key;
  const [text, setText] = useState(piece.action_prompt ?? '');
  const launch = useLaunchPieceT3();
  const { failure, start } = useStartThread({
    attempts,
    launch: (input) => launch.mutateAsync({ ...input, brief: brief.id, piece: index + 1 }),
    origin,
    project,
    words: PIECE_WORDS,
  });
  const remembered = recallChoice(project);
  const tooLong = messageTooLong(text, 'prompt');

  return (
    <T3LaunchForm
      open={open}
      systems={systems}
      remembered={remembered}
      initialEnvironmentId={launchDefaults(systems, remembered)?.environmentId}
      onClose={onClose}
      onLaunch={async (choice) => {
        await start(choice, text);
      }}
      sheet={{
        commitLabel: 'Start thread',
        context: (
          <>
            From the brief <span className="font-mono">{brief.id}</span>,{' '}
            {briefDay(brief, browserTimeZone())}
          </>
        ),
        lead: (
          <FormField
            label="Prompt"
            help="Sent as the thread’s first message, as it reads here."
            error={tooLong}
          >
            <FormGrowTextArea
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </FormField>
        ),
        leadReady: !isBlankText(text) && tooLong === undefined,
        note: failure ?? 'Starts a new T3 thread. Nothing is filed on the board.',
        noteTone: failure === null ? 'default' : 'error',
        title: piece.action_statement,
      }}
    />
  );
}

/**
 * A piece's action: the button and its drawer, or nothing for a piece with no
 * action. `look` is where it sits: under the piece on the page (`page`), or
 * between Previous and Next in the paged reader's bar (`bar`), where its
 * label wraps.
 */
export function PieceAction({
  brief,
  index,
  look,
  attempts,
}: {
  brief: EngineBrief;
  index: number;
  look: 'page' | 'bar';
  /** The attempts held above the button, so a pager that remounts it keeps them. */
  attempts: HeldAttempts;
}) {
  const piece = brief.pieces[index];
  const statement = piece?.action_statement ?? null;
  const project = brief.project_key;
  const threadStart = useThreadStart(project, statement !== null);
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const reasonId = useId();
  if (piece === undefined || statement === null) {
    return null;
  }
  // Offline, the button holds with its reason even over a cached catalog; an open
  // drawer keeps its draft and refuses at Start.
  const { origin, shown, state } = threadStart;
  const attemptKey = `${brief.id}#${index}`;
  const bar = look === 'bar';
  return (
    <div
      data-slot="piece-action"
      className={cn(
        bar ? 'flex w-full min-w-0 flex-col items-stretch' : 'mt-5 flex flex-col items-start',
      )}
    >
      <ActionButton
        size="header"
        variant="pageOutline"
        disabled={shown.kind !== 'ready'}
        aria-describedby={shown.kind === 'missing' ? reasonId : undefined}
        onClick={() => {
          setOpening((count) => count + 1);
          setOpen(true);
        }}
        className={cn(
          // A long identifier breaks inside the label rather than running past the slot.
          // Held without T3, the statement stays readable: the held outline, not a fade.
          'whitespace-normal wrap-anywhere',
          HELD_OUTLINE,
          bar ? 'w-full py-2.5 text-center' : 'max-w-full text-left',
        )}
      >
        {statement}
      </ActionButton>
      <ThreadStartMissing
        id={reasonId}
        start={threadStart}
        className={bar ? 'mt-1 text-center' : 'mt-2'}
      />
      {opening > 0 && state.kind === 'ready' && (
        <PieceSheet
          key={opening}
          brief={brief}
          index={index}
          piece={{ ...piece, action_statement: statement }}
          open={open}
          systems={state.systems}
          origin={origin ?? null}
          attempts={{
            held: () => attempts.get(attemptKey) ?? null,
            keep: (attempt) => {
              if (attempt === null) {
                attempts.delete(attemptKey);
              } else {
                attempts.set(attemptKey, attempt);
              }
            },
          }}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
