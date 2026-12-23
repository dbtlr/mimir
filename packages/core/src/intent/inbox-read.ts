import { INBOX_KINDS } from '@mimir/contract';
import type { InboxRow, MarkedEntry } from '@mimir/contract';

import { deriveSet } from '../derive';
import type { DerivationSet } from '../derive';
import type { InboxEntry } from '../inbox/store';
import type { Store } from '../store';
import { inboxMembersOf } from './inbox';
import type { InboxMember } from './inbox';
import { checkInbox } from './inbox-check';

/** Whether an entry is in the inbox: not dismissed, and not a read entry of a read-clearing kind. */
const isListed = (entry: InboxEntry): boolean =>
  entry.dismissed_at === null &&
  !(entry.read_at !== null && INBOX_KINDS[entry.kind].clearing === 'read');

const compare = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

/** Kind order; within needs answers, tasks still awaiting last; newest first; then id. */
const byInboxOrder = (a: InboxRow, b: InboxRow): number =>
  INBOX_KINDS[a.kind].order - INBOX_KINDS[b.kind].order ||
  Number(a.awaiting === true) - Number(b.awaiting === true) ||
  compare(b.started_at, a.started_at) ||
  a.id - b.id;

/** The lighter kind each heavier kind takes over from when a record grows more urgent. */
const LIGHTER_KIND = {
  blocked_holding: 'blocked',
  decisions_milestone: 'decisions',
} as const;

type LighterKind = (typeof LIGHTER_KIND)[keyof typeof LIGHTER_KIND];

const isHeavier = (kind: InboxEntry['kind']): kind is keyof typeof LIGHTER_KIND =>
  Object.hasOwn(LIGHTER_KIND, kind);

const endingKey = (kind: string, subject: string, at: string | null): string =>
  `${kind}\u0000${subject}\u0000${String(at)}`;

/**
 * The lighter kind each entry replaced, by entry id. A check ends and opens
 * entries under one stamp, so the replaced entry is the same subject's
 * lighter-kind entry that ended when this one began, whatever its marks. Reads
 * only for the entries of a heavier kind, and nothing when there are none.
 */
async function replacedKindsOf(
  store: Store,
  entries: readonly InboxEntry[],
): Promise<Map<number, LighterKind>> {
  const heavier = entries.flatMap((entry) =>
    isHeavier(entry.kind) ? [{ entry, lighter: LIGHTER_KIND[entry.kind] }] : [],
  );
  if (heavier.length === 0) {
    return new Map();
  }
  const ended = await store.inbox.listEnded({
    endedAt: [...new Set(heavier.map(({ entry }) => entry.started_at))],
    kinds: [...new Set(heavier.map(({ lighter }) => lighter))],
    subjects: [...new Set(heavier.map(({ entry }) => entry.subject))],
  });
  const found = new Set(ended.map((e) => endingKey(e.kind, e.subject, e.ended_at)));
  return new Map(
    heavier.flatMap(({ entry, lighter }) =>
      found.has(endingKey(lighter, entry.subject, entry.started_at))
        ? [[entry.id, lighter] as const]
        : [],
    ),
  );
}

/**
 * The one title line for an entry's record: the task's or delivery's title; a
 * decisions bundle's delivery title, or the project's name when it has no
 * delivery; a guidance change's title; a brief's project name. Whitespace runs, line breaks included,
 * collapse to one space, so a row is one line on every surface.
 */
function titleOf(set: DerivationSet, entry: InboxEntry, member?: InboxMember): string {
  return recordTitleOf(set, entry, member).replaceAll(/\s+/gu, ' ').trim();
}

