import type { TransitionsResult } from '@mimir/contract';

/** Paging options for the cross-node transition feed. */
export type TransitionsOptions = {
  /** Opaque resume cursor from a prior read — only strictly-newer entries return. */
  since?: string;
  limit?: number;
};

/**
 * The cross-node transition feed slice — a seam
 * after {@link import('../artifacts/store').ArtifactStore} and
 * {@link import('../body-sections/store').BodySectionStore}. The whole-portfolio
 * transition log: every node/project transition, merged into
 * one {@link TransitionsResult} page.
 *
 * The cursor is opaque — callers only ever round-trip the `nextCursor` they
 * were handed. The SQL store reads one append-only table ordered by `at` and a
 * real insertion sequence, so the cursor is monotonic.
 */
export type TransitionsFeed = {
  list: (opts?: TransitionsOptions) => Promise<TransitionsResult>;
  /**
   * Each named node's LATEST lifecycle transition (MMR-849): the row with the
   * highest log id among the node's `lifecycle` rows, and no other. A node with
   * no lifecycle row is absent from the map. The database picks the row, so a
   * node's earlier history never enters the process.
   */
  latestLifecycle: (nodeIds: readonly string[]) => Promise<ReadonlyMap<string, LatestLifecycle>>;
  /**
   * When each named project last left the archive: the `at` of its latest
   * `archive` transition, for a project whose latest one is an unarchive. A
   * project never archived, or archived now, is absent.
   */
  lastUnarchived: (projectKeys: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** Each named node's latest `hold` transition, read the same way as `latestLifecycle`. */
  latestHold: (nodeIds: readonly string[]) => Promise<ReadonlyMap<string, LatestLifecycle>>;
};

/** A node's latest lifecycle transition, as {@link TransitionsFeed.latestLifecycle} reads it. */
export type LatestLifecycle = {
  to: string | null;
  reason: string | null;
  at: string;
};
