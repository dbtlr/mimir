import { useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { useAnswerGap } from '../api/guidance-mutations';
import type { EngineChange, EngineCheck } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { dayAndTime, momentName, momentPhrase } from '../lib/day-folds';
import {
  casesSummary,
  countWord,
  editableDrafts,
  gapsHeading,
  latestFinishedCheck,
  openGaps,
  rulesPhrase,
  runningCheck,
} from '../lib/guidance-change';
import type { Gap } from '../lib/guidance-change';
import { editedAt } from '../lib/guidance-review';
import { STATE_MARKS } from '../lib/state-marks';
import { dialogStop } from './guidance-change-decline';
import {
  CaseRows,
  GapQuotes,
  HELD_REASON,
  Quote,
  TextButton,
  casesHeading,
  gapsTitle,
  opening,
} from './guidance-change-parts';
import type { AgentMessageState } from './guidance-change-send';
import { RunningCheck } from './guidance-change-state';
import type { ChangeStateProps } from './guidance-change-state';
import { OpenInT3 } from './open-in-t3';
import { ActionMenu } from './patterns/action-menu';
import { useLeaveFocus } from './patterns/leave-focus';
import { ListFold } from './patterns/list-page';
import type { FinalFocus } from './patterns/opener';
import { Reason } from './patterns/reason';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import { ActionButton } from './ui/action-button';
import { ChevronDownIcon } from './ui/icons';
import { StateMark } from './ui/state-mark';

/*
 * The Check tab: the gaps nobody has answered, which lead it, then what the
 * latest check read, who ran it, and the checks before it.
 */

/** One of the change's rules that has wording to edit. */
export type EditableRule = { rule: string; title: string };

type EditRule = (rule: string, from: FinalFocus) => void;

/**
 * The card's way to the edit sheet. A gap does not record which rule it is
 * about, so with more than one to edit the button lists them.
 */
function EditButton({
  rules,
  label,
  solid,
  held,
  why,
  onEdit,
}: {
  rules: readonly EditableRule[];
  /** What the button reads with one rule to edit. */
  label: string;
  solid: boolean;
  held: boolean;
  why: string | undefined;
  onEdit: EditRule;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const look = {
    'aria-describedby': why,
    'aria-disabled': held ? true : undefined,
    size: 'header',
    variant: solid ? 'action' : 'formOutline',
  } as const;
  const [only] = rules;
  if (only === undefined) {
    return null;
  }
  const edit = (rule: string) => onEdit(rule, () => button.current);
  if (rules.length === 1 || held) {
    return (
      <ActionButton
        ref={button}
        {...look}
        onClick={() => {
          if (!held) {
            edit(only.rule);
          }
        }}
      >
        {rules.length === 1 ? label : 'Edit a rule'}
        {rules.length > 1 && <ChevronDownIcon className="size-4 md:size-4" />}
      </ActionButton>
    );
  }
  return (
    <ActionMenu
      title="Edit a rule"
      entries={rules.map(({ rule, title }) => ({
        key: rule,
        kind: 'action',
        label: title,
        onSelect: () => edit(rule),
      }))}
      trigger={
        <ActionButton ref={button} {...look}>
          Edit a rule
          <ChevronDownIcon className="size-4 md:size-4" />
        </ActionButton>
      }
    />
  );
}

/** One gap's own answers. "Fixed" waits for the wording to move past the check, as the board does. */
function GapAnswers({
  gap,
  text,
  solid,
  held,
  why,
  before,
  between,
  onLeave,
  onFixed,
}: {
  gap: Gap;
  /** The element that holds the gap's words, which end each button's name. */
  text: string;
  solid: boolean;
  held: boolean;
  why: string | undefined;
  before?: ReactNode;
  between?: ReactNode;
  onLeave: (gap: Gap, from: HTMLElement) => void;
  onFixed: (gap: Gap) => void;
}) {
  const id = useId();
  return (
    <BannerActions>
      {before}
      {gap.fixable && (
        <ActionButton
          id={`${id}-fixed`}
          size="header"
          variant={solid ? 'action' : 'formOutline'}
          aria-labelledby={`${id}-fixed ${text}`}
          aria-describedby={why}
          aria-disabled={held ? true : undefined}
          onClick={() => {
            if (!held) {
              onFixed(gap);
            }
          }}
        >
          Mark it fixed
        </ActionButton>
      )}
      {between}
      <ActionButton
        id={`${id}-leave`}
        size="header"
        variant="formOutline"
        aria-labelledby={`${id}-leave ${text}`}
        aria-describedby={why}
        aria-disabled={held ? true : undefined}
        onClick={(event) => {
          if (!held) {
            onLeave(gap, event.currentTarget);
          }
        }}
      >
        Leave it as is…
      </ActionButton>
    </BannerActions>
  );
}

/** A gap in a card of several: its words, then its answers. Once answered it hands focus to the card. */
function GapRow({
  gap,
  finalFocus,
  ...answers
}: {
  gap: Gap;
  finalFocus: () => HTMLElement | null;
  held: boolean;
  why: string | undefined;
  onLeave: (gap: Gap, from: HTMLElement) => void;
  onFixed: (gap: Gap) => void;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  useLeaveFocus(row, { finalFocus });
  return (
    <li ref={row} className="border-t border-line pt-4 pb-4 last:pb-0">
      <p id={id} className="max-w-[70ch] text-body text-pretty text-ink wrap-anywhere">
        {gap.finding.text}
      </p>
      <GapAnswers gap={gap} text={id} solid={false} {...answers} />
    </li>
  );
}

const gapKey = ({ check, finding }: Gap): string => `${String(check)}.${String(finding.number)}`;

/** What answering leads to, under the card's edit button. */
function answerHelp(change: EngineChange, gaps: readonly Gap[], canEdit: boolean): string {
  const fixable = gaps.some((gap) => gap.fixable);
  if (change.state === 'changed_since_check') {
    return fixable && gaps.length > 1
      ? 'Say what your edit fixed. Next, a fresh agent checks the new wording.'
      : 'Next, a fresh agent checks the new wording.';
  }
  if (change.state === 'being_checked') {
    return 'An agent is checking the wording as it stands. The change comes to you once every gap is answered.';
  }
  const whole = gaps.length === 2 ? 'both' : `all ${countWord(gaps.length)}`;
  const leave =
    gaps.length === 1
      ? 'If you leave it, the change comes to you for your call.'
      : `If you leave ${whole}, the change comes to you for your call.`;
  return canEdit ? `Editing means a new check. ${leave}` : leave;
}

/** The gap whose reason is asked for, and the button that asked. It stays while the dialog closes. */
type Leaving = { gap: Gap; from: HTMLElement; open: boolean };

/**
 * Asks why a gap is left as it is. It stands outside the gaps' card, which goes
 * once the last one has an answer: a gap answered elsewhere holds the dialog,
 * and what was typed stays.
 */
function LeaveGap({
  change,
  gaps,
  leaving,
  held,
  rest,
  onClose,
}: {
  change: EngineChange;
  gaps: readonly Gap[];
  leaving: Leaving | null;
  held: boolean;
  /** Where focus goes once the button that asked has gone. */
  rest: () => HTMLElement | null;
  onClose: () => void;
}) {
  const answer = useAnswerGap();
  const open = leaving?.open === true;
  // Its own answer takes the gap off the page before the dialog closes.
  const moved =
    open && !answer.isPending && !gaps.some((gap) => gapKey(gap) === gapKey(leaving.gap));
  return (
    <Reason
      open={open}
      required
      roomy
      title="Leave this gap as it is?"
      lead={<Quote className="text-body text-pretty text-ink">{leaving?.gap.finding.text}</Quote>}
      description={dialogStop(held, moved) ?? 'The wording stays. Your reason stays with the gap.'}
      commitHeld={held || moved}
      finalFocus={() => (leaving?.from.isConnected === true ? leaving.from : rest())}
      onClose={onClose}
      commits={[
        {
          label: 'Leave it as is',
          onCommit: async (reason) => {
            if (leaving !== null) {
              await answer.mutateAsync({
                answer: 'left_open',
                check: leaving.gap.check,
                finding: leaving.gap.finding.number,
                id: change.id,
                reason,
              });
            }
          },
        },
      ]}
    />
  );
}

/** Every gap nobody has answered, in one card with one solid button. */
function GapCard({
  change,
  gaps,
  rules,
  held,
  banner,
  rest,
  onEdit,
  onLeave,
}: {
  change: EngineChange;
  gaps: readonly Gap[];
  rules: readonly EditableRule[];
  held: boolean;
  banner: RefObject<HTMLElement | null>;
  /** Where focus goes once a gap is answered. */
  rest: () => HTMLElement | null;
  onEdit: EditRule;
  onLeave: (gap: Gap, from: HTMLElement) => void;
}) {
  const answer = useAnswerGap();
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  useLeaveFocus(card, { finalFocus: rest });
  const stopped = held || answer.isPending;
  const why = held ? `${id}-held` : undefined;
  const last = latestFinishedCheck(change);
  const [first] = gaps;
  const alone = gaps.length === 1 ? first : undefined;
  const asksFixed = alone?.fixable === true;
  const edited = editedAt(change);
  const zone = browserTimeZone();
  const age =
    asksFixed && edited !== undefined
      ? `Edited ${momentName(edited, zone)}`
      : last?.finished_at != null && `Checked ${momentName(last.finished_at, zone)}`;
  const fixed = (gap: Gap) => {
    if (!answer.isPending) {
      answer.mutate({
        answer: 'fixed',
        check: gap.check,
        finding: gap.finding.number,
        id: change.id,
      });
    }
  };
  const answers = { held: stopped, onFixed: fixed, onLeave, why };
  const help = answerHelp(change, gaps, rules.length > 0);
  const note = (
    <p className="mt-4 max-w-[440px] text-meta leading-5 text-pretty text-ink-dim">{help}</p>
  );
  const edit = (label: string, solid: boolean) => (
    <EditButton rules={rules} label={label} solid={solid} held={held} why={why} onEdit={onEdit} />
  );
  return (
    <div ref={card}>
      <StateBanner
        ref={banner}
        title={asksFixed ? 'Did your edit fix this gap?' : gapsHeading(gaps.length)}
        tone="warning"
        dot={<StateMark mark={STATE_MARKS.change.gaps_to_answer} />}
        age={age === false ? undefined : age}
      >
        {alone === undefined ? (
          <>
            {rules.length > 0 && <BannerActions>{edit('Edit the wording', true)}</BannerActions>}
            {note}
            <ul aria-label={gapsHeading(gaps.length)} className="m-0 mt-4 list-none p-0">
              {gaps.map((gap) => (
                <GapRow key={gapKey(gap)} gap={gap} finalFocus={rest} {...answers} />
              ))}
            </ul>
          </>
        ) : (
          <>
            <BannerText>
              <p id={`${id}-gap`} className="max-w-[70ch] wrap-anywhere">
                {alone.finding.text}
              </p>
            </BannerText>
            <GapAnswers
              gap={alone}
              text={`${id}-gap`}
              solid
              before={asksFixed ? undefined : edit('Edit the wording', true)}
              between={asksFixed ? edit('Edit again', false) : undefined}
              {...answers}
            />
            {note}
          </>
        )}
        {held && (
          <p id={why} className="mt-2 text-meta leading-5 text-pretty text-ink-dim">
            {HELD_REASON}
          </p>
        )}
      </StateBanner>
    </div>
  );
}

/** A heading over a part of the tab. */
function PartHeading({ children }: { children: ReactNode }) {
  return <h2 className="mb-2 text-base font-semibold text-ink-bright">{children}</h2>;
}

/** Who ran a check, and its thread. */
function CheckedBy({ change, check }: { change: EngineChange; check: EngineCheck }) {
  return (
    <section className="mt-8">
      <PartHeading>Who checked it</PartHeading>
      <p className="text-body text-pretty text-ink wrap-anywhere">
        A fresh agent, <span className="font-mono text-meta">{check.session}</span>, read{' '}
        {check.current ? rulesPhrase(change.drafts.length) : 'an earlier draft'}.
      </p>
      <CheckThread check={check} />
    </section>
  );
}

function CheckThread({ check }: { check: EngineCheck }) {
  return (
    <OpenInT3
      harness={check.harness}
      host={check.host}
      session={check.session}
      className="mt-1 text-label font-medium underline underline-offset-3 max-md:min-h-11 md:min-h-9"
    />
  );
}

/** The latest check once nothing in it waits: its result as the heading, who ran it, its cases, and its answered gaps. */
function LatestCheck({ check }: { check: EngineCheck }) {
  const at = check.finished_at;
  const phrase = at === null ? '' : momentPhrase(at, browserTimeZone());
  const gaps = gapsTitle(check.findings);
  return (
    <section>
      <h2 className="flex items-center gap-2 text-section font-semibold text-ink-bright">
        {check.current && <StateMark mark={STATE_MARKS.check.checked} />}
        {opening(casesSummary(check).replace(/^read it/u, 'read'))}
      </h2>
      <p className="mt-1 text-meta leading-5 text-pretty text-ink-dim wrap-anywhere">
        Checked {phrase.startsWith('at ') && 'today '}
        {phrase} by <span className="font-mono">{check.session}</span>,{' '}
        {check.current ? 'on the wording as it stands' : 'on an earlier wording'}.
      </p>
      <CheckThread check={check} />
      <div className="mt-4">
        <CaseRows check={check} />
      </div>
      {gaps !== undefined && (
        <div className="mt-8">
          <PartHeading>{gaps}</PartHeading>
          <GapQuotes findings={check.findings} />
        </div>
      )}
    </section>
  );
}

/** A check before the latest: when it ran, what it found, and how each gap was answered. */
function EarlierCheck({ check }: { check: EngineCheck }) {
  const zone = browserTimeZone();
  if (check.finished_at === null) {
    return (
      <p className="text-body text-pretty text-ink">
        {dayAndTime(check.started_at, zone)}. It started and hasn’t finished.
      </p>
    );
  }
  const gaps = gapsTitle(check.findings);
  return (
    <div>
      <p className="mb-2 text-meta leading-5 font-semibold text-pretty text-ink-bright">
        {dayAndTime(check.finished_at, zone)}. {gaps ?? 'No gaps'}
      </p>
      {gaps === undefined ? (
        <p className="text-meta leading-5 text-ink-dim">{opening(casesSummary(check))}.</p>
      ) : (
        <GapQuotes findings={check.findings} />
      )}
    </div>
  );
}

/** The Check tab. */
export function ChangeCheck({
  change,
  rules,
  message,
  ask,
  onEdit,
  onWording,
  held,
  heading,
}: {
  change: EngineChange;
  rules: readonly EditableRule[];
  message: AgentMessageState;
  /** What the card of a check that has not come back takes to ask another agent. */
  ask: Pick<ChangeStateProps, 'asking' | 'focused' | 'onAsk' | 'onFocused'>;
  onEdit: EditRule;
  /** Opens the Wording tab, whose card sends the change to an agent. */
  onWording: () => void;
  held: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const gaps = change.lifecycle === 'open' ? openGaps(change) : [];
  const last = latestFinishedCheck(change);
  const running = runningCheck(change);
  const earlier = change.checks.filter((check) => check !== last && check !== running);
  const open = new Set(editableDrafts(change).map((draft) => draft.rule));
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const banner = useRef<HTMLElement>(null);
  // The card itself, never the next gap's button: a key still held must not answer that one too.
  const rest = () => banner.current ?? heading.current;
  return (
    <div className="flex flex-col">
      <h2 ref={heading} tabIndex={-1} className="sr-only">
        Check
      </h2>
      {running !== undefined && (
        <div className="mb-8 last:mb-0">
          <RunningCheck change={change} check={running} message={message} {...ask} held={held} />
        </div>
      )}
      {gaps.length > 0 && (
        <div className="mb-8">
          <GapCard
            change={change}
            gaps={gaps}
            rules={rules.filter(({ rule }) => open.has(rule))}
            held={held}
            banner={banner}
            rest={rest}
            onEdit={onEdit}
            onLeave={(gap, from) => setLeaving({ from, gap, open: true })}
          />
        </div>
      )}
      <LeaveGap
        change={change}
        gaps={gaps}
        leaving={leaving}
        held={held}
        rest={rest}
        onClose={() => setLeaving((was) => was && { ...was, open: false })}
      />
      {last === undefined && running === undefined && (
        <div className="flex flex-col gap-2">
          <p className="text-body text-ink">No agent has checked this yet.</p>
          {change.lifecycle === 'open' && (
            <TextButton onClick={onWording}>Get it checked</TextButton>
          )}
        </div>
      )}
      {last !== undefined &&
        (gaps.length === 0 ? (
          <LatestCheck check={last} />
        ) : (
          <>
            <section>
              <PartHeading>{casesHeading(last)}</PartHeading>
              <CaseRows check={last} />
            </section>
            <CheckedBy change={change} check={last} />
          </>
        ))}
      {earlier.length > 0 && (
        <div className="mt-8">
          <ListFold section label="Earlier checks" count={earlier.length}>
            <div className="flex flex-col gap-6">
              {earlier.map((check) => (
                <EarlierCheck key={check.number} check={check} />
              ))}
            </div>
          </ListFold>
        </div>
      )}
    </div>
  );
}
