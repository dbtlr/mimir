import type { InboxPageRow } from '../api/view-queries';

/*
 * What an inbox entry says, from its row alone, so a list of entries never
 * waits on another read: the page's rows and Home's cards take their words here.
 */

/** A record's ID inside a detail, which the page sets in mono. */
export type InboxRecordId = { id: string };

export type InboxWords = {
  title: string;
  /** The entry's kind, the bold words its detail opens with. */
  lead: string;
  /** What follows the lead, as runs of text and record IDs; empty when the kind says it all. */
  detail: readonly (string | InboxRecordId)[];
};

/** "N things", in the singular for one. */
export const counted = (count: number, one: string, many = `${one}s`): string =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

/** A hold's reason as a detail: none when it is blank or absent. */
const reasonOf = ({ reason }: InboxPageRow): string[] => {
  const text = reason?.trim() ?? '';
  return text === '' ? [] : [text];
};

/** Whether a decisions entry holds a project's decisions that name no delivery. */
const isProjectBundle = (row: InboxPageRow): boolean => row.subject === row.project;

/** A bundle is empty when its last decision was settled as the inbox was read. */
const openDecisions = ({ decisions = [] }: InboxPageRow): string =>
  decisions.length === 0 ? 'No open decisions' : counted(decisions.length, 'open decision');

function bundleDetail(row: InboxPageRow): string {
  const tasks = row.tasks?.length ?? 0;
  if (isProjectBundle(row)) {
    return `No delivery yet. ${tasks === 0 ? 'No tasks linked.' : `Across ${counted(tasks, 'task')}.`}`;
  }
  return tasks === 0
    ? `${openDecisions(row)}. No tasks linked.`
    : `${openDecisions(row)} across ${counted(tasks, 'task')}.`;
}

/** "Still waits on BCN-3 and BCN-4.", each ID a run of its own. */
function waitsOn(ids: readonly string[]): (string | InboxRecordId)[] {
  return [
    'Still waits on ',
    ...ids.flatMap((id, i) => {
      if (i === 0) {
        return [{ id }];
      }
      const last = ids.length === 2 ? ' and ' : ', and ';
      return [i === ids.length - 1 ? last : ', ', { id }];
    }),
    '.',
  ];
}

function questionDetail({
  questions = 0,
  awaiting_on: awaitingOn = [],
}: InboxPageRow): (string | InboxRecordId)[] {
  const asked = questions === 0 ? [] : [`${questions.toLocaleString('en-US')} to answer.`];
  const waits = awaitingOn.length === 0 ? [] : waitsOn(awaitingOn);
  return asked.length > 0 && waits.length > 0 ? [...asked, ' ', ...waits] : [...asked, ...waits];
}

/** An entry's title and what it says under it, by its kind. */
export function inboxWords(row: InboxPageRow): InboxWords {
  const { title } = row;
  switch (row.kind) {
    case 'blocked_holding': {
      // One that is heavy for its delivery or its priority can hold up no task by name.
      const waiting = row.held_up?.length ?? 0;
      return {
        detail: reasonOf(row),
        lead: waiting === 0 ? 'Blocked.' : `Blocked, holding up ${counted(waiting, 'task')}.`,
        title,
      };
    }
    case 'blocked': {
      return { detail: reasonOf(row), lead: 'Blocked.', title };
    }
    case 'delivery_stopped': {
      return { detail: reasonOf(row), lead: 'Stopped.', title };
    }
    case 'decisions_milestone': {
      return { detail: [bundleDetail(row)], lead: 'Decisions, at milestone.', title };
    }
    case 'decisions': {
      return {
        detail: [bundleDetail(row)],
        lead: 'Decisions.',
        title: isProjectBundle(row) ? openDecisions(row) : title,
      };
    }
    case 'needs_answers': {
      return { detail: questionDetail(row), lead: 'Question.', title };
    }
    case 'brief': {
      return { detail: [`${counted(row.pieces ?? 0, 'piece')}.`], lead: 'Brief.', title };
    }
    default: {
      const unexpected: never = row.kind;
      return unexpected;
    }
  }
}

/** The page head's one sentence; one entry has no order to name. */
export function inboxSentence(count: number): string {
  return count === 1 ? '1 entry.' : `${counted(count, 'entry', 'entries')}, heaviest first.`;
}

/** The empty inbox's line: what still needs the operator is on the Needs you page. */
export function emptyInboxSentence(cards: number | undefined): string {
  const line = 'Nothing in your inbox.';
  return cards === undefined || cards === 0
    ? line
    : `${line} ${counted(cards, 'card')} still ${cards === 1 ? 'needs' : 'need'} you.`;
}
