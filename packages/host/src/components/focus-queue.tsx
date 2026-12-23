import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { nodeQuery } from '../api/node-queries';
import { treeQuery } from '../api/shell-queries';
import { reviewQuery, needsYouId, needsYouTitle } from '../api/view-queries';
import type { NeedsYouMember, NeedsYouTask, ReviewReport } from '../api/view-queries';
import { cn } from '../lib/cn';
import { isPlainClick } from '../lib/plain-click';
import { trimBlankLines } from '../lib/preview-text';
import { projectKeyOf } from '../lib/project-key';
import { NEEDS_YOU_PATH, nodeLink } from '../lib/record-url';
import { keptReply, useUnsentReplies } from '../lib/reply-drafts';
import { useMarkOpened } from '../lib/use-mark-opened';
import type { OpenedRead, OpenedRecord } from '../lib/use-mark-opened';
import { linkBackAction, useBackToOpener, useOpenerMark } from '../lib/walkthrough-mark';
import { Crumbs } from './crumbs';
import { LinkifiedText } from './linkified-text';
import { MarkdownBody } from './markdown-body';
import { AttentionLead } from './needs-you-cards';
import { FeedStatusLine } from './patterns/feed/status-line';
import { RecordPending } from './patterns/record-pending';
import { TaskReplyButton, TaskReplyField, replyTaskOf } from './task-reply';
import type { ShownReply } from './task-reply';
import { ActionButton, actionButtonVariants } from './ui/action-button';
import { StatusBadge } from './ui/status-badge';
import { NeedsYouRow, needsYouActions } from './work-rows';

/*
 * `/?mode=focus` — Home's focus queue: one needs-you member at a time, in queue order. The
 * list is fixed when the queue opens, from a fresh read rather than a cached
 * one, so a member that arrives later waits for the next pass. The queue only
 * moves forward: a member settled anywhere — here, by its action, or
 * elsewhere — drops out of the live review read and the queue moves past it,
 * and Skip moves past one without acting, leaving it on the page. A blocked
 * task cleared elsewhere under words typed for it stays until they are
 * discarded or skipped (DESIGN.md, Reply). A member
 * behind the queue stays behind it, even when it returns. "Back to the list"
 * and the return when nothing is left go to the Needs you page (MMR-723): back
 * one history entry when its Work through all opened the queue, else by
 * replacing the queue's entry with the page.
 */

/**
 * The queue's return to the Needs you page. Opened from the page's Work
 * through all, it goes back one entry through the walkthrough's guarded back,
 * once however many triggers fire, leaving the focus request for Work through
 * all; otherwise it reports that the caller replaces its entry with the page.
 */
function useReturnToList(): () => boolean {
  const mark = useOpenerMark();
  const back = useBackToOpener();
  return () => {
    if (mark === undefined || linkBackAction(mark.opener, NEEDS_YOU_PATH) !== 'back') {
      return false;
    }
    back(mark);
    return true;
  };
}

/**
 * What a member leads with, as its Needs you card does: a block its status
 * badge, a question _Question_ after the Needs you mark, a decision _Decision_
 * after it, a stopped delivery _Stopped_ after its violet bars, a guidance
 * change _Your call_ after the mark. The word is
 * bright and only the mark is hued (DESIGN.md, Type: Status word).
 */
function MemberLead({ row }: { row: NeedsYouMember }) {
  switch (row.kind) {
    case 'task': {
      return row.reason === 'needs_answers' ? (
        <AttentionLead word="Question" />
      ) : (
        <StatusBadge status={row.task.status} />
      );
    }
    case 'decision': {
      return <AttentionLead word="Decision" />;
    }
    case 'delivery': {
      return <AttentionLead word="Stopped" />;
    }
    case 'guidance_change': {
      return <AttentionLead word="Your call" />;
    }
    default: {
      const unexpected: never = row;
      return unexpected;
    }
  }
}

/** A block heading inside the queue: the Preview block heading's voice, never the uppercase microlabel. */
const BLOCK_HEADING = 'text-meta font-semibold text-ink-dim';

/** Skip and Open task page: button labels, 44 tall on a phone and 36 from md. */
const QUEUE_BUTTON = { size: 'header', variant: 'outline' } as const;

/** Every member of the live review read's needs-you set, by its id. */
function liveDecisions(report: ReviewReport): Map<string, NeedsYouMember> {
  return new Map(
    report.needsYou.flatMap((group) => group.rows.map((row) => [needsYouId(row), row])),
  );
}

