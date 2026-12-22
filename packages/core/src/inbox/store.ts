import type { InboxKind } from '@mimir/contract';

/**
 * One episode of a record in an inbox kind. The row stores only the episode and
 * the operator's marks; membership is derived from the board on each check.
 */
export type InboxEntry = {
  /** Ascends with creation. */
  id: number;
  project_key: string;
  /** The member's subject: a task, delivery, or brief id, or a decisions bundle's key. */
  subject: string;
  kind: InboxKind;
  started_at: string;
  read_at: string | null;
  dismissed_at: string | null;
  /** Null while the entry is open. */
  ended_at: string | null;
};

/** The two marks an operator sets on an entry. */
export type InboxMark = 'read_at' | 'dismissed_at';

/** A decisions bundle: its subject, and the provisional decisions it holds. */
export type DecisionBundle = { subject: string; decisions: string[] };

/**
 * The entry operations, and the one board read a mark needs on the same
 * connection. The entry operations decide no membership, and nothing here
 * touches a record's own row. `bundleOf` restates in SQL the bundle rule
 * `decisionMembers` holds (intent/inbox.ts): change the two together.
 */
export type InboxOps = {
  /**
   * The bundle a provisional decision is in now: its delivery, or its project
   * when it has none. Undefined when the id names no provisional decision.
   */
  bundleOf: (decision: string) => Promise<DecisionBundle | undefined>;
  /** Every open entry (`ended_at` null), oldest first. */
  listOpen: () => Promise<InboxEntry[]>;
  /** The ended entries that match one of each list: a subject, a kind, and an end time. */
  listEnded: (filter: {
    subjects: readonly string[];
    kinds: readonly InboxKind[];
    endedAt: readonly string[];
  }) => Promise<InboxEntry[]>;
  /**
   * Start an entry for a subject and kind. At most one entry is open for a
   * subject and kind: when one already is, this writes nothing and returns
   * undefined, so a check that raced another to the same entry still lands.
   */
  open: (input: {
    project: string;
    subject: string;
    kind: InboxKind;
    at: string;
  }) => Promise<InboxEntry | undefined>;
  /** End an open entry; ending one already ended changes nothing. Its marks stay. */
  end: (id: number, at: string) => Promise<void>;
  /**
   * Set `read_at` or `dismissed_at`. A mark keeps its first value: marking an
   * entry that already has the mark changes nothing. An unknown id is not found.
   */
  mark: (id: number, mark: InboxMark, at: string) => Promise<InboxEntry>;
};

/** The inbox slice: the entry operations, plus a way to run several in one transaction. */
export type InboxStore = InboxOps & {
  /** Run `fn` as one write transaction that lands whole or not at all. */
  transact: <T>(fn: (ops: InboxOps) => Promise<T>) => Promise<T>;
};
