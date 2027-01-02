import type { AgreementStatus } from './agreement';
import type { ChecklistItem } from './checklist';
import type { NeedsYouDecision } from './decision';
import type { DeliveryLifecycle } from './delivery';
import type {
  AgendaItemState,
  BlockOwner,
  Grooming,
  Hold,
  Lifecycle,
  NodeType,
  Priority,
  SeedKind,
  SeedLifecycle,
  SentBackAction,
  Size,
  StatusWord,
  TransitionKind,
} from './enums';
import type { ExecutionHandles } from './fields';
import type { ValueWarning } from './query';
import type { TaskStanding } from './task-check';

/**
 * The projection DTOs — the shape the intent layer produces and the CLI/MCP/UI
 * render (output-contract reference). One vocabulary on every selection
 * front-end: **bare fields** (scalars, always cheap) + **set-valued columns** (sets /
 * sub-objects, opt-in because they cost extra queries).
 *
 * Identity is the rendered `KEY-seq` id; the surrogate int is never exposed. `rank` is
 * deliberately **not** a field — array order carries the
 * intent.
 */

/** A non-leaf node's rollup breakdown — counts of each Status word among its direct children. */
export type Distribution = Partial<Record<StatusWord, number>>;

/** A board's seed tally (MMR-787): `total` counts every seed, `open` the unsettled ones. */
export type SeedCounts = { total: number; open: number };

/** The projected `type` vocabulary — the three tree-node types plus the project itself (MMR-32). */
export type ViewType = NodeType | 'project';

/** A light reference to another node — its id, title, and optionally its Status word. */
export type NodeRef = {
  id: string;
  title?: string;
  status?: StatusWord;
};

/**
 * An unsettled **effective** prerequisite gating this node — a {@link NodeRef}
 * plus, when the edge is inherited from an ancestor rather than declared on the
 * node itself, the ancestor that carries it (`via`).
 */
export type AwaitingRef = NodeRef & { via?: string };

/**
 * One `deps.blocking` entry: a {@link NodeRef} for a dependent declared on this
 * node (no `via`), or, for an unsettled task, for an unsettled dependent of
 * which one of the task's ancestors is still an unsettled prerequisite, with
 * that ancestor as `via`.
 */
export type BlockingRef = NodeRef & { via?: string };

/**
 * `deps` — the node's declared prerequisites (`dependsOn`, direct edges only),
 * `awaitingOn`: the still-unsettled effective prerequisites (own *or
 * inherited*), and `blocking`: every declared dependent outside an archived
 * project, plus, for an unsettled task, each unsettled dependent of which one
 * of its ancestors is still an unsettled prerequisite. Each dependent is listed
 * once: a direct entry wins over an inherited one, and an inherited entry
 * names the nearest such ancestor as `via`.
 */
export type DepsFacet = {
  dependsOn: NodeRef[];
  awaitingOn: AwaitingRef[];
  blocking: BlockingRef[];
};

/** `annotations` — freeform in-flight notes. */
export type AnnotationView = {
  content: string;
  createdAt: string;
};

/** `tags` — tags on this node. */
export type TagView = {
  tag: string;
  createdAt: string;
};

/** The record kinds a cross-record search returns (MMR-447). */
export type SearchKind = NodeType | 'project' | 'seed' | 'artifact';

/**
 * How a search hit matched: its `id`, its `title`, its `description` (an
 * artifact's summary), or a `link` to the record an ID query found.
 */
export type SearchMatch = 'id' | 'title' | 'description' | 'link';

/**
 * What a linked record is to the record an ID query found: a node's `parent`,
 * `child`, prerequisite (`depends_on`), dependent (`blocks`), `artifact`, and
 * `upstream` seed; a seed's `spawned` tasks and the `downstream` tasks naming
 * it upstream; the tasks an artifact is `attached` to.
 */
export type SearchLink =
  | 'parent'
  | 'child'
  | 'depends_on'
  | 'blocks'
  | 'artifact'
  | 'upstream'
  | 'spawned'
  | 'downstream'
  | 'attached';

/**
 * One cross-record search result (MMR-447). `lifecycle` is the stored one — a
 * task's or a seed's — and `null` for the kinds that have none; `finished` is
 * terminal work (done, abandoned, resolved, rejected, or a container whose
 * tasks all are). Derived status words are not computed here.
 */
export type SearchHit = {
  kind: SearchKind;
  id: string;
  project: string;
  title: string;
  updatedAt: string;
  lifecycle: Lifecycle | SeedLifecycle | null;
  finished: boolean;
  match: SearchMatch;
  /** Present on `link` hits. */
  link?: SearchLink;
  /** Present on `description` hits — plain text around the first matched word. */
  snippet?: string;
};

/** A portfolio artifact-search result row (`listArtifacts`) — metadata, no body. */
export type ArtifactSummary = {
  id: string;
  title: string;
  /** Rendered ids (`KEY-seq`) of the nodes the artifact is attached to, sorted (MMR-454). */
  links: string[];
  /** The optional lede (MMR-319) — omitted when the artifact carries none. */
  summary?: string;
  project: string;
  /** The delivery a frozen run journal names; null when none. */
  delivery: string | null;
  tags: string[];
  createdAt: string;
};

/** `artifacts` — attached artifacts (metadata only; bodies fetched separately, byte-faithful). */
export type ArtifactView = {
  /** Rendered `KEY-aN` id (MMR-32) — the surrogate int never crosses the surface. */
  id: string;
  /** Required human handle (MMR-34). */
  title: string;
  /** The optional lede (MMR-319) — omitted when the artifact carries none. */
  summary?: string;
  tags: string[];
  createdAt: string;
};