/**
 * What the queue's current card opens: its stopped delivery, its guidance change, or its decision
 * with the ones of the same bundle the queue has already shown, so the last
 * card of a bundle marks it.
 */
function openedBy(row: NeedsYouMember, passed: readonly NeedsYouMember[]): OpenedRecord {
  if (row.kind !== 'decision') {
    // A guidance change waits on a ruling, which gives no words of its own.
    const waits = row.kind === 'delivery' ? row.delivery.hold_reason : null;
    return {
      says: row.kind === 'task' ? {} : { reason: waits },
      subject: needsYouId(row),
    };
  }
  const { decision } = row;
  const seen = passed.flatMap((each) =>
    each.kind === 'decision' &&
    each.decision.delivery === decision.delivery &&
    each.decision.project_key === decision.project_key
      ? [each.decision.id]
      : [],
  );
  return {
    decisions: [decision.id, ...seen],
    subject: decision.delivery ?? decision.project_key,
  };
}

/** The reason a member is blocked on you with, when it is a blocked task. */
const requestOf = (row: NeedsYouMember | undefined): string | undefined =>
  row?.kind === 'task' && row.reason === 'blocked'
    ? (row.task.holdReason?.trim() ?? '')
    : undefined;

export function FocusQueue({ offline }: { offline: boolean }) {
  // Its own observer, so opening the queue refetches a read gone stale.
  const review = useQuery(reviewQuery());
  const [fixed, setFixed] = useState<ReviewReport['queue'] | null>(null);
  // The queue's place in the fixed list; nothing before it comes back.
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  const returnToList = useReturnToList();
  const returnNow = useRef(returnToList);
  useEffect(() => {
    returnNow.current = returnToList;
  });
  const report = review.data;
  // A read that cannot refresh (failed, or paused offline) is the best there is.
  const settled = !review.isStale || review.isError || review.isPaused;
  if (fixed === null && report !== undefined && settled) {
    setFixed(report.queue);
  }
  const live = report === undefined ? new Map<string, NeedsYouMember>() : liveDecisions(report);
  useUnsentReplies();
  // The current task holds words for a request it no longer waits with.
  const here = fixed?.[cursor]?.id;
  const unsent = here === undefined ? undefined : keptReply(here, requestOf(live.get(here)));
  const index =
    unsent === undefined
      ? (fixed?.findIndex((id, i) => i >= cursor && live.has(id.id)) ?? -1)
      : cursor;
  if (index > cursor) {
    setCursor(index);
  }
  const exhausted = fixed !== null && index === -1;
  // Each decision starts at the page's top: the page scrolls inside its main,
  // and a skip or an answer must not leave the next card where the last one
  // was scrolled to. A refresh of the same decision keeps its place.
  const mainRef = useRef<HTMLElement>(null);
  const currentId = index === -1 ? undefined : fixed?.[index]?.id;
  useLayoutEffect(() => {
    if (currentId !== undefined && mainRef.current !== null) {
      mainRef.current.scrollTop = 0;
    }
  }, [currentId]);

  useEffect(() => {
    if (exhausted && !returnNow.current()) {
      void navigate({ replace: true, to: NEEDS_YOU_PATH });
    }
  }, [exhausted, navigate]);
  if (fixed === null || index === -1) {
    return exhausted ? null : <RecordPending unreachable={false} />;
  }

  const current = live.get(fixed[index]!.id);
  const nextId = fixed.slice(index + 1).find((id) => live.has(id.id));
  const next = nextId === undefined ? undefined : live.get(nextId.id);
  const position = index + 1;
  const passed = fixed.slice(0, index).flatMap((id) => live.get(id.id) ?? []);
  return (
    // The page scrolls inside its main, as every page column does, so a long
    // card's actions come into view above the version footer.
    // tabIndex -1: a focus fallback for a control that unmounts itself (focusMain).
    <main ref={mainRef} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 p-5 max-md:px-3.5">
        <h1 className="sr-only">Work through these</h1>
        <div className="flex items-center gap-3">
          <Link
            to={NEEDS_YOU_PATH}
            replace
            onClick={(event) => {
              if (isPlainClick(event) && returnToList()) {
                event.preventDefault();
              }
            }}
            // On a phone its hit area runs 12 past its 20 line above and below: a 44 tap.
            className="relative rounded-sm text-meta text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-3 max-md:after:content-['']"
          >
            ← Back to the list
          </Link>
          {/* The deck's position: the index bright, in tabular sans. */}
          <span className="ml-auto text-meta text-ink-dim tabular-nums">
            <span className="font-semibold text-ink-bright">{position}</span> of {fixed.length}
          </span>
          <span aria-hidden className="h-1 w-24 rounded-sm bg-well-800 md:w-36">
            <span
              className="block h-full rounded-sm bg-attention"
              style={{ width: `${String((position / fixed.length) * 100)}%` }}
            />
          </span>
        </div>
        {unsent !== undefined && here !== undefined && (
          <UnsentCard
            key={`${here} ${unsent.reason}`}
            reply={{ answers: false, hides: current !== undefined, task: { ...unsent, id: here } }}
            onSkip={() => setCursor(index + 1)}
          />
        )}
        {unsent === undefined && current?.kind === 'task' && (
          <FocusCard
            key={needsYouId(current)}
            row={current}
            offline={offline}
            onSkip={() => setCursor(index + 1)}
          />
        )}
        {unsent === undefined && current !== undefined && current.kind !== 'task' && (
          <RecordCard
            key={needsYouId(current)}
            row={current}
            opened={openedBy(current, passed)}
            source={review}
            offline={offline}
            onSkip={() => setCursor(index + 1)}
          />
        )}
        {next !== undefined && (
          <section aria-label="Up next" className="flex flex-col gap-1">
            <h2 className={BLOCK_HEADING}>Up next</h2>
            <p className="flex min-w-0 items-center gap-x-2 text-meta text-ink-dim">
              <span className="shrink-0">
                <MemberLead row={next} />
              </span>{' '}
              <span className="font-mono whitespace-nowrap">{needsYouId(next)}</span>{' '}
              <span className="min-w-0 truncate text-ink">{needsYouTitle(next)}</span>
            </p>
          </section>
        )}
      </div>
    </main>
  );
}