/** The record's stored title or name, which may hold line breaks. */
function recordTitleOf(set: DerivationSet, entry: InboxEntry, member?: InboxMember): string {
  const projectName = set.projectByKey.get(entry.project_key)?.name ?? entry.project_key;
  switch (entry.kind) {
    case 'blocked_holding':
    case 'blocked':
    case 'needs_answers': {
      return set.nodeById.get(entry.subject)?.title ?? entry.subject;
    }
    case 'delivery_stopped': {
      return set.ws.deliveries.get(entry.subject)?.title ?? entry.subject;
    }
    case 'decisions_milestone':
    case 'decisions': {
      return set.ws.deliveries.get(entry.subject)?.title ?? projectName;
    }
    case 'guidance_change': {
      return member?.title ?? entry.subject;
    }
    case 'brief': {
      return projectName;
    }
    default: {
      const unexpected: never = entry.kind;
      return unexpected;
    }
  }
}

function rowOf(
  set: DerivationSet,
  entry: InboxEntry,
  member: InboxMember | undefined,
  replaced: LighterKind | undefined,
): InboxRow {
  const row: InboxRow = {
    clearing: INBOX_KINDS[entry.kind].clearing,
    id: entry.id,
    kind: entry.kind,
    project: entry.project_key,
    read_at: entry.read_at,
    started_at: entry.started_at,
    subject: entry.subject,
    title: titleOf(set, entry, member),
  };
  if (entry.kind === 'needs_answers') {
    row.awaiting = member?.awaiting === true;
  }
  if (member?.decisions !== undefined) {
    row.decisions = member.decisions.map((d) => d.id);
  }
  if (replaced !== undefined) {
    row.replaced_kind = replaced;
  }
  return row;
}

const isBundleKind = (kind: InboxEntry['kind']): boolean =>
  kind === 'decisions' || kind === 'decisions_milestone';

/**
 * Run the check over every active project, then list the open entries that are
 * in the inbox, in kind order, each with its row, over one derivation of the board.
 *
 * A decisions entry whose bundle holds nothing now is left out. Its decisions
 * settled, or its delivery changed kind, after the check ran, and the next check
 * ends it. Its row could name only its subject, and a delivery's id names that
 * delivery's stop, so a mark taken from the row would land on the stop.
 */
export async function listInbox(
  store: Store,
  opts: { project?: string } = {},
): Promise<{ set: DerivationSet; rows: InboxRow[] }> {
  await checkInbox(store);
  const set = deriveSet(await store.loadWorkingSet());
  const [open, members] = await Promise.all([
    store.inbox.listOpen(),
    inboxMembersOf(store, { set }),
  ]);
  const memberByKey = new Map(members.map((m) => [`${m.kind}\u0000${m.subject}`, m]));
  const listed = open.filter(
    (e) =>
      isListed(e) &&
      (opts.project === undefined || e.project_key === opts.project) &&
      !(isBundleKind(e.kind) && !memberByKey.get(`${e.kind}\u0000${e.subject}`)?.decisions?.length),
  );
  const replaced = await replacedKindsOf(store, listed);
  const rows = listed
    .map((e) => rowOf(set, e, memberByKey.get(`${e.kind}\u0000${e.subject}`), replaced.get(e.id)))
    .toSorted(byInboxOrder);
  return { rows, set };
}

/**
 * The inbox as the Engine serves it. With a `project`, only that project's rows
 * come back; the check is not narrowed.
 */
export async function readInbox(
  store: Store,
  opts: { project?: string } = {},
): Promise<InboxRow[]> {
  return (await listInbox(store, opts)).rows;
}

/**
 * An entry as the marks return it: the row the inbox would list, with its
 * dismissed mark. The title and a bundle's decisions come from the board as it
 * is now.
 */
export async function markedEntryOf(store: Store, entry: InboxEntry): Promise<MarkedEntry> {
  const set = deriveSet(await store.loadWorkingSet());
  const members = await inboxMembersOf(store, { set });
  const member = members.find((m) => m.kind === entry.kind && m.subject === entry.subject);
  const replaced = await replacedKindsOf(store, [entry]);
  return { ...rowOf(set, entry, member, replaced.get(entry.id)), dismissed_at: entry.dismissed_at };
}