/**
 * A standalone artifact record (`get KEY-aN`, MMR-32) — metadata plus the
 * nodes it links to. The frozen body stays out of the default projection
 * (the deliberately-heavy `content` column, MMR-34).
 */
export type ArtifactDetail = {
  id: string;
  title: string;
  /** The optional lede (MMR-319) — omitted when the artifact carries none. */
  summary?: string;
  project: string;
  /** The delivery a frozen run journal names; null when none. */
  delivery: string | null;
  links: string[];
  tags: string[];
  createdAt: string;
  /** The frozen body — the one deliberately heavy column, opt-in always (MMR-34). */
  content?: string;
};

/**
 * A resolved seed record (MMR-245) — the verb-facing projection of a
 * `KEY-sN` grooming-queue seed. Read through the shared resolving seam
 * (`listSeeds`/`getSeed`), so `requester` and `spawned` are already what a
 * validated read keeps: an unknown `requester` reads as `null` (self-filed) and
 * a `spawned` list is pruned to the work nodes that still resolve.
 * `readyToResolve` is derived live (never stored, house rule): a `promoted`
 * seed whose surviving spawned work is all settled.
 */
export type SeedView = {
  /** Rendered `KEY-sN` id (MMR-244). */
  id: string;
  /** The owning (target) project key. */
  project: string;
  title: string;
  kind: SeedKind;
  lifecycle: SeedLifecycle;
  /** Requester-side project key; `null` = self-filed (or an unknown project, nulled on read). */
  requester: string | null;
  /** Surviving spawned work-node stems (`KEY-seq`) — dangling refs pruned on read. */
  spawned: string[];
  /** Derived: a promoted seed whose (surviving) spawned work is all settled. */
  readyToResolve: boolean;
  createdAt: string;
  updatedAt: string;
  /** The `## Seed Description` prose — opt-in (content read); `null` when empty. */
  description?: string | null;
  /** The bounded, read-time preview of the description prose (MMR-263) — derived
   * on the LIVE queue read (never stored); absent on settled list rows and on the
   * detail read (which carries the full `description`). `null` when the seed has
   * no body. */
  lede?: string | null;
};

/** A seed detail read includes its lifecycle transitions in log order. */
export type SeedDetail = SeedView & {
  history: Pick<HistoryEntry, 'at' | 'caller' | 'from' | 'reason' | 'to'>[];
};

/** One append-only entry in a Scratchpad's numbered Journal. */
export type ScratchpadJournalEntry = {
  number: number;
  at: string;
  content: string;
};

/** One item in a Scratchpad's numbered, three-state Agenda. */
export type ScratchpadAgendaItem = {
  number: number;
  state: AgendaItemState;
  content: string;
  /** Required for `superseded`; null for open and done items. */
  reason: string | null;
};

/** The two owned body sections of an active Scratchpad document. */
export type ScratchpadBody = {
  journal: ScratchpadJournalEntry[];
  agenda: ScratchpadAgendaItem[];
};

/** A project-owned temporary episode document. */
export type Scratchpad = ScratchpadBody & {
  id: string;
  project: string;
  title: string;
  anchors: string[];
  /** The delivery this pad is the run journal of, or null. */
  delivery: string | null;
  createdAt: string;
  updatedAt: string;
  freezingAt: string | null;
  /** When the pad was discarded, or null while it is live. */
  discardedAt: string | null;
  /** Why it was discarded, when the caller said. */
  discardReason: string | null;
};

/**
 * One requester-side task whose `upstream` seed went terminal (MMR-246, triage
 * check c) — the record the triage pass appends an idempotent annotation for and
 * suggests unblocking. `annotated` / `alreadyRecorded` are mutually exclusive per
 * run: a first pass writes the annotation (`annotated`), a re-run recognizes its
 * own marker and skips (`alreadyRecorded`); under `--dry-run` neither is true for
 * a not-yet-recorded task (it would be annotated). `blocked` mirrors the task's
 * `hold` — triage never transitions, so unblock stays an operator suggestion.
 */
export type UpstreamResolution = {
  /** The requester-side task stem (`KEY-seq`). */
  task: string;
  /** The upstream seed id (`KEY-sN`) — may point at another board. */
  upstream: string;
  /** The seed's terminal lifecycle (`resolved` | `rejected`). */
  lifecycle: SeedLifecycle;
  /** The resolution reason, pulled from the seed's `## History` terminal record;
   * `null` when the seed carries no terminal reason (degrades gracefully). */
  reason: string | null;
  /** An annotation was written this run (false under `--dry-run` and when already recorded). */
  annotated: boolean;
  /** The task already carried this terminal's annotation before the run (idempotent skip). */
  alreadyRecorded: boolean;
  /** The task is currently `blocked` — triage suggests unblock (never transitions). */
  blocked: boolean;
};

/**
 * One check-(c) task the triage pass could NOT reconcile (MMR-246) — skipped so a
 * single bad task never aborts the board pass. The cause is a per-task fault
 * (e.g. a flaky cross-board seed read or a refused annotation write); the pass
 * records it here and continues.
 */
export type TriageFailure = {
  /** The requester-side task stem (`KEY-seq`) that was skipped. */
  task: string;
  /** Why it was skipped — human-facing. */
  message: string;
};