/**
 * Decision cards take focus on the card, so a held key cannot answer.
 * Stopped deliveries keep Skip first; it writes nothing.
 */
function RecordCard({
  row,
  opened,
  source,
  offline,
  onSkip,
}: {
  row: NeedsYouMember;
  opened: OpenedRecord;
  /** The review read the row came from. */
  source: OpenedRead;
  offline: boolean;
  onSkip: () => void;
}) {
  useMarkOpened(opened, [source]);
  const cardRef = useRef<HTMLElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      (row.kind === 'decision' ? cardRef.current : skipRef.current)?.focus({ preventScroll: true });
    }
  }, [row.kind]);
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-lg border border-line bg-well-850 p-5"
    >
      <NeedsYouRow row={row} actions={needsYouActions(row, offline)} />
      <div className="flex flex-wrap gap-2">
        <ActionButton ref={skipRef} {...QUEUE_BUTTON} onClick={onSkip}>
          Skip
        </ActionButton>
      </div>
    </section>
  );
}

/**
 * A task's card in the queue, which can take the focus itself: its status
 * line, title and trail, then what the queue asks of it. `children` places the
 * task's description, read with its record.
 */
function TaskCard({
  id,
  title,
  lead,
  waits,
  ref,
  children,
}: {
  id: string;
  title: string;
  lead: ReactNode;
  /** It waits on you, which its edge marks. */
  waits: boolean;
  ref: RefObject<HTMLElement | null>;
  children: (about: ReactNode) => ReactNode;
}) {
  const titleId = useId();
  const projectKey = projectKeyOf(id);
  const { data: node } = useQuery(nodeQuery(id));
  const { data: tree } = useQuery({ ...treeQuery(projectKey), refetchInterval: false });
  const description = trimBlankLines(node?.description ?? '') ?? '';
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={cn(
        'flex flex-col gap-3 rounded-lg border border-line-bright bg-well-850 px-5 py-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent focus-visible:outline-solid max-md:px-3.5',
        waits && 'border-l-3 border-l-attention',
      )}
    >
      <FeedStatusLine lead={lead} recordId={id} />
      <h2 id={titleId} className="text-dossier font-semibold text-ink-bright">
        {title}
      </h2>
      <Crumbs projectKey={projectKey} tree={tree} nodeId={id} />
      {children(
        description === '' ? undefined : (
          <MarkdownBody breaks className="max-w-none">
            {description}
          </MarkdownBody>
        ),
      )}
    </section>
  );
}

/**
 * One needs-you member with what the operator needs to settle it: its path
 * and description from the task's own record, the question or the reason it is
 * blocked, the row's actions, Skip, and a link to the task page. A block's
 * reply follows its reason, with the description last. The card mounts per
 * member, so when it takes the place of one that left, focus lands on its
 * first action; on a block it lands on the card, so a held key clears nothing.
 */
