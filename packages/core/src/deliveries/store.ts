import type {
  BlockOwner,
  DeliveryFindingRecord,
  DeliveryHistory,
  DeliveryHold,
  DeliveryLifecycle,
} from '@mimir/contract';

import { validation } from '../errors';
import type { Standing } from '../guidance/task-standing';
import type { StoreWriter } from '../store';
import type { SinceSources } from './since';

/** The milestone link is a stored fact. The agreement read resolves it for clients. */
export type StoredDeliveryEvent = DeliveryHistory & {
  agreement_number?: number;
  agreement_through?: number;
};
export type NewDeliveryHistory = Omit<StoredDeliveryEvent, 'caller'>;

/** One status change a member task logged while it was a member: a lifecycle or hold row. */
export type MemberTransition = {
  task: string;
  kind: 'lifecycle' | 'hold';
  from: string | null;
  to: string | null;
  reason: string | null;
  at: string;
};

/**
 * How big a delivery's Journal is: how many history rows it shows (each member
 * `abandoned` row the task's own abandon stands in for left out,
 * `abandonStandsIn`) and how many member status changes it holds.
 */
export type JournalSize = { history: number; transitions: number };

/** A delivery with how each staged member stands against the rules, in member order, from one snapshot. */
export type DeliveryRead = StoredDelivery & { staged: ReadonlyMap<string, Standing> };

/** A delivery with its history and members, and the size of its Journal, all from one snapshot. */
export type PageRead = { delivery: DeliveryRead; size: JournalSize };

/**
 * The delivery storage seam: one attempt to deliver a
 * phase, a project-anchored record beside the work tree with its own `KEY-dN`
 * grammar, shaped like a seed.
 *
 * Keyed by external identity (`key` + `seq`). The seam owns allocation, the
 * row, and the append-only history; the verbs in `./intent` own every
 * behavioral rule (the archive lock, the phase checks, blank text) and derive
 * what is never stored (elapsed time). The one rule the seam asserts is the
 * terminal freeze, inside the write that would break it, so a concurrent
 * terminal write can never be overwritten.
 */

/** One delivery as stored: its row and its history in log order. */
export type StoredDelivery = {
  key: string;
  seq: number;
  phase: string;
  title: string;
  lifecycle: DeliveryLifecycle;
  hold: DeliveryHold;
  block_owner: BlockOwner | null;
  hold_reason: string | null;
  agreement: string | null;
  external_ref: string | null;
  branch: string | null;
  host: string | null;
  harness: string | null;
  session: string | null;
  time_cap_minutes: number | null;
  created_at: string;
  updated_at: string;
  members: string[];
  history: DeliveryHistory[];
};

/** The terms a new delivery is written with; the verb has validated every one. */
export type DeliveryCreate = {
  tasks?: string[];
  /** The owning project's key, the phase's own. */
  key: string;
  phase: string;
  title: string;
  agreement: string | null;
  external_ref: string | null;
  branch: string | null;
  host: string | null;
  harness: string | null;
  session: string | null;
  time_cap_minutes: number | null;
};

/** The fields a write replaces; an absent key is left alone, `null` clears. */
export type DeliveryPatch = Partial<Omit<DeliveryCreate, 'key' | 'phase' | 'tasks'>>;

/** One entry the findings verbs append; the verb has validated every field. */
export type NewDeliveryFinding = {
  kind: 'limitation' | 'declined';
  text: string;
  /** Required for `declined`, null for `limitation`. */
  reason: string | null;
};

export type DeliveryStatePatch = Partial<
  Pick<StoredDelivery, 'lifecycle' | 'hold' | 'hold_reason' | 'block_owner'>
>;
export type DeliveryStore = {
  /**
   * Standing links in row order, excluding archived projects. A seed link
   * carries the seed's title and lifecycle; a task link carries null.
   */
  followUps: (
    key: string,
    seq: number,
  ) => Promise<
    { id: string; linked_at: string; seed: { title: string; lifecycle: string } | null }[]
  >;
  /**
   * Append a known limitation or declined finding. In one
   * write it stamps the delivery's `updated_at`, allocates the next number
   * across both kinds, and inserts. It accepts a delivery in any lifecycle,
   * the one exception to {@link assertLiveDelivery}, and refuses an archived
   * project and an absent delivery.
   */
  appendFinding: (key: string, seq: number, entry: NewDeliveryFinding) => Promise<void>;
  /** A delivery's entries in number order. */
  findings: (key: string, seq: number) => Promise<DeliveryFindingRecord[]>;
  /**
   * Every source of a delivery's since read, read in one
   * snapshot and unfiltered: the pure functions of `./since` pick the events.
   */
  sinceSources: (key: string, seq: number) => Promise<SinceSources>;
  /**
   * The lifecycle and hold rows the delivery's member tasks logged while they
   * were members (`memberWindows` in `./since`), both ends of each span included,
   * oldest first (MMR-822): a delivery's Journal reads its members' status
   * changes. The history the spans come from and the rows they bound are read
   * in one snapshot, and the database filters by span, so a read never loads
   * a member's history from outside it.
   */
  memberTransitions: (key: string, seq: number) => Promise<MemberTransition[]>;
  /**
   * The delivery page's read (MMR-844): the delivery row, its members, its
   * history, and the size of its Journal in one snapshot, so the page never
   * shows a member beside a history that has already seen it leave. Absent
   * when the delivery is.
   */
  pageRead: (key: string, seq: number) => Promise<PageRead | undefined>;
  /** Run rules and member writes against one consistent write transaction. */
  transact: (
    key: string,
    seq: number,
    apply: (
      delivery: StoredDelivery,
      writer: StoreWriter,
    ) => Promise<{ patch: DeliveryStatePatch; history: NewDeliveryHistory[] }>,
  ) => Promise<StoredDelivery>;
  /** Allocate the next `KEY-dN` seq and write the delivery, born `agreed` with
   * hold `none`, joining the selected eligible phase tasks atomically. */
  create: (input: DeliveryCreate) => Promise<StoredDelivery>;
  /** One delivery with its history and its staged members' standings, or `undefined` when absent. */
  load: (key: string, seq: number) => Promise<DeliveryRead | undefined>;
  /** Deliveries stopped on the operator across active projects, as rows only: empty history and members. */
  listStopped: () => Promise<StoredDelivery[]>;
  /** A project's deliveries with their history, seq ascending. */
  listForProject: (key: string) => Promise<StoredDelivery[]>;
  /**
   * In one write: apply `patch`, append `history` in order, and stamp
   * `updated_at` — or write nothing when both are empty. Refuses an absent
   * delivery (`not_found`). A terminal delivery accepts only nonempty link changes;
   * every other update is refused by {@link assertLiveDelivery}. Link checks
   * and writes share the transaction, with unlinks before links.
   */
  patch: (
    key: string,
    seq: number,
    patch: DeliveryPatch,
    history?: readonly NewDeliveryHistory[],
    links?: { follow: readonly string[]; unfollow: readonly string[] },
  ) => Promise<void>;
};

/** `landed` and `abandoned` end an attempt. */
export function isTerminalDelivery(lifecycle: DeliveryLifecycle): boolean {
  return lifecycle === 'landed' || lifecycle === 'abandoned';
}

/** Refuse a write to a terminal delivery, in the one wording every backend gives
 * (a terminal delivery "refuses every write"). */
export function assertLiveDelivery(id: string, lifecycle: DeliveryLifecycle): void {
  if (isTerminalDelivery(lifecycle)) {
    throw validation(
      `${id} is ${lifecycle} — a terminal delivery refuses every write`,
      'create a new delivery for another attempt',
    );
  }
}
