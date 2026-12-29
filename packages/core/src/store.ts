import type {
  AgreementRecord,
  BlockOwner,
  Caller,
  ChecklistItem,
  ExecutionHandles,
  Grooming,
  Hold,
  Lifecycle,
  NodeType,
  Priority,
  Size,
  TagEntityType,
  TransitionKind,
  WorkflowProgressRecord,
} from '@mimir/contract';

import type { ArtifactStore } from './artifacts/store';
import type { BodySectionStore, NextFacet } from './body-sections/store';
import type { ChecklistSettle, ChecklistStore, NewChecklistItem } from './checklist/store';
import type { BriefStore } from './daily-brief/store';
import type { DecisionStore } from './decisions/store';
import type { StoredDelivery, DeliveryStore } from './deliveries/store';
import type { ImportOptions, ImportReport, StoreExport, StoreExportStream } from './export';
import type { GuidanceStore } from './guidance/store';
import type { LatestCheck, SettledRule, Standing } from './guidance/task-standing';
import type { InboxStore } from './inbox/store';
import type { Artifact, Dependency, Node, Project } from './model';
import type { PackedPageStore } from './packed-page/store';
import type { ScratchpadStore } from './scratchpads/store';
import type { SearchStore } from './search/store';
import type { SeedStore } from './seeds/store';
import type { TransferSource } from './transfer-source';
import type { TransitionsFeed } from './transitions/store';
import type { StoredWorkflow, WorkflowStore } from './workflow/store';

/**
 * The coarse storage seam. The core reads work state as
 * bulk projections — O(views) store queries, never O(nodes) — and derives
 * everything else in memory; writes run inside `transact`, composing the
 * `StoreWriter` primitives. The shared SQL store (`core/store-sql`)
 * implements this interface over two dialects: SQLite (the default local file)
 * and Postgres (hosted).
 */

/**
 * One bulk projection of the whole store's derivation inputs: every project
 * (including archived — `archived_at` carries the axis), every node, every
 * dependency edge, and the node tag sets.
 *
 * Deliberately whole-store, not per-project: dependency edges cross project
 * boundaries, so a project-scoped load would need the transitive dependency
 * closure — subtree, lineage, and edges of every out-of-scope prerequisite —
 * to derive correctly. At single-operator scale the whole store is a handful
 * of cheap queries; scope filtering happens in memory.
 */
/** A node's tag record inside the working set — the tag facet's full shape. */
export type NodeTag = { tag: string; created_at: string };

export type WorkingSet = {
  /** Delivery lifecycle, phase, and title from the same snapshot. */
  deliveries: ReadonlyMap<string, Pick<StoredDelivery, 'lifecycle' | 'phase' | 'title'>>;
  /** Every project, key-ordered, archived included. */
  projects: readonly Project[];
  nodes: readonly Node[];
  edges: readonly Dependency[];
  /** Node stem → its tag records in `created_at` order. Absent = untagged. */
  nodeTags: ReadonlyMap<string, readonly NodeTag[]>;
  /** Project key → its tag records in `created_at` order. Absent = untagged. */
  projectTags: ReadonlyMap<string, readonly NodeTag[]>;
  /** Project key → its rules that have a version, in the order a list has. Absent = none. */
  settledRules: ReadonlyMap<string, readonly SettledRule[]>;
  /** Task → its latest check, as this snapshot's text and rules leave it. Absent = never checked. */
  taskChecks: ReadonlyMap<string, LatestCheck>;
};

// ---------------------------------------------------------------------------
// Write records — the backend-neutral shapes the verbs hand the writer.
// Patterned like `model.ts` (snake_case store vocabulary) — the store maps them
// onto its tables.
// ---------------------------------------------------------------------------

export type NewProjectRecord = {
  key: string;
  name: string;
  description: string | null;
  /** Normalized Git remote (MMR-543). */
  remote?: string | null;
  tags?: string[];
};

/** The mutable project columns — `key` and the counters are immutable/allocated. */
export type ProjectPatch = {
  name?: string;
  description?: string | null;
  archived_at?: string | null;
  pinned?: boolean;
  briefed?: boolean;
  remote?: string | null;
  updated_at?: string;
};