function FocusCard({
  row,
  offline,
  onSkip,
}: {
  row: NeedsYouTask;
  offline: boolean;
  onSkip: () => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const node = useQuery(nodeQuery(row.task.id));
  // The question and the block's reason come from the review row, not from the task's own record.
  useMarkOpened(
    node.data === undefined
      ? undefined
      : {
          says:
            row.reason === 'blocked'
              ? { reason: row.task.holdReason ?? null }
              : { question: row.question },
          subject: row.task.id,
        },
    [node],
  );
  const blocked = row.reason === 'blocked';

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      const first = actionsRef.current?.querySelector<HTMLElement>('button:not(:disabled), a');
      (blocked ? cardRef.current : first)?.focus({ preventScroll: true });
    }
  }, [blocked]);

  const reply = blocked
    ? replyTaskOf({ ...row.task, blockOwner: 'you', hold: 'blocked' })
    : undefined;
  return (
    <TaskCard
      ref={cardRef}
      id={row.task.id}
      title={row.task.title}
      lead={<MemberLead row={row} />}
      waits
    >
      {(about) =>
        reply === undefined ? (
          <>
            {row.question !== null && (
              <Context label="Latest question">
                <span className="whitespace-pre-line text-attention-foreground">
                  {row.question}
                </span>
              </Context>
            )}
            {about}
            <div
              ref={actionsRef}
              role="group"
              aria-label={`Actions for ${row.task.id}`}
              className="flex flex-wrap gap-2"
            >
              {needsYouActions(row, offline)}
              <ActionButton {...QUEUE_BUTTON} onClick={onSkip}>
                Skip
              </ActionButton>
              <Link {...nodeLink(row.task.id)} className={actionButtonVariants(QUEUE_BUTTON)}>
                Open task page
              </Link>
            </div>
          </>
        ) : (
          <ReplyParts reply={{ answers: true, task: reply }} about={about} onSkip={onSkip} />
        )
      }
    </TaskCard>
  );
}

/** What a blocked task waits with, or waited with once cleared elsewhere, when it says. */
function BlockReason({ reason, waits }: { reason: string; waits: boolean }) {
  return (
    reason !== '' && (
      <Context label={waits ? 'Blocked on you' : 'Was blocked on you'} waits={waits}>
        <span className="whitespace-pre-line text-ink">
          <LinkifiedText block>{reason}</LinkifiedText>
        </span>
      </Context>
    )
  );
}

/**
 * A block's reason, the reply 16 under it, the card's buttons 12 apart, then
 * the description under a hairline. On a phone the reply's button has a row of
 * its own over the other two, so its label can change without moving them.
 */
function ReplyParts({
  reply,
  about,
  onSkip,
}: {
  reply: ShownReply;
  about: ReactNode;
  onSkip: () => void;
}) {
  const { answers, task } = reply;
  return (
    <>
      <BlockReason reason={task.reason} waits={answers} />
      <div className="mt-1 flex flex-col gap-4">
        <TaskReplyField {...reply} />
        <div
          role="group"
          aria-label={`Actions for ${task.id}`}
          className="grid grid-cols-2 gap-3 md:flex md:flex-wrap"
        >
          <TaskReplyButton {...reply} size="header" className="max-md:col-span-2" />
          <ActionButton {...QUEUE_BUTTON} onClick={onSkip}>
            Skip
          </ActionButton>
          <Link {...nodeLink(task.id)} className={actionButtonVariants(QUEUE_BUTTON)}>
            Open task page
          </Link>
        </div>
      </div>
      {about !== undefined && <div className="mt-2 border-t border-line pt-5">{about}</div>}
    </>
  );
}

/** The current task while it holds words for a request that was cleared without them. */
function UnsentCard({ reply, onSkip }: { reply: ShownReply; onSkip: () => void }) {
  const cardRef = useRef<HTMLElement>(null);
  // It takes the place of the card that held the focus.
  useLayoutEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) {
      cardRef.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <TaskCard ref={cardRef} id={reply.task.id} title={reply.task.title} lead={null} waits={false}>
      {(about) => <ReplyParts reply={reply} about={about} onSkip={onSkip} />}
    </TaskCard>
  );
}

/** A labelled block of the context a decision turns on. */
function Context({
  label,
  waits = true,
  children,
}: {
  label: string;
  /** It still waits on you, which its edge marks. */
  waits?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-sm border-l-2 bg-well-800 px-3 py-2 text-meta',
        waits ? 'border-attention' : 'border-line-bright',
      )}
    >
      <span className={cn(BLOCK_HEADING, 'block')}>{label}</span>
      {children}
    </div>
  );
}
