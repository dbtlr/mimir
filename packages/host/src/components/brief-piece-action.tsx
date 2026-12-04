import type { BriefPiece, EngineBrief } from '@mimir/contract';
import { codePointLength, isBlankText } from '@mimir/helpers';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { isEngineRefusal } from '../api/errors';
import type { T3Catalog, T3PieceLaunchResult, T3System } from '../api/fns/t3';
import { browserTimeZone } from '../api/queries';
import {
  T3_START_OFFLINE,
  t3CatalogQuery,
  t3OriginQuery,
  useConnectT3,
  useLaunchPieceT3,
} from '../api/t3-queries';
import { briefDay } from '../lib/brief';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
import { attemptFor } from '../lib/t3-attempt';
import type { HeldAttempt, HeldAttempts } from '../lib/t3-attempt';
import { launchDefaults, recallChoice, rememberChoice } from '../lib/t3-defaults';
import type { LaunchChoice } from '../lib/t3-defaults';
import { T3_PIECE_MESSAGE_LIMIT } from '../server/t3-states';
import { FormField, FormGrowTextArea } from './patterns/form-sheet';
import { toast } from './patterns/notice';
import { openAction } from './t3-launch-answers';
import { T3LaunchForm } from './t3-launch-form';
import { ActionButton, HELD_OUTLINE } from './ui/action-button';

/*
 * A daily brief piece's action (ADR 0048; ADR 0040 and ADR 0019, MMR-870
 * refinements). The button, labelled with the action statement, opens the
 * action drawer: Launch in T3's Form sheet titled with the statement, the
 * action prompt shown whole in an editable field before the launch settings.
 * Start thread sends exactly the text in the field as a new T3 thread's first
 * message, titled with the statement; nothing is filed on the board. When T3
 * cannot start a thread, the button is disabled and a line under it says what
 * is missing, as Start in T3's row does, with Reconnect T3 or Try again where
 * the console can mend it.
 */

type ReachableSystem = Extract<T3System, { status: 'reachable' }>;

/** What the button can do now: open the drawer, wait for T3's read, or say what is missing. */
export type PieceStartState =
  | { kind: 'ready'; systems: ReachableSystem[] }
  | { kind: 'waiting' }
  | { kind: 'missing'; reason: string; mend?: 'reconnect' | 'reread' };

const NOT_SET_UP = 'Starting a thread needs T3, which is not set up on this host.';

/**
 * The button's state from the Open in T3 origin (undefined while unread) and
 * the project's catalog. Offline, a catalog not already read says so.
 */
/** Why a piece's action waits while the browser is offline. */
const OFFLINE_REASON = 'You’re offline. A thread can start once you’re back.';

export function pieceStartState(
  origin: string | null | undefined,
  catalog: { data: T3Catalog | undefined; isError: boolean },
  online: boolean,
): PieceStartState {
  const { data } = catalog;
  if (data === undefined && !online) {
    return { kind: 'missing', reason: OFFLINE_REASON };
  }
  if (origin === null) {
    return { kind: 'missing', reason: NOT_SET_UP };
  }
  if (data === undefined) {
    return catalog.isError
      ? { kind: 'missing', mend: 'reread', reason: 'T3 didn’t answer.' }
      : { kind: 'waiting' };
  }
  switch (data.state) {
    case 'unconfigured': {
      return { kind: 'missing', reason: NOT_SET_UP };
    }
    case 'misconfigured': {
      return { kind: 'missing', reason: `T3 is not set up: ${data.setting} is ${data.problem}.` };
    }
    case 'disconnected': {
      return { kind: 'missing', mend: 'reconnect', reason: 'The T3 connection ended.' };
    }
    case 'unreachable': {
      return { kind: 'missing', mend: 'reread', reason: 'T3 didn’t answer.' };
    }
    case 'connected': {
      if (data.noRemote) {
        return {
          kind: 'missing',
          reason: 'T3 can’t start a thread: this project has no git remote.',
        };
      }
      const systems = data.systems.filter(
        (system): system is ReachableSystem =>
          system.status === 'reachable' && system.projects.length > 0,
      );
      return systems.length === 0
        ? { kind: 'missing', reason: 'T3 can’t start a thread: no T3 system has this project.' }
        : { kind: 'ready', systems };
    }
    default: {
      const unexpected: never = data;
      return unexpected;
    }
  }
}

/** The footer note for a start that did not start a thread: what happened and what to do. */
export function pieceStartFailure(answer: Exclude<T3PieceLaunchResult, { state: 'launched' }>) {
  switch (answer.state) {
    case 'unreachable': {
      return 'T3 didn’t answer. Start thread again to retry.';
    }
    case 'refused': {
      return 'T3 refused the thread. Change the settings or start again.';
    }
    case 'disconnected': {
      return 'The T3 connection ended. Reconnect T3 to start a thread.';
    }
    case 'misconfigured': {
      return `T3 is not set up: ${answer.setting} is ${answer.problem}.`;
    }
    case 'unconfigured': {
      return 'T3 is not configured.';
    }
    case 'invalid': {
      switch (answer.field) {
        case 'attempt': {
          return 'This start could not be sent. Start thread again.';
        }
        case 'piece': {
          return 'This piece no longer has an action to start.';
        }
        case 'message': {
          return 'The prompt is empty, too long, or holds hidden characters, such as zero-width characters or an emoji joined by one.';
        }
        case 'branch': {
          return 'The branch name is not valid.';
        }
        default: {
          return 'T3’s options changed. Check the settings.';
        }
      }
    }
    default: {
      const unexpected: never = answer;
      return unexpected;
    }
  }
}