/**
 * The `mimir triage [KEY]` report (MMR-246) — one board's explicit-run
 * reconciliation pass over three checks: (a) `untriaged` new seeds, (b)
 * `readyToResolve` promoted seeds whose spawned work has all settled, and (c)
 * `upstreamResolutions` over the board's OWN tasks whose `upstream` seed went
 * terminal. Writes the check-(c) annotations by default; `dryRun` previews with
 * no writes. A report, never a gate — it always succeeds (exit 0).
 *
 * Idempotency is scoped to SERIAL re-runs: a re-run recognizes its own marker and
 * is a no-op. Concurrent runs can duplicate a check-(c) annotation (read-then-
 * append with no content CAS), so the pass is single-writer per board.
 */
export type TriageReport = {
  /** The board this pass reconciled. */
  board: string;
  /** True when previewed with `--dry-run` (no annotations written). */
  dryRun: boolean;
  /** Check (a): the board's new/untriaged seeds (the `untriaged` lane). */
  untriaged: SeedView[];
  /** How many of the board's seeds are parked (MMR-473) — set aside on purpose,
   * so counted as a reminder rather than listed for a decision. */
  parked: number;
  /** Check (b): the board's promoted seeds whose spawned work has all settled. */
  readyToResolve: SeedView[];
  /** Check (c): the board's tasks whose `upstream` seed went terminal. */
  upstreamResolutions: UpstreamResolution[];
  /** Check (c) tasks skipped (a per-task read or write fault) — the pass never aborts. */
  failures: TriageFailure[];
};

/** `history` — a transition-log entry (heavy; opt-in even on `get`). */
export type HistoryEntry = {
  kind: TransitionKind;
  from: string | null;
  to: string | null;
  at: string;
  reason: string | null;
  /** The client that made the change (a `Caller` as stored); null when none was named. */
  caller: string | null;
  /**
   * The resume handles in play at this transition —
   * present only on the boundary rows that move them: `start` echoes the CLAIM
   * STATE the task carries once claimed (which includes a handle pre-seeded at
   * `create`, not only what its own flags stamped), and a terminal/hold row
   * echoes what it cleared. So the append-only log preserves claim succession.
   * Absent everywhere else, never partially empty.
   */
  handles?: ExecutionHandles;
};

/**
 * `verdicts` — the derived-predicate verdicts that aren't Status words
 * (the `--is` vocabulary, MMR-33), as one read. `stale`/`orphaned` are
 * task-only and read `false` on containers; `blocking` applies to any node.
 */
export type Verdicts = {
  stale: boolean;
  blocking: boolean;
  orphaned: boolean;
};

/**
 * `home` — where a row lives (MMR-228): the owning project's KEY plus the
 * parent container's rendered id, title, and open-endedness, resolved
 * server-side so portfolio list surfaces can render `project › parent ∞`
 * without a per-parent fetch. Parent fields are null for a root-level node.
 */
export type HomeFacet = {
  projectKey: string;
  parentId: string | null;
  parentTitle: string | null;
  parentOpenEnded: boolean | null;
};

/** A cross-cutting transition-log read — `node` is the rendered id. */
export type TransitionView = {
  node: string;
  kind: TransitionKind;
  from: string | null;
  to: string | null;
  at: string;
  reason: string | null;
};

/** A transitions page: entries after the caller's cursor, plus the cursor to resume from. */
export type TransitionsResult = {
  items: TransitionView[];
  /** Opaque resume cursor — present when any items were returned. */
  nextCursor?: string;
};

/** When a task was put back to work, by which verb, and why (null when nobody said, or the words were blank). */
export type SentBack = { action: SentBackAction; at: string; reason: string | null };

/**
 * The projected view of a node. Bare fields are always populated (one row);
 * task-only / phase-only fields are present only for that type; facets are
 * present only when requested.
 */
