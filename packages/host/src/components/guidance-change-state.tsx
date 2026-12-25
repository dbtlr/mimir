import type { GuidanceSnapshot } from '@mimir/contract';
import type { ReactNode } from 'react';

import type { EngineChange, EngineCheck } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { momentName, momentPhrase } from '../lib/day-folds';
import {
  changeStanding,
  checkSummary,
  gapsHeading,
  latestFinishedCheck,
  openGaps,
  rulesPhrase,
  runningCheck,
} from '../lib/guidance-change';
import { agentAsk } from '../lib/guidance-message';
import { checkOverdue, editedAt, heldFor, lateEdit } from '../lib/guidance-review';
import { STATE_MARKS } from '../lib/state-marks';
import { useMinute } from '../lib/use-minute';
import { TextButton, opening } from './guidance-change-parts';
import { AgentMessage } from './guidance-change-send';
import type { AgentMessageState } from './guidance-change-send';
import { OpenInT3 } from './open-in-t3';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import { ActionButton } from './ui/action-button';
import { StateMark } from './ui/state-mark';

/*
 * The card at the top of a change's Wording tab: what its state asks of the
 * operator, or what became of it. Each state's card has at most one solid
 * button, and the header has one only when the card has none.
 */

/** What the change's log says beside its own read, which holds neither. */
export type ChangeLog = {
  /** When it was approved, declined, or withdrawn. */
  closedAt: Date | undefined;
  /** What the last finished check read. */
  read: GuidanceSnapshot | undefined;
};

const NO_LOG: ChangeLog = { closedAt: undefined, read: undefined };

/** Reads the two facts out of the change with its log; both undefined until it is read. */
export function changeLog(change: EngineChange | undefined): ChangeLog {
  if (change === undefined) {
    return NO_LOG;
  }
  return {
    closedAt: change.history?.findLast((row) => row.kind === 'lifecycle')?.at,
    read: latestFinishedCheck(change)?.snapshot,
  };
}

/** A state's word and when it began: "Checked 14:20"; undefined while the time is unread. */
const since = (word: string, at: Date | null | undefined): string | undefined =>
  at === null || at === undefined ? undefined : `${word} ${momentName(at, browserTimeZone())}`;

/** The banner's prose at the reading measure. */
function Prose({ children }: { children: ReactNode }) {
  return (
    <BannerText>
      <p className="max-w-[70ch] wrap-anywhere whitespace-pre-line">{children}</p>
    </BannerText>
  );
}

function Aside({ children }: { children: ReactNode }) {
  return <p className="mt-3 text-meta leading-5 text-pretty text-ink-dim">{children}</p>;
}

export type ChangeStateProps = {
  change: EngineChange;
  log: ChangeLog;
  message: AgentMessageState;
  /** The operator asked to send it, so the card shows the message. */
  asking: boolean;
  /** The message was just asked for and takes focus once, which `onFocused` spends. */
  focused: boolean;
  onFocused: () => void;
  onAsk: () => void;
  onReadCheck: () => void;
  held: boolean;
};

/** An agent has the check: when it started, and once it is overdue, a way to ask another. */
export function RunningCheck({
  change,
  check,
  message,
  asking,
  focused,
  onFocused,
  onAsk,
  held,
}: Omit<ChangeStateProps, 'log' | 'onReadCheck'> & { check: EngineCheck }) {
  const now = useMinute();
  const overdue = checkOverdue(check.started_at, now);
  const thread = (
    <OpenInT3 look="card" harness={check.harness} host={check.host} session={check.session} />
  );
  const dot = <StateMark mark={STATE_MARKS.change.being_checked} />;
  if (!overdue) {
    return (
      <StateBanner
        title="An agent is checking this"
        dot={dot}
        age={since('Started', check.started_at)}
      >
        <Prose>
          It reaches your inbox when it’s your call. Editing the wording now means it needs another
          check.
        </Prose>
        <BannerActions>{thread}</BannerActions>
      </StateBanner>
    );
  }
  const shown = asking || message.send.sent !== null;
  return (
    <StateBanner title="No answer yet" dot={dot} age={since('Started', check.started_at)}>
      <Prose>
        {`An agent has had this for ${heldFor(check.started_at, now)}. It may still be working, or it may have stopped. You can send it to another without cancelling this one.`}
      </Prose>
      {shown ? (
        <AgentMessage
          change={change}
          message={message}
          label="Send to another agent"
          focused={focused}
          onFocused={onFocused}
          held={held}
          beside={thread}
        />
      ) : (
        <BannerActions>
          <ActionButton
            size="header"
            // An open gap leads the Check tab, and its card has the one solid button.
            variant={openGaps(change).length > 0 ? 'formOutline' : 'action'}
            onClick={onAsk}
          >
            Send to another agent
          </ActionButton>
          {thread}
        </BannerActions>
      )}
    </StateBanner>
  );
}