export type NewNodeRecord = {
  project_id: string;
  type: NodeType;
  parent_id: string | null;
  tags?: string[];
  title: string;
  description: string | null;
  /** The short list lede (MMR-162) — all-node, never type-gated. */
  summary?: string | null;
  // task-only
  lifecycle?: Lifecycle;
  /** Born `not_groomed` for a task when absent; a container carries none. */
  grooming?: Grooming;
  hold?: Hold;
  priority?: Priority | null;
  size?: Size | null;
  rank?: number | null;
  external_ref?: string | null;
  /** The task's delivery reservation. */
  delivery?: string | null;
  /** The requester-side seed pointer (`KEY-sN`), nullable (MMR-244). */
  upstream?: string | null;
  /** The in-flight resume handles. */
  host?: string | null;
  harness?: string | null;
  session?: string | null;
  worker_harness?: string | null;
  worker_session?: string | null;
  branch?: string | null;
  // phase-only
  target?: string | null;
  // container-only (phase/initiative) — MMR-204
  open_ended?: boolean | null;
};

/** The columns node mutations patch — identity (`project_id`, `type`, `seq`) is immutable. */
export type NodePatch = {
  title?: string;
  description?: string | null;
  /** The short list lede (MMR-162) — all-node, never type-gated. */
  summary?: string | null;
  parent_id?: string | null;
  lifecycle?: Lifecycle;
  grooming?: Grooming;
  hold?: Hold;
  hold_reason?: string | null;
  /** Set with `hold: 'blocked'`, cleared (null) with any other hold (MMR-438). */
  block_owner?: BlockOwner | null;
  priority?: Priority | null;
  size?: Size | null;
  rank?: number | null;
  external_ref?: string | null;
  /** The task's delivery reservation. */
  delivery?: string | null;
  /** The requester-side seed pointer (`KEY-sN`), nullable (MMR-244). */
  upstream?: string | null;
  /** The in-flight resume handles — `null` clears. */
  host?: string | null;
  harness?: string | null;
  session?: string | null;
  worker_harness?: string | null;
  worker_session?: string | null;
  branch?: string | null;
  completed_at?: string | null;
  target?: string | null;
  // container-only (phase/initiative) — MMR-204
  open_ended?: boolean | null;
  updated_at?: string;
};

/**
 * The `## Next` section write — replace-not-
 * append: `text` is the whole re-authored narrative, and `null` clears the
 * section (the heading is removed, not emptied).
 *
 * The write carries prose only. Whether the record HAS the section afterwards
 * is the store's to derive from `text`, never the caller's to assert: a verb
 * that re-authors the section twice in one transact reads its own first write
 * the second time, so a caller-supplied presence would describe the
 * transaction rather than the record (MMR-379).
 */
export type NextSectionWrite = {
  text: string | null;
};

export type NewAnnotationRecord = {
  node_id: string;
  content: string;
  // Core-supplied (MMR-173): the mutation layer stamps this, not a store-side
  // default, so every `Store` port implementor persists the identical value — the `stamp`
  // invariant (the core is the
  // sole time-maintainer) now holds for annotations too.
  created_at: string;
};

export type NewTagRecord = {
  entity_type: TagEntityType;
  entity_id: string;
  tag: string;
};

// Entity-keyed: exactly one of node_id / project_id is set.
export type NewTransitionRecord = {
  kind: TransitionKind;
  node_id?: string | null;
  project_id?: string | null;
  from_value: string | null;
  to_value: string | null;
  reason?: string | null;
  /** The resume handles this transition set or cleared —
   * echoed onto the `## History` row so claim succession survives in the log. */
  handles?: ExecutionHandles;
  // Core-supplied (MMR-173): stamped by `logTransition`, not the store, so the
  // transition time upholds the `stamp` invariant (the core is the sole
  // time-maintainer).
  at: string;
};

/** A ranked task's ordering row — `rank` asc, `seq` asc (the stable tiebreak). */
export type RankedTask = {
  id: string;
  rank: number;
  seq: number;
};

export type AgreementReader = {
  pickupReservation: (
    id: string,
    key: string,
  ) => Promise<{ threadId: string; label: string } | undefined>;
  pickupWorkflow: (
    project: string,
  ) => Promise<{ workflow: StoredWorkflow; generation: number } | undefined>;
  pickupNotes: (id: string) => Promise<{ content: string; created_at: string }[]>;
  /** The latest answer first, reached through any member or its associated delivery. */
  agreementHistory: (id: string, history?: 'latest') => Promise<AgreementRecord[]>;
  agreementLatest: (ids: readonly string[]) => Promise<ReadonlyMap<string, AgreementRecord>>;
  loadProject: (key: string) => Promise<Project | undefined>;
  /** As read, including each description, for comparing versions in the write transaction. */
  agreementTasks: (ids: readonly string[]) => Promise<Node[]>;
  agreementDependencies: (ids: readonly string[]) => Promise<{ from: string; to: string }[]>;
  agreementDelivery: (
    id: string,
  ) => Promise<
    | Pick<
        StoredDelivery,
        'members' | 'agreement' | 'time_cap_minutes' | 'lifecycle' | 'key' | 'title'
      >
    | undefined
  >;
  /** Every progress entry of one task or delivery, oldest first. */
  progressHistory: (id: string) => Promise<WorkflowProgressRecord[]>;
  /** A project's workflow settings in this same snapshot, at the newest revision or the one asked for. */
  progressWorkflow: (project: string, revision?: number) => Promise<StoredWorkflow>;
};

