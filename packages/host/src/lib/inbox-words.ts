import type { InboxPageRow } from '../api/view-queries';

/*
 * What an inbox entry says, from its row alone, so a list of entries never
 * waits on another read: the page's rows and Home's cards take their words here.
 * The needs-you cards take the words for what an answer does here too, so a
 * record reads the same in the inbox and out of it.
 */

/** A record's ID inside a detail, which the page sets in mono. */
export type InboxRecordId = { id: string };

/** Words as runs of text and record IDs. */
export type RecordRuns = readonly (string | InboxRecordId)[];

export type InboxWords = {
  title: string;
  /** The entry's kind, the bold words its detail opens with. */
  lead: string;
  /** What follows the lead, as runs of text and record IDs; empty when the kind says it all. */
  detail: RecordRuns;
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
const openDecisions = (decisions: number): string =>
  decisions === 0 ? 'No open decisions' : counted(decisions, 'open decision');

/** What a delivery's bundle holds: "3 open decisions across 4 tasks." */
export const decisionsAcross = (decisions: number, tasks: number): string =>
  tasks === 0
    ? `${openDecisions(decisions)}. No tasks linked.`
    : `${openDecisions(decisions)} across ${counted(tasks, 'task')}.`;

function bundleDetail(row: InboxPageRow): string {
  const tasks = row.tasks?.length ?? 0;
  if (isProjectBundle(row)) {
    return `No delivery yet. ${tasks === 0 ? 'No tasks linked.' : `Across ${counted(tasks, 'task')}.`}`;
  }
  return decisionsAcross(row.decisions?.length ?? 0, tasks);
}

/** "Still waits on BCN-3 and BCN-4.", each ID a run of its own. */
function waitsOn(ids: readonly string[]): RecordRuns {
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

function questionDetail({ questions = 0, awaiting_on: awaitingOn = [] }: InboxPageRow): RecordRuns {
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
        lead: `Blocked, holding up ${waiting === 0 ? 'work' : counted(waiting, 'task')}.`,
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
        title: isProjectBundle(row) ? openDecisions(row.decisions?.length ?? 0) : title,
      };
    }
    case 'guidance_change': {
      return {
        detail: [`Your call on ${counted(row.rules?.length ?? 0, 'rule')}.`],
        lead: 'Guidance change.',
        title,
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

/** What a heavy block's answer releases: "Holding up 3 tasks.", or work with no task to name. */
export const holdingUpLead = (heldUp: readonly string[]): RecordRuns => [
  `Holding up ${heldUp.length === 0 ? 'work' : counted(heldUp.length, 'task')}.`,
];

/** What a delivery's decisions open with once it is at its milestone. */
export const MILESTONE_LEAD: RecordRuns = ['At milestone.'];

/**
 * What a question's task still waits on after the answer, or nothing. From
 * three it names one and counts the rest, so the question that follows keeps
 * part of the card's two lines.
 */
export function stillWaitsLead(ids: readonly string[]): RecordRuns | undefined {
  const [first] = ids;
  if (first === undefined) {
    return undefined;
  }
  return ids.length > 2
    ? ['Still waits on ', { id: first }, ` and ${(ids.length - 1).toLocaleString('en-US')} more.`]
    : waitsOn(ids);
}

/** What a card of an entry adds to its needs-you card, whose status line already names the kind. */
export type InboxCardWords = { lead?: RecordRuns | undefined; detail?: RecordRuns };

/**
 * The bold words a card's detail opens with: what the answer does, or what a
 * guidance change is. A milestone's bundle also says what it holds, as its row
 * does, and a change how many rules it holds.
 */
export function inboxCardWords(row: InboxPageRow): InboxCardWords {
  if (row.kind === 'blocked_holding') {
    return { lead: holdingUpLead(row.held_up ?? []) };
  }
  if (row.kind === 'needs_answers') {
    return { lead: stillWaitsLead(row.awaiting_on ?? []) };
  }
  // Its status line says "Your call", so the detail says of what.
  if (row.kind === 'guidance_change') {
    return {
      detail: [`${counted(row.rules?.length ?? 0, 'rule')}.`],
      lead: [inboxWords(row).lead],
    };
  }
  return row.kind === 'decisions_milestone'
    ? { detail: inboxWords(row).detail, lead: MILESTONE_LEAD }
    : {};
}

/** The page head's one sentence; one entry, or none left behind an open preview, has no order to name. */
export function inboxSentence(count: number): string {
  const entries = counted(count, 'entry', 'entries');
  return count > 1 ? `${entries}, heaviest first.` : `${entries}.`;
}

/** The empty inbox's line: what still needs the operator is on the Needs you page. */
export function emptyInboxSentence(cards: number | undefined): string {
  const line = 'Nothing in your inbox.';
  return cards === undefined || cards === 0
    ? line
    : `${line} ${counted(cards, 'card')} still ${cards === 1 ? 'needs' : 'need'} you.`;
}

/** Home's line with no entry on the badge, whatever else the inbox lists. */
export function emptyBadgeSentence(cards: number): string {
  return cards === 0
    ? 'Nothing needs you.'
    : `Nothing on your badge. ${counted(cards, 'card')} ${cards === 1 ? 'needs' : 'need'} you.`;
}

/** The number on the badge in words: Home's head, and the alert's and the sidebar's names. */
export const onYourBadge = (count: number): string =>
  `${count.toLocaleString('en-US')} on your badge`;

/** A door to the inbox by name: "Inbox, 5 on your badge", or "Inbox" with none. */
export const inboxDoorName = (count: number): string =>
  count === 0 ? 'Inbox' : `Inbox, ${onYourBadge(count)}`;
