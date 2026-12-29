import type { TaskPickup } from '@mimir/contract';
import { markdownExcess } from '@mimir/helpers';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { ANSWER_OFFLINE } from '../api/pickup-queries';
import { browserTimeZone } from '../api/queries';
import {
  agreedTerms,
  agreedWords,
  answersOffered,
  dayWord,
  mayBegin,
  movedBetween,
  priorText,
  sameTerms,
  standingOf,
  startTerms,
  taskText,
} from '../lib/agreement';
import type { MergeTerms, MovedPickup, PickupAction, TaskText } from '../lib/agreement';
import { useBrowserOnline } from '../lib/connectivity';
import { focusPage } from '../lib/focus-main';
import type { AnswerOutcome, PickupAnswer } from '../lib/pickup-answer';
import { plainMarks } from '../lib/plain-marks';
import { STATE_MARKS } from '../lib/state-marks';
import { textChange } from '../lib/task-standing';
import type { WordMark } from '../lib/wording-marks';
import { wordingChange } from '../lib/wording-marks';
import {
  How,
  MergeOutcome,
  MovedTerms,
  Steady,
  Strong,
  comparedWith,
  groupOf,
} from './agreement-parts';
import { MarkdownBody } from './markdown-body';
import { JUST_ADDED, MarkKey, MarkedWording } from './marked-wording';
import { Mono } from './mono';
import { Fact, FactMono, Facts } from './patterns/facts';
import { DOUBLE_PRESS_MS } from './patterns/feed/double-press';
import { BLOCK_PROPS } from './patterns/form-block';
import { FormField, FormGroup, FormSheet, FormTextInput } from './patterns/form-sheet';
import { BannerFacts, BannerText, StateBanner, pointAtBanner } from './patterns/state-banner';
import { Note, RewordedText } from './reworded-text';
import { TaskDescription } from './task-page';
import { SegmentedControl } from './ui/segmented-control';
import { StateMark } from './ui/state-mark';
import { Marked } from './workflow-parts';

/*
 * A task's agreement (MMR-1211): the exact text and what changed in it, then
 * the merge terms, over the answers. It holds one version still while it is
 * open, whatever a poll brings, and every answer names that version. An answer
 * to another version records nothing: the sheet shows what changed and waits
 * for the operator to choose again.
 */

/** One opening of the sheet: the version it holds, and why it opened when a press elsewhere led to it. */
export type SheetOpening = {
  key: number;
  pickup: TaskPickup;
  moved?: MovedPickup;
  /** What the press that opened it could not record. */
  failure?: string;
  opener: HTMLElement | null;
};

const METHODS: readonly { label: string; value: MergeTerms['method'] }[] = [
  { label: 'Squash', value: 'squash' },
  { label: 'Rebase', value: 'rebase' },
  { label: 'Merge', value: 'merge' },
];
/** Offered only where the terms on file already use it, so they can be kept. */
const FAST_FORWARD = { label: 'Fast-forward', value: 'fast-forward' } as const;
const methodsFor = (pickup: TaskPickup) =>
  startTerms(pickup).method === 'fast-forward' ? [...METHODS, FAST_FORWARD] : METHODS;

const ANSWER_LABEL: Record<PickupAction, string> = {
  approve: 'Approve for later',
  approve_and_start: 'Approve and let it begin',
  authorize: 'Let it begin',
};

/** An answer's button. New terms on a task that may begin already are a save: they take nothing back. */
function answerLabel(action: PickupAction, pickup: TaskPickup, sending: boolean): string {
  if (sending) {
    return 'Recording…';
  }
  return action === 'approve_and_start' && mayBegin(pickup)
    ? 'Save merge terms'
    : ANSWER_LABEL[action];
}

/** Whether the sheet's terms are not the ones in force. A group's are never this sheet's to change. */
const changes = (pickup: TaskPickup, terms: MergeTerms) =>
  pickup.approved &&
  !pickup.shared &&
  !sameTerms({ ...terms, target: terms.target.trim() }, startTerms(pickup));