/**
 * The write scope (MMR-135): the storage vocabulary the verbs compose inside
 * one `transact` — point reads and row-level writes over nodes, projects,
 * edges, tags, annotations, and the transition log. Primitives, not verb-level
 * operations; the behavioral invariants stay in the verbs. Every method sees
 * the transaction's own in-flight state.
 *
 * Artifacts, seeds, deliveries, and scratchpads are NOT here: each owns its slice on
 * {@link Store}, allocation included, and that slice is the one write path to
 * it (MMR-379).
 */
export type StoreWriter = AgreementReader & {
  rememberPickup: (id: string, key: string, thread: string, label: string) => Promise<void>;
  insertAgreement: (record: Omit<AgreementRecord, 'caller' | 'number'>) => Promise<AgreementRecord>;
  /**
   * Add one progress entry, recorded by this Store's caller, and return it. The entry states the
   * number it takes, one past the last, so a write over progress that has moved on is refused.
   */
  insertProgress: (
    input: Omit<WorkflowProgressRecord, 'caller'>,
  ) => Promise<WorkflowProgressRecord>;
  loadDelivery: (
    id: string,
  ) => Promise<Pick<StoredDelivery, 'phase' | 'lifecycle' | 'key'> | undefined>;
  appendDeliveryMember: (
    delivery: string,
    task: string,
    event: 'joined' | 'left' | 'released' | 'abandoned',
  ) => Promise<void>;
  /** The in-scope bulk snapshot the mutation guards derive over. */
  loadWorkingSet: () => Promise<WorkingSet>;

  // Point reads
  loadNode: (id: string) => Promise<Node | undefined>;
  /** How each of some tasks of a project stands against its rules, as this transaction sees both. */
  loadTaskStandings: (
    project: string,
    tasks: readonly string[],
  ) => Promise<ReadonlyMap<string, Standing>>;
  /** Whether the project's workflow is on, as this transaction sees it. */
  workflowEnabled: (project: string) => Promise<boolean>;
  /**
   * The IDs of the provisional decisions that name a delivery, in the order they were asked:
   * every class, with or without a task.
   */
  provisionalDecisions: (delivery: string) => Promise<string[]>;
  loadArtifact: (id: string) => Promise<Artifact | undefined>;
  /** Direct children of a node (one hop, not the subtree). */
  listChildren: (parentId: string) => Promise<string[]>;
  /** The nodes `nodeId` directly depends on (its outgoing `depends_on` edges). */
  listPrereqsOf: (nodeId: string) => Promise<string[]>;
  /** A project's ranked tasks (`rank` non-null), ordered `rank` asc then `seq` asc. */
  listRankedTasks: (projectId: string) => Promise<RankedTask[]>;
  /**
   * The `## Next` write-side probe, taken INSIDE this transaction (MMR-379).
   *
   * The same answer {@link BodySectionStore.readNext} gives, but read through
   * the transaction's own in-flight state: a section written earlier in this
   * same `transact` is visible, and the read costs no second connection. The
   * `Store`-level facet cannot serve a verb here — on a pooled backend it would
   * take a SECOND connection while this one holds the transaction open (N
   * concurrent writers then deadlock the pool) and it would see committed state
   * rather than this transaction's, so the read-modify-write it feeds would be
   * built on a value the transaction never held.
   */
  readNextSection: (entityType: 'node' | 'project', entityId: string) => Promise<NextFacet>;

  // Writes
  insertProject: (row: NewProjectRecord) => Promise<Project>;
  updateProject: (key: string, patch: ProjectPatch) => Promise<void>;
  insertNode: (row: NewNodeRecord) => Promise<Node>;
  updateNode: (id: string, patch: NodePatch) => Promise<void>;
  insertDependency: (edge: Dependency) => Promise<void>;
  /** Delete one edge; `true` iff a row was removed. */
  deleteDependency: (edge: Dependency) => Promise<boolean>;
  insertAnnotation: (row: NewAnnotationRecord) => Promise<void>;
  /** A task's checklist items in number order, as this transaction sees them. */
  loadChecklist: (task: string) => Promise<ChecklistItem[]>;
  /** Add an open item numbered one past the task's highest, and return it. */
  insertChecklistItem: (row: NewChecklistItem) => Promise<ChecklistItem>;
  /** Settle one open item as checked or dropped. */
  settleChecklistItem: (task: string, number: number, settle: ChecklistSettle) => Promise<void>;
  /**
   * Re-author a project's or container's owned `## Next` narrative (MMR-321).
   * The section is written WHOLE — there is no append grain — and a null `text`
   * removes it. Like the other section writes it carries no precondition of its
   * own, so the calling verb MUST co-write the `updated_at` stamp (the co-write
   * invariant); the runtime guard refuses an unguarded plan either way.
   */
  setNextSection: (
    entityType: 'node' | 'project',
    entityId: string,
    write: NextSectionWrite,
  ) => Promise<void>;
  /** Idempotent tag insert — an existing (entity, tag) row is kept untouched;
   * `true` iff the tag was newly applied (so the verb can co-write its
   * CAS-guard stamp only when the tag set actually changed, MMR-303). */
  insertTag: (row: NewTagRecord) => Promise<boolean>;
  /** Remove the given tags from one entity; returns the number of rows deleted. */
  deleteTags: (entityType: TagEntityType, entityId: string, tags: string[]) => Promise<number>;
  appendTransition: (row: NewTransitionRecord) => Promise<void>;
};

