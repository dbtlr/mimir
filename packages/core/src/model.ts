import type {
  BlockOwner,
  Grooming,
  Hold,
  Lifecycle,
  NodeType,
  Priority,
  Size,
} from '@mimir/contract';

/**
 * The backend-neutral domain model (ADR 0016 Phase 0) — the record shapes the
 * core reads and derives over, owned by the core rather than the storage layer.
 * The SQL store projects its rows into these shapes; the model owns the
 * contract, not the store.
 *
 * Field names are the store's snake_case vocabulary — they are the wire
 * projection's bare-field names too (output-contract reference).
 */

export type Project = {
  key: string;
  name: string;
  description: string | null;
  /** The archived operator axis (ADR 0015): NULL = active, set = archived (doubles as "when"). */
  archived_at: string | null;
  /** The operator's "keep at hand" mark (MMR-493): the console lists pinned projects first. */
  pinned: boolean;
  /** The brief switch (MMR-863): whether the host writes daily briefs for the project; off by default. */
  briefed: boolean;
  /** The normalized Git remote (`host/path`) a clone finds this project by (MMR-543); not unique. */
  remote: string | null;
  created_at: string;
  updated_at: string;
};

export type Node = {
  id: string;
  project_id: string;
  type: NodeType;
  parent_id: string | null;
  seq: number;
  title: string;
  description: string | null;
  /** The short list lede (MMR-162) — all-node, never type-gated (unlike `external_ref`). */
  summary: string | null;

  // task-only (NULL for initiative/phase)
  lifecycle: Lifecycle | null;
  /** The stored grooming judgment (ADR 0033) — task-only, set by `groom`, never inferred. */
  grooming: Grooming | null;
  hold: Hold | null;
  hold_reason: string | null;
  /** Who can clear the block (ADR 0001, MMR-438) — set only while `hold` is `blocked`, else null. */
  block_owner: BlockOwner | null;
  priority: Priority | null;
  size: Size | null;
  rank: number | null;
  external_ref: string | null;
  /** The requester-side pointer at a seed (`KEY-sN`), nullable (MMR-244). Reference
   * only in v1 (explicit block/unblock on the requester task); a gating cross-project
   * dependency is deferred. Round-trips through the store like `external_ref`. */
  delivery: string | null;
  upstream: string | null;
  /**
   * The in-flight execution metadata — the **resume handles** (ADR 0026
   * Decision 3, MMR-320): where the work is happening (`host`), under which agent
   * harness, in which main session, on which branch. Optional worker handles
   * identify an agent entrusted with the whole task. Free strings, never telemetry.
   * `start` stamps them, a plain `update` overwrites them (resume/takeover), and
   * the terminal/hold verbs clear them; absence is always legitimate.
   */
  host: string | null;
  harness: string | null;
  session: string | null;
  worker_harness: string | null;
  worker_session: string | null;
  branch: string | null;
  completed_at: string | null;

  // phase-only
  target: string | null;

  // container-only (phase/initiative) — purposefully open-ended: opt out of
  // done-rollup, never reduces to done/abandoned (MMR-204).
  open_ended: boolean | null;

  created_at: string;
  updated_at: string;
};

/** A prerequisite edge: `node_id` waits on `depends_on_node_id`. */
export type Dependency = {
  node_id: string;
  depends_on_node_id: string;
};

export type Artifact = {
  id: string;
  project_id: string;
  seq: number;
  title: string;
  content: string;
  created_at: string;
};