export type NodeView = {
  // bare — all nodes (and the project view, MMR-32)
  id: string;
  type: ViewType;
  title: string;
  status: StatusWord;
  parent: string | null;
  /** The short list lede (MMR-162) — all-node, never type-gated, bulk-cheap. */
  summary?: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Project-only (MMR-494): the newest instant of anything that happened in the
   * project — its own row, nodes, transitions, annotations, seeds, artifacts.
   * Never earlier than `updatedAt`.
   */
  lastActivityAt?: string;

  // bare — task-only
  priority?: Priority | null;
  size?: Size | null;
  lifecycle?: Lifecycle;
  /** The stored grooming judgment — task-only. */
  grooming?: Grooming;
  /** How the task stands against its project's rules, apart from its grooming. */
  guidance?: TaskStanding;
  agreement_status?: AgreementStatus;
  /** Task detail with description only. Compare against this version on a text edit. */
  agreement_version?: string;
  hold?: Hold;
  holdReason?: string | null;
  /** Who can clear the block — set only while `hold` is `blocked`. */
  blockOwner?: BlockOwner | null;
  externalRef?: string | null;
  /**
   * Why a task in progress was put back to work: its latest lifecycle transition,
   * when that is a return or a reopen. `get` sets it whatever facets it names;
   * every other read, and every other record, carries no key.
   */
  sentBack?: SentBack;
  /** `next --within` only: the outside prerequisite ids the row ignored. */
  ignoredWaits?: string[];
  /** A task's checklist in number order; a task `get` carries it. */
  items?: ChecklistItem[];
  decisions?: { id: string; lifecycle: 'provisional' | 'confirmed' | 'overturned' }[];
  delivery?: string | null;
  /** The requester-side seed pointer (`KEY-sN`, MMR-244/245) — reference-only. */
  upstream?: string | null;
  /**
   * The in-flight resume handles — where the work
   * is happening and how to pick it back up. Task-only and free-form; they ride
   * like every other task scalar (null when unset), and the lifecycle verbs clear
   * them at terminal transitions and holds.
   */
  host?: string | null;
  harness?: string | null;
  session?: string | null;
  workerHarness?: string | null;
  workerSession?: string | null;
  branch?: string | null;
  completedAt?: string | null;

  // bare — phase-only
  target?: string | null;

  // bare — container-only (phase/initiative): purposefully open-ended, opts out
  // of done-rollup (MMR-204). Reflects the stored value (true/false/null).
  open_ended?: boolean | null;

  // bare — project-only: the archived operator axis. Present and
  // non-null only when the project is archived (surfaced via
  // `projects --status archived`).
  archivedAt?: string | null;

  // bare — project-only: the operator's pin (MMR-493), always present on a
  // project view (true or false), absent on every other node. The console lists
  // pinned projects first.
  pinned?: boolean;

  // bare — project-only: the brief switch (MMR-863), always present on a project
  // view (true or false), absent on every other node. It decides whether the host
  // writes daily briefs for the project.
  briefed?: boolean;

  // bare — project-only: the normalized Git remote (`host/path`, MMR-543), null
  // when none is set; always present on a project view, absent on every other node.
  remote?: string | null;

  // facets — opt-in
  /**
   * Full description prose — the `## Task Description` body section (MMR-162).
   * A facet, not a bare field: read per node on a detail `get` (in
   * {@link CHEAP_FACETS}), absent from bulk `list`/`next` rows. For a project
   * view it carries the project row's own description.
   */
  description?: string | null;
  /**
   * The owned direction narrative — the `## Next` body section. Project and container
   * (initiative/phase) docs only; a
   * task's prose homes are `description` and its annotations. Re-authored whole
   * on each write, never appended. Omitted entirely when the section is absent,
   * so an empty section and a missing one read alike.
   */
  next?: string;
  /**
   * Why an abandoned task was abandoned: the reason on its latest abandon
   * transition, null when none was given. Set on abandoned tasks only, by the
   * `abandonReason` facet. A finished-ordered bulk `list` reads it once for every
   * matched abandoned candidate before the window is cut; any other `list`
   * reads it for the window's abandoned rows.
   */
  abandonReason?: string | null;
  /**
   * When a finished task finished: `completed_at` for a done task, the abandon
   * transition's time for an abandoned one (its `updated_at` when the log is
   * silent). Set by a bulk `list` on the finished rows it orders or window-reads
   * history for; absent on every other read.
   */
  finishedAt?: string;
  deps?: DepsFacet;
  annotations?: AnnotationView[];
  artifacts?: ArtifactView[];
  history?: HistoryEntry[];
  /**
   * The last run of a done or abandoned task (MMR-945): the run handles the
   * transition that cleared them recorded, since `done`, `abandon`, `park`,
   * `block`, and a release to `todo` clear the live handles. The latest such row counts; a
   * row that set handles (`start`,
   * `queue`, an `update`) never does. `null` when no row cleared any. Set on done and abandoned tasks only, by the `lastRun`
   * facet; every other node carries no key.
   */
  lastRun?: ExecutionHandles | null;
  tags?: TagView[];
  children?: NodeRef[];
  distribution?: Distribution;
  /** Per-project leaf-task status tally (MMR-105) — the project card's vitals panel. */
  leafCounts?: Distribution;
  /** Per-project artifact tally (MMR-125) — the archived shelf's count line; the
   * list-facet address for a count the archived-404 detail route can't serve. */
  artifactCount?: number;
  /** Per-project seed tally (MMR-787) — every seed on the board, settled ones
   * included, and the open ones (every lifecycle but `resolved` and `rejected`).
   * The project page's Seeds tab draws from it, so the tab row never loads the
   * board's whole seed history. */
  seedCounts?: SeedCounts;
  verdicts?: Verdicts;
  /** Where the row lives (MMR-228) — project KEY + parent container ref. */
  home?: HomeFacet;
  /**
   * The one-line list preview — the stored
   * `summary` when non-empty, else the bounded plain-text lede derived from the
   * description at read time, else `null`. A list-only facet: present on `list`
   * rows only when requested, never stored.
   */
  lede?: string | null;
};

/**
 * A node in the nested whole-project tree (the Engine's `tree`) — the
 * same record shape everywhere, with `children` carrying full nested records
 * instead of light refs. Children arrive rank-ordered (rank carries as array order, never a
 * field), containers by seq.
 */
export type TreeView = {
  children: TreeView[];
} & Omit<NodeView, 'children'>;

/** A node's `status_of`: the rollup distribution and its single `interpret` label together. */
export type StatusView = {
  id: string;
  /** The node's type — used by renderers to distinguish containers from leaf tasks. */
  type: ViewType;
  status: StatusWord;
  distribution: Distribution;
};

/** An `overview` section carrying a capped task list plus its TRUE total (MMR-278):
 * the `count` is the full population even when `tasks` is capped (next/awaiting cap
 * at 5), so counts-before-contents holds regardless of the cap. */
export type OverviewSection = {
  /** The section's full population — may exceed `tasks.length` when capped. */
  count: number;
  /** The lean projection (as `list`/`next` emit), capped where the section caps. */
  tasks: NodeView[];
};

