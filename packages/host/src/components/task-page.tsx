import type { EngineNode, EngineOutput, EngineTree, Grooming } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import { guidanceRulesQuery } from '../api/guidance-queries';
import { useClearing } from '../api/node-mutations';
import { browserTimeZone } from '../api/queries';
import { cn } from '../lib/cn';
import { dayAndTime } from '../lib/day-folds';
import { useFocusHandoff } from '../lib/focus-main';
import { visibleGrooming } from '../lib/grooming';
import { externalRefText } from '../lib/links';
import { trimBlankLines } from '../lib/preview-text';
import { projectKeyOf } from '../lib/project-key';
import { ruleLink } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import { bannerStanding, heldReason, reliesOn } from '../lib/task-standing';
import type { TaskGuidance } from '../lib/task-standing';
import { absoluteTime, ago } from '../lib/time';
import type { HistoryEntry, NodeAnnotation } from '../lib/timeline';
import { verdictSummary } from '../lib/verdict';
import { useWhyHeld } from '../lib/why-held';
import { GroomWithAgentCard } from './agent-card';
import { LinkifiedText } from './linkified-text';
import { MarkdownBody } from './markdown-body';
import { blockedReason } from './needs-you-cards';
import { ExternalRef, holdLabel, prerequisiteRows } from './node-record';
import { OpenInT3 } from './open-in-t3';
import { FACT_LINK_CLASS, Fact, FactMono, Facts } from './patterns/facts';
import type { FactsLayout } from './patterns/facts';
import { toast } from './patterns/notice';
import { MarginGroup } from './patterns/record-margin';
import {
  BannerActions,
  BannerFacts,
  BannerLabel,
  BannerText,
  StateBanner,
  pointAtBanner,
} from './patterns/state-banner';
import { recordTrail } from './record-head';
import { OpenEndedBadge, StaleBadge } from './signal-badges';
import { TaskAgreementBanners } from './task-agreement';
import type { PendingLaunch, TaskAgreement } from './task-agreement';
import { TaskCheckBanner } from './task-check';
import type { TaskCheckRead, TaskClearing } from './task-check';
import { TaskReplyButton, TaskReplyField, replyTaskOf, useTaskReply } from './task-reply';
import type { ReplyTask, ShownReply } from './task-reply';
import { Badge } from './ui/badge';
import { StateMark, StatusMark } from './ui/state-mark';
import { StatusBadge } from './ui/status-badge';
import { DetailsSection, RelationRow } from './work-page';
import { AnswerAction } from './work-rows';

/*
 * A task's Work and Details tabs. Work leads with one state banner when the state asks for
 * one, then the description at reading width, then what the task depends on
 * and what it blocks. Details holds the facts in three sections: Status,
 * Record, and Run; from 1024 (MMR-980) they are the record margin's groups
 * beside every tab instead (`TaskMargin`). Their prose is `text-body`, 14 / 23.
 */

/** One active Scratchpad on the task's board, with the work it is anchored to. */
export type ScratchpadRow = EngineOutput<'scratchList'>[number];

/** A size in words, as Details names it. */
const SIZE_WORD: Record<NonNullable<EngineNode['size']>, string> = {
  large: 'Large',
  medium: 'Medium',
  small: 'Small',
};

/** A grooming state as Details' plain value; the header keeps the chip. */
const GROOMING_WORD: Record<Grooming, string> = {
  groomed: 'Groomed',
  needs_answers: 'Needs answers',
  not_groomed: 'Not groomed',
};

/** The latest entry of `history` that `matches`, as when a state began. */
function latest(
  history: EngineNode['history'],
  matches: (entry: HistoryEntry) => boolean,
): HistoryEntry | undefined {
  return (history ?? []).findLast(matches);
}

/** A run is live while the task is in progress with a session on it. */
function runIsLive(node: EngineNode): boolean {
  return node.status === 'in_progress' && (node.session ?? node.workerSession) != null;
}