/** Thrown to keep the sheet open after a start that did not start a thread. */
class NotStartedError extends Error {
  override name = 'NotStartedError';
}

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
  const [failure, setFailure] = useState<string | null>(null);
  const launch = useLaunchPieceT3();
  const remembered = recallChoice(project);
  const length = codePointLength(text);
  const tooLong = length > T3_PIECE_MESSAGE_LIMIT;

  async function start(choice: LaunchChoice) {
    const next = attemptFor(attempts.held(), JSON.stringify([choice, text]));
    const input = {
      ...choice,
      attempt: next.attempt,
      brief: brief.id,
      message: text,
      piece: index + 1,
    };
    let answer: T3PieceLaunchResult;
    try {
      answer = await launch.mutateAsync(input);
    } catch (error) {
      if (
        isEngineRefusal(error) ||
        (error instanceof Error && error.message === T3_START_OFFLINE)
      ) {
        // Refused before any thread could start: say why. An attempt held from
        // an earlier start the host did not answer stays, as that start may have
        // reached T3.
        setFailure(error.message);
        throw new NotStartedError('refused', { cause: error });
      }
      // The request may have reached the host: a retry keeps the attempt.
      attempts.keep(next);
      setFailure('The host didn’t answer. Start thread again to retry.');
      throw error;
    }
    attempts.keep(answer.state === 'unreachable' ? next : null);
    if (answer.state !== 'launched') {
      setFailure(pieceStartFailure(answer));
      throw new NotStartedError(answer.state);
    }
    rememberChoice(project, choice);
    const action =
      origin === null
        ? undefined
        : openAction(origin, {
            harness: 't3',
            host: answer.environmentId,
            session: answer.threadId,
          });
    toast.success(`Thread started on ${answer.label}.`, action === undefined ? {} : { action });
  }

  return (
    <T3LaunchForm
      open={open}
      systems={systems}
      remembered={remembered}
      initialEnvironmentId={launchDefaults(systems, remembered)?.environmentId}
      onClose={onClose}
      onLaunch={start}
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
            error={
              tooLong
                ? `At most ${T3_PIECE_MESSAGE_LIMIT.toLocaleString('en-GB')} characters. This prompt has ${length.toLocaleString('en-GB')}.`
                : undefined
            }
          >
            <FormGrowTextArea
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </FormField>
        ),
        leadReady: !isBlankText(text) && !tooLong,
        note: failure ?? 'Starts a new T3 thread. Nothing is filed on the board.',
        noteTone: failure === null ? 'default' : 'error',
        title: piece.action_statement,
      }}
    />
  );
}

/** A text button under the action that mends what is missing: Reconnect T3, Try again. */
function MendButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative ml-1 rounded-sm font-medium text-accent-foreground underline underline-offset-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent disabled:text-ink-dim disabled:no-underline',
        // The hit area: 44 tall on a phone, 36 from 768, around the 20 line.
        "after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] md:after:-inset-y-2",
      )}
    >
      {label}
    </button>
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
  const online = useBrowserOnline();
  const originRead = useQuery({ ...t3OriginQuery, enabled: statement !== null });
  const origin = originRead.data?.origin;
  // T3 is another service, so its catalog is read on mount and on demand, not polled.
  const catalogRead = useQuery({
    ...t3CatalogQuery(project),
    enabled: statement !== null && origin !== null && origin !== undefined,
    refetchInterval: false,
  });
  // An origin read that failed first stands in for the catalog, so Try again reads it again.
  const catalog =
    origin === undefined && originRead.isError
      ? {
          data: undefined,
          isError: true,
          isFetching: originRead.isFetching,
          refetch: () => originRead.refetch(),
        }
      : catalogRead;
  const connect = useConnectT3((answer) => {
    toast.error(
      answer.state === 'misconfigured'
        ? `T3 is not set up: ${answer.setting} is ${answer.problem}.`
        : 'Connect T3 is not available.',
    );
  });
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const reasonId = useId();
  if (piece === undefined || statement === null) {
    return null;
  }
  const state = pieceStartState(origin, catalog, online);
  // Offline, the button holds with its reason even over a cached catalog; an open
  // drawer keeps its draft and refuses at Start (ADR 0013 §5).
  const shown: PieceStartState =
    !online && state.kind === 'ready' ? { kind: 'missing', reason: OFFLINE_REASON } : state;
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
      {shown.kind === 'missing' && (
        <p
          id={reasonId}
          className={cn(
            'm-0 text-meta leading-5 text-pretty text-ink-dim',
            bar ? 'mt-1 text-center' : 'mt-2',
          )}
        >
          {shown.reason}
          {shown.mend === 'reconnect' && (
            <MendButton
              label="Reconnect T3"
              disabled={!online || connect.isPending}
              onClick={() => {
                connect.mutate();
              }}
            />
          )}
          {shown.mend === 'reread' && (
            <MendButton
              label="Try again"
              disabled={!online || catalog.isFetching}
              onClick={() => void catalog.refetch()}
            />
          )}
        </p>
      )}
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