/** A compact active-Scratchpad row for agent orientation (MMR-331). */
export type OverviewScratchpad = {
  /** The full canonical UUID handle; Scratchpads never use abbreviated ids. */
  id: string;
  project: string;
  title: string;
  /** Public linked-work vocabulary; backed by the Scratchpad's anchors. */
  linkedWork: string[];
  /** The delivery this pad journals, or null. */
  delivery: string | null;
  updatedAt: string;
  openAgenda: number;
  /** A staged freeze remains discoverable and is attention-ordered first. */
  state: 'active' | 'freezing';
};

/** Active Scratchpads for one project, capped after attention ordering. */
export type OverviewScratchpads = {
  /** The true number of active documents before the overview cap. */
  count: number;
  scratchpads: OverviewScratchpad[];
};

/** An `overview` awaiting row (MMR-278): a lean task plus the upstream ids it awaits
 * — the still-unsettled effective prerequisites (the `deps` facet's awaiting-on ids). */
export type OverviewAwaitingTask = {
  task: NodeView;
  /** The upstream node ids (`KEY-seq`) this task awaits — own or inherited edges. */
  awaitingOn: string[];
};

/**
 * One needs-attention row (MMR-322): a lean task plus the `going cold` modifier.
 * The task's own Status word and hold reason already say why it is listed; the
 * row adds only what the word cannot — whether it is past the stale threshold.
 */
export type OverviewAttentionTask = {
  task: NodeView;
  /** The `going cold` modifier — this task is past the stale threshold. */
  stale: boolean;
};

/** One untriaged-seed row in the hygiene listing (MMR-322) — the grooming queue's
 * own lean projection: id, title, and the derived `## Seed Description` lede
 * (MMR-263), `null` when the seed carries no body. */
export type OverviewSeed = {
  id: string;
  title: string;
  lede: string | null;
};

/** The capped listings behind the hygiene counts (MMR-322) — the head of each
 * hygiene count, 5 rows apiece against the TRUE counts alongside them. */
export type OverviewHygieneListings = {
  blocked: OverviewAttentionTask[];
  stale: OverviewAttentionTask[];
  untriaged: OverviewSeed[];
};

/** The `overview` hygiene block (MMR-278, listings added MMR-322): the three counts,
 * each with its capped listing. Each nonzero count names a follow-up command in
 * the human render (`untriaged` → `mimir triage`, `blocked`/`stale` → the
 * matching `mimir list`). */
export type OverviewHygiene = {
  /** New (untriaged) seeds on the board. */
  untriaged: number;
  /** Parked seeds on the board (MMR-473) — a reminder count, never a listing. */
  parkedSeeds: number;
  /** Tasks whose status word is `blocked` (a manual hold). */
  blocked: number;
  /** Tasks that have gone quiet past the stale threshold. */
  stale: number;
  /** The capped heads of the three task/seed-shaped counts (MMR-322). */
  listings: OverviewHygieneListings;
};

/** The `session_summary` artifact joined onto a recent-sessions entry (MMR-322) —
 * its id, title, and the MMR-319 lede when it carries one. */
export type OverviewSessionArtifact = {
  id: string;
  title: string;
  /** The artifact's `summary` lede — omitted when it carries none. */
  summary?: string;
};

/**
 * One recent-sessions entry. The mechanical layer
 * is derived: transition-log rows grouped by the `session` resume handle they
 * echoed (MMR-320). A `session_summary`-tagged artifact joins on by linked-task
 * overlap and supplies the retrospective lede.
 *
 * **Only handle-echoing rows are visible**, which is narrower than "everything
 * the session did" (MMR-320 fixes which boundaries echo, and that policy stands):
 *
 * - `start` echoes the claim state, and the clearing verbs (`done`/`abandon`,
 *   `park`/`block`) echo what they cleared. These are the rows that group.
 * - `submit`, `return`, `reopen`, `unpark`, and `unblock` move no handle and echo
 *   none, so a session that only reviewed or resubmitted work leaves no
 *   mechanical trace. Its retrospective artifact, if it wrote one, still appears
 *   — as a summary-only entry.
 * - A clearing row echoes the handles the task still CARRIED, which are the
 *   claiming session's. A takeover that resumed work without re-stating
 *   `--session` therefore credits its `done` row to the session it took over
 *   from. Re-state the handle on takeover (`mimir update <id> --session …`) and
 *   the succession is exact.
 *
 * An entry with no `id` is a summary-only (knowledge-only) session: an artifact
 * whose links overlap no derived group. Its window is the artifact's
 * `created_at` and its `transitions` count is 0.
 */
export type OverviewSession = {
  /** The session id the grouped rows carried; `null` on a summary-only entry. */
  id: string | null;
  /** The activity window over the grouped rows (ISO-ms-Z). */
  from: string;
  to: string;
  /** How many handle-echoing transition rows carried this session id — NOT how
   * many boundaries the session crossed (see the type doc). `0` on a
   * summary-only entry. */
  transitions: number;
  /** The tasks the session touched, in first-touch order. */
  tasks: NodeRef[];
  /** The joined session summary, when one matched. */
  artifact?: OverviewSessionArtifact;
};

/**
 * The `overview` recent-sessions section (MMR-322) — entries newest-first,
 * capped at 5.
 *
 * **`shown` is deliberately not a true total**, and is named so it cannot be read
 * as one. Unlike `next`/`awaiting` — whose populations are a filter over the
 * working set already in hand — this section is composed from two bounded reads
 * and its full population is unknowable without unbounded ones:
 *
 * - the derived groups come from `## History` over a bounded window of recently
 *   touched tasks, so an older session can be missing entirely (and `updated_at`
 *   moves on any write, not just a transition, so the window shifts under
 *   ordinary edits);
 * - the summary-only entries come from a bounded page of `session_summary`
 *   artifacts, so they can push the figure ABOVE the number of derived groups.
 *
 * `shown` is therefore exactly what it says: how many entries the composition
 * found in its scan window, of which `entries` carries the first 5. `mimir
 * artifacts -t session_summary` is the unbounded, pageable view.
 */
