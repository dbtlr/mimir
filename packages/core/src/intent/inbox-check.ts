import type { InboxEntry } from '../inbox/store';
import type { Store } from '../store';
import { now } from '../time';
import { inboxMembersOf } from './inbox';
import type { InboxMember } from './inbox';

/** What one check did: entries it started and entries it ended. */
export type InboxCheckResult = { opened: number; ended: number };

const keyOf = (subject: string, kind: string): string => `${kind}\u0000${subject}`;

/** The later of an entry's marks, or null when it has none. */
function latestMark(entry: InboxEntry): string | null {
  const marks = [entry.read_at, entry.dismissed_at].filter((m) => m !== null);
  return marks.length === 0 ? null : marks.reduce((a, b) => (a > b ? a : b));
}

/**
 * A marked entry whose record entered its current state at or after the latest
 * mark: the record left the kind and returned (or a decision joined the bundle)
 * since the operator last looked, so the entry ends and a new unread one opens.
 * A tie in the same millisecond reopens, so a request is never hidden behind a
 * mark. This rule leaves an unmarked entry alone.
 */
function enteredSinceMark(entry: InboxEntry, member: InboxMember): boolean {
  const mark = latestMark(entry);
  return mark !== null && member.since !== undefined && member.since >= mark;
}

/**
 * A bundle whose every decision joined after its entry began: the decisions the
 * entry opened for have all left, so what it holds now is a new request, even
 * when no mark was set. A bundle that still holds an earlier decision only grew.
 * Compares instants, because an imported time may carry an offset.
 */
const holdsOnlyLaterDecisions = (entry: InboxEntry, member: InboxMember): boolean =>
  member.decisions?.every(
    (decision) => Date.parse(decision.joined_at) > Date.parse(entry.started_at),
  ) ?? false;

const idsOf = (entries: InboxEntry[]): string => entries.map((e) => e.id).join(',');

/**
 * The inbox check. Derives the current members with the classifier just before
 * one write transaction, which ends every open entry whose subject and kind are
 * no longer a member, or whose marked record entered its current state at or
 * after its latest mark (a block, park or unpark, delivery stop, lifecycle
 * change or note on a task that needs answers, joining decision, or its project
 * leaving the archive), or whose bundle holds only decisions that joined after it
 * began, and opens an entry for each member that has none. That catches a record
 * that left the kind and returned between two checks by one of those changes. When
 * another check changed the open entries after this one began, it writes nothing
 * and starts over, up to three times; after that it returns without writing, since the checks that won
 * keep the entries current. Stamps come from `now()`, the process clock that
 * stamps every other record, one per check. A check that finds nothing changed
 * writes nothing.
 */
export async function checkInbox(
  store: Store,
  opts: { at?: string } = {},
): Promise<InboxCheckResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = idsOf(await store.inbox.listOpen());
    const members = await inboxMembersOf(store);
    const at = opts.at ?? now();
    const result = await store.inbox.transact(async (ops) => {
      const open = await ops.listOpen();
      if (idsOf(open) !== seen) {
        return undefined;
      }
      const byKey = new Map(members.map((m) => [keyOf(m.subject, m.kind), m]));
      const kept = new Set<string>();
      let ended = 0;
      for (const entry of open) {
        const key = keyOf(entry.subject, entry.kind);
        const member = byKey.get(key);
        if (
          member === undefined ||
          enteredSinceMark(entry, member) ||
          holdsOnlyLaterDecisions(entry, member)
        ) {
          await ops.end(entry.id, at);
          ended += 1;
        } else {
          kept.add(key);
        }
      }
      let opened = 0;
      for (const member of members) {
        if (!kept.has(keyOf(member.subject, member.kind))) {
          const entry = await ops.open({
            at,
            kind: member.kind,
            project: member.project,
            subject: member.subject,
          });
          opened += entry === undefined ? 0 : 1;
        }
      }
      return { ended, opened };
    });
    if (result !== undefined) {
      return result;
    }
  }
  return { ended: 0, opened: 0 };
}