/** The run's worker as a fact, in the banner and in Details › Run alike: its harness, then its session. */
function WorkerFact({ node }: { node: Pick<EngineNode, 'workerHarness' | 'workerSession'> }) {
  if (node.workerSession == null) {
    return null;
  }
  return (
    <Fact label="Worker">
      {node.workerHarness != null && (
        <>
          <FactMono>{node.workerHarness}</FactMono>,{' '}
        </>
      )}
      <FactMono>{node.workerSession}</FactMono>
    </Fact>
  );
}

/**
 * Agent at work: the latest note and how old it is, the run's harness and
 * branch, and Open in T3. Beside the margin (MMR-980) the run's facts and
 * Open in T3 are the margin's Run group's alone, so the banner keeps its head
 * and the note.
 */
function AgentBanner({
  node,
  annotations,
  margin,
}: {
  node: EngineNode;
  annotations: readonly NodeAnnotation[];
  margin: boolean;
}) {
  const note = annotations.at(-1);
  const started = latest(node.history, (e) => e.kind === 'lifecycle' && e.to === 'in_progress');
  const since = note?.createdAt ?? started?.at;
  const facts =
    !margin && (node.harness != null || node.workerSession != null || node.branch != null);
  return (
    <StateBanner
      title="Agent at work"
      dot={<StatusMark status="in_progress" />}
      age={since === undefined ? undefined : ago(since)}
    >
      {note !== undefined && (
        <>
          <BannerLabel>Latest note</BannerLabel>
          <BannerText>
            <MarkdownBody breaks size="body" clamp={3} className="max-w-[70ch]">
              {note.content}
            </MarkdownBody>
          </BannerText>
        </>
      )}
      {facts && (
        <BannerFacts>
          <Facts>
            {node.harness != null && (
              <Fact label="Harness">
                <FactMono>{node.harness}</FactMono>
              </Fact>
            )}
            <WorkerFact node={node} />
            {node.branch != null && (
              <Fact label="Branch">
                <FactMono>{node.branch}</FactMono>
              </Fact>
            )}
          </Facts>
        </BannerFacts>
      )}
      {!margin && (
        <OpenInT3
          look="card"
          harness={node.harness}
          host={node.host}
          session={node.session}
          className="mt-4"
        />
      )}
    </StateBanner>
  );
}

/** Text compared as read: its runs of white space as one space, its ends trimmed. */
const asRead = (text: string) => text.replaceAll(/\s+/g, ' ').trim();

/**
 * Submitted for review: what was written since the submit, and the external
 * ref as its PR. Beside the margin (MMR-980) a summary that only repeats the
 * header's is left out, so the banner keeps its head and the pull request.
 */
function ReviewBanner({
  node,
  annotations,
  margin,
}: {
  node: EngineNode;
  annotations: readonly NodeAnnotation[];
  margin: boolean;
}) {
  const submitted = latest(node.history, (e) => e.kind === 'lifecycle' && e.to === 'under_review');
  const written = verdictSummary(node.history, annotations);
  const repeats = margin && written !== undefined && asRead(written) === asRead(node.summary ?? '');
  const summary = repeats ? undefined : written;
  const ref = node.externalRef;
  return (
    <StateBanner
      title="Submitted for review"
      dot={<StatusMark status="under_review" />}
      age={submitted === undefined ? undefined : ago(submitted.at)}
    >
      {summary !== undefined && (
        <BannerText>
          <MarkdownBody breaks size="body" className="max-w-[70ch]">
            {summary}
          </MarkdownBody>
        </BannerText>
      )}
      {ref != null && (
        <BannerFacts>
          <Facts>
            <Fact label={externalRefText(ref) === ref ? 'External ref' : 'Pull request'}>
              <ExternalRef value={ref} className={FACT_LINK_CLASS} />
            </Fact>
          </Facts>
        </BannerFacts>
      )}
    </StateBanner>
  );
}

/**
 * A hold: its mark, name, reason, and how long it has held. Blocked on you
 * keeps Blocked's red diamond on the attention edge; a block on others, or a
 * park, stays neutral. The one on you takes the reply.
 */