export type Store = {
  /** Agreement history and the current terms it compares against, in one read snapshot. */
  readAgreements: <T>(fn: (read: AgreementReader) => Promise<T>) => Promise<T>;

  /**
   * The same data through the same connection, with `caller` stamped on every
   * history row this Store's writes insert.
   */
  withCaller: (caller: Caller) => Store;

  /** The coarse bulk read every selection/derivation view starts from. */
  loadWorkingSet: () => Promise<WorkingSet>;

  /**
   * The projects-only slice of {@link loadWorkingSet} (MMR-251): every project
   * (archived included) and no nodes, edges, or tags — one query where the
   * whole-store load is several. The seed resolving seam's requester/board view
   * (an unknown/archived requester nulls, an archived own-board freezes) needs
   * only project keys and their `archived_at`.
   */
  loadProjects: () => Promise<readonly Project[]>;

  /**
   * Each project's most recent activity (MMR-494): project key → the newest
   * canonical stamp across the project row, its nodes, transitions,
   * annotations, seeds, artifacts, and scratchpads. One aggregate read for
   * every project, archived included; no project is absent or null, since the
   * project's own `updated_at` is one of the sources. Pass `projectKeys` to
   * narrow the read to those projects (the single-project reads); an empty list
   * reads as nothing.
   */
  loadProjectActivity: (projectKeys?: readonly string[]) => Promise<ReadonlyMap<string, string>>;

  /**
   * The project-scoped node read (MMR-251): the nodes of the named projects only,
   * shaped identically to {@link loadWorkingSet}, so a single-seed read pays for
   * its spawned targets' projects rather than the whole store. That is the
   * whole settledness closure — settledness is a task's own lifecycle or a
   * container's descendant rollup, and every lineage is in-project (moves are
   * within-project). Edges are not projected (settledness never consults them).
   * An empty key list reads as no nodes (no query).
   *
   * `validProjectKeys` is the caller's project-key set (from {@link loadProjects}):
   * a requested key outside it reads as no nodes, so a spawned ref naming an
   * unknown project prunes exactly as it does over the whole-store load.
   */
  loadNodesForProjects: (
    projectKeys: readonly string[],
    validProjectKeys: ReadonlySet<string>,
  ) => Promise<readonly Node[]>;

  /**
   * The write scope (MMR-135): run `fn` inside one transaction over the
   * `StoreWriter` vocabulary. A throw rolls the whole scope back — a verb's
   * invariant failure leaves no partial rows.
   */
  transact: <T>(fn: (w: StoreWriter) => Promise<T>) => Promise<T>;

  /**
   * Read every stored fact into one backend-neutral document — the migration and
   * portable-backup surface. Facts only:
   * status words, rollups, and predicates are recomputed on the target. Two exports of the
   * same unchanged store differ only in
   * `exported_at`.
   */
  export: () => Promise<StoreExport>;

  /**
   * Run `read` over the same document {@link export} reads, as a stream, all
   * inside one snapshot (MMR-927). Artifacts are read a page at a time and
   * most collections as `read` reaches them; the node-derived ones (projects,
   * nodes, edges, tags, annotations, prose sections, transitions) are read
   * before `read` starts. The stream is valid only until `read` settles. This
   * is the backup's path: a writer holds a page of artifacts rather than all
   * of them.
   * The snapshot stays open until `read` finishes, so a slow reader holds a
   * Postgres repeatable-read transaction (holding back vacuum) or a SQLite WAL
   * read mark (blocking checkpoints) for as long as it runs.
   */
  readExport: <T>(read: (stream: StoreExportStream) => Promise<T>) => Promise<T>;

  /**
   * Write a {@link StoreExport} into this store verbatim —
   * ids, sequences, and every `created_at`/`updated_at`/transition timestamp
   * preserved, so the round trip is invisible.
   *
   * Afterwards the target's allocation state is consistent with the imported
   * identities for every per-project sequence kind (node, artifact, seed): the next create
   * never yields an identity present in the import.
   *
   * The document is read from `source` as a stream (MMR-953), so the import
   * never holds the document's text or its artifact bodies whole: each body is
   * staged in the target as it arrives, and the rest of the document is kept
   * for validation. A source that is not JSON, or JSON that is no transfer
   * document, is refused with `UnreadableTransferDocumentError`.
   *
   * Input is untrusted. Shared validation checks shapes, vocabularies, identities,
   * and document-local references before anything reaches the target's tables.
   * Failure semantics after validation are the backend's own. See {@link ImportMode} for what
   * `fresh` refuses and how `resume` re-runs a partial import.
   *
   * `opts.dryRun` previews instead of writing (MMR-380): every DECISION an
   * apply would make — the schema and identity checks, the mode fences, the
   * per-record skip-or-refuse — with the same refusals and messages, and a
   * report whose counts describe the apply that did not happen
   * ({@link ImportReport.applied} is then false). How far past the decisions a
   * preview reaches is the backend's: The SQL store runs the real write inside its
   * transaction, constraints included, and rolls it back. No FACT is left behind — a
   * preview is not free of every trace. A rolled-back Postgres preview still
   * consumes the row sequences it drew from (a sequence is not transactional)
   * and holds the apply's locks for as long as it runs, so it costs what the
   * apply costs and leaves the internal numbering moved on. Nothing a `Store`
   * read can see is changed by it.
   */
  import: (source: TransferSource, opts: ImportOptions) => Promise<ImportReport>;

  /**
   * The artifact slice — everything artifact-shaped
   * routes through here, keyed by canonical artifact stem (`KEY-aN`).
   */
  readonly artifacts: ArtifactStore;

  /**
   * The seed slice (MMR-244) — the grooming-queue entity, project-anchored like
   * artifacts, keyed by the `KEY-sN` external identity.
   */
  readonly seeds: SeedStore;

  /**
   * The delivery slice — one attempt at a phase,
   * project-anchored like seeds, keyed by the `KEY-dN` external identity.
   */
  readonly deliveries: DeliveryStore;
  readonly decisions: DecisionStore;

  /** Guidance rules, their versions, and the changes that draft them. */
  readonly guidance: GuidanceStore;
  /** Each project's workflow settings, as the revisions the console saved. */
  readonly workflow: WorkflowStore;
  /** The daily brief slice — project-anchored, keyed by `KEY-bN`. */
  readonly briefs: BriefStore;
  /** The inbox's stored entries: episodes and marks only; membership is derived. */
  readonly inbox: InboxStore;
  /** The read side of a task's checklist items. */
  readonly checklist: ChecklistStore;

  /** UUID-addressed, project-owned temporary episode documents. */
  readonly scratchpads: ScratchpadStore;

  /**
   * The cross-record search slice (MMR-447) — the database matches, ranks, and
   * limits, so a search never loads the store into the process.
   */
  readonly search: SearchStore;

  readonly packedPage: PackedPageStore;

  /**
   * The body-section read slice — a node's
   * `## History` and `## Annotations` facets, backed by the store's
   * history and annotation tables.
   */
  readonly bodySections: BodySectionStore;

  /**
   * The cross-node transition feed slice — the
   * whole-portfolio transition log, backed by the store's one
   * append-only transition table.
   */
  readonly transitions: TransitionsFeed;
};
