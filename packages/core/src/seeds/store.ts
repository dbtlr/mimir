import { SEED_LIFECYCLE_VALUES } from '@mimir/contract';
import type { HistoryEntry, SeedCounts, SeedKind, SeedLifecycle } from '@mimir/contract';

import { conflict, validation } from '../errors';
import type { StoreWriter } from '../store';

/**
 * The seed storage seam (MMR-244) — a grooming-queue record filed against a
 * project that implies NO work, only triage. A seed is the artifact model's
 * sibling (ADR 0004 precedent): project-anchored, its own `KEY-sN` id grammar,
 * NOT a tree node.
 *
 * Keyed by **external identity** (`key` + `seq`, the `KEY-sN` stem): no numeric
 * ids cross this boundary, exactly like the artifact seam — the stem is the id
 * (ADR 0016).
 *
 * The seam owns the lifecycle machine ({@link SEED_TRANSITIONS}) and the
 * store-level mutation primitives
 * ({@link SeedStore.patch}/{@link SeedStore.transition}/{@link SeedStore.germinate}).
 * The verb surface (CLI/MCP/HTTP) rides on top in MMR-245; `requester`/`spawned`
 * are verb-owned relations, never patched directly.
 */

/** One seed's metadata, backend-neutral. Description is BODY prose, never here. */
export type SeedRecord = {
  key: string;
  seq: number;
  title: string;
  kind: SeedKind;
  lifecycle: SeedLifecycle;
  /** Requester-side project key (null = self-filed at the target board). */
  requester: string | null;
  /** Work-node stems (`KEY-seq`) this seed germinated — verb-owned, append-only. */
  spawned: string[];
  created_at: string;
  updated_at: string;
};

export type SeedCreate = {
  /** The owning (target) project's key — existence/active already asserted by the verb. */
  key: string;
  title: string;
  kind: SeedKind;
  /** Prose description; lives in the `## Seed Description` body section. */
  description: string | null;
  /** Requester-side project key, or null to self-file at the target board. */
  requester: string | null;
};

/** The live-only patchable fields (ADR 0004 precedent: content-shaped edits). A
 * terminal seed (`resolved`/`rejected`) refuses every patch. */
export type SeedPatch = {
  title?: string;
  kind?: SeedKind;
  /** The `## Seed Description` prose; `null` clears it. */
  description?: string | null;
};

export type SeedStore = {
  /** Allocate the next `KEY-sN` seq and persist the seed; returns the created record
   * IN FULL (its allocated identity, the fields as written, and the `## Seed
   * Description` prose). The verb echoes this held record directly, so a create needs
   * no read-back of the seed it just wrote (MMR-251/MMR-196). */
  create: (input: SeedCreate) => Promise<SeedRecord & { description: string | null }>;
  /** One seed's record; the `## Seed Description` prose only when `content` is opted in. */
  load: (
    key: string,
    seq: number,
    opts?: { content?: boolean },
  ) => Promise<(SeedRecord & { description?: string | null }) | undefined>;
  /** Read the seed and its history from the same snapshot. */
  loadDetail: (
    key: string,
    seq: number,
    opts?: { content?: boolean },
  ) => Promise<(SeedRecord & { description?: string | null; history: HistoryEntry[] }) | undefined>;
  /** A project's whole seed inventory, seq ascending. */
  listForProject: (key: string) => Promise<SeedRecord[]>;
  /** A project's seed tally (MMR-787): every seed, and the open ones (not
   * terminal), counted in the store, so no seed row reaches the caller. */
  countForProject: (key: string) => Promise<SeedCounts>;
  /** A seed's `## History` transitions in log order (MMR-246) — the source
   * the triage pass reads the terminal resolution reason from; `undefined` when
   * the seed is absent, `[]` when its History is empty. */
  loadHistory: (key: string, seq: number) => Promise<HistoryEntry[] | undefined>;
  /** Every seed in ONE read — the whole-queue read (the
   * unbound `seeds` listing filters it to active boards), instead of a per-project
   * loop of `listForProject` (MMR-245/E1). */
  listAll: () => Promise<SeedRecord[]>;
  /** Batch-read the `## Seed Description` prose for many seeds in ONE
   * read, keyed by the `KEY-sN` stem — the
   * derive-at-read lede source for the live queue (MMR-263). A seed with no
   * description (empty section) maps to `null`; an absent seed is simply
   * missing from the map. Nothing is stored; the caller derives the bounded lede. */
  loadDescriptions: (
    refs: readonly { key: string; seq: number }[],
  ) => Promise<Map<string, string | null>>;
  /** Edit a LIVE seed's title/kind/description; refuses when the seed is terminal
   * or absent — a terminal seed is frozen (the reason string carries the nuance).
   * With `expected`, it also refuses, inside the same write, when a guarded field
   * holds something else now ({@link assertSeedFieldsUnchanged}). */
  patch: (key: string, seq: number, patch: SeedPatch, expected?: SeedPatch) => Promise<void>;
  /** Move a seed along the lifecycle machine, recording the transition in
   * `## History` with its reason (`null` only where the verb makes the reason
   * optional — park and unpark). Refuses an illegal edge or an absent seed. */
  transition: (key: string, seq: number, to: SeedLifecycle, reason: string | null) => Promise<void>;
  /** Germinate the seed for promote (MMR-245): from ONE load, apply ONE atomic
   * plan that appends the work-node stem (`KEY-seq`) to `spawned`, crosses
   * `new|parked → promoted` on the first promote (with its `## History` record), and
   * stamps `updated_at` — so the seed can never reflect a spawned task without the
   * lifecycle move, nor vice versa. Idempotent for an existing stem: a re-run
   * whose stem is already linked AND whose seed is already promoted is a no-op, so
   * a retried `promote --link` cannot double-record; a {@link SeedSpawn} creates a
   * new node on every committed run. Refuses a terminal (frozen) or absent seed, and a seed on an
   * archived board: the write holds that board's archive lock (MMR-685).
   *
   * `node` is the stem of an existing node (`promote --link`), or a
   * {@link SeedSpawn} that creates the node inside this same write
   * (`promote --parent`, MMR-952), so the task and the link land together or
   * not at all. */
  germinate: (key: string, seq: number, node: string | SeedSpawn) => Promise<void>;
};