function HoldBanner({
  node,
  hold,
  unsent,
}: {
  node: EngineNode;
  hold: 'blocked' | 'parked';
  /** The banner an unsent reply moves to, which takes this one's focus. */
  unsent: RefObject<HTMLElement | null>;
}) {
  const reason = node.holdReason?.trim() ?? '';
  const held = latest(node.history, (e) => e.kind === 'hold' && e.to === hold);
  const onYou = hold === 'blocked' && node.blockOwner === 'you';
  const task = replyTaskOf(node);
  const reply = task === undefined ? undefined : { answers: true, task };
  return (
    <StateBanner
      title={holdLabel(hold, node.blockOwner)}
      dot={<StatusMark status={hold} />}
      tone={onYou ? 'attention' : 'neutral'}
      age={held === undefined ? undefined : ago(held.at)}
    >
      {reason !== '' && (
        <BannerText>
          <p>
            <LinkifiedText block>{reason}</LinkifiedText>
          </p>
        </BannerText>
      )}
      {/* Keyed by its request, so words typed as the next one arrives never run on into it. */}
      {reply !== undefined && <BannerReply key={reply.task.reason} {...reply} leaveTo={unsent} />}
    </StateBanner>
  );
}

/** A reply in a banner: its field 16 under the reason, its button filling a phone's card. */
function BannerReply({
  task,
  answers,
  leaveTo,
}: ShownReply & { leaveTo?: RefObject<HTMLElement | null> }) {
  const block = useRef<HTMLDivElement>(null);
  // Clearing the block takes the banner away, and the focus it held.
  useFocusHandoff({ block, to: leaveTo });
  return (
    <div ref={block} className="mt-4 flex flex-col gap-4 md:items-start">
      <div className="w-full">
        <TaskReplyField task={task} answers={answers} />
      </div>
      <TaskReplyButton task={task} answers={answers} size="header" />
    </div>
  );
}

/**
 * What was typed for a block since cleared without it: the request, the words,
 * and a way to drop them. While its own write still runs, it is being sent.
 */
function UnsentReplyBanner({ task, ref }: { task: ReplyTask; ref: RefObject<HTMLElement | null> }) {
  const sending = useClearing(task.id) === task.reason;
  return (
    <StateBanner ref={ref} title={sending ? 'Sending your reply' : 'Unsent reply'}>
      <BannerText>
        <p>{blockedReason(task, false)}</p>
      </BannerText>
      <BannerReply task={task} answers={false} />
    </StateBanner>
  );
}

/**
 * What put a task back to work (MMR-1177): the reason it was returned or
 * reopened, for as long as it stays in progress. It carries no state mark,
 * because the state is the banner's above it, or the header's.
 */
function SentBackBanner({ sentBack }: { sentBack: NonNullable<EngineNode['sentBack']> }) {
  const { action, at, reason } = sentBack;
  return (
    <StateBanner title={action === 'return' ? 'Sent back' : 'Reopened'} age={ago(at)}>
      {reason !== null && (
        <BannerText>
          <MarkdownBody breaks size="body" className="max-w-[70ch]">
            {reason}
          </MarkdownBody>
        </BannerText>
      )}
    </StateBanner>
  );
}

/** The question a task waits on you to answer: the note that asks it, whole, its age, and the way to answer. */
function QuestionBanner({ id, note }: { id: string; note: NodeAnnotation }) {
  return (
    <StateBanner
      title="Question"
      dot={<StateMark mark={STATE_MARKS.signal['needs-you']} />}
      tone="attention"
      age={ago(note.createdAt)}
    >
      <BannerText>
        <MarkdownBody breaks size="body" className="max-w-[70ch]">
          {note.content}
        </MarkdownBody>
      </BannerText>
      <BannerActions>
        <AnswerAction id={id} variant="formOutline" />
      </BannerActions>
    </StateBanner>
  );
}

/** The banner a task's state calls for: Work's first block. */
type BannerKind = 'agent' | 'review' | 'blocked' | 'parked' | 'question';

/**
 * Which banner a task's state calls for, if any: Agent at work while a run
 * is live, Submitted for review in review, a hold (a park only with its
 * reason), and the question of a task that needs answers, its latest note. A
 * finished task, or one ready to start, has none.
 */