/** What the answers on offer lead to: who merges, what "Let it begin" permits, and that T3 stays out of it. */
function outcomeWords(pickup: TaskPickup, terms: MergeTerms, otherThread: boolean): ReactNode {
  const offered = answersOffered(pickup, changes(pickup, terms));
  if (offered.length === 0) {
    switch (standingOf(pickup)) {
      case 'group': {
        return 'Nothing to approve here. The whole group needs one answer.';
      }
      case 'waiting': {
        return 'Nothing to approve here. You approved this version already.';
      }
      default: {
        return pickup.shared
          ? 'Nothing to approve. This version is approved and may begin.'
          : 'Nothing to approve. Change a merge term to save new ones.';
      }
    }
  }
  const saves = mayBegin(pickup);
  return (
    <>
      <MergeOutcome pickup={pickup} terms={terms} />{' '}
      {saves ? 'It keeps its permission to begin.' : '“Let it begin” permits an agent to start.'}{' '}
      {/* A no-break space keeps “No T3” on one line. */}
      {otherThread ? 'No other T3 thread opens.' : 'No\u00A0T3 thread opens.'}
    </>
  );
}

/** Every wording the note can take while the terms change, for `Steady`. */
function everyOutcome(pickup: TaskPickup, terms: MergeTerms, otherThread: boolean) {
  if (pickup.shared) {
    return [];
  }
  return (['operator', 'agent'] as const).flatMap((merge_by) =>
    methodsFor(pickup).map(({ value: method }) => ({
      key: `${merge_by} ${method}`,
      words: outcomeWords(pickup, { ...terms, merge_by, method }, otherThread),
    })),
  );
}

