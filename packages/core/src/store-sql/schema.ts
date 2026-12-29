import type {
  AgreementRecord,
  ChecklistItemState,
  BriefPiece,
  BriefView,
  DecisionView,
  DecisionHistory,
  BlockOwner,
  DeliveryHistory,
  DeliveryHold,
  DeliveryLifecycle,
  ExecutionHandles,
  Grooming,
  GuidanceCase,
  GuidanceChangeLifecycle,
  GuidanceDraftView,
  GuidanceFindingView,
  GuidanceHistory,
  GuidanceRuleKind,
  GuidanceSnapshot,
  GuidanceVersionView,
  Hold,
  InboxKind,
  Lifecycle,
  NodeType,
  Priority,
  ScratchpadAgendaItem,
  ScratchpadJournalEntry,
  SeedKind,
  SeedLifecycle,
  Size,
  TagEntityType,
  TaskCheckOutcome,
  TaskCheckRelation,
  TransitionKind,
  WorkflowProgressRecord,
  WorkflowSettings,
} from '@mimir/contract';
import type {
  ColumnType,
  Generated,
  Insertable,
  Kysely,
  Selectable,
  Transaction,
  Updateable,
} from 'kysely';

/**
 * The relational shape of the shared SQL store — the
 * Kysely table types every dialect's backend is written against.
 *
 * Three representational commitments, all deliberate:
 *
 * - **The external stem is the primary key.** `KEY`, `KEY-seq`, `KEY-aN`,
 *   `KEY-sN`, and a scratchpad's UUID are the identities the `Store` seam
 *   speaks, so they are the identities the rows carry. There is no surrogate
 *   integer id to translate at the boundary, and the primary key is what
 *   forbids two records claiming one identity.
 * - **Timestamps are `text`, never `timestamptz`.** Every instant the core
 *   writes is a canonical ISO-8601 UTC string (`core/time.ts`), the transfer
 *   document carries it verbatim, and lexical comparison of two stored values
 *   is chronological by that invariant. A `timestamptz` round trip would
 *   reformat the value and make a SQLite export and a Postgres export of the same
 *   store differ.
 * - **A column whose JS shape differs by driver is {@link Stored}.** A boolean,
 *   a list of text, and a JSON document each come back from one driver as the
 *   value and from another as an encoding of it, so their row types are opaque
 *   and only the dialect's codec reads or writes them (see `./dialect`).
 */

/** Either a pooled handle or an open transaction — every read takes both. */
export type Executor = Kysely<DB> | Transaction<DB>;

declare const stored: unique symbol;

/**
 * A `T` in the form one dialect's driver stores it — opaque on purpose. The
 * only way in or out is that dialect's codec, so a query that forgets to encode
 * a write or decode a read does not compile.
 */
export type Stored<T> = { readonly [stored]: T };

/**
 * Brand a driver value as the stored form of a `T`. A codec's encode half —
 * nothing else — calls this, and the claim it makes is the codec's to keep.
 */
export function toStored<T>(driverValue: unknown): Stored<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand exists only at compile time; the codec calling this owns the claim.
  return driverValue as Stored<T>;
}

/**
 * Read a stored value as the `T` the driver already yields — the decode half of
 * a codec whose driver speaks the store's shape natively.
 */
export function fromStored<T>(value: Stored<T>): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand exists only at compile time; the codec calling this owns the claim.
  return value as unknown as T;
}

/**
 * An auto-incrementing surrogate key (`bigserial` on Postgres) — the one place
 * this schema uses a machine id, for the append-only logs whose ORDER is the
 * fact. Drivers disagree on its shape (`string` from node-postgres, `number`
 * from PGlite), so the read path normalizes with {@link toRowId}.
 */
type RowId = ColumnType<string | number, undefined, never>;

export type ProjectTable = {
  key: string;
  name: string;
  description: string | null;
  archived_at: string | null;
  pinned: Generated<Stored<boolean>>;
  briefed: Generated<Stored<boolean>>;
  remote: string | null;
  last_seq: Generated<number>;
  last_artifact_seq: Generated<number>;
  last_seed_seq: Generated<number>;
  last_delivery_seq: Generated<number>;
  last_decision_seq: Generated<number>;
  last_brief_seq: Generated<number>;
  last_guidance_rule_seq: Generated<number>;
  last_guidance_change_seq: Generated<number>;
  guidance_number: Generated<number>;
  next_present: Generated<Stored<boolean>>;
  next_text: string | null;
  created_at: string;
  updated_at: string;
};

