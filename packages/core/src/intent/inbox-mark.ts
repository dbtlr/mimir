import type { MarkedEntry } from '@mimir/contract';

import { getBrief, markBriefRead } from '../daily-brief/intent';
import { getDecision } from '../decisions/intent';
import { deriveSet, findNodeInSet } from '../derive';
import { notFound } from '../errors';
import { parseIdentity } from '../ids';
import type { Identity } from '../ids';
import type { InboxEntry, InboxMark } from '../inbox/store';
import { refuseNonInboxRecord } from '../record-refusal';
import type { Store } from '../store';
import { now } from '../time';
import { checkInbox } from './inbox-check';
import { markedEntryOf } from './inbox-read';

/** The entries a record's id names: the kinds it may be in, and the subject they carry. */
type EntryTarget = { kinds: readonly InboxEntry['kind'][]; subject: string };

const missing = (id: string) => notFound(`${id} doesn't exist`);

/**
 * The entries `id` names, or a refusal: a project, seed, or artifact is the wrong
 * kind; an id that names no record (or one in an archived project) is not found.
 * A provisional decision names its bundle: its delivery, or its project when it
 * has none. A confirmed or overturned decision names no entry.
 */
async function targetOf(store: Store, id: string): Promise<EntryTarget> {
  refuseNonInboxRecord(id);
  const identity: Identity | null = parseIdentity(id);
  if (identity === null) {
    throw missing(id);
  }
  switch (identity.kind) {
    case 'node': {
      const set = deriveSet(await store.loadWorkingSet());
      const node = findNodeInSet(set, id);
      if (node === undefined || set.archivedProjects.has(identity.key)) {
        throw missing(id);
      }
      return { kinds: ['blocked_holding', 'blocked', 'needs_answers'], subject: id };
    }
    case 'delivery': {
      const set = deriveSet(await store.loadWorkingSet());
      if (!set.ws.deliveries.has(id) || set.archivedProjects.has(identity.key)) {
        throw missing(id);
      }
      return { kinds: ['delivery_stopped'], subject: id };
    }
    case 'decision': {
      const decision = await getDecision(store, id);
      return {
        // Only a provisional decision is in a bundle: a settled one names no entry.
        kinds: decision.lifecycle === 'provisional' ? ['decisions_milestone', 'decisions'] : [],
        subject: decision.delivery ?? decision.project_key,
      };
    }
    case 'brief': {
      await getBrief(store, id);
      return { kinds: ['brief'], subject: id };
    }
    default: {
      throw missing(id);
    }
  }
}

/** The open entry the target names, the heaviest kind first when more than one does. */
const entryFor = (open: readonly InboxEntry[], target: EntryTarget): InboxEntry | undefined =>
  target.kinds
    .map((kind) => open.find((e) => e.kind === kind && e.subject === target.subject))
    .find((entry) => entry !== undefined);

/**
 * Mark the open entry a record's id names, as `inboxRead` and `inboxDismiss` do.
 * The refusals come first and write nothing. Then the check brings the entries
 * up to date (it commits in its own transaction), and the mark is a second
 * transaction that finds the entry again: an entry that ended in between, or a
 * record that has none, answers null and writes nothing. A mark never changes
 * work state: the one record write is a brief's own read mark. A brief's read
 * goes through the brief store, which sets the brief's mark and its entry's in
 * one transaction, and does so even for a brief that is no longer its
 * project's latest, which has no entry (null).
 */
export async function markInbox(
  store: Store,
  id: string,
  mark: InboxMark,
): Promise<MarkedEntry | null> {
  const target = await targetOf(store, id);
  await checkInbox(store);
  if (mark === 'read_at' && target.kinds.includes('brief')) {
    await markBriefRead(store, id);
    const entry = entryFor(await store.inbox.listOpen(), target);
    return entry === undefined ? null : markedEntryOf(store, entry);
  }
  const at = now();
  const marked = await store.inbox.transact(async (ops) => {
    const entry = entryFor(await ops.listOpen(), target);
    return entry === undefined ? undefined : ops.mark(entry.id, mark, at);
  });
  return marked === undefined ? null : markedEntryOf(store, marked);
}