export function AgreementSheet({
  opening,
  open,
  offline: hostOffline,
  otherThread,
  onAnswer,
  onClose,
}: {
  opening: SheetOpening;
  open: boolean;
  offline: boolean;
  /** The task has a T3 thread already, so the note says no other one opens. */
  otherThread: boolean;
  onAnswer: (shown: TaskPickup, answer: PickupAnswer) => Promise<AnswerOutcome>;
  onClose: () => void;
}) {
  const [shown, setShown] = useState(opening.pickup);
  const [moved, setMoved] = useState(opening.moved);
  const [failure, setFailure] = useState(opening.failure);
  // The operator's own terms, once they change one; until then the version's.
  const [chosen, setChosen] = useState<MergeTerms>();
  const [sending, setSending] = useState<PickupAction>();
  const banner = useRef<HTMLElement>(null);
  const answered = useRef(false);
  const readAt = useRef(Number.NEGATIVE_INFINITY);
  const online = useBrowserOnline();
  const offline = hostOffline || !online;
  const id = shown.agreement.id;
  const terms = chosen ?? startTerms(shown);
  const noBranch = !shown.shared && terms.target.trim() === '';
  const offered = answersOffered(shown, changes(shown, terms));
  const main = offered.at(-1);
  const second = offered.length > 1 ? offered[0] : undefined;

  // An answer that found another version: the operator reads what changed first.
  const reread = moved === opening.moved ? undefined : moved;
  useEffect(() => {
    if (reread !== undefined && banner.current !== null) {
      pointAtBanner(banner.current);
    }
  }, [reread]);

  /** Sends one answer. It rejects, which keeps the sheet, unless the board holds the answer. */
  const answer = async (action: PickupAction) => {
    // A second press meant for the version before never answers the one that took its place.
    if (performance.now() - readAt.current < DOUBLE_PRESS_MS) {
      throw new Error('the version on screen has just changed');
    }
    setSending(action);
    setFailure(undefined);
    const approves = action !== 'authorize' && !shown.shared;
    const outcome = await onAnswer(shown, {
      action,
      ...(approves ? { terms: { ...terms, target: terms.target.trim() } } : {}),
    });
    setSending(undefined);
    if (outcome.kind === 'failed') {
      setFailure(outcome.note);
      throw new Error(outcome.note);
    }
    if (outcome.kind === 'moved') {
      const now = movedBetween(shown, outcome.latest, 'reading');
      setMoved(now);
      setShown(outcome.latest);
      if (now.terms !== undefined) {
        setChosen(undefined);
      }
      readAt.current = performance.now();
      throw new Error('the version on screen is not the board’s');
    }
    answered.current = true;
  };

  const change = (next: Partial<MergeTerms>) => {
    setChosen({ ...terms, ...next });
    setFailure(undefined);
  };

  let note: { words: ReactNode; wrong?: boolean } = {
    words: outcomeWords(shown, terms, otherThread),
  };
  if (sending !== undefined) {
    note = { words: 'Recording your answer.' };
  } else if (offline) {
    note = { words: ANSWER_OFFLINE };
  } else if (noBranch) {
    note = { words: 'Name the branch to merge into.', wrong: true };
  } else if (failure !== undefined) {
    note = { words: failure, wrong: true };
  }

  return (
    <FormSheet
      reading
      open={open}
      onClose={onClose}
      title={shown.approved || offered.length === 0 ? 'Agreement' : 'Review and approve'}
      context={
        <>
          Task <span className="font-mono">{id}</span>
        </>
      }
      {...(main === undefined ? {} : { commitLabel: answerLabel(main, shown, sending === main) })}
      onCommit={() => (main === undefined ? undefined : answer(main))}
      {...(second === undefined
        ? {}
        : {
            secondaryCommit: {
              label: answerLabel(second, shown, sending === second),
              onCommit: () => answer(second),
            },
          })}
      commitHeld={offline || noBranch}
      note={
        <Steady role="status" all={everyOutcome(shown, terms, otherThread)}>
          {note.words}
        </Steady>
      }
      noteTone={note.wrong === true ? 'error' : 'default'}
      {...(opening.moved === undefined ? {} : { initialFocus: banner })}
      finalFocus={() => {
        const { opener } = opening;
        const back = !answered.current && opener?.isConnected === true;
        return back ? opener : focusPage();
      }}
    >
      {moved !== undefined && (
        <div {...BLOCK_PROPS}>
          <MovedBanner ref={banner} moved={moved} pickup={shown} />
        </div>
      )}
      {shown.legacy !== null && shown.agreement.agreement === null && (
        <div {...BLOCK_PROPS}>
          <NoteBanner legacy={shown.legacy} />
        </div>
      )}
      {/* A new comparison starts on the newest changes. */}
      <TaskWords key={shown.version} pickup={shown} opened={moved?.from} />
      <AgreedWords pickup={shown} moved={moved?.words} />
      {shown.shared ? (
        <GroupScope pickup={shown} />
      ) : (
        <TermsFields pickup={shown} terms={terms} noBranch={noBranch} onChange={change} />
      )}
      {/* On a phone a changed term brings a second answer over the lone go-ahead. Its room is kept
          here, or the scroll would end short, and the choices jump, as that answer goes again. */}
      {main === 'authorize' && !shown.shared && (
        <div aria-hidden className="-mt-6 h-13 md:hidden" />
      )}
    </FormSheet>
  );
}

const MOVED_WHEN = {
  during: 'changed while T3 was starting',
  launch: 'changed before it launched',
  reading: 'changed while you were reading',
} as const;

/** What moved, as a banner's title names it. */
export function movedTitle({ by, from, terms, words }: MovedPickup): string {
  if (from !== undefined) {
    return `The task ${MOVED_WHEN[by]}`;
  }
  const when = by === 'launch' ? 'changed before the task launched' : MOVED_WHEN[by];
  if (terms !== undefined) {
    return `The merge terms ${when}`;
  }
  return `${words === undefined ? 'The agreement' : 'The agreed terms'} ${when}`;
}

/** What the press that found it did not do, and what is left to the operator. */
function movedSay({ by, from, terms }: MovedPickup, pickup: TaskPickup): string {
  if (by === 'launch') {
    return 'Nothing was sent to T3: no thread, no place in the queue, no permission. Read what changed, then choose again.';
  }
  if (by === 'during' && pickup.approved) {
    const stands = mayBegin(pickup) ? 'and may begin' : 'and waits for your go-ahead';
    return `This launch didn’t queue the task. The version below is approved, ${stands}. Read what changed, then choose.`;
  }
  if (by === 'during') {
    return 'The new version isn’t queued or approved. Read what changed, then choose.';
  }
  if (terms !== undefined) {
    return 'Nothing was recorded. The latest terms are below. Read what changed, then choose again.';
  }
  return from === undefined
    ? 'Nothing was recorded. The latest is below. Read it, then choose again.'
    : 'Nothing was recorded. Your merge terms are still here. Read what changed, then choose again.';
}