export type OverviewSessions = {
  /** Entries found within the scan window — a floor on reality, never a total. */
  shown: number;
  entries: OverviewSession[];
};

/** One container's owned direction prose on the overview (MMR-322) — the `## Next`
 * body section (MMR-321) of an initiative or phase that parents live work. */
export type OverviewDirectionContainer = {
  id: string;
  title: string;
  next: string;
};

/**
 * The `overview` direction block (MMR-322) — the owned `## Next` prose rendered verbatim:
 * the project's own narrative, plus the narrative
 * of every container parenting LIVE work — a task that is in flight or ready. A
 * dormant container's prose stays one `mimir get` away rather than crowding the
 * boot surface. Spelled `direction` because the overview's `next` key is already
 * the ready-queue head; the node-level field keeps its `next` spelling.
 *
 * Prose is read for EVERY container in that population and only then capped, so
 * `count` is a true total and `containers` carries the first 5 of it. Both halves
 * of that ordering matter: capping containers before the prose read would hide
 * the only container carrying direction behind five that carry none, and drawing
 * candidates from the CAPPED ready head (rather than the whole ready set) would
 * hide a container's prose for no reason but its work's rank.
 */
export type OverviewDirection = {
  /** The project doc's prose; `null` when the section is absent. */
  project: string | null;
  /** How many containers with live work carry prose — the TRUE total, which may
   * exceed `containers.length`. */
  count: number;
  /** Containers with live work AND prose set — deduped, board order, capped at 5. */
  containers: OverviewDirectionContainer[];
};

/** One project's board packed into one Markdown page, and its UTF-8 size (`packedPage`). */
export type PackedPage = { project: string; markdown: string; bytes: number; shortened: boolean };

/**
 * The `mimir overview` composite (MMR-278, expanded MMR-322) — one project's
 * session-boot orientation surface, a `report`-kind read. The
 * attention-ordered sections: the project header (id, status word, rollup
 * distribution — what `status KEY` answers), `direction` (the owned `## Next`
 * prose of the project and of the containers holding live work), `inFlight`
 * tasks (`queued` + `in_progress` + `under_review` + `staged`, uncapped), `next` (the ready-queue
 * head, top 5), `awaiting` (dependency-gated tasks, top 5, each carrying the
 * upstream ids it awaits), `sessions` (recent session activity with its joined
 * summary ledes, top 5), and `hygiene` counts with their capped listings.
 * Derived from ONE working-set load plus the bounded body-section and artifact
 * reads the composed sections need; renders as styled sections on a TTY and one
 * JSON envelope when piped.
 */
export type OverviewReport = {
  provisionalDecisions: number;
  project: { id: string; status: StatusWord; distribution: Distribution };
  scratchpads: OverviewScratchpads;
  direction: OverviewDirection;
  inFlight: OverviewSection;
  next: OverviewSection;
  awaiting: { count: number; tasks: OverviewAwaitingTask[] };
  sessions: OverviewSessions;
  hygiene: OverviewHygiene;
};

/** What a work page is scoped to: a whole project or one container's subtree. */
export type WorkScope = {
  kind: 'project' | 'initiative' | 'phase';
  /** The project KEY, or the container's `KEY-seq`. */
  id: string;
  /** The project name, or the container title. */
  title: string;
};

/** A Scratchpad linked to a work-page task (its id and title, for the agent context). */
export type WorkScratchpad = { id: string; title: string };

/** A task on the work page's "now" list: queued, in progress, under review, or staged, with its reservation/start time, submit time, and last note. */
export type WorkNowTask = {
  /** Carries the agent context fields (harness, branch, host, session, externalRef). */
  task: NodeView;
  /** When the task entered queued, or last entered in-progress after it started. */
  startedAt: string;
  /** When an under-review or staged task last entered review; null for a queued or in-progress task. */
  submittedAt: string | null;
  latestNote: AnnotationView | null;
  /** Active Scratchpads anchored to the task. */
  scratchpads: WorkScratchpad[];
  /** This task is past the stale threshold (going cold lists it as well). */
  stale: boolean;
};

export type WorkNeedsYouReason = 'blocked' | 'needs_answers';

/** A task waiting on the operator, and why. */
export type WorkNeedsYouTask = {
  kind: 'task';
  task: NodeView;
  reason: WorkNeedsYouReason;
  /** The latest note's text for a needs-answers task (the open question); null otherwise. */
  question: string | null;
  /** This task is past the stale threshold (going cold lists it as well). */
  stale: boolean;
};

/** One ordered member of the needs-you set. */
export type WorkNeedsYouRow =
  | WorkNeedsYouTask
  | { kind: 'decision'; decision: NeedsYouDecision; workBuiltOnIt: boolean }
  | {
      kind: 'delivery';
      delivery: {
        id: string;
        title: string;
        lifecycle: DeliveryLifecycle;
        hold_reason: string | null;
        phase: string;
        project: string;
        updated_at: string;
        seq: number;
      };
    }
  | { kind: 'guidance_change'; change: AwaitingGuidanceChange };

