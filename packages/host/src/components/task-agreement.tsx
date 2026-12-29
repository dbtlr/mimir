import type { EngineNode, TaskPickup } from '@mimir/contract';
import {
  onlineManager,
  useIsFetching,
  useIsMutating,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { refusedByHost } from '../api/errors';
import type { T3LaunchInput, T3LaunchResult } from '../api/fns/t3';
import { taskWrites } from '../api/node-mutations';
import { nodeQuery } from '../api/node-queries';
import { pickupQuery, rereadPickup, useAnswerPickup } from '../api/pickup-queries';
import { launchKey, t3CatalogQuery, t3OriginQuery, useLaunchT3 } from '../api/t3-queries';
import {
  agreementWords,
  answersOffered,
  isAsShown,
  mayBegin,
  movedBetween,
  nothingShown,
  showsAgreement,
  standingOf,
  taskText,
  wordsRead,
} from '../lib/agreement';
import type { MovedPickup, WordsOnScreen } from '../lib/agreement';
import { useBrowserOnline } from '../lib/connectivity';
import { useFocusHandoff } from '../lib/focus-main';
import {
  carryLaunchAttempt,
  dropLaunchAttempt,
  keepLaunchAttempt,
  keepStoppedLaunch,
  launchAttempt,
  sendingLaunch,
  stoppedLaunch,
  unheardStop,
  unsendLaunch,
  useLaunchAttempt,
  useStoppedLaunch,
} from '../lib/launch-attempts';
import type { LaunchAttempt, LaunchStop, ShownPickup } from '../lib/launch-attempts';
import type { AnswerOutcome, PickupAnswer } from '../lib/pickup-answer';
import { projectKeyOf } from '../lib/project-key';
import { STATE_MARKS } from '../lib/state-marks';
import { newAttempt } from '../lib/t3-attempt';
import { rememberChoice } from '../lib/t3-defaults';
import type { LaunchChoice } from '../lib/t3-defaults';
import { AgreementFacts } from './agreement-parts';
import { AgreementSheet, movedTitle } from './agreement-sheet';
import type { SheetOpening } from './agreement-sheet';
import { Mono } from './mono';
import { OpenInT3 } from './open-in-t3';
import { Facts } from './patterns/facts';
import { toast } from './patterns/notice';
import {
  BannerActions,
  BannerFacts,
  BannerText,
  StateBanner,
  pointAtBanner,
} from './patterns/state-banner';
import { announceLaunch, openAction } from './t3-launch-answers';
import { canLaunchOnT3, launchableSystems } from './t3-launch-control';
import { ActionButton } from './ui/action-button';
import { StateMark } from './ui/state-mark';

/*
 * A task on a project whose workflow is on (MMR-1211): where it stands with
 * its agreement, the sheet that answers it, and a launch in T3 that names the
 * version the operator was shown. A project whose workflow is off has no
 * pickup, and none of this shows, but for a thread its task was queued for
 * before the switch and that still has to be told.
 */

export type TaskAgreement = {
  pickup: TaskPickup;
  /** The launch this task still has to finish. */
  attempt: LaunchAttempt | undefined;
  /** A launch is on its way to T3. */
  launching: boolean;
  /** An answer, or another write to the task, is on its way. */
  answering: boolean;
  offline: boolean;
  /** T3 can take the task from here now. */
  launches: boolean;
  /** The version a press names: the one the operator has been shown. */
  shown: TaskPickup;
  /** This view does not show the task's description yet, so nothing here may launch it. */
  unread: boolean;
  /** The operator has just edited the task here, so the version it became is one they have seen. */
  catchUp: () => void;
  review: (opener: HTMLElement | null) => void;
  /** Lets the approved version on screen begin. */
  begin: (opener: HTMLElement | null) => void;
  launch: (choice: LaunchChoice, label: string, shown: TaskPickup) => void;
  retry: () => void;
  onDismiss: () => void;
};

/**
 * A launch that queued its task, or may have, before the project's workflow went off. Its
 * Retry only ever tells the thread: it opens none, queues nothing, and permits nothing.
 */
export type PendingLaunch = Pick<TaskAgreement, 'launching' | 'offline' | 'onDismiss' | 'retry'> & {
  attempt: LaunchAttempt;
  pickup?: undefined;
};

/**
 * The launch a task still has to finish, as the board now stands. A task that
 * is queued can still have a thread to tell: nothing says it was, after a
 * reservation or a host that never answered. Once an agent has started it, the
 * launch is done, and once the board takes back a reservation it has shown,
 * there is nothing left to tell. One whose task went to another session says so.
 */
function openAttempt(
  attempt: LaunchAttempt | undefined,
  { lifecycle, session }: Pick<EngineNode, 'lifecycle' | 'session'>,
): LaunchAttempt | undefined {
  if (attempt?.reserved === true && lifecycle === 'todo') {
    return undefined;
  }
  if (attempt === undefined || lifecycle === 'todo' || attempt.stop === 'taken') {
    return attempt;
  }
  const queued = lifecycle === 'queued';
  if (attempt.thread === undefined) {
    // The thread that holds the task may be this launch's, which only the host can tell.
    return queued && attempt.stop === 'unheard' ? attempt : undefined;
  }
  if (session !== attempt.thread.threadId) {
    return { ...attempt, stop: 'taken' };
  }
  if (queued && attempt.stop === 'unsure') {
    return { ...attempt, stop: 'untold' };
  }
  return queued && (attempt.stop === 'untold' || attempt.stop === 'unheard') ? attempt : undefined;
}

/** Whether the board shows the task queued for this launch's thread, or for the only thread it can be. */
const isReserved = (
  { input, stop, thread }: LaunchAttempt,
  { harness, host, lifecycle, session }: EngineNode,
): boolean =>
  lifecycle === 'queued' &&
  (thread === undefined
    ? stop === 'unheard' && harness === 't3' && host === input.environmentId
    : session === thread.threadId);

/**
 * What is left of a launch with no workflow to finish it under: a thread that holds
 * the task and was not told, or one another session took the task from. A task that
 * waits to start has neither, so it starts as any other.
 */
const leftToTell = (
  visible: LaunchAttempt | undefined,
  node: EngineNode,
): LaunchAttempt | undefined =>
  visible !== undefined &&
  showsAgreement(node) &&
  node.lifecycle !== 'todo' &&
  (visible.stop === 'taken' || isReserved(visible, node))
    ? visible
    : undefined;

/** How a launch that did not finish is kept, or undefined for an answer that leaves nothing to finish. */
function stopOf(
  answer: T3LaunchResult,
  again: boolean,
): Pick<LaunchAttempt, 'refusal' | 'stop' | 'thread'> | undefined {
  const thread =
    'threadId' in answer
      ? {
          environmentId: answer.environmentId,
          label: answer.label,
          threadId: answer.threadId,
        }
      : undefined;
  switch (answer.state) {
    case 'unreachable': {
      return { stop: 'lost' };
    }
    case 'not_queued': {
      return { refusal: answer.message, stop: 'unqueued', ...(thread && { thread }) };
    }
    case 'unconfirmed': {
      return { stop: 'unsure', ...(thread && { thread }) };
    }
    case 'untold': {
      return { stop: 'untold', ...(thread && { thread }) };
    }
    case 'taken': {
      return answer.thread && { stop: 'taken', thread: answer.thread };
    }
    case 'changed': {
      // The first press stopped before T3, so nothing is left to finish. A Retry's thread may exist.
      return answer.thread === undefined && !again
        ? undefined
        : { stop: 'changed', thread: answer.thread };
    }
    default: {
      return undefined;
    }
  }
}

/** What a Retry says once the board has taken its reservation back. */
const cancelledWords = (id: string) =>
  `${id} is no longer queued for that thread, so nothing was sent.`;

/** Whether T3 could not be asked, which leaves an earlier launch as it was. */
const unasked = ({ state }: T3LaunchResult) =>
  state === 'disconnected' || state === 'misconfigured' || state === 'unconfigured';

/** What an answer recorded, as its Notice says it. */
function answeredWords(id: string, { action }: PickupAnswer, before: TaskPickup): string {
  if (action === 'approve_and_start' && mayBegin(before)) {
    return 'Merge terms saved.';
  }
  return action === 'approve'
    ? 'Approved for later. It can’t begin yet.'
    : `Approved. ${id} may begin.`;
}

/** Whether two versions put the same thing before the operator, though something else in them moved. */
const readsAlike = (a: TaskPickup, b: TaskPickup): boolean =>
  !a.shared &&
  !b.shared &&
  nothingShown(movedBetween(a, b, 'reading')) &&
  standingOf(a) === standingOf(b) &&
  mayBegin(a) === mayBegin(b);

/**
 * The task's agreement and its launches, or undefined while its project's
 * workflow is off, and what to place over the page: the sheet. `ready` is
 * false until the read has said which. With no agreement, `pending` is the
 * launch whose thread is still to be told.
 *
 * The version a press names is the one the operator has been shown, kept here
 * apart from the poll: a newer one the page picked up in the background is
 * never what a press approves or launches. That press stops, and the sheet
 * shows what changed. Reading the sheet, or answering, moves it on. So it is
 * with the task's words, which come from another read than the pickup's: a
 * version whose words this view did not show is one the operator has not seen.
 */
export function useTaskAgreement({
  node,
  offline: hostOffline,
  onStop,
  openTask,
  words = node,
}: {
  node: EngineNode;
  offline: boolean;
  /** Told as a launch stops, for a page whose Work tab, which says so, may not show. */
  onStop?: () => void;
  /** Opens the task's page, for a view of the task that is not that page: a launch that stops says so there. */
  openTask?: () => void;
  /** The task's words as this view shows them, when `node` is not the read they come from. */
  words?: WordsOnScreen;
}): {
  agreement: TaskAgreement | undefined;
  overlay: ReactNode;
  pending: PendingLaunch | undefined;
  ready: boolean;
} {
  const { id } = node;
  const project = projectKeyOf(id);
  const qc = useQueryClient();
  const online = useBrowserOnline();
  const offline = hostOffline || !online;
  const read = useQuery({ ...pickupQuery(id), enabled: showsAgreement(node) });
  const pickup = read.data ?? undefined;
  // A read that failed says nothing of the workflow: the host still refuses a launch with no version.
  const ready = !showsAgreement(node) || read.data !== undefined || read.isError;
  const attempt = useLaunchAttempt(id);
  const visible = openAttempt(attempt, node);
  const untold = pickup === undefined && ready ? leftToTell(visible, node) : undefined;
  const launchable = canLaunchOnT3(node);
  const origin =
    useQuery({ ...t3OriginQuery, enabled: pickup !== undefined || untold !== undefined }).data
      ?.origin ?? null;
  const catalog = useQuery({
    ...t3CatalogQuery(project),
    enabled: launchable && pickup !== undefined && origin !== null,
    refetchInterval: false,
  });
  const [held, setShown] = useState<ShownPickup>();
  // The inspector moves on to another task under the same hook.
  const screen = held?.pickup.agreement.id === id ? held : undefined;
  const seen = screen?.pickup;
  // The first reading on screen that is not about to be replaced: a cached one gives way at once.
  // A launch that stopped in another view of the task was over an older one: this page compares it
  // before any new choice.
  const answersHere = openTask === undefined;
  const stoppedOver = answersHere ? stoppedLaunch(id) : undefined;
  const reading = useIsFetching({ exact: true, queryKey: nodeQuery(id).queryKey }) > 0;
  const onScreen = wordsRead(words);
  const settledWords = reading ? undefined : onScreen;
  const first = seen === undefined && (!read.isFetching || stoppedOver !== undefined);
  if (pickup !== undefined && first) {
    setShown(stoppedOver ?? { pickup, words: settledWords });
  } else if (pickup !== undefined && screen !== undefined) {
    const next =
      screen.pickup !== pickup && readsAlike(screen.pickup, pickup) ? pickup : screen.pickup;
    const said = screen.words ?? settledWords;
    if (next !== screen.pickup || said !== screen.words) {
      setShown({ pickup: next, words: said });
    }
  }
  /** The operator has read this version here, words and all. */
  const setSeen = (next: TaskPickup) => {
    setShown({ pickup: next, words: taskText(next) });
  };
  const [opened, setSheet] = useState<SheetOpening>();
  const sheet = opened?.pickup.agreement.id === id ? opened : undefined;
  const [open, setOpen] = useState(false);
  const answer = useAnswerPickup(id);
  const answering = useIsMutating(taskWrites(id)) > 0;
  const launching = useIsMutating({ mutationKey: launchKey(id) }) > 0;
  const settled = attempt !== undefined && visible === undefined;
  // The console's saved copy can be older than the launch, so only a read since this load settles
  // one, and never while its own call is still to answer.
  const readAt = qc.getQueryState(nodeQuery(id).queryKey)?.dataUpdatedAt ?? 0;
  const fresh = !launching && readAt >= performance.timeOrigin;
  const done = settled && fresh;
  const confirmed =
    fresh &&
    attempt !== undefined &&
    visible !== undefined &&
    attempt.reserved !== true &&
    isReserved(attempt, node);
  useEffect(() => {
    if (done) {
      dropLaunchAttempt(id);
    }
  }, [done, id]);
  useEffect(() => {
    const last = launchAttempt(id);
    if (confirmed && last !== undefined) {
      keepLaunchAttempt(id, { ...last, reserved: true });
    }
  }, [confirmed, id]);

  const show = (next: Omit<SheetOpening, 'key'>) => {
    setSeen(next.pickup);
    setSheet((last) => ({ ...next, key: (last?.key ?? 0) + 1 }));
    setOpen(true);
  };

  /** Reads the board and shows what changed since `before`. The press that led here did nothing. */
  const showMoved = async (
    { pickup: before, words: said }: ShownPickup,
    by: MovedPickup['by'],
    opener: HTMLElement | null,
  ) => {
    let latest: TaskPickup | null;
    try {
      latest = await rereadPickup(qc, id);
    } catch {
      toast.error(
        `Couldn’t read the task again, so nothing was ${by === 'reading' ? 'recorded' : 'sent to T3'}.`,
      );
      return;
    }
    if (latest === null) {
      return;
    }
    void qc.invalidateQueries({ queryKey: nodeQuery(id).queryKey });
    // What was on screen can differ from the pickup it was read beside. Then it is what was shown.
    const moved = movedBetween(
      before,
      latest,
      by,
      [said, onScreen].filter((text) => text !== undefined),
    );
    show({ moved, opener, pickup: latest });
  };

  /** Takes the board's version as the one shown: a banner says it moved, or the operator's own edit moved it. */
  const catchUp = async ({ ownEdit }: { ownEdit?: TaskPickup } = {}) => {
    try {
      const latest = await rereadPickup(qc, id);
      const task = qc.getQueryData(nodeQuery(id).queryKey) ?? node;
      const others =
        ownEdit !== undefined &&
        latest !== null &&
        (!nothingShown({ ...movedBetween(ownEdit, latest, 'reading'), from: undefined }) ||
          !isAsShown(latest, task));
      if (latest !== null && !others) {
        setSeen(latest);
      }
    } catch {
      // The next poll brings it, and a press meanwhile stops and says what changed.
    }
  };

  const stopped = (shown: ShownPickup, by: MovedPickup['by']) => {
    if (openTask === undefined) {
      void showMoved(shown, by, null);
    } else {
      toast.error(`${id} changed before it launched. Nothing was sent to T3.`, {
        action: {
          label: 'Open task',
          onClick: () => {
            keepStoppedLaunch(id, shown);
            openTask();
          },
        },
      });
    }
  };

  useStoppedLaunch(id, answersHere && pickup !== undefined, (before) => {
    void showMoved(before, 'launch', null);
  });

  const settle = (result: T3LaunchResult, { notifyOnly = false, ...input }: T3LaunchInput) => {
    const from = pressed.get(input.attempt);
    pressed.delete(input.attempt);
    if (from === undefined) {
      return;
    }
    const { approved, label, shown, version } = from;
    const before = launchAttempt(id);
    const context = { openTask, origin: origin ?? '', retry: () => undefined };
    if (result.state === 'launched') {
      dropLaunchAttempt(id);
      rememberChoice(project, input);
      const launched = approved
        ? `Launched on ${result.label}. ${id} is queued and may begin.`
        : `Opened on ${result.label} to groom. Nothing is approved.`;
      toast.success(notifyOnly ? 'The thread was told.' : launched, {
        action: openAction(origin ?? '', {
          harness: 't3',
          host: result.environmentId,
          session: result.threadId,
        }),
      });
      return;
    }
    const stop = stopOf(result, before !== undefined);
    if (stop === undefined) {
      const released = result.state === 'not_ready' && result.released === true;
      // An earlier try may have its thread, and even hold the task, so a refusal that can pass ends nothing.
      const waits = result.state === 'not_ready' && !released && before !== undefined;
      if (before !== undefined && (result.state === 'invalid' || result.state === 'refused')) {
        keepLaunchAttempt(id, { ...before, rejected: true });
      } else if (unasked(result) || waits) {
        unsendLaunch(id);
      } else {
        dropLaunchAttempt(id);
      }
      if (released) {
        toast.info(cancelledWords(id));
      } else if (waits) {
        toast.error(`${id} can’t be launched now. This launch is kept, so you can retry it later.`);
      } else if (result.state === 'changed' && shown !== undefined) {
        stopped({ pickup: shown, words: taskText(shown) }, 'launch');
      } else {
        announceLaunch(result, input, context);
      }
      return;
    }
    // An unanswered Retry leaves a launch as it was when its thread is known, or may hold the task.
    const known = stop.thread ?? before?.thread;
    const unanswered =
      stop.stop === 'lost' && (before?.thread !== undefined || before?.stop === 'unheard');
    const reserved = (unanswered || stop.stop === 'untold') && before?.reserved === true;
    keepLaunchAttempt(id, {
      approved,
      input: { ...input, pickupVersion: version },
      label,
      refusal: stop.refusal,
      reserved,
      shown,
      stop: unanswered ? before.stop : stop.stop,
      thread: known,
    });
    if (stop.stop === 'changed') {
      void catchUp();
    }
    if (openTask !== undefined) {
      announceLaunch(result, input, context);
    } else if (unanswered) {
      toast.error('T3 did not answer. The launch is where it was.');
    }
    onStop?.();
  };

  const mutation = useLaunchT3(settle, {
    onFault: (error, { notifyOnly: _notifyOnly, ...input }) => {
      const from = pressed.get(input.attempt);
      pressed.delete(input.attempt);
      // The host's own refusal, and a press the browser never sent, left nothing behind.
      if (from === undefined || refusedByHost(error) || !from.sent) {
        unsendLaunch(id);
        return false;
      }
      const { approved, label, shown, version } = from;
      keepLaunchAttempt(id, {
        approved,
        input: { ...input, pickupVersion: version },
        label,
        reserved: launchAttempt(id)?.reserved,
        shown,
        stop: unheardStop(id),
        thread: launchAttempt(id)?.thread,
      });
      if (openTask !== undefined) {
        toast.error(`The host didn’t answer, so ${id} may be queued.`, {
          action: { label: 'Open task', onClick: openTask },
        });
      }
      onStop?.();
      return true;
    },
    task: id,
  });

  /** Sends a launch over one version, which a reload during the call keeps with its attempt and thread. */
  const send = (input: T3LaunchInput, over: Omit<Pressed, 'sent'>, notifyOnly = false) => {
    const named = { ...input, pickupVersion: over.version };
    const sent = onlineManager.isOnline();
    pressed.set(input.attempt, { ...over, sent });
    if (sent) {
      const { approved, label } = over;
      const { reserved, thread } = launchAttempt(id) ?? {};
      sendingLaunch(id, { approved, input: named, label, reserved, thread });
    }
    mutation.mutate(notifyOnly ? { ...named, notifyOnly } : named);
  };

  /** The words shown with this version are not its own, or not read yet: the two reads disagree. */
  const otherWords = (shown: TaskPickup) =>
    !isAsShown(shown, words) || (screen?.words !== undefined && !isAsShown(shown, screen.words));

  /** The page shows another version than `shown`: one it picked up since, or with other words. */
  const outOfDate = (shown: TaskPickup) =>
    qc.getQueryData(pickupQuery(id).queryKey)?.version !== shown.version || otherWords(shown);

  const idle = () =>
    !offline && onlineManager.isOnline() && qc.isMutating({ mutationKey: launchKey(id) }) === 0;

  const record = async (shown: TaskPickup, given: PickupAnswer): Promise<AnswerOutcome> => {
    const outcome = await answer.mutateAsync({ answer: given, shown });
    if (outcome.kind === 'recorded') {
      setSeen(outcome.pickup);
      carryLaunchAttempt(id, outcome.pickup);
      toast.success(answeredWords(id, given, shown));
    } else if (outcome.kind === 'moved') {
      setSeen(outcome.latest);
    } else if (outcome.kind === 'off') {
      setOpen(false);
      toast.info('This project’s workflow is off now, so nothing was recorded.');
    }
    return outcome;
  };

  const letBegin = async (over: TaskPickup, opener: HTMLElement | null) => {
    const outcome = await record(over, { action: 'authorize' });
    if (outcome.kind === 'moved') {
      const { latest } = outcome;
      show({ moved: movedBetween(over, latest, 'reading'), opener, pickup: latest });
    } else if (outcome.kind === 'failed') {
      show({ failure: outcome.note, opener, pickup: over });
    }
  };

  const overlay = sheet !== undefined && (
    <AgreementSheet
      key={sheet.key}
      opening={sheet}
      open={open}
      offline={hostOffline}
      otherThread={node.lifecycle === 'queued' || visible !== undefined}
      onAnswer={record}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
  const shown = pickup && (seen ?? pickup);
  const onDismiss = () => {
    dropLaunchAttempt(id);
  };
  const retry = () => {
    const last = launchAttempt(id);
    if (last === undefined || !idle()) {
      return;
    }
    if (last.stop !== 'changed' || shown === undefined) {
      const { approved, input, label, shown: over } = last;
      const tells =
        shown === undefined ||
        last.stop === 'untold' ||
        last.reserved === true ||
        isReserved(last, node);
      send(input, { approved, label, shown: over, version: input.pickupVersion }, tells);
      return;
    }
    // The task moved, and the banner said so: this press is a new choice, over what the page shows.
    if (outOfDate(shown)) {
      stopped({ pickup: shown, words: screen?.words }, 'during');
      return;
    }
    send(last.input, pressedOver(shown, last.label));
  };
  if (pickup === undefined || shown === undefined) {
    const pending = untold && { attempt: untold, launching, offline, onDismiss, retry };
    return { agreement: undefined, overlay, pending, ready };
  }
  return {
    agreement: {
      answering,
      attempt: visible,
      begin: (opener) => {
        if (offline || !onlineManager.isOnline() || qc.isMutating(taskWrites(id)) > 0) {
          return;
        }
        if (otherWords(shown)) {
          void showMoved({ pickup: shown, words: screen?.words }, 'reading', opener);
          return;
        }
        void letBegin(shown, opener);
      },
      catchUp: () => void catchUp({ ownEdit: shown }),
      launch: (choice, label, version) => {
        if (!idle() || launchAttempt(id) !== undefined) {
          return;
        }
        if (outOfDate(version)) {
          stopped({ pickup: version, words: screen?.words ?? onScreen }, 'launch');
          return;
        }
        send({ ...choice, attempt: newAttempt(), task: id }, pressedOver(version, label));
      },
      launches: launchable && launchableSystems(catalog.data).length > 0,
      launching,
      offline,
      onDismiss,
      pickup,
      retry,
      review: (opener) => {
        const moved =
          visible?.stop === 'changed' && visible.input.pickupVersion !== pickup.version
            ? {
                moved:
                  visible.shown === undefined
                    ? { by: 'during' as const }
                    : movedBetween(visible.shown, pickup, 'during'),
              }
            : {};
        show({ ...moved, opener, pickup });
      },
      shown,
      unread: onScreen === undefined,
    },
    overlay,
    pending: undefined,
    ready,
  };
}

type Pressed = Pick<LaunchAttempt, 'approved' | 'label' | 'shown'> & {
  version: string;
  /** The browser was online, so the press may have reached the host. */
  sent: boolean;
};

const pressedOver = (shown: TaskPickup, label: string): Omit<Pressed, 'sent'> => ({
  approved: shown.approved,
  label,
  shown,
  version: shown.version,
});

/**
 * What each launch on its way was pressed over, by its attempt: the version on
 * screen and the system's name, which its answer is read with. It outlives the
 * page that pressed it, as the answer does.
 */
const pressed = new Map<string, Pressed>();

/** The stops whose Retry is the page's one solid button (seed MMR-s404): the header gives its own up meanwhile. */
const RETRY_LEADS: ReadonlySet<LaunchStop> = new Set([
  'lost',
  'unheard',
  'unqueued',
  'unsure',
  'untold',
]);
export const retryLeads = (launch: PendingLaunch | TaskAgreement | undefined): boolean =>
  launch?.attempt !== undefined && RETRY_LEADS.has(launch.attempt.stop);

/** The header's action on a task that waits to start, in Start's place, or undefined for the task's own. */
export function agreementAction(
  agreement: TaskAgreement | undefined,
  { hold, lifecycle }: Pick<EngineNode, 'hold' | 'lifecycle'>,
): 'begin' | 'review' | undefined {
  const waits = (lifecycle === 'todo' || lifecycle === 'queued') && (hold ?? 'none') === 'none';
  if (agreement === undefined || !waits) {
    return undefined;
  }
  const offered = answersOffered(agreement.pickup, false);
  if (offered.length === 0) {
    return undefined;
  }
  return offered.includes('authorize') ? 'begin' : 'review';
}

/** What the launch left, and what a Retry does about it. */
function stopWords(
  { input, label, refusal, shown, stop, thread }: LaunchAttempt,
  pickup: TaskPickup | undefined,
  reviews: boolean,
): { title: string; say: ReactNode } {
  const on = <Mono>{label}</Mono>;
  // A Retry names the version it was first pressed over, so another one's approval promises it nothing.
  const same = input.pickupVersion === pickup?.version;
  const again = pickup?.approved === true && same ? ' Once Retry queues it, it may begin.' : '';
  const kept =
    pickup !== undefined && mayBegin(pickup) && same
      ? ' The go-ahead you gave before still stands.'
      : again;
  switch (stop) {
    case 'lost': {
      return {
        say: `The thread may or may not have opened. Nothing was queued and no permission was given.${kept} Retry continues this same launch, so it can’t open a second thread.`,
        title: 'T3 didn’t answer',
      };
    }
    case 'unheard': {
      return {
        say: `The thread may have opened, and the task may be queued for it.${kept} Retry continues this same launch, so it can’t open a second thread or queue the task twice.`,
        title: 'The host didn’t answer',
      };
    }
    case 'unqueued': {
      return {
        say: (
          <>
            The thread on {on} is waiting and can’t begin. No permission was given.{kept}
            {refusal !== undefined && ` Mimir’s reason: ${refusal}.`}
          </>
        ),
        title: 'The thread opened, but the task isn’t queued',
      };
    }
    case 'unsure': {
      return {
        say: (
          <>
            The thread on {on} opened, then the reply was lost. Retry reads the board first and
            won’t queue or start it twice.{kept}
          </>
        ),
        title: 'The task may already be queued',
      };
    }
    case 'changed': {
      const what = shown === undefined ? 'the version there is now' : 'what changed';
      const where = `${reviews ? 'Review and approve' : 'Open agreement'} shows ${what}.`;
      const approved = pickup?.approved === true;
      const begins = approved ? ' Retry launches that version, which may then begin.' : '';
      const unapproved = approved ? '' : ' and the new version isn’t approved';
      return {
        say: (
          <>
            {thread === undefined ? (
              'The thread may or may not have opened.'
            ) : (
              <>The thread on {on} opened and is waiting.</>
            )}{' '}
            The task wasn’t queued{unapproved}. {where}
            {begins}
          </>
        ),
        title:
          shown === undefined || pickup === undefined || same
            ? 'The task changed while T3 was starting'
            : movedTitle(movedBetween(shown, pickup, 'during')),
      };
    }
    case 'taken': {
      return {
        say: (
          <>
            Your thread on {on} opened{' '}
            {pickup === undefined
              ? 'but the task isn’t queued for it.'
              : 'but has no permission, so it won’t begin.'}{' '}
            The other session holds the task.
          </>
        ),
        title: 'Another session took this task',
      };
    }
    default: {
      const begins = pickup && (mayBegin(pickup) ? ' and may begin' : ' for grooming');
      return {
        say: `The task is queued${begins ?? ''}. The thread sees that when it next reads the board, or you can tell it now.`,
        title: 'Queued, but the thread wasn’t told',
      };
    }
  }
}

/** The stops a banner has brought to the operator, so coming back to the page does not take focus to one again. */
const told = new Set<string>();

/** A launch that did not finish, and the way to finish it. */
function LaunchBanner({
  attempt,
  holder,
  launch,
  reviews,
}: {
  attempt: LaunchAttempt;
  /** The task, when no other banner opens the thread that holds it. */
  holder: EngineNode | undefined;
  launch: PendingLaunch | TaskAgreement;
  reviews: boolean;
}) {
  const { rejected = false, stop, thread } = attempt;
  const { launching, offline, onDismiss, pickup, retry } = launch;
  const { say, title } = stopWords(attempt, pickup, reviews);
  const failed = stop === 'lost' || stop === 'unheard' || stop === 'unqueued';
  const held = offline || launching;
  const banner = useRef<HTMLElement>(null);
  useFocusHandoff({ block: banner });
  const news = `${attempt.input.attempt} ${stop}`;
  const id = attempt.input.task;
  const reloaded = attempt.shown === undefined;
  useEffect(() => {
    if (told.has(news)) {
      return;
    }
    told.add(news);
    // A reload brought it back, and the page has just loaded: focus is not its to take.
    if (reloaded) {
      return;
    }
    // The press left focus on More, or on this banner's Retry. Anywhere else is the operator's own move.
    const at = document.activeElement;
    const waiting =
      at === null ||
      at === document.body ||
      at.getAttribute('aria-label') === `More actions for ${id}` ||
      banner.current?.contains(at) === true;
    if (waiting && banner.current !== null) {
      pointAtBanner(banner.current);
    }
  }, [id, news, reloaded]);
  return (
    <StateBanner
      ref={banner}
      tone="warning"
      title={title}
      dot={<StateMark mark={failed ? STATE_MARKS.signal.error : STATE_MARKS.signal.warning} />}
    >
      <BannerText>{say}</BannerText>
      {rejected && stop !== 'taken' && (
        <BannerText>
          The last Retry was turned away. If its settings can’t be put back, dismiss this launch.{' '}
          {thread === undefined
            ? 'Its thread may already exist in T3, so look there before you start another.'
            : 'Its thread stays open in T3.'}
        </BannerText>
      )}
      <BannerActions>
        {stop !== 'taken' && (
          <ActionButton
            size="header"
            variant={RETRY_LEADS.has(stop) ? 'action' : 'formOutline'}
            className="max-w-full py-2 whitespace-normal"
            aria-disabled={held ? true : undefined}
            onClick={() => {
              if (!held) {
                retry();
              }
            }}
          >
            {stop === 'untold' ? 'Tell it again' : 'Retry'}
          </ActionButton>
        )}
        {thread !== undefined && (
          <OpenInT3
            look="card"
            harness="t3"
            host={thread.environmentId}
            session={thread.threadId}
          />
        )}
        {thread === undefined && holder !== undefined && (
          <OpenInT3
            look="card"
            harness={holder.harness}
            host={holder.host}
            session={holder.session}
          />
        )}
        {(stop === 'taken' || rejected) && (
          <ActionButton
            size="header"
            variant="formOutline"
            aria-disabled={launching ? true : undefined}
            onClick={() => {
              if (!launching) {
                onDismiss();
              }
            }}
          >
            Dismiss
          </ActionButton>
        )}
      </BannerActions>
    </StateBanner>
  );
}

/** The system a task's thread is on, as T3 names it, when the console has read T3's systems. */
function useSystemName(project: string, host: string | null | undefined): string | undefined {
  const catalog = useQuery({ ...t3CatalogQuery(project), enabled: false }).data;
  const systems = catalog?.state === 'connected' ? catalog.systems : [];
  return systems.find(({ environmentId }) => environmentId === host)?.label;
}

/** A task reserved for a T3 thread that has not begun: what the thread waits for. */
function ThreadBanner({ node, pickup }: { node: EngineNode; pickup: TaskPickup }) {
  const name = useSystemName(projectKeyOf(node.id), node.host);
  const thread = (
    <>
      The thread
      {name !== undefined && (
        <>
          {' '}
          on <Mono>{name}</Mono>
        </>
      )}
    </>
  );
  const unapproved =
    'settles the task with you, then asks for one reply to agree and start. You can also approve it here.';
  const waits = pickup.approved ? 'is waiting for your go-ahead.' : unapproved;
  return (
    <StateBanner title={pickup.approved ? 'Queued for a T3 thread' : 'The grooming thread is open'}>
      <BannerText>
        {thread} {mayBegin(pickup) ? 'checks the board, then begins.' : waits}
      </BannerText>
      <BannerActions>
        <OpenInT3 look="card" harness={node.harness} host={node.host} session={node.session} />
      </BannerActions>
    </StateBanner>
  );
}

/**
 * Work's agreement banners: the launch left to finish, the thread that holds
 * the task, then where the task stands, apart from its grooming and its check
 * against the rules. The standing banner offers the agreement itself unless
 * the header does. With the workflow off only a launch still to tell its
 * thread shows, in the same place, so one on screen keeps its focus.
 */
export function TaskAgreementBanners({
  ref,
  agreement,
  node,
  pending,
}: {
  ref: RefObject<HTMLElement | null>;
  agreement: TaskAgreement | undefined;
  node: EngineNode;
  pending: PendingLaunch | undefined;
}) {
  const launch = agreement ?? pending;
  return (
    <>
      {launch?.attempt !== undefined && (
        <LaunchBanner
          attempt={launch.attempt}
          holder={agreement === undefined ? node : undefined}
          launch={launch}
          reviews={agreementAction(agreement, node) === 'review'}
        />
      )}
      {agreement !== undefined && <StandingBanners ref={ref} agreement={agreement} node={node} />}
    </>
  );
}

/** The thread that holds the task, then where the task stands. */
function StandingBanners({
  ref,
  agreement,
  node,
}: {
  ref: RefObject<HTMLElement | null>;
  agreement: TaskAgreement;
  node: EngineNode;
}) {
  const { attempt, launches, pickup, review } = agreement;
  const reviews = agreementAction(agreement, node) === 'review';
  const { say, title } = agreementWords(pickup, node, { launches: launches && !attempt });
  return (
    <>
      {attempt?.thread === undefined && node.lifecycle === 'queued' && node.harness === 't3' && (
        <ThreadBanner node={node} pickup={pickup} />
      )}
      <StateBanner ref={ref} title={title}>
        <BannerText>{say}</BannerText>
        <BannerFacts>
          <Facts>
            <AgreementFacts pickup={pickup} />
          </Facts>
        </BannerFacts>
        {!reviews && (
          <BannerActions>
            <ActionButton
              size="header"
              variant="formOutline"
              className="max-w-full py-2 whitespace-normal"
              aria-haspopup="dialog"
              onClick={(event) => {
                review(event.currentTarget);
              }}
            >
              Open agreement
            </ActionButton>
          </BannerActions>
        )}
      </StateBanner>
    </>
  );
}
