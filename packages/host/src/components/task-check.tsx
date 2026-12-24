import type { EngineNode, TaskStanding } from '@mimir/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { ReactNode, Ref } from 'react';

import { refusedByHost } from '../api/errors';
import { useCheckTask } from '../api/guidance-mutations';
import { taskGuidanceQuery } from '../api/guidance-queries';
import { nodeQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import { useBrowserOnline } from '../lib/connectivity';
import { dayName } from '../lib/day-folds';
import { focusPage } from '../lib/focus-main';
import { keepReading, lastReading } from '../lib/last-reading';
import {
  bannerParts,
  changeTitle,
  changedFields,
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
import { HELD_REASON } from './guidance-change-parts';
import { FieldText } from './guidance-change-wording';
import { MarkKey, MarkedWording } from './marked-wording';
import { ContentSheet, ContentSheetItem } from './patterns/content-sheet';
import { DetailParts } from './patterns/feed/detail-text';
import { DOUBLE_PRESS_MS } from './patterns/feed/double-press';
import { RowGroup } from './patterns/feed/row-group';
import { Reason } from './patterns/reason';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import { ActionButton } from './ui/action-button';
import { Skeleton } from './ui/skeleton';

/*
 * A task whose check is missing or out of date (DESIGN.md, Task page): the
 * banner that says why Start is held, the sheet of changed words its rows
 * open, and the dialog that clears the check with a reason. The rows and the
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

/** The banner: what moved, that Start is held and until when, the changed rules, and the way to clear the check. */
export function TaskCheckBanner({
  ref,
  node,
  standing,
  check: { failed, read, retry },
  clearing: { clear, offline, openRule },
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
      <BannerText>{standingProse(shown, node, read)}</BannerText>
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
          <ActionButton
            size="header"
            variant="formOutline"
            // A sentence, so it wraps where large text leaves one line too short.
            className="max-w-full py-2 text-left whitespace-normal"
            aria-haspopup="dialog"
            aria-disabled={held ? true : undefined}
            aria-describedby={offline ? why : undefined}
            onClick={(event) => {
              if (!held) {
                clear(event.currentTarget);
              }
            }}
          >
            {clearingWords(shown).commit}…
          </ActionButton>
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
function MovedList({ moved, changes }: { moved: MovedCheck; changes: readonly RuleChange[] }) {
  if (moved.settled || !hasMoved(moved)) {
    return null;
  }
  const titles = titlesOf(changes);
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
      {moved.gone.map((change) => (
        <li key={change.rule} className="py-3">
          <p className="text-body font-medium text-pretty wrap-anywhere text-ink">
            {changeTitle(change)}
          </p>
          <p className="text-meta leading-5 text-ink-dim">No longer changed</p>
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
 * Where the dialog stands: reading the task afresh, ready to send, unable to
 * read it, or refused because something moved after that reading.
 */
type ClearingPhase = 'reading' | 'ready' | 'unread' | 'refused';

function clearingSays(phase: ClearingPhase, moved: MovedCheck | undefined): string {
  if (phase === 'unread') {
    return 'Couldn’t read the task again, so nothing can be sent. Copy your words if you want them. Cancel, then try again.';
  }
  if (moved?.settled === true) {
    return 'This task no longer waits for a check, so there is nothing to clear. Copy your words if you want them.';
  }
  if (phase === 'refused') {
    return 'This moved while you were writing, so nothing was sent. If your reason still holds, send it again.';
  }
  return moved !== undefined && hasMoved(moved)
    ? 'Something moved since you last saw this task’s changes. Read it before you give your reason.'
    : 'Your reason is kept with the check, and Start is no longer held.';
}

/** The check being cleared: the reading the operator is shown, what moved since the one before it, and the button that asked. */
type Clearing = {
  /** Names one opening, so a slow read never lands in the next. */
  opening: number;
  open: boolean;
  phase: ClearingPhase;
  shown: ShownCheck;
  moved: MovedCheck | undefined;
  from: HTMLElement;
};

/**
 * Reads the standing, and only then the task, neither from a read already under
 * way. The words shown are then never older than the `text` a check sends: an
 * edit after the standing is one the Engine refuses. `text` is opaque, so what
 * moved is told from the words and the rules, never from it.
 */
async function readForCheck(qc: QueryClient, id: string): Promise<ShownCheck> {
  const standing = taskGuidanceQuery(id);
  await qc.cancelQueries({ exact: true, queryKey: standing.queryKey });
  const read = await qc.fetchQuery({ ...standing, staleTime: 0 });
  const task = nodeQuery(id);
  await qc.cancelQueries({ exact: true, queryKey: task.queryKey });
  const { description, title } = await qc.fetchQuery({ ...task, staleTime: 0 });
  return { read: inReadingOrder(read), text: { description, title } };
}

/** Holds a refused commit until a second press meant for the reading before can no longer follow. */
const secondPressOver = async () =>
  // A timer has no promise form in the browser, and Promise.withResolvers is newer than Web Push on iOS.
  // oxlint-disable-next-line promise/avoid-new
  new Promise<void>((resolve) => {
    setTimeout(resolve, DOUBLE_PRESS_MS);
  });

/**
 * Records that the task fits, with the operator's reason, naming the reading
 * they were shown. Any refusal keeps the words, reads the task again, and shows
 * what moved; the next press names the new reading.
 */
function ClearCheck({
  id,
  clearing: { from, moved, open, phase, shown },
  offline,
  onReread,
  onClose,
}: {
  id: string;
  clearing: Clearing;
  offline: boolean;
  /** Reads the task again after a refusal. */
  onReread: () => Promise<void>;
  onClose: () => void;
}) {
  const check = useCheckTask({ onConflict: () => undefined });
  const { changes, edited, state } = shown.read;
  const words = clearingWords({ edited, rules_changed: changes.length, state });
  const news = moved !== undefined && hasMoved(moved);
  return (
    <Reason
      open={open}
      required
      roomy
      title="Clear the check?"
      description={
        <span role={news || phase === 'unread' || phase === 'refused' ? 'status' : undefined}>
          {offline ? HELD_REASON : clearingSays(phase, moved)}
        </span>
      }
      lead={moved !== undefined && !offline && <MovedList moved={moved} changes={changes} />}
      label={words.label}
      commitHeld={offline || phase === 'reading' || phase === 'unread' || moved?.settled === true}
      finalFocus={() => (from.isConnected ? from : focusPage())}
      onClose={onClose}
      commits={[
        {
          key: 'clear',
          label: words.commit,
          onCommit: async (reason) => {
            const { guidance_number, text } = shown.read;
            try {
              await check.mutateAsync({ guidance_number, id, reason, text });
            } catch (error) {
              if (refusedByHost(error)) {
                await onReread();
                await secondPressOver();
              }
              throw error;
            }
          },
        },
      ]}
    />
  );
}

/** The ways from the banner to the sheet and the dialog, and whether a write must wait for the host. */
export type TaskClearing = {
  offline: boolean;
  openRule: (rule: string) => void;
  clear: (from: HTMLElement) => void;
};

/**
 * The sheet and the dialog the banner opens. They stand outside it, since it
 * goes once the check is made, and outside Work, so a look at another tab
 * closes neither.
 */
export function useTaskCheckOverlays(
  node: EngineNode,
  read: TaskGuidance | undefined,
  recordOffline: boolean,
): { clearing: TaskClearing; overlays: ReactNode } {
  // The browser can go offline between polls, before a read has failed.
  const offline = !useBrowserOnline() || recordOffline;
  const [sheet, setSheet] = useState<OpenedSheet>();
  const [clearing, setClearing] = useState<Clearing>();
  const qc = useQueryClient();
  /** Reads the task into the dialog of `opening`, beside what it showed before. */
  const reread = async (opening: number, before: ShownCheck, done: ClearingPhase) => {
    let next: Partial<Clearing>;
    try {
      const shown = await readForCheck(qc, node.id);
      next = { moved: movedSinceShown(before, shown), phase: done, shown };
    } catch {
      next = { phase: 'unread' };
    }
    setClearing((was) => (was?.opening === opening ? { ...was, ...next } : was));
  };
  const clear = (from: HTMLElement) => {
    if (read === undefined) {
      return;
    }
    const opening = (clearing?.opening ?? 0) + 1;
    const shown = { read, text: { description: node.description, title: node.title } };
    setClearing({ from, moved: undefined, open: true, opening, phase: 'reading', shown });
    // The sheet's words are the last the operator saw, while its check is the latest.
    void reread(opening, { ...shown, read: lastReading(node.id, read) ?? read }, 'ready');
  };
  const openRule = (rule: string) => {
    if (read !== undefined) {
      keepReading(node.id, read);
      setSheet({ open: true, read, rule });
    }
  };
  return {
    clearing: { clear, offline, openRule },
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
        {clearing !== undefined && (
          <ClearCheck
            id={node.id}
            clearing={clearing}
            offline={offline}
            onReread={() => reread(clearing.opening, clearing.shown, 'refused')}
            onClose={() => {
              setClearing((was) => was && { ...was, open: false });
            }}
          />
        )}
      </>
    ),
  };
}