/** The change needs a check, or the revision its operator asked for when they sent it back. */
function NeedsCheck({ change, message, focused, onFocused, held }: ChangeStateProps) {
  const back = change.sent_back;
  const revise = back !== null && agentAsk(change) === 'revise';
  return (
    <StateBanner
      title={revise ? 'You sent it back' : 'Get this checked'}
      dot={<StateMark mark={STATE_MARKS.change.needs_check} />}
      age={revise ? since('Sent back', back.at) : since('Saved', editedAt(change))}
    >
      <Prose>
        {revise ? back.reason : 'A fresh agent reads the new wording before you rule on it.'}
      </Prose>
      <AgentMessage
        change={change}
        message={message}
        focused={focused}
        onFocused={onFocused}
        held={held}
      />
    </StateBanner>
  );
}

/** A check found something nobody has answered, which the Check tab holds. */
function Gaps({ change, onReadCheck }: ChangeStateProps) {
  const count = openGaps(change).length;
  return (
    <StateBanner
      title={gapsHeading(count)}
      tone="warning"
      dot={<StateMark mark={STATE_MARKS.change.gaps_to_answer} />}
      age={since('Checked', latestFinishedCheck(change)?.finished_at)}
    >
      <Prose>{checkSummary(change)}</Prose>
      <BannerActions>
        <ActionButton size="header" onClick={onReadCheck}>
          {count === 1 ? 'Answer the gap' : 'Answer the gaps'}
        </ActionButton>
      </BannerActions>
    </StateBanner>
  );
}

/** The wording moved after its check: what the check read, and the message for a new one once asked for. */
function Changed({
  change,
  log,
  message,
  asking,
  focused,
  onFocused,
  onReadCheck,
  held,
}: ChangeStateProps) {
  const last = latestFinishedCheck(change);
  const gaps = openGaps(change).length;
  const read =
    last?.finished_at == null
      ? ''
      : `The check ${momentPhrase(last.finished_at, browserTimeZone())} ${lateEdit(change, log.read)} `;
  return (
    <StateBanner
      title="Changed after its check"
      tone="warning"
      dot={<StateMark mark={STATE_MARKS.change.changed_since_check} />}
      age={since('Edited', editedAt(change))}
    >
      <Prose>
        {read}
        {gaps > 0
          ? `${gapsHeading(gaps)} before you can approve, and the new wording needs a check.`
          : 'You can approve once the new wording is checked.'}
      </Prose>
      {gaps > 0 && (
        <BannerActions>
          <ActionButton size="header" onClick={onReadCheck}>
            {gaps === 1 ? 'Answer the gap' : 'Answer the gaps'}
          </ActionButton>
        </BannerActions>
      )}
      {gaps === 0 && (asking || message.send.sent !== null) && (
        <AgentMessage
          change={change}
          message={message}
          label="Send for a new check"
          focused={focused}
          onFocused={onFocused}
          held={held}
        />
      )}
    </StateBanner>
  );
}

function Checked({ change, onReadCheck }: ChangeStateProps) {
  return (
    <StateBanner
      title="Checked"
      dot={<StateMark mark={STATE_MARKS.check.checked} />}
      age={since('Checked', latestFinishedCheck(change)?.finished_at)}
    >
      <Prose>{checkSummary(change)}</Prose>
      <TextButton className="mt-2 block" onClick={onReadCheck}>
        Read the check
      </TextButton>
    </StateBanner>
  );
}

const CLOSED = {
  approved: { title: 'You approved it', word: 'Approved' },
  declined: { title: 'You declined it', word: 'Declined' },
  withdrawn: { title: 'It was withdrawn', word: 'Withdrawn' },
} as const;

/** A closed change: the ruling, its reason or note, and whether anything took effect. */
function Closed({ change, log, outcome }: ChangeStateProps & { outcome: keyof typeof CLOSED }) {
  const { title, word } = CLOSED[outcome];
  const note = change.outcome_reason?.trim() ?? '';
  return (
    <StateBanner
      title={title}
      dot={<StateMark mark={STATE_MARKS.change[outcome]} />}
      age={since(word, log.closedAt)}
    >
      {note !== '' && <Prose>{note}</Prose>}
      <Aside>
        {outcome === 'approved'
          ? `${opening(rulesPhrase(change.drafts.length))} took effect.`
          : `Nothing here took effect. ${opening(rulesPhrase(change.drafts.length))} can be changed again.`}
      </Aside>
    </StateBanner>
  );
}

/** The card for the change's state. */
export function ChangeState(props: ChangeStateProps) {
  const { change } = props;
  const standing = changeStanding(change);
  switch (standing) {
    case 'needs_check': {
      return <NeedsCheck {...props} />;
    }
    case 'gaps_to_answer': {
      return <Gaps {...props} />;
    }
    case 'being_checked': {
      const check = runningCheck(change);
      return check === undefined ? null : <RunningCheck {...props} check={check} />;
    }
    case 'changed_since_check': {
      return <Changed {...props} />;
    }
    case 'awaiting_operator': {
      return <Checked {...props} />;
    }
    case 'approved':
    case 'declined':
    case 'withdrawn': {
      return <Closed {...props} outcome={standing} />;
    }
    default: {
      const unexpected: never = standing;
      return unexpected;
    }
  }
}
