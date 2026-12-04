import type { BriefRefusal, BriefRunCard, BriefRunView, SlotHolderView } from '../api/fns/agent';
import { budgetCoversRun, budgetLeftText, refusalText } from './agent-card';
import { ago } from './time';
import { dayOf, shippedTime } from './work-page';

/*
 * The Brief tab's run state (ADR 0048, MMR-871): whether Refresh can start a
 * brief run now, the one line under the tab's header that says a brief is
 * being written or why Refresh is held, and the state banner of a run that
 * did not finish. Refresh and the banner's Try again are the same start.
 */

/** The line under the tab's header: a run writing, a note on why Refresh waits, or a refused start. */
export type RefreshLine = { tone: 'writing' | 'note' | 'alert'; text: string };

export type RefreshState = {
  /** Refresh shows: agent runs are set up on the host. */
  shown: boolean;
  /** Refresh can start a run now. */
  can: boolean;
  line?: RefreshLine;
};

/** A run that did not finish, as the tab's state banner says it. */
export type BriefRunFailure = {
  /** "This morning's brief did not finish". */
  title: string;
  /** Why, in a sentence, and that the last good brief stays. */
  reason: string;
  /** When it ended: its time today ("07:12"), or its weekday or date. */
  age: string;
};

/** The holder of the slot, named as the reason Refresh waits. */
function busyText(holder: SlotHolderView): string {
  const finish =
    holder.kind === 'groom'
      ? `the agent grooming ${holder.task} finishes`
      : `the brief for ${holder.project} is written`;
  return `Agents run one at a time. Refresh can start once ${finish}.`;
}

/** Why no run can start while agent runs are not working on the host. */
const UNAVAILABLE_TEXT: Record<Extract<BriefRunCard, { state: 'unavailable' }>['reason'], string> =
  {
    disconnected: 'The host’s agent token was refused, so no brief can be written now.',
    'managed-policy': 'Claude Code managed settings on the host keep agent runs off.',
    misconfigured: 'Agent runs are not set up on the host, so no brief can be written now.',
  };

/** The worded reason a brief start was refused: the brief's own, or the refusals every run shares. */
export function briefRefusalText(refusal: BriefRefusal): string {
  switch (refusal.reason) {
    case 'brief-off': {
      return 'Daily briefs are off. Turn the switch on to write one.';
    }
    case 'project-archived': {
      return 'An archived project gets no brief.';
    }
    case 'project-not-found': {
      return 'This project is no longer on the board.';
    }
    case 'brief-names-task': {
      return 'A brief belongs to a project, not a task.';
    }
    default: {
      return refusalText(refusal);
    }
  }
}

/** A live run of this project's brief: running and still reporting. */
const writing = (latest: BriefRunView | null): latest is BriefRunView =>
  latest !== null && latest.state === 'running' && !latest.stale;

/**
 * Refresh's state. The switch off and the page offline hold it without a
 * line of its own: the tab says the switch is off, and the offline banner
 * says the page is offline.
 */
export function refreshState(input: {
  card: BriefRunCard | undefined;
  briefed: boolean;
  offline: boolean;
  /** The start is sent and has not answered. */
  starting: boolean;
  /** The last start's refusal, until the next start. */
  refusal?: BriefRefusal;
  now?: number;
}): RefreshState {
  const { card } = input;
  if (card === undefined || card.state === 'unconfigured') {
    return { can: false, shown: false };
  }
  if (card.state === 'unavailable') {
    return { can: false, line: { text: UNAVAILABLE_TEXT[card.reason], tone: 'note' }, shown: true };
  }
  if (input.starting) {
    return { can: false, line: { text: 'Writing a new brief…', tone: 'writing' }, shown: true };
  }
  if (writing(card.latest)) {
    const started = ago(card.latest.startedAt, input.now);
    return {
      can: false,
      line: { text: `Writing a new brief, started ${started}.`, tone: 'writing' },
      shown: true,
    };
  }
  const covered = budgetCoversRun(card.budget);
  const can = input.briefed && !input.offline && card.otherRun === null && covered;
  // A busy or budget refusal says nothing once its cause has passed: the slot is free,
  // or the day's budget covers a run again.
  const { refusal } = input;
  const passed =
    (refusal?.reason === 'busy' && card.otherRun === null) ||
    (refusal?.reason === 'budget' && covered);
  if (refusal !== undefined && !passed) {
    return { can, line: { text: briefRefusalText(refusal), tone: 'alert' }, shown: true };
  }
  if (card.otherRun !== null) {
    return { can: false, line: { text: busyText(card.otherRun), tone: 'note' }, shown: true };
  }
  if (!covered) {
    return { can: false, line: { text: budgetLeftText(card.budget), tone: 'note' }, shown: true };
  }
  return { can, shown: true };
}

/** What the runner says a failed run hit, for the reasons it records as a bare code. */
const RESULT_CODES: Record<string, string> = {
  error_during_execution: 'the run hit an error',
  error_max_structured_output_retries: 'the writer never returned a brief the host’s checks accept',
  error_max_turns: 'the writer ran out of turns',
};

/**
 * A failed run's outcome line as a sentence: without its state prefix, its
 * usage summary, or the note that no brief was saved, which the banner says.
 */
export function failureReason(outcome: string | null): string {
  if (outcome === null) {
    return 'The run ended without saying why.';
  }
  let detail = outcome
    .replace(/^failed:\s*/, '')
    .replaceAll(/\s*\([^()]*\bsettled \d+ tokens[^()]*\)/g, '')
    .replaceAll(/;\s*no brief was saved/g, '')
    .trim();
  // Own keys only: a detail such as 'constructor' is words, not an inherited property.
  detail = Object.hasOwn(RESULT_CODES, detail) ? (RESULT_CODES[detail] ?? detail) : detail;
  if (detail === '') {
    return 'The run ended without saying why.';
  }
  const sentence = `${detail.charAt(0).toUpperCase()}${detail.slice(1)}`;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/** Why a run that stopped reporting did not finish. */
const STOPPED_REPORTING =
  'The writer stopped reporting, most likely because the host restarted while it ran.';

/**
 * The banner for the project's latest brief run when it did not finish: it
 * failed, was interrupted, or still reads running after its host stopped. A
 * cancelled run was stopped on purpose and shows none. `keepsLatest`, when
 * the page shows the project's latest brief, adds that it stays below.
 */
export function briefRunFailure(
  card: BriefRunCard | undefined,
  keepsLatest: boolean,
  zone: string,
  now = Date.now(),
): BriefRunFailure | undefined {
  if (card?.state !== 'ready' || card.latest === null) {
    return undefined;
  }
  const run = card.latest;
  const stopped = run.state === 'interrupted' || (run.state === 'running' && run.stale);
  if (!stopped && run.state !== 'failed') {
    return undefined;
  }
  const at = run.endedAt ?? run.startedAt;
  const today = dayOf(at.getTime(), zone) === dayOf(now, zone);
  let title = 'The new brief did not finish';
  if (run.trigger === 'schedule') {
    title = today ? "This morning's brief did not finish" : 'The morning’s brief did not finish';
  }
  const why = stopped ? STOPPED_REPORTING : failureReason(run.outcome);
  return {
    age: today
      ? shippedTime(at, zone)
      : new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long' }).format(at),
    reason: keepsLatest ? `${why} The last good brief stays below.` : why,
    title,
  };
}
