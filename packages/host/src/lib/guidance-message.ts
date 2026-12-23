import type { EngineChange } from '../api/guidance-queries';
import { latestFinishedCheck, revisedSinceSentBack } from './guidance-change';

/*
 * The message that sends a guidance change to an agent, as the card first
 * shows it. The operator edits it, and what the box holds is exactly what is
 * sent, so it carries everything a fresh thread needs: which change, to load
 * it, who may check it, and what the check takes from a T3 thread.
 */

/** What the next agent is asked for: a first check, a check of new wording, or a revision after Send back. */
export type AgentAsk = 'check' | 'recheck' | 'revise';

/**
 * What a change needs from an agent. After a Send back it asks for a revision
 * until the drafts move or a new check starts, then for a check that knows it
 * is not the first.
 */
export function agentAsk(
  change: Pick<EngineChange, 'checks' | 'revision' | 'sent_back'>,
): AgentAsk {
  const { checks, sent_back: sentBack } = change;
  const recheckStarted = sentBack !== null && (checks[0]?.number ?? 0) > sentBack.check;
  if (sentBack !== null && !recheckStarted && !revisedSinceSentBack(change)) {
    return 'revise';
  }
  return latestFinishedCheck(change) === undefined ? 'check' : 'recheck';
}

/** Ids as a sentence lists them: "MMR-g7", "MMR-g7 and MMR-g6", "MMR-g7, MMR-g6, and MMR-g2". */
function idList(ids: readonly string[]): string {
  if (ids.length <= 2) {
    return ids.join(' and ');
  }
  return `${ids.slice(0, -1).join(', ')}, and ${ids.at(-1) ?? ''}`;
}

/** The change by ID and title, and the rules it holds. */
function named(change: EngineChange): string {
  const ids = change.drafts.map((draft) => draft.rule);
  return `${change.id}, “${change.title}”. It changes ${idList(ids)}${ids.length > 1 ? ' together' : ''}.`;
}

/** How the checking session starts and finishes its check. */
const startCheck = (id: string) =>
  `Start the check with the guidance tool’s start_check action on ${id}. From a T3 thread, pass T3CODE_THREAD_ID as session, t3 as harness, and T3CODE_ENVIRONMENT_ID as host. If this session wrote any of the change, stop and say so: only a session that wrote none of it can check it.`;

const READ_FIRST =
  'Read the proposed wording on its own first. Say what it requires, what it forbids, and what it leaves open. Then compare that with the reason given, and try it on cases: one where it should apply, and one it should leave alone.';

const LOOK_AND_FINISH =
  'Look for other guidance it contradicts, code that already breaks it, and tasks it affects. Finish the check with every case and every gap you find. Don’t edit the wording, and don’t approve it.';

/** The message the card opens with, by what the change needs. */
export function agentMessage(change: EngineChange): string {
  const reason = change.sent_back?.reason.trim() ?? '';
  const load = `Load ${change.id} from Mimir before anything else.`;
  const ask = agentAsk(change);
  switch (ask) {
    case 'check': {
      return [
        `Check guidance change ${named(change)} ${load}`,
        startCheck(change.id),
        READ_FIRST,
        LOOK_AND_FINISH,
      ].join('\n\n');
    }
    case 'recheck': {
      return [
        `Check guidance change ${named(change)} Its wording changed after its last check, so it needs a new one. ${load}`,
        ...(reason === '' ? [] : [`The operator had sent it back: “${reason}”`]),
        startCheck(change.id),
        READ_FIRST,
        `See whether the new wording deals with ${reason === '' ? 'what the earlier checks found' : 'that and with what the earlier checks found'}.`,
        LOOK_AND_FINISH,
      ].join('\n\n');
    }
    case 'revise': {
      return [
        `Revise guidance change ${named(change)} The operator sent it back: “${reason}”`,
        `${load} Save your new wording over the drafts it holds.`,
        `When the drafts are ready, have a session that wrote none of them check ${change.id}. It starts with the guidance tool’s start_check action. From a T3 thread, it passes its own T3CODE_THREAD_ID as session, t3 as harness, and T3CODE_ENVIRONMENT_ID as host. Don’t approve it.`,
      ].join('\n\n');
    }
    default: {
      const unexpected: never = ask;
      return unexpected;
    }
  }
}
