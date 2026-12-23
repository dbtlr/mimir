import type { ConsoleOutput, InboxKind, InboxRow } from '@mimir/contract';

import { deliveryPath, nodeLink } from '../lib/record-url';

/*
 * The notifier's event building: a new inbox entry becomes an event's kind,
 * text, and target. Pure.
 */

/** One notification event: what a channel receives. */
export type NotificationEvent = {
  /** The badge count at the check that emitted the event. */
  badge_count: number;
  body: string;
  /** The records the event is about: a bundle's decision ids, else the entry's subject. */
  ids: string[];
  /** The inbox kind the channel sends under. */
  kind: InboxKind;
  project: string;
  /** The inbox entry's subject: the record the event is about, or a bundle's delivery or project. */
  subject: string;
  /** The console path that opens the record. */
  target: string;
  title: string;
};

export type ReviewRead = ConsoleOutput<'review'>;
type NeedsYouRow = ReviewRead['needsYou'][number]['rows'][number];

/** The UTF-16 range of the first half of a surrogate pair. */
const HIGH_SURROGATE_MIN = 55_296;
const HIGH_SURROGATE_MAX = 56_319;

export const TITLE_LIMIT = 100;
export const BODY_LIMIT = 240;

const MILESTONE_ENDING = ' at milestone';

/** The records an entry is about. */
export const recordIdsOf = (row: InboxRow): string[] => row.decisions ?? [row.subject];

/** Collapse whitespace runs to one space, then cut a text over `limit` so it ends in an ellipsis inside it. */
export function plainText(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) {
    return flat;
  }
  let end = limit - 1;
  const last = flat.charCodeAt(end - 1);
  if (last >= HIGH_SURROGATE_MIN && last <= HIGH_SURROGATE_MAX) {
    end -= 1; // never leave half of a surrogate pair
  }
  return `${flat.slice(0, end).trimEnd()}…`;
}

/** The text of a record's own words, or `fallback` when it has none. */
const orFallback = (text: string | null | undefined, fallback: string): string =>
  (text ?? '').trim() === '' ? fallback : text!;

/** The console path of a task: `MMR-708` is `/p/MMR/708`. */
function taskPath(id: string): string {
  const { params } = nodeLink(id);
  return `/p/${params.key}/${params.seq}`;
}

/** The console path a record's event opens. A guidance change has no page, so it opens its project's. */
function targetOf({ kind, project, subject }: InboxRow): string {
  if (kind === 'guidance_change') {
    return `/p/${project}`;
  }
  return kind === 'delivery_stopped' ? deliveryPath(subject) : taskPath(subject);
}

/** A record's own line in the review read: hold reason, question, stop reason, or what a change asks. */
function ownWords(kind: InboxKind, row: NeedsYouRow | undefined): string | null | undefined {
  if (row?.kind === 'delivery') {
    return row.delivery.hold_reason;
  }
  if (row?.kind === 'decision') {
    return row.decision.question;
  }
  if (row?.kind === 'guidance_change') {
    const count = row.change.rules.length;
    return `Guidance change. Your call on ${count === 1 ? '1 rule' : `${String(count)} rules`}.`;
  }
  if (row?.kind === 'task') {
    return kind === 'needs_answers' ? row.question : row.task.holdReason;
  }
  return undefined;
}

function rowId(row: NeedsYouRow): string {
  if (row.kind === 'task') {
    return row.task.id;
  }
  if (row.kind === 'guidance_change') {
    return row.change.id;
  }
  return row.kind === 'decision' ? row.decision.id : row.delivery.id;
}

type Text = { body: string; target: string; title: string };

/** A bundle's title, which counts its decisions and keeps its milestone ending through the cut. */
function bundleTitle(row: InboxRow): string {
  const count = recordIdsOf(row).length;
  const lead = count > 1 ? `${count} decisions` : 'Decision';
  // A bundle with no delivery has its project's key as its subject.
  const on = row.subject === row.project ? row.project : orFallback(row.title, row.subject);
  const ending = row.kind === 'decisions_milestone' ? MILESTONE_ENDING : '';
  return `${plainText(`${lead} on ${on}`, TITLE_LIMIT - ending.length)}${ending}`;
}

/** The record's title, saying so when its block has come to hold up other work. */
function recordTitle(row: InboxRow): string {
  const title = orFallback(row.title, row.subject);
  const escalated = row.kind === 'blocked_holding' && row.replaced_kind === 'blocked';
  return plainText(escalated ? `Now holding up work: ${title}` : title, TITLE_LIMIT);
}

/**
 * The text and target of one entry. `records` is the review read by record id, in
 * the review's queue order; a record it does not hold shows its id as the body.
 */
function textOf(row: InboxRow, records: ReadonlyMap<string, NeedsYouRow>): Text {
  if (row.kind === 'decisions' || row.kind === 'decisions_milestone') {
    const ids = recordIdsOf(row);
    // The bundle's first decision in the review's own order.
    const lead = [...records.keys()].find((id) => ids.includes(id)) ?? ids[0]!;
    const path = row.subject === row.project ? `/p/${row.project}` : deliveryPath(row.subject);
    return {
      body: plainText(orFallback(ownWords(row.kind, records.get(lead)), lead), BODY_LIMIT),
      target: `${path}?mode=decisions`,
      title: bundleTitle(row),
    };
  }
  return {
    body: plainText(
      orFallback(ownWords(row.kind, records.get(row.subject)), row.subject),
      BODY_LIMIT,
    ),
    target: targetOf(row),
    title: recordTitle(row),
  };
}

/** The review read's rows by record id, in its queue order. */
function recordsOf(review: ReviewRead): Map<string, NeedsYouRow> {
  const rows = new Map(
    review.needsYou.flatMap((group) => group.rows.map((row) => [rowId(row), row] as const)),
  );
  return new Map(
    review.queue.flatMap(({ id }) => {
      const row = rows.get(id);
      return row === undefined ? [] : [[id, row] as const];
    }),
  );
}

/** One event for each entry, in the order given. A `brief` entry is the caller's to leave out. */
export function buildEvents(
  entries: readonly InboxRow[],
  review: ReviewRead,
  badgeCount: number,
): NotificationEvent[] {
  const records = recordsOf(review);
  return entries.map((row) => ({
    ...textOf(row, records),
    badge_count: badgeCount,
    ids: recordIdsOf(row),
    kind: row.kind,
    project: row.project,
    subject: row.subject,
  }));
}