/** A guidance change that awaits the operator's ruling. It belongs to its project, not to a phase. */
export type AwaitingGuidanceChange = {
  id: string;
  project: string;
  seq: number;
  title: string;
  revision: number;
  /** The ids of the rules it holds, in the order they joined. */
  rules: string[];
  /** When it came to await the ruling. */
  awaiting_since: string;
};

/**
 * A frontier row: a task that is ready or awaiting. In `runnable` and
 * `nextToUnlock` its prerequisites are at most one step from done; a `toGroom`
 * row may be any distance from startable.
 */
export type WorkFrontierTask = {
  task: NodeView;
  /** The unsettled prerequisite ids it awaits (own or inherited); empty when ready. */
  awaitingOn: string[];
  /** This task is past the stale threshold (going cold lists it as well). */
  stale: boolean;
};

/** The frontier tasks waiting on one prerequisite. */
export type WorkUnlockGroup = {
  prerequisite: NodeRef;
  tasks: WorkFrontierTask[];
};

/** A task blocked on someone outside the board (block owner `others`). */
export type WorkWaitingTask = {
  task: NodeView;
  /** Why it is blocked (the task's hold reason). */
  blockReason: string | null;
  /** This task is past the stale threshold (going cold lists it as well). */
  stale: boolean;
};

/**
 * The frontier: groomed work one step from startable, split by what the
 * operator can do with it, plus every ungroomed task to groom (at any distance)
 * and the tasks that wait on others. A groomed, ready task with no rank
 * has no row, as `next` omits it.
 */
export type WorkFrontier = {
  /** Groomed and ready, in `next` order. */
  runnable: WorkFrontierTask[];
  /** Groomed and awaiting, grouped by the prerequisite each waits on. */
  nextToUnlock: WorkUnlockGroup[];
  /**
   * Every ungroomed, un-held todo task in scope that is ready or awaiting, at
   * any distance from startable, in rank order. A needs-answers task is in
   * needs-you instead.
   */
  toGroom: WorkFrontierTask[];
  /** Blocked with an owner of `others`, started or not, oldest update first (blocking clears rank). */
  waitingOnOthers: WorkWaitingTask[];
};

/** A task that finished (done or abandoned) inside the shipped window. */
export type WorkShippedTask = {
  task: NodeView;
  finishedAt: string;
  /** The reason an abandoned task carries; null for a done task or an abandon without one. */
  abandonReason: string | null;
  /** Always false: a done or abandoned task is never stale, so going cold never repeats a shipped row. */
  stale: boolean;
};

/**
 * The console work page for a project or one container's subtree. Rows are
 * tasks. No section is capped.
 */
export type WorkReport = {
  scope: WorkScope;
  now: WorkNowTask[];
  needsYou: WorkNeedsYouRow[];
  frontier: WorkFrontier;
  /** Done or abandoned in the last 7 days, newest first. */
  shipped: WorkShippedTask[];
  /**
   * Every stale task in scope, oldest `updated_at` first, including tasks an
   * earlier section shows (the one exception to a task appearing once). Each
   * wire row carries `stale: true`.
   */
  goingCold: NodeView[];
};

/** A project as the review page names it. */
export type ReviewProjectRef = { key: string; name: string };

/** One project’s needs-you rows in the shared order of six ranks. */
export type ReviewNeedsYouGroup = {
  project: ReviewProjectRef;
  rows: WorkNeedsYouRow[];
};

/** One row of the review page's project list. */
export type ReviewProject = ReviewProjectRef & {
  /** Records that need the operator. */
  needsYou: number;
  /** Tasks whose status word is `queued`, `in_progress`, `under_review`, or `staged`: the `now` rows. */
  inFlight: number;
  /**
   * Open tasks: the `--status live` group, every task whose status word is not
   * `done` or `abandoned`. Parked work counts as live.
   */
  live: number;
  /** Tasks the work page lists under `frontier.runnable`: groomed, ready, and ranked, `next`'s selection. */
  runnable: number;
  /** What to triage: `untriaged + goingCold + findings`. */
  triage: number;
  /** Seeds whose lifecycle is `new`, the `untriaged` lane (a parked seed is not untriaged). */
  untriaged: number;
  /** Tasks past the stale threshold (the length of the project's work-page `goingCold` rows). */
  goingCold: number;
  /** `doctor` findings owned by the project. */
  findings: number;
  /**
   * Ungroomed, un-held todo tasks that are ready or awaiting, at any distance
   * from startable: the length of the project's work-page `frontier.toGroom`.
   */
  toGroom: number;
  /** Tasks blocked with an owner of `others`: the length of the project's work-page `frontier.waitingOnOthers`. */
  waitingOnOthers: number;
};

/** A work-page row on the review page, tagged with the key of the project it belongs to. */
export type ReviewWorkRow<T> = T & { project: string };

/**
 * The console's cross-project review page. `needsYou` is in urgency order; `projects` is the rail's order
 * (pinned first, then newest activity) and carries each project's counts;
 * `queue` drops the grouping and walks every member in focus-queue order.
 * `now` and `shipped` are the work page's rows across every active project,
 * built by the same rules and in the same order, each tagged with its project
 * key (MMR-504). What Home only counts (seeds to triage, ready to start, going
 * cold, doctor findings) arrives as counts on `projects`, not as rows (MMR-763).
 */