function MovedBanner({
  moved,
  pickup,
  ref,
}: {
  moved: MovedPickup;
  pickup: TaskPickup;
  ref: React.Ref<HTMLElement>;
}) {
  return (
    <StateBanner
      ref={ref}
      inSheet
      tone="warning"
      dot={<StateMark mark={STATE_MARKS.signal.warning} />}
      title={movedTitle(moved)}
    >
      <BannerText>{movedSay(moved, pickup)}</BannerText>
      {moved.terms !== undefined && (
        <BannerFacts>
          <Facts>
            <MovedTerms terms={moved.terms} />
          </Facts>
        </BannerFacts>
      )}
    </StateBanner>
  );
}

function noteMatch({ description, matches, title }: NonNullable<TaskPickup['legacy']>): string {
  if (matches === true) {
    return title === null ? 'The same as today, by its fingerprint.' : 'The same as today.';
  }
  if (title !== null || description !== null) {
    return 'Different from today. The changes are marked below.';
  }
  return matches === null
    ? 'The note kept neither the wording nor a fingerprint, so what changed since can’t be shown.'
    : 'Different from today. The note kept only a fingerprint, so the old wording can’t be shown.';
}

/** An earlier note, as evidence: what it says, and what can be told of the text it was about. */
function NoteBanner({ legacy }: { legacy: NonNullable<TaskPickup['legacy']> }) {
  return (
    <StateBanner inSheet title="What you agreed before" age={dayWord(legacy.at, browserTimeZone())}>
      <div className="mt-2 border-l-2 border-line-bright pl-3 text-ink-bright">
        <MarkdownBody breaks size="body">
          {legacy.note}
        </MarkdownBody>
      </div>
      <BannerFacts>
        <Facts>
          <Fact label="Text then">{noteMatch(legacy)}</Fact>
          {legacy.fingerprint !== null && (
            <Fact label="Fingerprint">
              <FactMono>{legacy.fingerprint}</FactMono>
            </Fact>
          )}
          <Fact label="Merge then">
            Only what the note says. Choose who merges below if you still want that.
          </Fact>
        </Facts>
      </BannerFacts>
    </StateBanner>
  );
}

/** The marks two versions of a task's words hold between them, for the key. */
function marksOf(before: TaskText, after: TaskText, late: boolean): WordMark[] {
  const runs = plainMarks(before.title, after.title);
  const words = wordingChange(before.description ?? '', after.description ?? '');
  const added = words.added > 0 || runs.some(({ mark }) => mark === 'added');
  const removed = words.removed > 0 || runs.some(({ mark }) => mark === 'removed');
  return [
    ...(added ? [late ? ('late' as const) : ('added' as const)] : []),
    ...(removed ? ['removed' as const] : []),
  ];
}

/** Past the comparison's budget a text shows whole, and the sheet says that its changes are not marked. */
const tooLong = (text: TaskText) => markdownExcess(text.description ?? '') !== undefined;

function MarkedTitle({ before, after, late }: { before: string; after: string; late: boolean }) {
  return plainMarks(before, after).map(({ mark, text }, index) =>
    mark === undefined ? (
      text
    ) : (
      <Marked
        // oxlint-disable-next-line react/no-array-index-key -- the runs of one text, in order
        key={index}
        mark={mark === 'added' && late ? 'late' : mark}
        spoken={JUST_ADDED.spoken}
      >
        {text}
      </Marked>
    ),
  );
}

/**
 * The exact words the approval covers, with what changed marked: since the
 * version the sheet had open, when an answer found a newer one, or since the
 * one approved before.
 */