function bannerOf(
  node: EngineNode,
  annotations: readonly NodeAnnotation[] = [],
): BannerKind | undefined {
  if (runIsLive(node)) {
    return 'agent';
  }
  if (node.status === 'under_review') {
    return 'review';
  }
  if (node.hold === 'blocked') {
    return 'blocked';
  }
  if (node.hold === 'parked' && (node.holdReason?.trim() ?? '') !== '') {
    return 'parked';
  }
  if (visibleGrooming(node) === 'needs_answers' && annotations.length > 0) {
    return 'question';
  }
  return undefined;
}

/** The one banner a task's state calls for, or null (`bannerOf`). */
function stateBanner(
  node: EngineNode,
  annotations: readonly NodeAnnotation[],
  margin: boolean,
  unsent: RefObject<HTMLElement | null>,
): ReactNode {
  const kind = bannerOf(node, annotations);
  if (kind === 'agent') {
    return <AgentBanner node={node} annotations={annotations} margin={margin} />;
  }
  if (kind === 'review') {
    return <ReviewBanner node={node} annotations={annotations} margin={margin} />;
  }
  if (kind === 'blocked' || kind === 'parked') {
    return <HoldBanner node={node} hold={kind} unsent={unsent} />;
  }
  const asked = annotations.at(-1);
  if (kind === 'question' && asked !== undefined) {
    return <QuestionBanner id={node.id} note={asked} />;
  }
  return null;
}

/** What a task depends on or blocks: its count in the heading, then a row per task. */
function Relations({
  title,
  rows,
}: {
  title: string;
  rows: NonNullable<EngineNode['deps']>['blocking'];
}) {
  return (
    <DetailsSection title={title} count={rows.length} ruled={false}>
      <div>
        {rows.map((r) => (
          <RelationRow key={r.id} refNode={r} stacked />
        ))}
      </div>
    </DetailsSection>
  );
}

/**
 * A task's description at reading width, or "No description." (the Work tab
 * and the edit sheet's Preview). Only blank lines go from its front, so an
 * indented code block that leads it stays code, as in a preview's About.
 */
export function TaskDescription({ text }: { text: string }) {
  const description = trimBlankLines(text);
  return description === '' ? (
    <p className="text-body text-ink">No description.</p>
  ) : (
    <MarkdownBody breaks size="body" className="max-w-[70ch]">
      {description}
    </MarkdownBody>
  );
}

/**
 * A task's Work tab: the state's banner, then why the task was sent back or
 * reopened (MMR-1177), then what a launch in T3 left and where the task stands
 * with its agreement (MMR-1211), then the one that says what waits for a check against
 * the rules (MMR-1108), which yields to a state's banner until the work has
 * started (MMR-1110), then the Groom with agent card before the task is groomed
 * (it takes a state banner's place, but follows a question, since an agent can
 * still look for the answer, and the held Start's); the description at reading width; then a
 * hairline, and what it depends on and what it blocks.
 */