export type NodeTable = {
  /** `KEY-seq`. */
  id: string;
  project_key: string;
  type: NodeType;
  parent_id: string | null;
  seq: number;
  title: string;
  description: string | null;
  summary: string | null;
  lifecycle: Lifecycle | null;
  grooming: Grooming | null;
  hold: Hold | null;
  hold_reason: string | null;
  block_owner: BlockOwner | null;
  priority: Priority | null;
  size: Size | null;
  rank: number | null;
  external_ref: string | null;
  delivery: string | null;
  upstream: string | null;
  host: string | null;
  harness: string | null;
  session: string | null;
  worker_harness: string | null;
  worker_session: string | null;
  branch: string | null;
  completed_at: string | null;
  target: string | null;
  open_ended: Stored<boolean> | null;
  next_present: Generated<Stored<boolean>>;
  next_text: string | null;
  created_at: string;
  updated_at: string;
};

export type DependencyTable = {
  node_id: string;
  depends_on_node_id: string;
};

export type AnnotationTable = {
  id: RowId;
  node_id: string;
  content: string;
  created_at: string;
};

export type ArtifactTable = {
  /** `KEY-aN`. */
  id: string;
  project_key: string;
  seq: number;
  title: string;
  summary: string | null;
  /** Stored WITHOUT a trailing newline — the seam's read-back form. */
  content: string;
  source_scratch: string | null;
  /** The delivery a frozen run journal names; set at freeze, never after. */
  delivery: string | null;
  created_at: string;
  updated_at: string;
};

export type ArtifactLinkTable = {
  artifact_id: string;
  node_id: string;
};

/**
 * One tag application. There is no `created_at`: the seam synthesizes a tag's
 * timestamp from the owning entity's own `created_at`,
 * and storing a second copy would be two sources for one fact.
 */
export type TagTable = {
  entity_type: TagEntityType;
  /** A project key, a node stem, or an artifact stem. */
  entity_id: string;
  tag: string;
};

export type TransitionLogTable = {
  id: RowId;
  node_id: string | null;
  project_key: string | null;
  kind: TransitionKind;
  from_value: string | null;
  to_value: string | null;
  reason: string | null;
  handles: Stored<ExecutionHandles> | null;
  at: string;
  caller: string | null;
};

export type SeedTable = {
  /** `KEY-sN`. */
  id: string;
  project_key: string;
  seq: number;
  title: string;
  kind: SeedKind;
  lifecycle: SeedLifecycle;
  requester: string | null;
  description: string | null;
  spawned: Generated<Stored<string[]>>;
  created_at: string;
  updated_at: string;
};

export type SeedHistoryTable = {
  id: RowId;
  seed_id: string;
  kind: TransitionKind;
  from_value: string | null;
  to_value: string | null;
  reason: string | null;
  at: string;
  caller: string | null;
};