function TaskWords({ pickup, opened }: { pickup: TaskPickup; opened: TaskText | undefined }) {
  const text = taskText(pickup);
  const prior = priorText(pickup);
  const apart =
    opened !== undefined &&
    prior !== undefined &&
    !(opened.title === prior.title && opened.description === prior.description);
  const [against, setAgainst] = useState<'latest' | 'prior'>('latest');
  const late = opened !== undefined && (!apart || against === 'latest');
  const from = late ? opened : prior;
  const was = from?.description ?? '';
  const is = text.description ?? '';
  const unmarked = from !== undefined && (tooLong(from) || tooLong(text));
  const how = from === undefined || unmarked ? 'same' : textChange(was, is);
  const marks = from === undefined || unmarked ? [] : marksOf(from, text, late);
  const says = `${comparedWith(pickup, late)}${unmarked ? ' This text is too long to mark them.' : ''}`;
  return (
    <>
      {from !== undefined &&
        (apart ? (
          <FormField label="Show changes" choice help={says}>
            <SegmentedControl
              size="field"
              ariaLabel="Show changes"
              value={against}
              onChange={setAgainst}
              options={[
                { label: 'Latest', value: 'latest' },
                {
                  label: pickup.agreement.agreement === null ? 'Note' : 'Approval',
                  value: 'prior',
                },
              ]}
            />
          </FormField>
        ) : (
          <div {...BLOCK_PROPS} className="-mb-2 scroll-mt-6">
            <Note>{says}</Note>
          </div>
        ))}
      {/* A tab stop, so the keyboard can scroll what the approval covers. */}
      <section
        {...BLOCK_PROPS}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a long text to scroll by key
        tabIndex={0}
        aria-label="Task text"
        className="scroll-mt-6 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid focus-visible:outline-accent"
      >
        {marks.length > 0 && <MarkKey marks={marks} late={JUST_ADDED.name} className="mb-4" />}
        <h3 className="mb-3 text-[1.0625rem] leading-6 font-semibold text-pretty wrap-anywhere text-ink-bright">
          {from === undefined ? (
            text.title
          ) : (
            <MarkedTitle before={from.title} after={text.title} late={late} />
          )}
        </h3>
        {how === 'same' && <TaskDescription text={is} />}
        {how === 'layout' && <RewordedText before={was} after={is} />}
        {how === 'words' && (
          <MarkedWording
            against={was}
            show="both"
            {...(late ? { checked: was, spoken: JUST_ADDED.spoken } : {})}
          >
            {is}
          </MarkedWording>
        )}
      </section>
    </>
  );
}

/** What choosing Me commits to, by what it takes back or leaves behind. */
function operatorMerges({ agreement: { agreement }, approved, legacy, proposal }: TaskPickup) {
  const first = 'You merge this version.';
  if (agreement?.merge_by === 'agent') {
    return approved
      ? `${first} This takes the merge back from the agent.`
      : `${first} The agent’s earlier permission to merge doesn’t carry over.`;
  }
  const suggests = agreement === null && legacy === null && proposal.merge_by === 'agent';
  return suggests
    ? `${first} The project suggests an agent. Choose Agent to let one merge when checks are green.`
    : `${first} Choose Agent to let one merge when checks are green.`;
}

function AgentMerges() {
  return (
    <span className="text-ink-bright">
      <Strong>An agent merges this version</Strong> when checks are green, without asking you again.
    </span>
  );
}

function TermsFields({
  pickup,
  terms,
  noBranch,
  onChange,
}: {
  pickup: TaskPickup;
  terms: MergeTerms;
  noBranch: boolean;
  onChange: (next: Partial<MergeTerms>) => void;
}) {
  const mine = operatorMerges(pickup);
  return (
    <FormGroup title="Merge terms">
      <FormField
        label="Who merges"
        choice
        help={
          <Steady
            all={[
              { key: 'operator', words: mine },
              { key: 'agent', words: <AgentMerges /> },
            ]}
          >
            {terms.merge_by === 'agent' ? <AgentMerges /> : mine}
          </Steady>
        }
      >
        <SegmentedControl
          size="field"
          ariaLabel="Who merges"
          value={terms.merge_by}
          onChange={(merge_by) => {
            onChange({ merge_by });
          }}
          options={[
            { label: 'Me', value: 'operator' },
            { label: 'Agent', value: 'agent' },
          ]}
        />
      </FormField>
      <FormField label="Merge method" choice>
        <SegmentedControl
          size="field"
          fit={methodsFor(pickup).length > METHODS.length}
          ariaLabel="Merge method"
          value={terms.method}
          onChange={(method) => {
            onChange({ method });
          }}
          options={methodsFor(pickup)}
        />
      </FormField>
      <FormField
        label="Target branch"
        error={noBranch ? 'Name the branch to merge into.' : undefined}
      >
        <FormTextInput
          value={terms.target}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          onChange={(event) => {
            onChange({ target: event.target.value });
          }}
          onKeyDown={(event) => {
            // Enter would send the form: an approval, and leave to begin, from a field.
            if (event.key === 'Enter') {
              event.preventDefault();
            }
          }}
        />
      </FormField>
    </FormGroup>
  );
}