export function TaskWork({
  node,
  annotations,
  check,
  clearing,
  agreement,
  pending,
  offline,
  margin = false,
}: {
  node: EngineNode;
  annotations: readonly NodeAnnotation[];
  /** How the task stands against the rules, read whole. */
  check: TaskCheckRead;
  clearing: TaskClearing;
  /** The task's agreement, while its project's workflow is on. */
  agreement: TaskAgreement | undefined;
  /** The launch whose thread is still to be told, once the workflow is off. */
  pending: PendingLaunch | undefined;
  offline: boolean;
  /** Work sits beside the record margin (from 1024, MMR-980), which holds what Details holds. */
  margin?: boolean;
}) {
  const prerequisites = node.deps === undefined ? [] : prerequisiteRows(node.deps);
  const blocking = node.deps?.blocking ?? [];
  const banner = bannerOf(node, annotations);
  const reply = useTaskReply(node);
  const unsent = useRef<HTMLElement>(null);
  const standing = bannerStanding(node);
  const waits = node.lifecycle === 'todo' || node.lifecycle === 'queued';
  // Before the work starts one banner shows, and a question takes the place also while the note
  // that asks it loads. Once it has started, the check follows the state's own banner.
  const yields = waits && (banner !== undefined || visibleGrooming(node) === 'needs_answers');
  const shown = yields ? undefined : standing;
  const checkBanner = useRef<HTMLElement>(null);
  // A check made elsewhere takes the banner away, and the focus it held.
  useFocusHandoff({ block: checkBanner, present: shown !== undefined });
  const agreementBanner = useRef<HTMLElement>(null);
  useWhyHeld(node.id, () => {
    if (checkBanner.current !== null) {
      pointAtBanner(checkBanner.current);
    } else if (standing === undefined && agreementBanner.current !== null) {
      pointAtBanner(agreementBanner.current);
    } else if (standing !== undefined) {
      toast.info(heldReason('Start', standing));
    }
  });
  return (
    <div className="flex flex-col gap-6">
      {reply?.answers === false && <UnsentReplyBanner ref={unsent} task={reply.task} />}
      {(banner !== undefined ||
        node.sentBack !== undefined ||
        agreement !== undefined ||
        pending !== undefined ||
        shown !== undefined) && (
        <div className="flex flex-col gap-3">
          {stateBanner(node, annotations, margin, unsent)}
          {node.sentBack !== undefined && <SentBackBanner sentBack={node.sentBack} />}
          <TaskAgreementBanners
            ref={agreementBanner}
            agreement={agreement}
            node={node}
            pending={pending}
          />
          {shown !== undefined && (
            <TaskCheckBanner
              ref={checkBanner}
              node={node}
              standing={shown}
              check={check}
              clearing={clearing}
            />
          )}
        </div>
      )}
      {(banner === undefined || banner === 'question') && (
        <GroomWithAgentCard node={node} offline={offline} />
      )}
      <TaskDescription text={node.description ?? ''} />
      {(prerequisites.length > 0 || blocking.length > 0) && (
        <div className="flex flex-col gap-7 border-t border-line pt-6">
          {prerequisites.length > 0 && <Relations title="Depends on" rows={prerequisites} />}
          {blocking.length > 0 && <Relations title="Blocks" rows={blocking} />}
        </div>
      )}
    </div>
  );
}

/** The run facts Details › Run shows, named as a task's own run handles. */
type RunFacts = Pick<
  EngineNode,
  'branch' | 'harness' | 'host' | 'session' | 'workerHarness' | 'workerSession'
>;

/** No run facts: a finished task whose history holds no run. */
const NO_RUN: RunFacts = {
  branch: null,
  harness: null,
  host: null,
  session: null,
  workerHarness: null,
  workerSession: null,
};

/**
 * A task's run facts: its live run handles, or the last run the read carries
 * for a done or abandoned task, whose done or abandon cleared those handles.
 * A finished task whose history holds no run (`lastRun: null`) shows none,
 * even when a later `update` set a handle on it.
 */
function runFactsOf(node: EngineNode): RunFacts {
  const last = node.lastRun;
  if (last === undefined) {
    return node;
  }
  if (last === null) {
    return NO_RUN;
  }
  return {
    branch: last.branch ?? null,
    harness: last.harness ?? null,
    host: last.host ?? null,
    session: last.session ?? null,
    workerHarness: last.worker_harness ?? null,
    workerSession: last.worker_session ?? null,
  };
}

/** Whether any of a task's run facts is set: then Details shows its Run. */
function hasRunFacts(run: RunFacts, scratchpads: readonly ScratchpadRow[]): boolean {
  return (
    run.harness != null ||
    run.session != null ||
    run.workerSession != null ||
    run.branch != null ||
    run.host != null ||
    scratchpads.length > 0
  );
}

/** The parent as a fact: its title, linked to its page, from the header's trail. */
function ParentFact({ node, tree }: { node: EngineNode; tree: EngineTree | undefined }) {
  const parent = recordTrail(projectKeyOf(node.id), tree, node.id).at(-1);
  if (parent === undefined) {
    return null;
  }
  return (
    <Fact label="Parent">
      <Link {...parent.to} className={FACT_LINK_CLASS}>
        {parent.label}
      </Link>
    </Fact>
  );
}