export type ScratchpadTable = {
  /** A canonical lowercase UUIDv4. */
  id: string;
  project_key: string;
  title: string;
  anchors: Generated<Stored<string[]>>;
  /** The delivery this pad is the run journal of, or null. */
  delivery: string | null;
  journal: Stored<ScratchpadJournalEntry[]>;
  agenda: Stored<ScratchpadAgendaItem[]>;
  freezing_at: string | null;
  discarded_at: string | null;
  discard_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type SchemaVersionTable = {
  version: number;
  applied_at: string;
};

export type PairingRequestTable = {
  id: string;
  device: string;
  user_code_hash: string;
  poll_secret_hash: string;
  created_at: string;
  expires_at: string;
  approved_at: string | null;
  denied_at: string | null;
};

export type DeviceTokenTable = {
  id: string;
  user: Generated<string>;
  device: string;
  token_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

/** A remote client's grant: its projects, null for one that manages them all, its level, and the hash of its token. */
export type AccessGrantTable = {
  name: string;
  projects: Stored<string[]> | null;
  access: 'read' | 'write' | 'manage';
  token_hash: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
};

export type HostSecretTable = {
  name: string;
  ciphertext: string;
  created_at: string;
  updated_at: string;
};

export type PushSubscriptionTable = {
  endpoint: string;
  p256dh: string;
  auth: string;
  server_key: string;
  label: string;
  created_at: string;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_failure: string | null;
  /** A JSON array of the inbox kinds this subscription mutes. */
  muted_kinds: Generated<string>;
};

export type RunTable = {
  id: string;
  project: string;
  /** Null for a run that belongs to a project, not a task (a `brief` run). */
  task: string | null;
  kind: 'groom' | 'brief';
  trigger: 'console' | 'schedule';
  state: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
  runner: string;
  heartbeat_at: string;
  model: string;
  reserved_tokens: number;
  input_tokens: Generated<number>;
  cache_read_tokens: Generated<number>;
  cache_write_tokens: Generated<number>;
  output_tokens: Generated<number>;
  cost_estimate_usd: number | null;
  usage_settled: Generated<Stored<boolean>>;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
};

/** One day the daily brief's schedule ran its pass (MMR-871), keyed by the operator's local date. */
export type BriefSchedulePassTable = {
  day: string;
  runner: string;
  claimed_at: string;
};

/** A delivery (MMR-676): one attempt at a phase, keyed by its `KEY-dN` stem. */
export type DeliveryTable = {
  id: string;
  project_key: string;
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
};

/** A delivery's append-only log; its insertion id is its order. */
export type DeliveryHistoryTable = DeliveryHistory & {
  id: RowId;
  delivery_id: string;
  agreement_number: number | null;
  agreement_through: number | null;
};

/** A brief row: the view, with its pieces in the driver's JSON form. */
export type BriefTable = Omit<BriefView, 'pieces'> & { pieces: Stored<BriefPiece[]> };

export type DecisionTable = Omit<
  DecisionView,
  'tasks' | 'history' | 'options' | 'option_details'
> & {
  options: Stored<string[]>;
  option_details: Stored<(string | null)[]> | null;
};

/** One known limitation or declined finding of a delivery. */
export type DeliveryFindingTable = {
  delivery_id: string;
  number: number;
  kind: 'limitation' | 'declined';
  text: string;
  reason: string | null;
  created_at: string;
};

export type ChecklistItemTable = {
  node_id: string;
  number: number;
  content: string;
  state: ChecklistItemState;
  reason: string | null;
  created_at: string;
  settled_at: string | null;
};

/** One episode of a record in an inbox kind, with the operator's marks. */
export type InboxEntryTable = {
  id: RowId;
  project_key: string;
  subject: string;
  kind: InboxKind;
  started_at: string;
  read_at: string | null;
  dismissed_at: string | null;
  ended_at: string | null;
};

/** A guidance rule (MMR-1103); its text is in its versions and drafts. */
export type GuidanceRuleTable = {
  /** `KEY-gN`. */
  id: string;
  project_key: string;
  seq: number;
  kind: GuidanceRuleKind;
  retired_at: string | null;
  created_at: string;
  updated_at: string;
};

/** The settled text of a rule. No code updates or deletes a row. */
export type GuidanceVersionTable = GuidanceVersionView & { rule_id: string };

export type GuidanceChangeTable = {
  /** `KEY-cN`. */
  id: string;
  project_key: string;
  seq: number;
  title: string;
  reason: string;
  lifecycle: GuidanceChangeLifecycle;
  revision: number;
  guidance_number: number | null;
  outcome_reason: string | null;
  created_at: string;
  updated_at: string;
};

/** One rule's place in one change; a row is kept when the rule leaves it. */
export type GuidanceDraftTable = Omit<GuidanceDraftView, 'rule'> & {
  id: RowId;
  change_id: string;
  rule_id: string;
};

/** One reading of a change's exact text (MMR-1104); `cases` is set exactly when it finished. */
export type GuidanceCheckTable = {
  change_id: string;
  number: number;
  revision: number;
  guidance_number: number;
  snapshot: Stored<GuidanceSnapshot>;
  session: string;
  caller: string | null;
  harness: string | null;
  host: string | null;
  started_at: string;
  finished_at: string | null;
  cases: Stored<GuidanceCase[]> | null;
};

export type GuidanceFindingTable = GuidanceFindingView & {
  change_id: string;
  check_number: number;
};

/** One comparison of a task's text with the rules in force. No code updates or deletes a row. */
export type TaskCheckTable = {
  node_id: string;
  number: number;
  guidance_number: number;
  /** The title and description it read, as a read returns them. */
  title: string;
  description: string | null;
  outcome: TaskCheckOutcome;
  reason: string | null;
  session: string | null;
  caller: string | null;
  at: string;
};

/** A rule one check named. `granted_in` is set exactly for `departs_from`. */
export type TaskCheckRuleTable = {
  node_id: string;
  number: number;
  rule_id: string;
  version: number;
  relation: TaskCheckRelation;
  granted_in: number | null;
};

/** One save of a project's workflow settings. No code updates or deletes a row. */
export type WorkflowRevisionTable = {
  project_key: string;
  revision: number;
  saved_at: string;
  settings: Stored<WorkflowSettings>;
};

/**
 * Whether agents follow a project's workflow on this host. No row is off, at generation 0;
 * each switch adds one to `generation`.
 */
export type WorkflowActivationTable = {
  project_key: string;
  enabled: Stored<boolean>;
  generation: number;
};

/** One entry in the progress of a task or a delivery, exactly one of which is set. No code updates or deletes a row. */
export type WorkflowProgressTable = Omit<WorkflowProgressRecord, 'id'> & {
  task: string | null;
  delivery: string | null;
};

/** The operator's settings for one inbox kind; a null setting takes its default. */
export type InboxKindSettingTable = {
  kind: InboxKind;
  badge: Stored<boolean> | null;
  push: Stored<boolean> | null;
};

export type DB = {
  access_grant: AccessGrantTable;
  brief: BriefTable;
  brief_schedule_pass: BriefSchedulePassTable;
  checklist_item: ChecklistItemTable;
  decision: DecisionTable;
  decision_task: { decision_id: string; task: string };
  decision_history: DecisionHistory & { id: RowId; decision_id: string };
  delivery: DeliveryTable;
  delivery_finding: DeliveryFindingTable;
  delivery_follow_up: {
    id: RowId;
    delivery_id: string;
    task: string | null;
    seed: string | null;
    linked_at: string;
    unlinked_at: string | null;
  };
  delivery_history: DeliveryHistoryTable;
  guidance_change: GuidanceChangeTable;
  guidance_check: GuidanceCheckTable;
  guidance_draft: GuidanceDraftTable;
  guidance_finding: GuidanceFindingTable;
  /** The standing links of a change (MMR-1106). Exactly one of `task` and `seed` is set. */
  guidance_follow_up: { change_id: string; task: string | null; seed: string | null };
  guidance_history: GuidanceHistory & { id: RowId };
  /** One row per pair of related rules, the lower sequence in `rule_id`. */
  guidance_relation: { rule_id: string; related_id: string };
  guidance_rule: GuidanceRuleTable;
  /** Exactly one of `task` and `artifact` is set. */
  guidance_source: { rule_id: string; task: string | null; artifact: string | null };
  guidance_tag: { rule_id: string; tag: string };
  guidance_version: GuidanceVersionTable;
  inbox_entry: InboxEntryTable;
  inbox_kind_setting: InboxKindSettingTable;
  runs: RunTable;
  pairing_requests: PairingRequestTable;
  device_tokens: DeviceTokenTable;
  host_secrets: HostSecretTable;
  push_subscriptions: PushSubscriptionTable;
  agreement: Omit<AgreementRecord, 'members' | 'member_only'> & { member_only: string | null };
  agreement_member: {
    project: string;
    number: number;
    position: number;
    id: string;
    title: string;
    description: string | null;
    authorized: Stored<boolean>;
    superseded: Stored<boolean>;
  };
  annotation: AnnotationTable;
  artifact: ArtifactTable;
  artifact_link: ArtifactLinkTable;
  dependency: DependencyTable;
  node: NodeTable;
  project: ProjectTable;
  schema_version: SchemaVersionTable;
  scratchpad: ScratchpadTable;
  seed: SeedTable;
  seed_history: SeedHistoryTable;
  tag: TagTable;
  task_check: TaskCheckTable;
  task_check_rule: TaskCheckRuleTable;
  transition_log: TransitionLogTable;
  pickup_reservation: { task: string; request_key: string; thread_id: string; label: string };
  workflow_activation: WorkflowActivationTable;
  workflow_progress: WorkflowProgressTable;
  workflow_revision: WorkflowRevisionTable;
};

export type ProjectRow = Selectable<ProjectTable>;
export type NodeRow = Selectable<NodeTable>;
export type ArtifactRow = Selectable<ArtifactTable>;
export type SeedRow = Selectable<SeedTable>;
export type DeliveryRow = Selectable<DeliveryTable>;
export type ScratchpadRow = Selectable<ScratchpadTable>;
export type NodeUpdate = Updateable<NodeTable>;
export type ProjectUpdate = Updateable<ProjectTable>;
export type NodeInsert = Insertable<NodeTable>;

/** Normalize a `bigserial` surrogate key, whichever shape the driver yields. */
export function toRowId(value: string | number): number {
  return typeof value === 'number' ? value : Number(value);
}
