import type { MarkedEntry } from '@mimir/contract';

import { getBrief, markBriefRead } from '../daily-brief/intent';
import { getDecision } from '../decisions/intent';
import { deriveSet, findNodeInSet } from '../derive';
import { notFound, validation } from '../errors';
import { readGuidanceChange } from '../guidance/intent';
import { parseIdentity } from '../ids';
import type { Identity } from '../ids';
import type { InboxEntry, InboxMark, InboxOps } from '../inbox/store';
import { refuseNonInboxRecord } from '../record-refusal';
import type { Store } from '../store';
import { now } from '../time';
import { checkInbox } from './inbox-check';
import { markedEntryOf } from './inbox-read';

/**
 * The entries a record's id names: the kinds it may be in, and the subject they
 * carry. A decision's subject is its bundle's, which only the mark's own
 * transaction can say, so its target carries the decision instead.
 */
type EntryTarget = { kinds: readonly InboxEntry['kind'][] } & (
  | { subject: string }
  | { decision: string }
);

const missing = (id: string) => notFound(`${id} doesn't exist`);

/**
 * The entries `id` names, or a refusal: a project, seed, artifact, or guidance rule is
 * the wrong kind; an id that names no record (or one in an archived project) is not found.
 * A decision names the bundle it is in, which the mark's transaction resolves.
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
      await getDecision(store, id);
      return { decision: id, kinds: ['decisions_milestone', 'decisions'] };
    }
    case 'guidance_change': {
      await readGuidanceChange(store, { id });
      return { kinds: ['guidance_change'], subject: id };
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

/**
 * Refuse a `decisions` list the call cannot honor: one given for a record that
 * names no bundle, or one listing something other than a decision.
 */
function refuseDecisionList(id: string, target: EntryTarget, decisions: readonly string[]): void {
  if (!('decision' in target)) {
    throw validation(
      `${id} is not a decision, so it takes no decisions list`,
      'omit decisions, or name a decision of the bundle they belong to',
    );
  }
  const other = decisions.find((listed) => parseIdentity(listed)?.kind !== 'decision');
  if (other !== undefined) {
    throw validation(`${other} is not a decision`, 'list the decision ids the inbox row showed');
  }
}

/** The open entry for a subject, the heaviest kind first when more than one does. */
const entryFor = (
  open: readonly InboxEntry[],
  kinds: readonly InboxEntry['kind'][],
  subject: string,
): InboxEntry | undefined =>
  kinds
    .map((kind) => open.find((e) => e.kind === kind && e.subject === subject))
    .find((entry) => entry !== undefined);

/**
 * The entry the mark's transaction acts on, and whether it may write the mark.
 * A decision's bundle is read here, on the transaction's connection, so a
 * decision that moved since the call began names the bundle it is in now. A
 * bundle holding a decision outside `shown` is not to be written.
 */
async function markTarget(
  ops: InboxOps,
  target: EntryTarget,
  shown: readonly string[] | undefined,
): Promise<{ entry: InboxEntry; covered: boolean } | undefined> {
  const bundle = 'decision' in target ? await ops.bundleOf(target.decision) : undefined;
  const subject = 'decision' in target ? bundle?.subject : target.subject;
  if (subject === undefined) {
    return undefined;
  }
  const entry = entryFor(await ops.listOpen(), target.kinds, subject);
  if (entry === undefined) {
    return undefined;
  }
  const covered =
    shown === undefined || (bundle?.decisions.every((held) => shown.includes(held)) ?? true);
  return { covered, entry };
}

/**
 * Mark the open entry a record's id names, as `inboxRead` and `inboxDismiss` do.
 * The refusals come first and write nothing. Then the check brings the entries
 * up to date (it commits in its own transaction), and the mark is a second
 * transaction that finds the entry again: an entry that ended in between, or a
 * record that has none, answers null and writes nothing. A mark never changes
 * work state: the one record write is a brief's own read mark. A brief's read
 * goes through the brief store, which sets the brief's mark and its entry's in
 * one transaction, and does so even for a brief that is no longer its
 * project's latest, which has no entry (null). With `decisions`, a bundle that
 * holds a provisional decision outside the list is returned unmarked.
 */
export async function markInbox(
  store: Store,
  id: string,
  mark: InboxMark,
  decisions?: readonly string[],
): Promise<MarkedEntry | null> {
  const target = await targetOf(store, id);
  if (decisions !== undefined) {
    refuseDecisionList(id, target, decisions);
  }
  await checkInbox(store);
  if (mark === 'read_at' && 'subject' in target && target.kinds.includes('brief')) {
    await markBriefRead(store, id);
    const entry = entryFor(await store.inbox.listOpen(), target.kinds, target.subject);
    return entry === undefined ? null : markedEntryOf(store, entry);
  }
  const at = now();
  const marked = await store.inbox.transact(async (ops) => {
    const found = await markTarget(ops, target, decisions);
    if (found === undefined) {
      return undefined;
    }
    return found.covered ? ops.mark(found.entry.id, mark, at) : found.entry;
  });
  return marked === undefined ? null : markedEntryOf(store, marked);
}