/** Run's facts: every run fact that is set, whatever the status. */
function RunFactList({
  run,
  scratchpads,
  layout,
}: {
  run: RunFacts;
  scratchpads: readonly ScratchpadRow[];
  layout: FactsLayout;
}) {
  return (
    <Facts layout={layout}>
      {run.harness != null && (
        <Fact label="Harness">
          <FactMono>{run.harness}</FactMono>
        </Fact>
      )}
      {run.session != null && (
        <Fact label="Main session">
          <FactMono>{run.session}</FactMono>
        </Fact>
      )}
      <WorkerFact node={run} />
      {run.branch != null && (
        <Fact label="Branch">
          <FactMono>{run.branch}</FactMono>
        </Fact>
      )}
      {run.host != null && (
        <Fact label="Host">
          <FactMono>{run.host}</FactMono>
        </Fact>
      )}
      {scratchpads.map((s) => (
        <Fact key={s.id} label="Scratchpad">
          {s.title}
        </Fact>
      ))}
    </Facts>
  );
}

/** Open in T3 for the run, 20 under Run's facts, as the page's outline. */
function RunOpenInT3({ run }: { run: RunFacts }) {
  return (
    <OpenInT3
      look="page"
      harness={run.harness}
      host={run.host}
      session={run.session}
      className="mt-5"
    />
  );
}

/**
 * An instant as a Record fact: in the timeline's voice, the full zoned time in
 * its title. `mono` sets it as a timestamp used as data (DESIGN.md, Type), as
 * a task's Record dates are.
 */
export function FactTime({ at, mono = false }: { at: Date; mono?: boolean }) {
  const time = (
    <time dateTime={at.toISOString()} title={absoluteTime(at)}>
      {dayAndTime(at, browserTimeZone())}
    </time>
  );
  return mono ? <FactMono>{time}</FactMono> : time;
}

/** One exception that stands: the rule the task departs from, by its title once the rules are read, and why. */
function ExceptionFact({
  exception: { reason, rule },
}: {
  exception: TaskGuidance['exceptions'][number];
}) {
  const rules = useQuery(guidanceRulesQuery(projectKeyOf(rule)));
  return (
    <Fact label="Exception">
      {/* Over the reason, whose line would take the target's lower edge; the reason's own links are over it in turn. */}
      <Link {...ruleLink(rule)} className={cn(FACT_LINK_CLASS, 'relative')}>
        {rules.data?.rules.find(({ id }) => id === rule)?.title ?? rule}
      </Link>
      <p className="mt-1 text-pretty text-ink [&_a]:relative">
        <LinkifiedText>{reason}</LinkifiedText>
      </p>
    </Fact>
  );
}

/** One of Details' groups: a section of the tab below 1024, or a group of the margin from 1024. */
type TaskGroup = { title: string; body: ReactNode };

/**
 * What Details holds, in its groups: Status (the status, its signals, and
 * grooming before it starts), Guidance (when it was last checked against the
 * rules, how many it relies on, and each exception that stands; none before its first check), Record (its
 * parent, dates, and external ref), and Run, which a task that never ran has none of. In the margin (from
 * 1024, MMR-980) Status leaves out the status and grooming, which the
 * header's status line and chip show, and is
 * left out with nothing else to hold, and Record leaves out the external ref
 * while the review banner shows it as the pull request.
 */