export type ReviewReport = {
  /** Only projects with at least one needs-you row. */
  needsYou: ReviewNeedsYouGroup[];
  /** What the Needs you deck shows that the rows do not carry. */
  needsYouFacts: {
    /** One per delivery the deck shows: each delivery a provisional decision in `needsYou` names, and each stopped delivery row. */
    deliveries: { id: string; title: string; phase: { id: string; title: string | null } }[];
    /** One per bundle: the delivery's provisional decisions, or a project's decisions without a delivery. */
    bundles: {
      set: { kind: 'delivery'; id: string } | { kind: 'project'; key: string };
      /** Distinct task ids the bundle's decisions link that are not abandoned, by the same test `workBuiltOnIt` uses; in first-seen order. */
      tasks: string[];
      /** The bundle's delivery is at its milestone; false for a project's bundle. */
      atMilestone: boolean;
    }[];
    /** One per task row in `needsYou`, in the queue's order: what the answer does, by the inbox's own rules. */
    tasks: {
      id: string;
      /**
       * The distinct unfinished tasks that wait on a task blocked on the operator, when it holds up other
       * work; a waiting phase or initiative stands for the unfinished tasks under it. Empty when it holds up
       * work with no task to name: by its delivery or its priority, or when all that waits is a phase or
       * initiative with no unfinished tasks. Null when it holds up nothing, and for a question.
       */
      heldUp: string[] | null;
      /** The unsettled prerequisites, own and inherited, a question's task still waits on; empty for a blocked task. */
      awaitingOn: string[];
    }[];
  };
  /** Every member’s kind and id in the shared needs-you order. */
  queue: { kind: WorkNeedsYouRow['kind']; id: string }[];
  /** Every active project: pinned first, then newest activity first, then key. */
  projects: ReviewProject[];
  /** In-flight tasks, the work page's `now` rows, latest move first (a review's submit, otherwise its start). */
  now: ReviewWorkRow<WorkNowTask>[];
  /**
   * Done or abandoned in the last 7 caller-local days, newest first. Empty when
   * the caller gave no time zone, since the window cannot be placed.
   */
  shipped: ReviewWorkRow<WorkShippedTask>[];
};

/**
 * The set-valued column names (flat, MMR-38), for `--col` parsing and the
 * cheap-vs-heavy default sets: the facets every node read accepts.
 */
export const FACET_NAMES = [
  'deps',
  'description',
  'next',
  'annotations',
  'artifacts',
  'history',
  'lastRun',
  'tags',
  'children',
  'distribution',
  'leafCounts',
  'artifactCount',
  'seedCounts',
  'verdicts',
  'home',
  'lede',
] as const;
export type FacetName = (typeof FACET_NAMES)[number];

/**
 * The facets only the bulk `list` read fills (MMR-849). Every other node read
 * (`get`, `next`, `tree`, `projects`, `projectsByRemote`) refuses them, in the
 * Engine's input schemas and at `--col`.
 */
export const LIST_ONLY_FACET_NAMES = ['abandonReason'] as const;
/** The facets `list` accepts: every node read's, then the list-only ones. */
export const LIST_FACET_NAMES = [...FACET_NAMES, ...LIST_ONLY_FACET_NAMES] as const;
export type ListFacetName = (typeof LIST_FACET_NAMES)[number];

/** Cheap facets included by default on a targeted `get`; `history` stays opt-in.
 * `description` (the body prose, MMR-162) is here — a detail `get` shows it, but
 * bulk `list`/`next` (which pass no facets) omit it, so they never pay the
 * per-node body read. `next` (the direction narrative, MMR-321) joins it: on a
 * NODE it costs nothing extra, riding the same batched section read
 * `description` already pays for; on a PROJECT — whose `description` rides the
 * project row, not a body section — it is one additional read. Bulk
 * `list`/`next`/`tree` pass their own facet lists, which exclude it. */
export const CHEAP_FACETS: readonly FacetName[] = [
  'deps',
  'description',
  'next',
  'tags',
  'children',
  'distribution',
  'annotations',
  'artifacts',
];

/**
 * The write-echo facet set: the CLI and MCP mutation echoes — node
 * and project alike — project the affected record through this set (HTTP's
 * echoes request their own broader detail sets, which carry these fields too).
 * `description` so a mutation that set it echoes the value back rather than
 * dropping the field it just wrote (MMR-162); `children` + `distribution` so a
 * container's echoed status line rolls up over its real children instead of
 * reading as an unloaded, childless node (MMR-242) — the same rollup sources
 * `get`'s `CHEAP_FACETS` draws on (both, because a transparent open-ended
 * child tallies in `children` but not `distribution`, MMR-204), kept lean
 * rather than pulling `get`'s full facet set into every write echo. `next`
 * (MMR-321) rides for the same reason `description` does — a write that
 * re-authored the section echoes it back instead of dropping it. Free on a node
 * (it shares `description`'s batched section read); one extra read on a
 * PROJECT echo, whose `description` rides the project row.
 */
export const WRITE_ECHO_FACETS: readonly FacetName[] = [
  'description',
  'next',
  'children',
  'distribution',
];

/** The lean bare-field set for broad selection (`next`/`list`); `parent` is the row's hierarchy anchor (MMR-87). */
export const LEAN_COLS = ['id', 'title', 'status', 'priority', 'size', 'parent'] as const;

/**
 * A count-led set result. The JSON format renders `items` under a unit key
 * (`tasks`), and `truncated` is derivable (`returned < total`) so it is not
 * carried. `warnings` carries value faults (MMR-33) — the CLI renders them on
 * stderr; MCP folds them into the payload.
 */
export type SetResult<T> = {
  total: number;
  returned: number;
  startsAt: number;
  items: T[];
  warnings?: ValueWarning[];
};
