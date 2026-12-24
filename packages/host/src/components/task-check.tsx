import type { EngineNode, TaskStanding } from '@mimir/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { flushSync } from 'react-dom';

import { refusedByHost } from '../api/errors';
import { useCheckTask, useExceptTask } from '../api/guidance-mutations';
import { guidanceRulesQuery, taskGuidanceQuery } from '../api/guidance-queries';
import { nodeQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import { useBrowserOnline } from '../lib/connectivity';
import { dayName } from '../lib/day-folds';
import { focusPage } from '../lib/focus-main';
import { keepReading, lastReading } from '../lib/last-reading';
import { projectKeyOf } from '../lib/project-key';
import {
  bannerParts,
  changeTitle,
  changedFields,
  clearedProse,
  clearingTitle,
  clearingWords,
  hasMoved,
  inReadingOrder,
  marksIn,
  movedSinceShown,
  sheetParts,
  standingProse,
  standingTitle,
  textChange,
} from '../lib/task-standing';
import type { MovedCheck, RuleChange, ShownCheck, TaskGuidance } from '../lib/task-standing';
import { ago } from '../lib/time';
import { useMediaQuery } from '../lib/use-media-query';
import { HELD_REASON } from './guidance-change-parts';
import { FieldText } from './guidance-change-wording';
import { readFirst } from './guidance-edit-save';
import { LinkifiedText } from './linkified-text';
import { MarkKey, MarkedWording } from './marked-wording';
import { doneLabel } from './node-record';
import { ContentSheet, ContentSheetItem } from './patterns/content-sheet';
import { DetailParts } from './patterns/feed/detail-text';
import { DOUBLE_PRESS_MS } from './patterns/feed/double-press';
import { RowGroup } from './patterns/feed/row-group';
import { FormCheckRow } from './patterns/form-sheet';
import { Reason } from './patterns/reason';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import { DESKTOP } from './task-actions';
import { ActionButton } from './ui/action-button';
import { Skeleton } from './ui/skeleton';

/*
 * A task whose check is missing or out of date (DESIGN.md, Task page): the
 * banner that says what is held, the sheet of changed words its rows open,
 * and the dialogs that clear the check, or make an exception, with a reason. The rows and the
 * sheet show one read, so the sheet never opens before its words have loaded.
 */

/** How the task stands, read whole, and what to do while it cannot be. */
export type TaskCheckRead = {
  read: TaskGuidance | undefined;
  /** Nothing to show and nothing under way: the read failed, or waits offline. */
  failed: boolean;
  retry: () => void;
};

/**
 * The task's whole standing, once its node says there is one to read. The two
 * reads poll apart, so an answer about another state than the node's waits for
 * the next one.
 */
export function useTaskCheckRead(node: Pick<EngineNode, 'guidance' | 'id'>): TaskCheckRead {
  const state = node.guidance?.state;
  const query = useQuery({
    ...taskGuidanceQuery(node.id),
    enabled: state !== undefined && state !== 'nothing_to_check',
    select: inReadingOrder,
  });
  return {
    failed:
      query.data === undefined &&
      query.fetchStatus !== 'fetching' &&
      (query.isError || query.fetchStatus === 'paused'),
    read: query.data?.state === state ? query.data : undefined,
    retry: () => void query.refetch(),
  };
}

/** The most rows the banner holds a place for while they load. */
const PLACEHOLDERS = 5;

/** The rows' place while they load, each as tall as a door with a one-line name. */
function LoadingRows({ count }: { count: number }) {
  return (
    <div role="status" className="divide-y divide-line">
      <span className="sr-only">Loading what changed.</span>
      {Array.from({ length: Math.min(count, PLACEHOLDERS) }, (_, row) => (
        // oxlint-disable-next-line react/no-array-index-key -- placeholders have no identity
        <div key={row} aria-hidden className="flex flex-col py-3">
          <span className="flex h-5.5 items-center">
            <Skeleton variant="line" className="h-3.5 w-3/5" />
          </span>
          <span className="flex h-5 items-center">
            <Skeleton variant="line" className="h-2.5 w-2/5" />
          </span>
        </div>
      ))}
    </div>
  );
}

function ChangedRules({
  count,
  read,
  onOpen,
}: {
  count: number;
  read: TaskGuidance | undefined;
  onOpen: (rule: string) => void;
}) {
  return (
    <div className="mt-4 border-y border-line">
      {read === undefined ? (
        <LoadingRows count={count} />
      ) : (
        <RowGroup
          label="Changed rules"
          rows={read.changes.map((change) => ({
            count: 1,
            detail: bannerParts(change),
            id: change.rule,
            name: changeTitle(change),
            onPress: () => {
              onOpen(change.rule);
            },
            shows: { kind: 'none' },
            uncut: true,
          }))}
        />
      )}
    </div>
  );
}

/** A banner button that opens a dialog, held until the standing is read and while the page is offline. */
function OpensDialog({
  children,
  held,
  why,
  onOpen,
}: {
  children: ReactNode;
  held: boolean;
  /** The id of the line that says why it is held, when one does. */
  why: string | undefined;
  onOpen: (from: HTMLElement) => void;
}) {
  return (
    <ActionButton
      size="header"
      variant="formOutline"
      // A sentence, so it wraps where large text leaves one line too short.
      className="max-w-full py-2 text-left whitespace-normal"
      aria-haspopup="dialog"
      aria-disabled={held ? true : undefined}
      aria-describedby={why}
      onClick={(event) => {
        if (!held) {
          onOpen(event.currentTarget);
        }
      }}
    >
      {children}
    </ActionButton>
  );
}

const inForce = ({ now }: RuleChange) => now !== null;

/** The banner: what moved, what is held and until when, the changed rules, and the ways to clear the check or make an exception. */
export function TaskCheckBanner({
  ref,
  node,
  standing,
  check: { failed, read, retry },
  clearing: { clear, done, except, offline, openRule },
}: {
  ref: Ref<HTMLElement>;
  node: EngineNode;
  standing: TaskStanding;
  check: TaskCheckRead;
  clearing: TaskClearing;
}) {
  const why = useId();
  const shown =
    read === undefined
      ? standing
      : { ...standing, edited: read.edited, rules_changed: read.changes.length };
  const checked = read?.check?.at;
  const outdated = shown.state === 'outdated';
  const clears = outdated && !failed;
  const held = offline || read === undefined;
  return (
    <StateBanner
      ref={ref}
      title={standingTitle(shown)}
      age={checked === undefined ? undefined : `Checked ${ago(checked)}`}
    >
      <BannerText>{standingProse(shown, node, read, done)}</BannerText>
      {outdated && failed && (
        <>
          <BannerText>Couldn’t load what changed.</BannerText>
          <BannerActions>
            <ActionButton size="header" variant="formOutline" onClick={retry}>
              Try again
            </ActionButton>
          </BannerActions>
        </>
      )}
      {clears && shown.rules_changed > 0 && (
        <ChangedRules count={shown.rules_changed} read={read} onOpen={openRule} />
      )}
      {clears && (
        <BannerActions>
          <OpensDialog held={held} why={offline ? why : undefined} onOpen={clear}>
            {clearingWords(shown).commit}…
          </OpensDialog>
          {/* A retired rule leaves nothing to depart from. */}
          {(read === undefined ? shown.rules_changed > 0 : read.changes.some(inForce)) && (
            <OpensDialog held={held} why={offline ? why : undefined} onOpen={except}>
              Make an exception…
            </OpensDialog>
          )}
        </BannerActions>
      )}
      {clears && offline && (
        <p id={why} className="mt-2 text-meta leading-5 text-pretty text-ink-dim">
          {HELD_REASON}
        </p>
      )}
    </StateBanner>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-meta leading-5 text-pretty text-ink-dim">{children}</p>;
}

/** A rule that took over, or was taken over from, by its title where the sheet has it. */
function RuleName({ id, titles }: { id: string; titles: ReadonlyMap<string, string> }) {
  const title = titles.get(id);
  const mono = <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{id}</span>;
  return title === undefined ? (
    mono
  ) : (
    <>
      “{title}” ({mono})
    </>
  );
}

/** One text of a reworded rule: its changed words, both layouts when the words are the same, or that it stays. */
function RewordedText({ before, after }: { before: string; after: string }) {
  const how = textChange(before, after);
  if (how === 'same') {
    return <Note>The wording stays the same.</Note>;
  }
  if (how === 'words') {
    return (
      <MarkedWording against={before} show="both">
        {after}
      </MarkedWording>
    );
  }
  return (
    <>
      <Note>Only its layout changed. The words are the same.</Note>
      <FieldText label="Before">
        <MarkedWording against={before} show="removed">
          {before}
        </MarkedWording>
      </FieldText>
      <FieldText label="Now">
        <MarkedWording against={after} show="added">
          {after}
        </MarkedWording>
      </FieldText>
    </>
  );
}

/** One changed rule's words: struck whole when it was retired, whole when it is new, and marked when reworded. */
function ChangedWords({
  change,
  titles,
}: {
  change: RuleChange;
  titles: ReadonlyMap<string, string>;
}) {
  const { before, now, replaced_by: by, replaces } = change;
  if (now === null) {
    return (
      <>
        <MarkedWording against="" show="removed">
          {before?.wording ?? ''}
        </MarkedWording>
        {by !== null && (
          <div className="mt-3">
            <Note>
              <RuleName id={by} titles={titles} /> took over from it.
            </Note>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      {before === null ? (
        <MarkedWording against={now.wording} show="added">
          {now.wording}
        </MarkedWording>
      ) : (
        <RewordedText before={before.wording} after={now.wording} />
      )}
      {changedFields(change).map((field) => (
        <FieldText key={field.label} label={field.label}>
          <RewordedText before={field.before} after={field.after} />
        </FieldText>
      ))}
      {replaces !== null && (
        <div className="mt-3">
          <Note>
            It takes over from <RuleName id={replaces} titles={titles} />.
          </Note>
        </div>
      )}
    </>
  );
}

const titlesOf = (changes: readonly RuleChange[]) =>
  new Map(changes.map((change) => [change.rule, changeTitle(change)]));

/** The sheet as it was opened: a poll does not move the words under a reader. */
type OpenedSheet = { read: TaskGuidance; rule: string; open: boolean };

function ChangedWordsSheet({ sheet, onClose }: { sheet: OpenedSheet; onClose: () => void }) {
  const { changes, check } = sheet.read;
  const titles = titlesOf(changes);
  const marks = marksIn(changes);
  return (
    <ContentSheet
      open={sheet.open}
      onClose={onClose}
      title="What changed"
      reading={{
        ...(check === null
          ? {}
          : { context: `Since this task was checked on ${dayName(check.at, browserTimeZone())}` }),
        openAt: sheet.rule,
      }}
    >
      {marks.length > 0 && <MarkKey marks={marks} className="mb-4" />}
      {changes.map((change) => (
        <ContentSheetItem
          key={change.rule}
          name={change.rule}
          title={changeTitle(change)}
          detail={sheetParts(change)}
        >
          <ChangedWords change={change} titles={titles} />
        </ContentSheetItem>
      ))}
    </ContentSheet>
  );
}

/** An edited text: its changed words, cut to what is around them, or both layouts when the words are the same. */
function EditedText({ before, after }: { before: string; after: string }) {
  return textChange(before, after) === 'layout' ? (
    <RewordedText before={before} after={after} />
  ) : (
    <MarkedWording against={before} show="both" cut>
      {after}
    </MarkedWording>
  );
}

/** What moved since the reading before, in its own words, in the dialog that keeps the operator's. */
function MovedList({ moved, read }: { moved: MovedCheck; read: TaskGuidance }) {
  const { ended, granted } = moved;
  // An exception carries no title. Its rule is seldom among the changed ones, and may be retired by now.
  const project = useQuery({
    ...guidanceRulesQuery(projectKeyOf(read.task), 'all'),
    enabled: ended.length + granted.length > 0,
  });
  if (moved.settled || !hasMoved(moved)) {
    return null;
  }
  const titles = titlesOf(read.changes);
  const titleOf = (rule: string) =>
    titles.get(rule) ?? project.data?.rules.find(({ id }) => id === rule)?.title ?? rule;
  // What each of these is now, by its rule's title.
  const lines = [
    ...moved.gone.map((change) => ({
      id: change.rule,
      now: 'No longer changed',
      reason: undefined,
      title: changeTitle(change),
    })),
    ...granted.map(({ reason, rule }) => ({
      id: rule,
      now: 'Exception granted',
      reason,
      title: titleOf(rule),
    })),
    ...ended.map(({ rule }) => ({
      id: rule,
      now: 'Exception ended',
      reason: undefined,
      title: titleOf(rule),
    })),
  ];
  return (
    <ul
      aria-label="What moved"
      className="m-0 list-none divide-y divide-line border-y border-line p-0"
    >
      {moved.rules.map((change) => (
        <li key={change.rule} className="py-3">
          <p className="text-body font-medium text-pretty wrap-anywhere text-ink">
            {changeTitle(change)}
          </p>
          <p className="mb-2 text-meta leading-5 text-ink-dim">
            <DetailParts {...bannerParts(change)} />
          </p>
          <ChangedWords change={change} titles={titles} />
        </li>
      ))}
      {lines.map(({ id, now, reason, title }) => (
        <li key={`${now} ${id}`} className="py-3">
          <p className="text-body font-medium text-pretty wrap-anywhere text-ink">{title}</p>
          <p className="text-meta leading-5 text-ink-dim">{now}</p>
          {reason !== undefined && (
            <p className="mt-2 text-body text-pretty wrap-anywhere text-ink">
              <LinkifiedText>{reason}</LinkifiedText>
            </p>
          )}
        </li>
      ))}
      {moved.texts.map(({ after, before, label }) => (
        <li key={label} className="py-3">
          <p className="text-meta leading-5 font-semibold text-ink-dim">{label}</p>
          <EditedText before={before} after={after} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Where the dialog stands: reading the task afresh as it opens, ready to send,
 * unable to read it, or refused because something moved after that reading.
 */
type ClearingPhase = 'reading' | 'ready' | 'unread' | 'refused';

/** What the dialog has to tell its reader before they send, or nothing. */
function news(
  phase: ClearingPhase,
  moved: MovedCheck | undefined,
  over: string | undefined,
): string | undefined {
  if (phase === 'unread') {
    return 'Couldn’t read the task again, so nothing can be sent. Copy your words if you want them. Cancel, then try again.';
  }
  if (moved?.settled === true) {
    return 'This task no longer waits for a check, so there is nothing to clear. Copy your words if you want them.';
  }
  if (over !== undefined) {
    return over;
  }
  if (phase === 'refused') {
    return 'This moved while you were writing, so nothing was sent. If your reason still holds, send it again.';
  }
  return moved !== undefined && hasMoved(moved)
    ? 'Something moved since you last saw this task’s changes. Read it before you give your reason.'
    : undefined;
}

/** The dialog over the banner, which clears the check or makes an exception: the reading the operator is shown, what moved since the one before it, and the button that asked. */
type Clearing = {
  /** Names one opening, so a slow read never lands in the next. */
  opening: number;
  open: boolean;
  makes: 'check' | 'exception';
  phase: ClearingPhase;
  shown: ShownCheck;
  moved: MovedCheck | undefined;
  from: HTMLElement;
};

/**
 * Reads the standing, which gives the task's words that its `text` covers, so
 * the ones shown are the ones a check of it names. Only the lifecycle comes
 * from the task's own read. Neither is a read already under way. `text` is
 * opaque, so what moved is told from the words, the rules and the exceptions.
 */
async function readForCheck(qc: QueryClient, id: string): Promise<ShownCheck> {
  const standing = taskGuidanceQuery(id);
  await qc.cancelQueries({ exact: true, queryKey: standing.queryKey });
  const read = await readFirst(qc, standing);
  const task = nodeQuery(id);
  await qc.cancelQueries({ exact: true, queryKey: task.queryKey });
  const { lifecycle } = await readFirst(qc, task);
  const { description, title } = read;
  return { lifecycle, read: inReadingOrder(read), text: { description, title } };
}

/** From the frame that paints a reading, lasts until a second press meant for what it replaced can no longer follow. */
const secondPressOver = async () =>
  // A timer has no promise form in the browser, and Promise.withResolvers is newer than Web Push on iOS.
  // oxlint-disable-next-line promise/avoid-new
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      setTimeout(resolve, DOUBLE_PRESS_MS);
    });
  });

/** What the two dialogs share: the reading, whether it can be sent, and what follows a send that failed. */
type AskingProps = {
  clearing: Clearing;
  offline: boolean;
  /** Reads the task again after a send that failed, which only the host's refusal shows wrote nothing. */
  onReread: (refused: boolean) => Promise<void>;
  onClose: () => void;
};

/**
 * Asks for the reason of a check, naming the reading the operator was shown.
 * Any send that fails keeps the words, reads the task again, and shows what
 * moved; the next press names the new reading.
 */
function CheckReason({
  clearing: { from, moved, open, phase, shown },
  offline,
  onReread,
  onClose,
  title,
  label,
  commit,
  prose,
  terms,
  over,
  commitDisabled = false,
  controlsFirst,
  send,
  children,
}: AskingProps & {
  title: string;
  label: string;
  commit: string;
  /** What the answer does, while there is no news to tell in its place. */
  prose?: string;
  /** What the answer commits to, which stays under any news. */
  terms?: string;
  /** Why there is nothing left to answer, when the task itself still waits for a check. */
  over?: string | undefined;
  commitDisabled?: boolean;
  controlsFirst?: boolean;
  send: (read: { guidance_number: number; reason: string; text: string }) => Promise<unknown>;
  children?: ReactNode;
}) {
  const settled = moved?.settled === true;
  const told = offline ? undefined : news(phase, moved, over);
  const says = offline ? HELD_REASON : (told ?? prose);
  return (
    <Reason
      open={open}
      required
      roomy
      title={title}
      description={
        <>
          {says !== undefined && (
            <span role={told === undefined ? undefined : 'status'}>{says}</span>
          )}
          {terms !== undefined && over === undefined && !settled && (
            <span className={says === undefined ? 'block' : 'mt-2 block'}>{terms}</span>
          )}
        </>
      }
      lead={
        // Drawn as it lands, offline too, so coming back never shows it beside a commit already live.
        moved !== undefined && <MovedList moved={moved} read={shown.read} />
      }
      label={label}
      commitDisabled={commitDisabled}
      controlsFirst={controlsFirst}
      commitHeld={offline || phase === 'reading' || phase === 'unread' || settled}
      finalFocus={() => (from.isConnected ? from : focusPage())}
      onClose={onClose}
      commits={[
        {
          key: 'send',
          label: commit,
          onCommit: async (reason) => {
            const { guidance_number, text } = shown.read;
            try {
              await send({ guidance_number, reason, text });
            } catch (error) {
              await onReread(refusedByHost(error));
              throw error;
            }
          },
        },
      ]}
    >
      {children}
    </Reason>
  );
}

/** Records that the task fits, with the operator's reason. */
function ClearCheck({
  id,
  title,
  frees,
  ...asking
}: AskingProps & {
  id: string;
  title: string;
  /** What the check does with the reason, and what it frees. */
  frees: string;
}) {
  const check = useCheckTask({ onConflict: () => undefined });
  const { changes, edited, state } = asking.clearing.shown.read;
  const words = clearingWords({ edited, rules_changed: changes.length, state });
  return (
    <CheckReason
      {...asking}
      title={title}
      label={words.label}
      commit={words.commit}
      prose={frees}
      send={(read) => check.mutateAsync({ ...read, id })}
    />
  );
}

const EXCEPTION =
  'This task may depart from the rules you pick. Each exception lasts until its rule changes. No other task is affected.';
const NONE_IN_FORCE =
  'No changed rule in force is left to depart from. Copy your words if you want them.';
const UNTICKED = 'The rules you leave unticked are recorded as fitting.';

/** Lets the task depart from the changed rules the operator ticks. Mounted anew with each opening, so no tick outlives one. */
function MakeException({ id, ...asking }: AskingProps & { id: string }) {
  const except = useExceptTask({ onConflict: () => undefined });
  const rules = asking.clearing.shown.read.changes.filter(inForce);
  const offered = rules.map(({ rule }) => rule);
  // A single rule on the page is the one meant. One that a later reading brings is never ticked by itself.
  const [picked, setPicked] = useState<readonly string[]>(offered.length === 1 ? offered : []);
  const ticked = offered.filter((rule) => picked.includes(rule));
  return (
    <CheckReason
      {...asking}
      title="Make an exception?"
      label="Why this task may depart"
      commit="Make an exception"
      terms={ticked.length < rules.length ? `${EXCEPTION} ${UNTICKED}` : EXCEPTION}
      over={rules.length === 0 ? NONE_IN_FORCE : undefined}
      commitDisabled={ticked.length === 0}
      controlsFirst={rules.length > 1}
      send={(read) => {
        // A failed send keeps these ticks as it keeps the words, and no tick of a rule that has gone.
        setPicked(ticked);
        return except.mutateAsync({ ...read, departs_from: ticked, id });
      }}
    >
      <ul aria-label="Rules to depart from" className="m-0 -my-2 list-none p-0">
        {rules.map((change) => (
          <li key={change.rule}>
            <FormCheckRow
              label={changeTitle(change)}
              detail={
                <span className="font-mono [font-size-adjust:var(--mono-adjust)]">
                  {change.rule}
                </span>
              }
              checked={ticked.includes(change.rule)}
              onCheckedChange={(checked) => {
                setPicked(
                  checked
                    ? [...ticked, change.rule]
                    : ticked.filter((rule) => rule !== change.rule),
                );
              }}
            />
          </li>
        ))}
      </ul>
    </CheckReason>
  );
}

/** The ways from the banner to the sheet and the dialogs, and whether a write must wait for the host. */
export type TaskClearing = {
  offline: boolean;
  /** What Mark done reads on this screen. */
  done: string;
  openRule: (rule: string) => void;
  clear: (from: HTMLElement) => void;
  except: (from: HTMLElement) => void;
};

/**
 * The sheet and the dialogs the banner opens. They stand outside it, since it
 * goes once the check is made, and outside Work, so a look at another tab
 * closes none of them.
 */
export function useTaskCheckOverlays(
  node: EngineNode,
  read: TaskGuidance | undefined,
  recordOffline: boolean,
): { clearing: TaskClearing; overlays: ReactNode } {
  // The browser can go offline between polls, before a read has failed.
  const offline = !useBrowserOnline() || recordOffline;
  const done = doneLabel(node, useMediaQuery(DESKTOP));
  const [sheet, setSheet] = useState<OpenedSheet>();
  const [clearing, setClearing] = useState<Clearing>();
  const qc = useQueryClient();
  /**
   * Reads the task into the dialog of `opening`, beside what it showed before.
   * The commit takes no press until that has been on screen a while: a send holds
   * its own until this returns, and an opening is held by its phase.
   */
  const reread = async (
    opening: number,
    before: ShownCheck,
    phase: Exclude<ClearingPhase, 'unread'>,
  ) => {
    const show = (next: Partial<Clearing>) => {
      setClearing((was) => (was?.opening === opening ? { ...was, ...next } : was));
    };
    try {
      const shown = await readForCheck(qc, node.id);
      // Drawn at once, so the wait after it counts from what is on screen.
      flushSync(() => {
        show({ moved: movedSinceShown(before, shown), phase, shown });
      });
    } catch {
      show({ phase: 'unread' });
      return;
    }
    await secondPressOver();
    if (phase === 'reading') {
      show({ phase: 'ready' });
    }
  };
  const ask = (makes: Clearing['makes'], from: HTMLElement) => {
    if (read === undefined) {
      return;
    }
    const opening = (clearing?.opening ?? 0) + 1;
    const { description, lifecycle, title } = node;
    const shown = { lifecycle, read, text: { description, title } };
    setClearing({ from, makes, moved: undefined, open: true, opening, phase: 'reading', shown });
    // The sheet's words are the last the operator saw, while its check is the latest.
    void reread(opening, { ...shown, read: lastReading(node.id, read) ?? read }, 'reading');
  };
  const openRule = (rule: string) => {
    if (read !== undefined) {
      keepReading(node.id, read);
      setSheet({ open: true, read, rule });
    }
  };
  const asking: AskingProps | undefined = clearing && {
    clearing,
    offline,
    onClose: () => {
      setClearing((was) => was && { ...was, open: false });
    },
    onReread: (refused) => reread(clearing.opening, clearing.shown, refused ? 'refused' : 'ready'),
  };
  return {
    clearing: {
      clear: (from) => {
        ask('check', from);
      },
      done,
      except: (from) => {
        ask('exception', from);
      },
      offline,
      openRule,
    },
    overlays: (
      <>
        {sheet !== undefined && (
          <ChangedWordsSheet
            sheet={sheet}
            onClose={() => {
              setSheet({ ...sheet, open: false });
            }}
          />
        )}
        {asking?.clearing.makes === 'check' && (
          <ClearCheck
            {...asking}
            id={node.id}
            title={clearingTitle(node.lifecycle)}
            frees={clearedProse(node.lifecycle, done)}
          />
        )}
        {asking?.clearing.makes === 'exception' && (
          <MakeException key={asking.clearing.opening} {...asking} id={node.id} />
        )}
      </>
    ),
  };
}