function taskGroups(
  node: EngineNode,
  tree: EngineTree | undefined,
  scratchpads: readonly ScratchpadRow[],
  guidance: TaskGuidance | undefined,
  layout: FactsLayout,
): TaskGroup[] {
  const margin = layout === 'margin';
  const grooming = visibleGrooming(node);
  const tags = node.tags ?? [];
  const signals = node.open_ended === true || node.verdicts?.stale === true;
  const run = runFactsOf(node);
  const statusFacts = [
    !margin && (
      <Fact key="status" label="Status">
        <StatusBadge status={node.status} />
      </Fact>
    ),
    node.size != null && (
      <Fact key="size" label="Size">
        {SIZE_WORD[node.size]}
      </Fact>
    ),
    node.priority != null && (
      <Fact key="priority" label="Priority">
        <FactMono>{node.priority}</FactMono>
      </Fact>
    ),
    // The header's chip names grooming beside the margin, as its status line names the status.
    !margin && grooming !== undefined && (
      <Fact key="grooming" label="Grooming">
        {GROOMING_WORD[grooming]}
      </Fact>
    ),
    tags.length > 0 && (
      <Fact key="tags" label="Tags">
        <span className="flex min-w-0 flex-wrap gap-1">
          {tags.map((t) => (
            // A long tag wraps inside its value track, so the margin never pushes the page sideways.
            <Badge
              key={t.tag}
              variant="mono"
              className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
            >
              {t.tag}
            </Badge>
          ))}
        </span>
      </Fact>
    ),
    signals && (
      <Fact key="signals" label="Signals">
        <span className="flex flex-wrap gap-1">
          {node.open_ended === true && <OpenEndedBadge />}
          {node.verdicts?.stale === true && <StaleBadge />}
        </span>
      </Fact>
    ),
  ].filter((fact) => fact !== false);
  // The review banner shows the external ref as its pull request; beside it the margin repeats it not.
  const refInBanner = margin && bannerOf(node) === 'review';
  const groups: TaskGroup[] = [];
  if (statusFacts.length > 0) {
    groups.push({ body: <Facts layout={layout}>{statusFacts}</Facts>, title: 'Status' });
  }
  if (guidance?.check != null) {
    groups.push({
      body: (
        <Facts layout={layout}>
          <Fact label="Checked">
            <FactTime at={guidance.check.at} mono />
          </Fact>
          <Fact label="Relies on">{reliesOn(guidance.check)}</Fact>
          {guidance.exceptions.map((exception) => (
            <ExceptionFact key={exception.rule} exception={exception} />
          ))}
        </Facts>
      ),
      title: 'Guidance',
    });
  }
  groups.push({
    body: (
      <Facts layout={layout}>
        <ParentFact node={node} tree={tree} />
        <Fact label="Created">
          <FactTime at={node.createdAt} mono />
        </Fact>
        <Fact label="Updated">
          <FactTime at={node.updatedAt} mono />
        </Fact>
        <Fact label="Completed">
          {node.completedAt == null ? (
            <span className="text-ink-dim">Not yet</span>
          ) : (
            <FactTime at={node.completedAt} mono />
          )}
        </Fact>
        {node.target != null && <Fact label="Target">{node.target}</Fact>}
        {node.externalRef != null && !refInBanner && (
          <Fact label="External ref">
            <ExternalRef value={node.externalRef} className={FACT_LINK_CLASS} />
          </Fact>
        )}
      </Facts>
    ),
    title: 'Record',
  });
  if (hasRunFacts(run, scratchpads)) {
    groups.push({
      body: (
        <>
          <RunFactList run={run} scratchpads={scratchpads} layout={layout} />
          <RunOpenInT3 run={run} />
        </>
      ),
      title: 'Run',
    });
  }
  return groups;
}

/** A task's Details tab, below 1024: its groups as sections (`taskGroups`). */
export function TaskDetails({
  node,
  tree,
  scratchpads,
  guidance,
}: {
  node: EngineNode;
  tree: EngineTree | undefined;
  scratchpads: readonly ScratchpadRow[];
  /** The task's standing, once read; none in a project with no rules. */
  guidance: TaskGuidance | undefined;
}) {
  return (
    <div className="flex flex-col">
      {taskGroups(node, tree, scratchpads, guidance, 'column').map((group) => (
        <DetailsSection key={group.title} title={group.title}>
          {group.body}
        </DetailsSection>
      ))}
    </div>
  );
}

/**
 * A task's record margin, from 1024: what
 * Details holds, as margin groups, beside every tab.
 */
export function TaskMargin({
  node,
  tree,
  scratchpads,
  guidance,
}: {
  node: EngineNode;
  tree: EngineTree | undefined;
  scratchpads: readonly ScratchpadRow[];
  /** The task's standing, once read; none in a project with no rules. */
  guidance: TaskGuidance | undefined;
}) {
  return (
    <>
      {taskGroups(node, tree, scratchpads, guidance, 'margin').map((group) => (
        <MarginGroup key={group.title} title={group.title}>
          {group.body}
        </MarginGroup>
      ))}
    </>
  );
}