/**
 * Create the node a seed germinates into, inside the germinate's own write, and
 * return its stem (`KEY-seq`). It runs after the seed's board lock and live
 * check, so a refusal there creates nothing. A backend that replays a write on
 * contention may call it more than once; only the committed run counts.
 */
export type SeedSpawn = (w: StoreWriter) => Promise<string>;

/**
 * The seed lifecycle machine (MMR-244): the legal `from → to` edges. Both
 * terminals are reachable from every live state — "already fixed / already
 * exists" is a *resolution* straight from `new`, the reason string carrying the
 * nuance. Only an untriaged (`new`) seed parks, and unparking returns it to
 * `new`; a parked seed may also be promoted or settled directly (MMR-473). The
 * terminals (`resolved`/`rejected`) have no outgoing edges: a terminal seed is
 * frozen.
 */
export const SEED_TRANSITIONS: Readonly<Record<SeedLifecycle, readonly SeedLifecycle[]>> = {
  new: ['parked', 'promoted', 'resolved', 'rejected'],
  parked: ['new', 'promoted', 'resolved', 'rejected'],
  promoted: ['resolved', 'rejected'],
  rejected: [],
  resolved: [],
};

/** The terminal (frozen) seed lifecycles — no outgoing transitions, no patches. */
export type TerminalSeedLifecycle = 'resolved' | 'rejected';

/** Is `lifecycle` a terminal (frozen) state — no outgoing transitions, no patches?
 * A type guard so a terminal branch narrows to {@link TerminalSeedLifecycle}
 * (the triage pass records `resolved`/`rejected` without a cast, MMR-246). */
export function isTerminalSeed(lifecycle: SeedLifecycle): lifecycle is TerminalSeedLifecycle {
  return SEED_TRANSITIONS[lifecycle].length === 0;
}

/** The terminal lifecycles as a list, for a store that counts the open seeds without reading them. */
export const TERMINAL_SEED_LIFECYCLES: readonly TerminalSeedLifecycle[] =
  SEED_LIFECYCLE_VALUES.filter(isTerminalSeed);

/**
 * Refuse a mutation of a TERMINAL seed, in the one wording every backend gives.
 *
 * The freeze is a rule of the seed model, not of a storage medium, so the
 * refusal text belongs beside the machine that defines it: two backends writing
 * it out separately is two places for the wording to drift. The `hint` is the
 * calling verb's, because what may still be done to the seed depends on which
 * verb was refused.
 */
export function assertLiveSeed(stem: string, lifecycle: SeedLifecycle, hint: string): void {
  if (isTerminalSeed(lifecycle)) {
    throw validation(`seed ${stem} is ${lifecycle} — a terminal seed is frozen`, hint);
  }
}

/** The patchable fields in the order a refusal names them. */
const SEED_PATCH_FIELDS = ['title', 'kind', 'description'] as const;

/**
 * Refuse a guarded patch (MMR-990) when a field it guards no longer holds the
 * value the caller's edit began from: another writer changed it since, and
 * the patch would overwrite that change unseen. Only the guarded fields are
 * compared, so a change to a field the patch leaves alone never refuses it.
 * The store calls this inside its write, after the terminal check, over the
 * row the write read: `current` and `expected` hold prose as every read
 * yields it, so a stored trailing newline is no change.
 */
export function assertSeedFieldsUnchanged(
  stem: string,
  current: Required<SeedPatch>,
  expected: SeedPatch,
): void {
  const changed = SEED_PATCH_FIELDS.filter(
    (field) => expected[field] !== undefined && expected[field] !== current[field],
  );
  if (changed.length > 0) {
    throw conflict(
      `${stem}'s ${fieldsInWords(changed)} changed after this edit began, so nothing was saved`,
      'read the seed again, then make the edit over its current text',
    );
  }
}

/** "title", "title and kind", "title, kind, and description". */
function fieldsInWords(fields: readonly string[]): string {
  if (fields.length <= 2) {
    return fields.join(' and ');
  }
  return `${fields.slice(0, -1).join(', ')}, and ${fields.at(-1) ?? ''}`;
}

/** Every legal edge rendered for a refusal hint, derived from {@link SEED_TRANSITIONS}
 * so the hint can never drift from the machine. */
export function seedEdgesHint(): string {
  const edges = Object.entries(SEED_TRANSITIONS)
    .filter(([, to]) => to.length > 0)
    .map(([from, to]) => `${from} → ${to.join(' | ')}`);
  return `legal edges: ${edges.join('; ')}`;
}

/** May a seed move `from → to` under the lifecycle machine? */
export function canTransitionSeed(from: SeedLifecycle, to: SeedLifecycle): boolean {
  return SEED_TRANSITIONS[from].includes(to);
}