/**
 * What was agreed in words beside the merge terms, whole, since the approval
 * carries it on: with what changed in it marked, when a newer one arrived or a
 * delivery's text has left the one agreed.
 */
function AgreedWords({ pickup, moved }: { pickup: TaskPickup; moved: string | undefined }) {
  const words = agreedWords(pickup);
  if (words === undefined) {
    return null;
  }
  const { now } = words;
  const was = moved ?? words.was;
  const counts = was === undefined ? { added: 0, removed: 0 } : wordingChange(was, now);
  const marks = (['added', 'removed'] as const).filter((mark) => counts[mark] > 0);
  return (
    <FormGroup
      title="Agreed terms"
      explanation={
        pickup.shared
          ? 'The whole group works to these.'
          : 'An agent recorded these with you. Your approval carries them on.'
      }
    >
      <div {...BLOCK_PROPS} className="-mt-1 scroll-mt-6">
        {marks.length > 0 && <MarkKey marks={marks} className="mb-4" />}
        {was === undefined ? (
          <MarkdownBody breaks size="body">
            {now}
          </MarkdownBody>
        ) : (
          <RewordedText before={was} after={now} />
        )}
      </div>
    </FormGroup>
  );
}

/** What one task's approval covers when it shares its agreement: this task alone, and none of the group's terms. */
function GroupScope({ pickup }: { pickup: TaskPickup }) {
  const { agreement, group_current: whole, id, live } = pickup.agreement;
  const limit = live?.time_cap_minutes ?? agreement?.time_cap_minutes;
  const group = groupOf(pickup);
  const named = group.title !== undefined && group.id !== undefined;
  const name = named ? (
    <>
      {' '}
      in {group.title} (<Mono>{group.id}</Mono>)
    </>
  ) : null;
  const agreed = agreedTerms(pickup);
  const keep = group.others === 1 ? 'keeps' : 'keep';
  const they = group.others === 1 ? 'it already has' : 'they already have';
  const stuck = standingOf(pickup) === 'group';
  return (
    <FormGroup
      title={stuck ? 'Its group' : 'What this approval covers'}
      explanation={
        stuck ? (
          <>
            This task shares its agreement with {group.rest}
            {name}, so it can’t be approved alone. Ask an agent to agree the whole group with you.
          </>
        ) : (
          <>
            This covers <Mono>{id}</Mono> alone. The {group.rest}
            {name} {keep} the approval and permission {they}.
          </>
        )
      }
    >
      <div {...BLOCK_PROPS} className="-mt-1 flex scroll-mt-6 flex-col gap-4">
        <Facts>
          {agreed !== undefined && (
            <Fact label="Merge">
              {agreed.merge_by === 'agent'
                ? 'An agent, with the group, once checks are green'
                : 'You, with the group'}
              : <How terms={agreed} />
            </Fact>
          )}
          {limit != null && (
            <Fact label="Time limit">
              {limit.toLocaleString('en-US')} {limit === 1 ? 'minute' : 'minutes'}
            </Fact>
          )}
          {!whole && !stuck && (
            <Fact label="Group">
              Confirm the group again before it merges, because one of its tasks changed.
            </Fact>
          )}
        </Facts>
        <Note>Change the group’s merge terms, order and limits on the delivery.</Note>
      </div>
    </FormGroup>
  );
}
