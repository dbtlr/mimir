---
title: 'mimir Schema Reference'
status: accepted
date: 2026-07-13
---

# mimir Schema Reference

The concrete shape of the stored model: the tables, columns, and closed vocabularies of the shared SQL store, and the transfer document that carries them between stores. The model is decided across ADRs [0001](decisions/0001-task-status-two-axes-derived-rollup.md)–[0007](decisions/0007-rank-is-primary-order-priority-is-signal.md), extended by seeds ([0020](decisions/0020-seeds-grooming-queue-entity.md)/[0021](decisions/0021-seed-lede-derived-and-capture-grammar.md)), Scratchpads ([0027](decisions/0027-scratchpads-are-temporary-episode-state.md)), and the project archive ([0015](decisions/0015-project-archive-frozen-and-hidden.md)). The store is realized by [ADR 0030](decisions/0030-postgres-store-backend-shared-store-bridge.md) and [ADR 0032](decisions/0032-sqlite-local-tier-shared-sql-store.md). This is a **maintained reference**, not a frozen artifact: it is kept honest as the model moves. The ADRs hold the _why_; this note holds the _shape_.

> **The SQL store is the source of truth.** Mimir keeps work state in one SQL schema with two backends: **SQLite** (the default, one file) and **PostgreSQL** (hosted, shared). The query code is written once; each backend supplies its own DDL and column encodings. The tables and columns below are identical on both. Where this note and the code disagree, the code (`packages/core/src/store-sql/schema.ts` and the two `0001-init` migrations) wins; where an ADR and either disagree, the ADR wins.

## Store conventions

These hold for every table; the per-entity sections below don't repeat them.

- **The stem is the id** ([ADR 0006](decisions/0006-human-readable-node-ids.md)). The primary key of each entity table is the id every surface speaks. There is no surrogate integer id to translate at the boundary, and the primary key makes a duplicate id impossible.

  | Entity                            | Id form   | Table        |
  | --------------------------------- | --------- | ------------ |
  | project                           | `KEY`     | `project`    |
  | work node (initiative/phase/task) | `KEY-seq` | `node`       |
  | artifact                          | `KEY-aN`  | `artifact`   |
  | seed                              | `KEY-sN`  | `seed`       |
  | delivery                          | `KEY-dN`  | `delivery`   |
  | decision                          | `KEY-qN`  | `decision`   |
  | brief                             | `KEY-bN`  | `brief`      |
  | scratchpad                        | UUID v4   | `scratchpad` |

  `KEY` is two to four uppercase letters (`[A-Z]{2,4}`), immutable, and consumer-supplied. `seq`/`N` are per-project sequence integers, 1-based, with one sequence each for nodes, artifacts, seeds, deliveries, decisions, and briefs. A sequence component is never reused. Scratchpads are the deliberate exception to the sequenced identity grammar: their temporary identity is a cryptographically generated UUID v4.

- **Sequences are counters on `project`.** `last_seq`, `last_artifact_seq`, `last_seed_seq`, `last_delivery_seq`, `last_decision_seq`, and `last_brief_seq` hold the highest sequence handed out per kind. Allocation increments the counter inside the writing transaction, so two writers never mint one identity twice. An import writes each counter to the highest imported sequence of its kind.

- **Abandon, don't delete.** To retire a task, use its lifecycle (`mimir abandon`). The row and its `KEY-seq` stay, so every reference stays stable ([ADR 0006](decisions/0006-human-readable-node-ids.md)).

- **Absent means unset.** Optional columns are nullable. A null column means "unset", and the reader supplies the documented default (a task's null `hold` reads as `none`). Presence is stored only where it is itself a fact (see [`## Next`](#-next--the-direction-narrative)).

- **Closed vocabularies are database constraints.** Every closed vocabulary carries a `CHECK`, so a value outside the set cannot be written (see [Closed vocabularies](#closed-vocabularies)). Foreign keys cover every single-valued reference and primary keys cover every identity. `node.parent_id` is a deferred foreign key, checked at commit, so an import can insert a hierarchy in any order.

- **Timestamps are `text`, never a native timestamp type.** Every instant is a canonical ISO-8601 UTC string with millisecond precision and an explicit `Z` (`2026-08-05T09:30:00.000Z`). That form is an **invariant of the stored value** ([ADR 0029](decisions/0029-caller-zoned-date-semantics.md)): the query paths, the annotation sort, and the transition cursor all compare stored stamps as raw strings, and lexical order tracks chronology only while every value shares one width, one precision, and one zone. A native timestamp round trip would reformat the value and make two exports of the same facts differ. `created_at` is set once; `updated_at` is re-stamped by the core on every write. UTC always: local time is a UI-edge rendering, never stored.

- **Encodings differ by dialect, values do not.** A boolean, a list of text, and a JSON document are stored differently on each backend, and only the dialect's codec reads or writes them:

  | Logical type    | PostgreSQL                         | SQLite                                       |
  | --------------- | ---------------------------------- | -------------------------------------------- |
  | boolean         | `boolean`                          | `integer`, `CHECK` to 0 or 1                 |
  | list of text    | `text[]`                           | `text`, a JSON array                         |
  | JSON document   | `jsonb`                            | `text`, JSON                                 |
  | append-only key | `bigserial`                        | `integer PRIMARY KEY AUTOINCREMENT`          |
  | project key     | `CHECK (key ~ '^[A-Z]{2,4}$')`     | `CHECK` of length 2 to 4 and `NOT GLOB '*[^A-Z]*'` |

  SQLite tables are `STRICT`, so a column holds only its declared type, as PostgreSQL enforces. `AUTOINCREMENT` never reuses an id, so a log's id order stays its append order.

- **Id order is append order for the five logs.** `annotation`, `transition_log`, `seed_history`, `delivery_history`, and `decision_history` carry a surrogate key (`id`), because their insertion order is the fact.

---

## Shape at a glance

- **project** (`project`) — the scope root and allocation authority. Carries the immutable `key`. Doesn't complete, isn't ranked, has no parent. May carry a `## Next` direction narrative.
- **work node** (`node`) — the typed adjacency tree (`initiative | phase | task`), one table with type-gated columns. Only **tasks** carry status (`lifecycle`/`hold`) and `rank`.
- **dependency** (`dependency`) — a node's prerequisites, one row per edge. `blocked`/`ready`/`blocking` are _derived_ from these, never stored.
- **annotation** (`annotation`) — freeform in-flight notes on a node.
- **checklist item** (`checklist_item`) — a numbered item on a task, added, then checked or dropped ([ADR 0044](decisions/0044-checklist-items.md)). Not a node, and it stores no status on any node.
- **transition / history** (`transition_log`) — the append-only log ([ADR 0003](decisions/0003-append-only-transition-log.md)), keyed to a node or (for `archive`) a project.
- **artifact** (`artifact`, `artifact_link`) — frozen markdown blob, anchored to one project, linked to 0..N nodes ([ADR 0004](decisions/0004-artifact-model-project-anchored-flexibly-linked.md)).
- **seed** (`seed`, `seed_history`) — the grooming-queue record ([ADR 0020](decisions/0020-seeds-grooming-queue-entity.md)): project-anchored, its own `KEY-sN` id, **not** a node.
- **delivery** (`delivery`, `delivery_history`, `delivery_finding`) — one attempt to deliver a phase through one branch ([ADR 0042](decisions/0042-the-delivery-record.md)): project-anchored like a seed, its own `KEY-dN` id, **not** a node, and it stores no status on any node.
- **brief** (`brief`) — one daily brief about a project ([ADR 0048](decisions/0048-the-daily-brief.md)): project-anchored like a seed, its own `KEY-bN` id, **not** a node and not an artifact. Its pieces never change; its read mark is set once.
- **scratchpad** (`scratchpad`) — temporary, project-anchored episode state ([ADR 0027](decisions/0027-scratchpads-are-temporary-episode-state.md)), with an append-only numbered Journal and lifecycle-owned numbered Agenda. It freezes into a complete Artifact or is discarded; it is not a node or mutable Artifact.
- **tag** (`tag`) — an opaque string without a comma, applied to a project, node, or artifact ([ADR 0005](decisions/0005-grouping-axis-is-tags.md)); seeds carry no tags. The store keeps **no per-tag note or timestamp**.
- **schema_version** — which schema the database carries (see [Schema version and migrations](#schema-version-and-migrations)).

---

## `project`

The scope root. Categorically not a node: it doesn't complete (no status), isn't ordered (no rank), has no parent. Workspace grouping is a **tag** (`workspace:*`), not a foreign key ([ADR 0005](decisions/0005-grouping-axis-is-tags.md)) — there is no `workspace_id`. The core model and Store seam know **no repo checkout paths** ([ADR 0011](decisions/0011-repo-binding-is-repo-side.md)); the repo→project binding is the clone's git config `mimir.project` ([ADR 0036](decisions/0036-project-binding-through-git-config.md)). A project may store a normalized Git `remote` to find it by ([ADR 0036](decisions/0036-project-binding-through-git-config.md), superseding ADR 0011).

| Column              | Type    | Null     | Allowed / default                                                                         |
| ------------------- | ------- | -------- | ----------------------------------------------------------------------------------------- |
| `key`               | text    | primary  | `[A-Z]{2,4}`, immutable                                                                   |
| `name`              | text    | required | display name                                                                              |
| `description`       | text    | optional | free text                                                                                 |
| `archived_at`       | text    | optional | set = archived, null = active ([ADR 0015](decisions/0015-project-archive-frozen-and-hidden.md)) |
| `last_seq`          | integer | required | node sequence counter, default 0                                                          |
| `last_artifact_seq` | integer | required | artifact sequence counter, default 0                                                      |
| `last_seed_seq`     | integer | required | seed sequence counter, default 0                                                          |
| `last_delivery_seq` | integer | required | delivery sequence counter, default 0                                                      |
| `last_decision_seq` | integer | required | decision sequence counter, default 0                                                      |
| `last_brief_seq`    | integer | required | brief sequence counter, default 0                                                         |
| `next_present`      | boolean | required | whether the `## Next` narrative is set, default false                                     |
| `next_text`         | text    | optional | the narrative prose                                                                       |
| `pinned`            | boolean | required | the operator's "keep at hand" mark, default false; the console lists pinned projects first |
| `briefed`           | boolean | required | the brief switch ([ADR 0048](decisions/0048-the-daily-brief.md)), default false: whether the host writes daily briefs for the project |
| `remote`            | text    | optional | the normalized Git remote (`host/path`, ssh and https forms equal); not unique ([ADR 0036](decisions/0036-project-binding-through-git-config.md)) |
| `created_at`        | text    | required | ISO-8601 UTC                                                                              |
| `updated_at`        | text    | required | ISO-8601 UTC, every write except a brief's id allocation, which writes only `last_brief_seq` |

**`last_activity_at` is derived, not stored.** A project read reports the newest of these stamps as `last_activity_at`: the project's own `updated_at`, its nodes' `updated_at`, its `transition_log` entries (node-owned and project-keyed), its nodes' annotations, its seeds' `updated_at`, its artifacts' `updated_at`, and its scratchpads' `updated_at`. A brief is not a source, and allocating a brief id writes only `last_brief_seq`, never the project's `updated_at`, so saving a brief or marking it read does not move the project's last activity ([ADR 0048](decisions/0048-the-daily-brief.md)). Seed history adds no source of its own, because each history row carries the same instant as the seed's `updated_at`. One aggregate query computes it for every project at once, or for a named few when a single project is read; it needs no column and no index beyond the existing `project_key` and foreign-key ones.

Project-keyed `archive`/`unarchive` transitions ([ADR 0015](decisions/0015-project-archive-frozen-and-hidden.md)) append to `transition_log` with `project_key` set. Projects carry no annotations.

## `node` (initiative | phase | task)

One table absorbs the semi-regular hierarchy (a monorepo sub-project, a phaseless initiative, a spec-less task). Type-specific columns are **type-gated**: the writer sets them only for the owning type, and the reader reads them only for it, so a stray value on the wrong type never projects. `parent_id` null means top-level under the project (a root); it is never a bare project `KEY`. `(project_key, seq)` is unique.

| Column         | Type    | Applies to                    | Allowed / default                                                                                   |
| -------------- | ------- | ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `id`           | text    | all, primary                  | `KEY-seq`                                                                                           |
| `project_key`  | text    | all, required                 | foreign key to `project.key`                                                                        |
| `type`         | text    | all, required                 | `initiative` \| `phase` \| `task` (immutable)                                                       |
| `parent_id`    | text    | all, optional                 | foreign key to `node.id`, deferred; **null = top-level root**                                       |
| `seq`          | integer | all, required                 | the node's per-project sequence                                                                     |
| `title`        | text    | all, required                 | free text                                                                                           |
| `description`  | text    | all, optional                 | the node's prose; uncapped. Only the short `summary` lede has a length limit                         |
| `summary`      | text    | all, optional                 | the short list lede; the write verbs reject over 256 chars                                          |
| `lifecycle`    | text    | **task**; set by the writer   | `todo` \| `queued` \| `in_progress` \| `under_review` \| `staged` \| `done` \| `abandoned`                     |
| `hold`         | text    | **task**, optional            | `none` \| `blocked` \| `parked`; null reads as `none`                                               |
| `hold_reason`  | text    | **task**, optional            | context for the current hold; every verb that releases a hold clears it, and an import refuses an open task that has a reason with no hold (the transition reason itself rides `transition_log`)                  |
| `grooming`     | text    | **task**; set by the writer | `not_groomed` on create, then `needs_answers` \| `groomed`; null on a container ([ADR 0033](decisions/0033-task-grooming-state.md)) |
| `block_owner`  | text    | **task**, optional            | `you` \| `others`; who can clear a `blocked` hold, set by `block` and null whenever `hold` is not `blocked` ([ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md)) |
| `priority`     | text    | **task**, optional            | `p0` \| `p1` \| `p2` \| `p3`; null = **untriaged**                                                  |
| `size`         | text    | **task**, optional            | `small` \| `medium` \| `large`; null = **unsized**                                                  |
| `rank`         | integer | **task**, optional            | relative order, core-owned & never surfaced; null outside the rankable set                          |
| `external_ref` | text    | **task**, optional            | outward GitHub issue/PR ref                                                                         |
| `upstream`     | text    | **task**, optional            | `KEY-sN` seed pointer, reference-only ([ADR 0020](decisions/0020-seeds-grooming-queue-entity.md))   |
| `host`         | text    | **task**, optional            | resume handle — the machine the work is happening on                                                |
| `harness`      | text    | **task**, optional            | main conversation or workflow harness                                                        |
| `session`      | text    | **task**, optional            | main conversation or workflow session                                                       |
| `worker_harness` | text | **task**, optional | distinct whole-task worker harness |
| `worker_session` | text | **task**, optional | distinct whole-task worker session; requires a main session |
| `branch`       | text    | **task**, optional            | resume handle — the branch the work lives on                                                        |
| `completed_at` | text    | **task**, optional            | stamped only on `done`                                                                              |
| `target`       | text    | **phase**, optional           | the milestone/testable result the phase aims at                                                     |
| `open_ended`   | boolean | **container**, optional       | opts a phase/initiative out of done-rollup; null = not set                                          |
| `next_present` | boolean | all, default false             | whether the `## Next` narrative is set; only containers carry one                                   |
| `next_text`    | text    | **container**, optional       | the narrative prose                                                                                 |
| `created_at`   | text    | all, required                 | ISO-8601 UTC                                                                                        |
| `updated_at`   | text    | all, required                 | ISO-8601 UTC, every write                                                                           |

Indexes cover `parent_id` and `project_key`.

**Status is two stored axes, and only on tasks** ([ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md)): `lifecycle` (pure progress) and `hold` (the `none|blocked|parked` overlay). Phases and initiatives store **no** status — their truth is the live distribution over children, derived, never a column.

**A terminal task has no hold** ([ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md), MMR-616). `done` and `abandon` write `hold` back to `none` and clear `hold_reason` and `block_owner` in the same write, so a finished task never reads as held and `reopen` yields an unheld `in_progress` task. The release appends its own hold row to `transition_log` just before the lifecycle row. Migration `0011_terminal_hold` repaired rows written before this rule, an import applies the rule to a document that carries such a row, and the read path reads a terminal row as unheld for rows written by a process that started before migration 0011 ran.

**`grooming` is a stored judgment beside the status axes, not part of them** ([ADR 0033](decisions/0033-task-grooming-state.md)). It records whether a task is understood well enough to run, set only by `mimir groom` (or `create --groomed`), never inferred from the description and never a gate on `start`. It is not derived into the status word, a change writes no `transition_log` row (the verb's optional note is an ordinary annotation), and task table rows show it only for `todo` tasks; `get` and JSON carry it at any lifecycle.

**`block_owner` is meaningful only while `hold = blocked`.** `block` records it (`--on you|others`, defaulting to `others` when the task has an `upstream` and `you` otherwise), and `unblock`, `park`, `unpark`, `done`, and `abandon` write it back to null. The read path enforces the same rule for rows written by a process that started before migration 0003 ran (the schema gate is checked once per process): the owner reads as null unless the hold is `blocked`, and a blocked row with a null owner reads as the default. The `transition_log` row does not carry the owner, so history shows that a task was blocked, not who owned each past block.

**`rank`** is the relative order ([ADR 0007](decisions/0007-rank-is-primary-order-priority-is-signal.md)), an integer-with-gaps that is **never returned to consumers** — re-spreading preserves order while changing integers. It is set only for a task in the **rankable set** (`lifecycle ∈ {todo, queued, in_progress} ∧ hold = none`); the lifecycle/hold verbs set it on entry (append-to-bottom) and clear it on exit, and `reorder` moves it.

**`priority` / `size` are nullable signals, by design** — null means _untriaged / unsized_, a real surfaceable state. The core forces no default; a consumer may impose one. Both are coarse: they filter and advise `rank`, never order it.

**Resume handles** ([ADR 0026](decisions/0026-work-state-composition.md)): `harness` and `session` identify the main conversation or workflow. Optional `worker_harness` and `worker_session` identify a distinct agent entrusted with the whole task lifecycle, including its Mimir updates and helper agents. Helper sessions are not stored. Same-agent tasks leave worker fields unset. `host` and `branch` describe execution context.

Engine `start` optionally takes `startExpectation: { lifecycle, harness, session }`.
The transaction refuses a changed lifecycle or main identity before writing.
The Loom CLI supplies this snapshot when deciding whether main identity can be
filled from its shell; worker identity always comes from explicit inputs.

Queue requires a nonblank main session. Start preserves established main identity and accepts explicit worker identity; matching session IDs collapse to the single-session form unless both harnesses explicitly differ. Worker harness requires a worker session, and a worker session requires a main session. Supplying a worker session without a worker harness clears any previous worker harness; omitting both preserves the assignment. Clearing the worker session clears its harness too. A queued main session cannot be cleared. Explicit reassignment through update is logged; ordinary scalar edits are not. Session IDs are compared exactly. Import preserves stored IDs and does not infer that whitespace-different IDs denote the same session; provider labels are compared with normalized whitespace.

`done`, `abandon`, `unqueue`, `park`, and `block` clear all handles and echo what they cleared. Submit and return retain the assignment through review. Reopen, unpark, and unblock restore nothing; a new session re-establishes ownership on resume. CLI environment fallback establishes absent main identity at a direct start without worker flags. Worker identity is fully explicit. It never infers handoff or overwrites established main identity. MCP and updates do not infer shell identity. PR linkage rides `external_ref`.

## `dependency`

A node's prerequisites, one row per edge: `(node_id, depends_on_node_id)`, both foreign keys to `node.id`, primary key over the pair. `node → depends_on` means the node waits on that prereq. A `CHECK` refuses a self-edge. `blocked`, `awaiting`, `blocking`, and `ready` are all _derived_ from these edges (design §4), never stored. Tasks are the common case; initiative→initiative prerequisites use the same table. Each add/remove also writes a `dependency` row to `transition_log`.

Cycles are refused by the write path, not by a constraint. `mimir doctor` reports a dangling edge (a missing endpoint) if a constraint was dropped by hand.

## `transition_log` — the transition log

The append-only history ([ADR 0003](decisions/0003-append-only-transition-log.md)), written **in the same transaction** as the state change, by the same verb, so the state and the log can't drift.

| Column        | Type    | Null     | Allowed / default                                                                 |
| ------------- | ------- | -------- | --------------------------------------------------------------------------------- |
| `id`          | key     | primary  | auto-incrementing; id order is append order                                       |
| `node_id`     | text    | optional | foreign key to `node.id`; set for node-keyed rows                                 |
| `project_key` | text    | optional | foreign key to `project.key`; set for `archive` rows                              |
| `kind`        | text    | required | `lifecycle` \| `hold` \| `dependency` \| `move` \| `archive` \| `assignment`                      |
| `from_value`  | text    | optional | the edge's old side                                                               |
| `to_value`    | text    | optional | the edge's new side                                                               |
| `reason`      | text    | optional | the transition reason                                                             |
| `handles`     | JSON    | optional | the resume handles the transition moved, as an object                             |
| `at`          | text    | required | ISO-8601 UTC                                                                      |

A `CHECK` requires exactly one of `node_id` and `project_key`. `archive` is **project-keyed** ([ADR 0015](decisions/0015-project-archive-frozen-and-hidden.md)); the other kinds are node-keyed.

- **Assignment changes** carry previous and resulting main/worker identity snapshots as JSON in `from_value` and `to_value`. Their `handles` echo the resulting assignment. Other scalar updates remain unlogged.
- **The edge** is the sole change carrier. A two-sided change fills `from_value` and `to_value` (lifecycle/hold/move/archive). A one-sided edge change fills only `to_value` when an edge was added, or only `from_value` when one was removed (`dependency`). A change with neither side leaves both null.
- **`reason`** is the home of transition **reasons** — an abandon/park/block reason rides its row, beside the state change it explains, not in an annotation.
- **The resume-handle echo** ([ADR 0026](decisions/0026-work-state-composition.md) Decision 3): a transition that _moves_ the handles records them in `handles`. `queue` and `start` record **the resulting handle state at the transition** (main identity and optional whole-task worker identity; start preserves established main identity); the clearing transitions (`done`/`abandon`, `unqueue`, `park`/`block`) record what they cleared. Claim succession therefore survives in the append-only log. `handles` is null when no handle moved.

Indexes cover `(node_id, id)`, `(at, id)`, and `(project_key, id)`. Derived flip-times (`became_ready_at`, `recently_completed`) are computed from this feed against a caller-supplied cursor, **never stored**.

## `annotation`

Freeform in-flight notes on a node — the lightweight middle ground between a node's description and a heavy session-log artifact. Each row has an auto-incrementing `id` (append order), the owning `node_id` (foreign key), `content`, and `created_at`. There is no kind and no edge. Appended by `annotate`. Nodes only — projects carry no annotations. Transition reasons do **not** live here (they ride `transition_log.reason`). Indexed on `node_id`.

## `## Next` — the direction narrative

The one **owned prose surface above task granularity** ([ADR 0026](decisions/0026-work-state-composition.md) Decision 2). What to work on next is derived (ready ∩ rank) and is never stored; the non-derivable residue — the editorial statement of where a project or container is headed — lives in the `next_present` / `next_text` column pair on a **project**, **initiative**, or **phase** row. Tasks carry none: a task's prose homes are `description` and annotations.

`next_present` is a stored fact the prose cannot carry. An absent narrative and an empty one are different stored states (`next_present` false versus true with null text), and the transfer document preserves the distinction. Only a store import produces the empty state; writes never do. Every projection omits the field when it is unset.

**Replace-not-append.** `update <id> --direction "<text>"` (CLI and MCP; `next` on the Engine) re-authors the **whole** narrative — there is no append grain, which is precisely what kept hand-maintained work-state sections growing monotonically. `update <id> --clear-direction` (MCP `clear-direction`; `next: null` on the Engine) **clears** it, and blank or whitespace-only text is refused, because Mimir keeps no earlier version for a mistaken clear to recover ([ADR 0034](decisions/0034-engine-interface-and-trpc-wire.md) Refinement 2026-10-30). Descriptions follow the same rule through `--clear-desc`. The write rides the ordinary CAS-guarded update and co-stamps `updated_at`; re-authoring the identical text writes nothing at all, so the stale clock doesn't move on a no-op. A concurrent write that drifts the row refuses on that CAS — the writer re-reads and re-authors against the current board rather than replaying a stale draft. The narrative is set only through `update`: `create` refuses `--direction` (and the HTTP create body rejects a stray `next`) rather than accepting prose it would discard.

The prose is **uncapped**. Reads: `get KEY` / `get KEY-seq` carry it by default, and `--col next` names it explicitly. Bulk paths (`list`, `next`, `tree`) pass their own facet lists and exclude it. The CLI `overview` (and its MCP tool) prints only each narrative's opening: the first paragraph, cut at 600 characters, followed by a line naming `mimir get <id>` when anything was left out. The Engine's `overview` read still returns the narrative whole.

## `artifact` and `artifact_link`

A frozen markdown document — not diffed or edited in place, only ever added to. **Anchored to exactly one project** (required); **linked to 0..N nodes** through `artifact_link` (optional context) ([ADR 0004](decisions/0004-artifact-model-project-anchored-flexibly-linked.md)). No `type` classification enum and no `consolidated_at`: `spec`/`plan`/`session_log` and consolidation state are **tags** ([ADR 0002](decisions/0002-general-purpose-primitives-not-baked-in-semantics.md)/0004). Correct a bad artifact by attaching a new one.

| Column           | Type | Null     | Allowed / default                                                    |
| ---------------- | ---- | -------- | -------------------------------------------------------------------- |
| `id`             | text | primary  | `KEY-aN`                                                             |
| `project_key`    | text | required | foreign key to `project.key`                                         |
| `seq`            | int  | required | per-project artifact sequence; `(project_key, seq)` is unique        |
| `title`          | text | required | display title                                                        |
| `summary`        | text | optional | ≤256-char lede, newlines collapsed                                   |
| `content`        | text | required | the frozen markdown, stored without a trailing newline               |
| `source_scratch` | text | optional | canonical Scratchpad UUID; freeze provenance. No foreign key         |
| `delivery`       | text | optional | the `KEY-dN` a frozen run journal names; set at freeze, never after. No foreign key |
| `created_at`     | text | required | ISO-8601 UTC                                                         |
| `updated_at`     | text | required | ISO-8601 UTC; metadata mutations only                                |

`artifact_link` holds `(artifact_id, node_id)`, both foreign keys, primary key over the pair, with an index on `node_id` for a node's artifacts. A link names a node in the artifact's own project; the write path enforces the **project-consistency rule** before any write.

`summary` is the artifact's optional lede — the same field a node carries, with the same 256-character cap and the same core normalization (newlines collapse to spaces, a blank stores as null). With `title` it makes the artifact's two mutable fields; `content` stays frozen. `updated_at` tracks **metadata** mutations only (retitle, re-lede, tag/untag): it is the CAS drift guard those writes co-stamp, exactly like the node, project, and seed write paths. Like every entity, artifacts **carry no tag notes** (ADR 0005 Refinement).

## `seed` and `seed_history`

The grooming-queue record ([ADR 0020](decisions/0020-seeds-grooming-queue-entity.md)/[0021](decisions/0021-seed-lede-derived-and-capture-grammar.md)): project-anchored, its own `KEY-sN` id, **not** a node. A seed's lifecycle is triage progress, and both `kind` and `lifecycle` are **required closed columns**, not tags (the feature interprets them, so [ADR 0005](decisions/0005-grouping-axis-is-tags.md) does not apply).

| Column        | Type      | Null     | Allowed / default                                                         |
| ------------- | --------- | -------- | ------------------------------------------------------------------------- |
| `id`          | text      | primary  | `KEY-sN`                                                                  |
| `project_key` | text      | required | foreign key to `project.key`; the anchoring project                       |
| `seq`         | integer   | required | per-project seed sequence; `(project_key, seq)` is unique                 |
| `title`       | text      | required | display title                                                             |
| `kind`        | text      | required | `idea` \| `bug` \| `feature`                                              |
| `lifecycle`   | text      | required | `new` \| `parked` \| `promoted` \| `resolved` \| `rejected`; starts `new` |
| `requester`   | text      | optional | `KEY` of a requesting project. No foreign key                             |
| `description` | text      | optional | the prose body (the lede is derived from it, ADR 0021)               |
| `spawned`     | text list | required | `KEY-seq` work nodes germinated from this seed; default empty             |
| `created_at`  | text      | required | ISO-8601 UTC                                                              |
| `updated_at`  | text      | required | ISO-8601 UTC, every write                                                 |

`seed_history` holds a seed's lifecycle transitions: `id` (append order), `seed_id` (foreign key), `kind` (the transition vocabulary), `from_value`, `to_value`, `reason`, and `at`. Seed transitions are **not** in `transition_log`: that feed is keyed to nodes and projects (ADR 0015).

**Lifecycle machine:** `new → parked | promoted | resolved | rejected`, `parked → new | promoted | resolved | rejected`, and `promoted → resolved | rejected`. `parked` is a seed set aside on purpose: it is not untriaged, and `unpark` returns it to `new`. `resolved`/`rejected` are terminal (a terminal seed is frozen — `patch`/`transition` refuse it); the terminal states are set only by explicit triager verbs, never derived from spawned work. `promote`/germinate moves a `new` or `parked` seed to `promoted` and appends the spawned node to `spawned` in one transaction. A park's reason is optional, so a `seed_history` reason may be null.

The task-side `upstream` column (see the node table) is the requester-side pointer at a seed — reference-only in v1, resolved by the read seam.

`seed_history` is indexed on `(seed_id, id)`.

## `delivery`

One attempt to deliver a phase, or part of one, on one integration branch through one milestone pull request ([ADR 0042](decisions/0042-the-delivery-record.md)). Project-anchored like a seed, its own `KEY-dN` id, **not** a node: it stores no status on any node and never overrides a rollup.

| Column             | Type    | Null     | Allowed / default                                                                 |
| ------------------ | ------- | -------- | --------------------------------------------------------------------------------- |
| `id`               | text    | primary  | `KEY-dN`                                                                          |
| `project_key`      | text    | required | foreign key to `project.key`; the phase's project                                 |
| `seq`              | integer | required | per-project delivery sequence; `(project_key, seq)` is unique                     |
| `phase`            | text    | required | foreign key to `node.id`; the phase delivered, set at create and fixed for life  |
| `title`            | text    | required | display title, nonblank                                                           |
| `lifecycle`        | text    | required | `agreed` \| `running` \| `milestone` \| `landed` \| `abandoned`; starts `agreed`  |
| `hold`             | text    | required | `none` \| `stopped` \| `paused`; starts `none`, and `none` on a terminal delivery |
| `hold_reason`      | text    | optional | set exactly while the hold is not `none`                                          |
| `agreement`        | text    | optional | the agreed terms, replaced whole on each write; never blank                       |
| `external_ref`     | text    | optional | the milestone pull request                                                        |
| `branch`           | text    | optional | the integration branch                                                            |
| `host`             | text    | optional | the orchestrator's host, as a task's main handle                                  |
| `harness`          | text    | optional | the orchestrator's harness                                                        |
| `session`          | text    | optional | the orchestrator's session                                                        |
| `time_cap_minutes` | integer | optional | a positive whole number of minutes, at most 2147483647                            |
| `created_at`       | text    | required | ISO-8601 UTC                                                                      |
| `updated_at`       | text    | required | ISO-8601 UTC, every write                                                         |

`landed` and `abandoned` are terminal: a terminal delivery refuses every write. Elapsed time is derived on read from the first `delivery_history` row whose lifecycle enters `running`, and is never stored.

## `delivery_history`

A delivery's append-only log ([ADR 0003](decisions/0003-append-only-transition-log.md)), with its own closed kind set rather than the task log's: `id` (append order), `delivery_id` (foreign key), `kind` (`lifecycle` \| `hold` \| `member`), `from_value`, `to_value`, `reason`, `task`, and `at`. A `lifecycle` row moves between two lifecycle values and a `hold` row between two hold values; neither names a task. A `member` row is an event: its `from_value` is null, its `task` (foreign key to `node.id`) is set, and its `to_value` is `joined`, `left`, `released`, or `abandoned`. Creation writes no birth row, as for seeds. Delivery history is **not** in `transition_log`.

`delivery_history` is indexed on `(delivery_id, id)`.

## `brief`

One daily brief about one project ([ADR 0048](decisions/0048-the-daily-brief.md)). Project-anchored like a seed, its own `KEY-bN` id, **not** a node and not an artifact. Every brief is kept; a project's latest brief is its highest `seq`.

| Column         | Type    | Null     | Allowed / default                                                                                   |
| -------------- | ------- | -------- | --------------------------------------------------------------------------------------------------- |
| `id`           | text    | primary  | `KEY-bN`                                                                                            |
| `project_key`  | text    | required | foreign key to `project.key`                                                                        |
| `seq`          | integer | required | per-project brief sequence; `(project_key, seq)` is unique                                          |
| `model`        | text    | required | the writer's model name, nonblank, supplied by the host                                             |
| `page_read_at` | text    | required | ISO-8601 UTC; when the brief's packed page was read                                                 |
| `saved_at`     | text    | required | ISO-8601 UTC; when the brief was saved                                                              |
| `read_at`      | text    | optional | ISO-8601 UTC; the read mark, set once and never cleared; set at save for a brief with no pieces     |
| `pieces`       | text    | required | JSON array (`jsonb` on Postgres) of 0 to 4 pieces in the writer's order, written once with the row |

A piece is the contract's `briefPieceSchema`: `theme`, `title`, `brief`, `related_records`, `action_statement`, and `action_prompt`. `read_at` is the only column that changes after the row is written. Saving refuses an archived project first, then a project whose `briefed` switch is off, both inside the write, and then one validation refusal that lists every failure: a blank `model`, a `page_read_at` that is not a canonical instant or is after the save, and each check the brief fails.

## `scratchpad`

A Scratchpad is temporary, project-anchored state for one unsettled work episode ([ADR 0027](decisions/0027-scratchpads-are-temporary-episode-state.md)). Its id is a canonical lowercase UUID v4 generated by the runtime. The storage seam accepts exact UUIDs only; any human-facing prefix convenience belongs above it.

| Column        | Type      | Null     | Allowed / default                                        |
| ------------- | --------- | -------- | -------------------------------------------------------- |
| `id`          | text      | primary  | UUID v4                                                  |
| `project_key` | text      | required | foreign key to `project.key`, the one required home      |
| `title`       | text      | required | display title                                            |
| `anchors`     | text list | required | same-project linked-work ids; default empty. No foreign key |
| `delivery`    | text      | optional | the `KEY-dN` this pad is the run journal of; at most one live pad per delivery. No foreign key |
| `journal`     | JSON      | required | the Journal entries, an array                            |
| `agenda`      | JSON      | required | the Agenda items, an array                               |
| `freezing_at` | text      | optional | set while the idempotent freeze protocol runs            |
| `created_at`  | text      | required | canonical ISO-8601 UTC milliseconds                      |
| `updated_at`  | text      | required | canonical ISO-8601 UTC milliseconds                      |

`created_at <= updated_at` is the only relational timestamp invariant. Journal timestamps use the same canonical representation, but their numbering — not wall-clock order — is authoritative; they need not be monotonic or equal `updated_at`. A row with `freezing_at` set remains readable so the service can recover an interrupted freeze.

The service validates supplied anchors on create and metadata update, and before freeze stages a pad. Anchors must name existing work nodes in the same project. Because `anchors` is a list column with no foreign key, the database does not enforce this, and `mimir doctor` checks anchors. A staged pad with invalid anchors can clear or replace them only when no source Artifact exists. This guarded update clears `freezing_at` and advances `updated_at`. Other staged pads remain locked for freeze retry.

`journal` and `agenda` are JSON arrays. Their local number spaces are independent, start at 1, and remain contiguous and monotonic:

```json
{
  "journal": [{ "number": 1, "at": "2026-08-01T20:44:00.000Z", "content": "Freeform checkpoint prose." }],
  "agenda": [
    { "number": 1, "state": "open", "content": "Open question", "reason": null },
    { "number": 2, "state": "done", "content": "Settled question", "reason": null },
    { "number": 3, "state": "superseded", "content": "Superseded question", "reason": "replaced by agenda 7" }
  ]
}
```

Journal entries are append-only free Markdown. Agenda supports only add (`open`), complete (`done`), and supersede with a required reason (`superseded`). Reopening or deleting an item is not a transition; a revived concern gets a new number referencing the old item. The Agenda states are the closed vocabulary `open | done | superseded`.

## `tag`

The whole grouping axis and classification layer ([ADR 0005](decisions/0005-grouping-axis-is-tags.md)/[0002](decisions/0002-general-purpose-primitives-not-baked-in-semantics.md)) is one table of opaque strings on any project, node, or artifact — `workspace:*` on projects, `release:*` on tasks, `spec`/`consolidated` classification, all uniform. Seeds do **not** carry tags: their classification (`kind`) and triage state (`lifecycle`) are intrinsic closed columns. The core does set-membership filtering composed with structural scope (`project = X AND has(tag)`) and **never parses** the string. A tag never holds a comma, because the `in` filter splits its value on commas: every write refuses one, and import refuses a transfer document that holds one.

A row is `(entity_type, entity_id, tag)` with the whole triple as the primary key. `entity_type` is `project`, `node`, or `artifact`, and `entity_id` is a project key or an artifact or node id. `entity_id` has no foreign key, because it points into three tables.

The store keeps **only the string**: there is **no per-tag note and no per-tag timestamp**. **A tag application carries no note on any entity** ([ADR 0005](decisions/0005-grouping-axis-is-tags.md) Refinement): membership is the whole signal, and note-intent routes to annotations (one-off rationale) or a tagged artifact (shared grouping metadata). The read path synthesizes a tag's `created_at` from the owning entity's own `created_at`. Removing a tag is a plain, unlogged delete (`untag`).

---

## Closed vocabularies

Each closed vocabulary has a `CHECK` on its column; values outside its set cannot be written. Widening a vocabulary requires a migration. Most original checks read the enum arrays in `@mimir/contract`. Vocabularies widened later are frozen as literals in their historical migrations: `0001_init`'s seed and node lifecycle checks, and `0002_grooming`, `0003_block_owner`, `0004_seed_parked`, `0007_task_queued`, and `0008_main_worker`. A later enum change must not silently alter those upgrade steps.

| Column                                  | Values                                                     |
| --------------------------------------- | ---------------------------------------------------------- |
| `node.type`                             | `initiative`, `phase`, `task`                              |
| `node.lifecycle`                        | `todo`, `queued`, `in_progress`, `under_review`, `staged`, `done`, `abandoned` |
| `node.hold`                             | `none`, `blocked`, `parked`                                |
| `node.grooming`                         | `not_groomed`, `needs_answers`, `groomed`                  |
| `node.block_owner`                      | `you`, `others` (null unless the hold is `blocked`)        |
| `node.priority`                         | `p0`, `p1`, `p2`, `p3`                                     |
| `node.size`                             | `small`, `medium`, `large`                                 |
| `transition_log.kind` | `lifecycle`, `hold`, `dependency`, `move`, `archive`, `assignment` |
| `seed_history.kind` | `lifecycle`, `hold`, `dependency`, `move`, `archive` |
| `seed.kind`                             | `idea`, `bug`, `feature`                                   |
| `seed.lifecycle`                        | `new`, `parked`, `promoted`, `resolved`, `rejected`        |
| `delivery.lifecycle`                    | `agreed`, `running`, `milestone`, `landed`, `abandoned`    |
| `delivery.hold`                         | `none`, `stopped`, `paused`                                |
| `delivery_history.kind`                 | `lifecycle`, `hold`, `member`                              |
| `delivery_finding.kind`                 | `limitation`, `declined`                                   |
| `tag.entity_type`                       | `project`, `node`, `artifact` (seeds carry no tags)        |
| `project.key`                           | two to four uppercase letters                              |

`node.open_ended` is a boolean, and the Agenda item state (`open`, `done`, `superseded`) lives inside the `agenda` JSON, so the application validates it rather than a `CHECK`.

The **status word** vocabulary (`ready`, `awaiting`, `queued`, `blocked`, `parked`, `in_progress`, `under_review`, `staged`, `done`, `abandoned`, and `new` for empty containers — [ADR 0008](decisions/0008-state-word-projection-and-interpret-cascade.md)) is a **derived projection**, not a stored column.

## Derived — never stored

Query-layer outputs, intentionally **absent** from every table ([ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md)/[0002](decisions/0002-general-purpose-primitives-not-baked-in-semantics.md), design §4–5). Storing any of these reintroduces the sync surface Mimir exists to remove:

- **Predicates:** `ready`, `awaiting`, `blocked`, `blocking`, `stale`, `orphaned`.
- **Rollup:** a non-leaf node's status **distribution** (`{done:3, ready:1}`) and its `interpret()` status word — computed live over direct children, never cached.
- **Transition cursors:** `newly_ready`, `recently_completed` (a caller cursor over `transition_log`); `unconsolidated` (a tag query).
- **Flip-times / presentation:** `became_ready_at`, the seed lede.

## Schema version and migrations

`schema_version` holds `(version, applied_at)`, one row per applied migration. The store's version is the highest `version` present. A fresh database has no `schema_version` table.

Migrations are a static, ordered list carried in the binary (`core/store-sql/migrations.ts`), forward-only: append, never edit, because a migration that has run on any store is a historical fact. Each migration's DDL is written as literal statements once per dialect, so a migration cannot be added for one backend alone. The first migration is `0001_init`, which creates every table above. `0002_grooming` adds the task-only `node.grooming` column with its `CHECK` and sets every existing task to `not_groomed`. `0003_block_owner` adds the nullable `node.block_owner` column with its `CHECK` and backfills each blocked task (`others` when it has an `upstream`, else `you`); parked and unheld tasks stay null. `0004_seed_parked` widens the `seed.lifecycle` `CHECK` to admit `parked`; Postgres replaces the constraint, and SQLite, which cannot alter a `CHECK`, rebuilds `seed` and `seed_history` with every row and history id kept. `0005_project_pinned` adds the `project.pinned` boolean, not null and false for every existing project (SQLite stores it as an integer checked to 0 or 1). `0006_project_remote` adds the nullable `project.remote` text column. `0007_task_queued` widens the task lifecycle to include queued reservations. `0008_main_worker` adds nullable worker identity and node assignment-history support, preserving every old row and log counter. `0009_device_tokens` adds the host's device-token and pairing-code tables, which hold transport credentials and never enter the transfer document ([ADR 0038](decisions/0038-device-pairing-and-the-version-window.md)). `0010_pairing_requests` replaces the pairing codes with client-requested, host-approved pairing requests. `0011_terminal_hold` releases the hold on every done or abandoned task, setting `hold` to `none` and clearing `hold_reason` and `block_owner`; it leaves `updated_at` alone, because no one edited the task. `0012_host_secrets` adds the host's `host_secrets` table, one row per secret `name` (the primary key) with its sealed `ciphertext`, `created_at`, and `updated_at`. The value is sealed with AES-256-GCM under a key kept outside the store, and like device tokens the table never enters the transfer document: export skips it, and import leaves the target host's rows intact ([ADR 0040](decisions/0040-outbound-integrations-and-host-secrets.md)). `0013_runs` adds the host's `runs` table, one row per agent run ([ADR 0041](decisions/0041-agent-runtime-on-the-host.md)): its record (`project`, `task`), `kind`, `trigger`, `state`, owning `runner`, `heartbeat_at`, `model`, token reservation and usage (non-negative counts, `bigint` on Postgres), `usage_settled` (true only when the usage is the settled total from the run's result, which replaces the reservation; otherwise it is streamed usage and an interrupted or failed run counts the larger of reservation and usage), `cost_estimate_usd`, `started_at`, `ended_at`, and `outcome`. A partial unique index on `state = 'running'` admits one running row, and the table never enters the transfer document. `0014_task_staged` widens the task lifecycle to include `staged`. `0015_delivery` adds `project.last_delivery_seq` (default 0) and the `delivery` and `delivery_history` tables. This paragraph does not list steps `0016` to `0024`. `0025_brief_foundation` holds the daily brief's store changes. It adds the `project.briefed` boolean, the brief switch, not null and false for every existing project (SQLite stores it as an integer checked to 0 or 1). It also widens `runs`: `kind` admits `brief` beside `groom`, `task` is nullable so a brief run names only its `project` (which stays required), and the table requires a task only for a `groom` run. Admission refuses a `groom` run with no task and a `brief` run with one. Postgres alters the table in place; SQLite, which cannot drop `NOT NULL` or alter a `CHECK`, rebuilds `runs` with every row kept and recreates the one-running index. `0026_brief_store` adds `project.last_brief_seq` (default 0) and the `brief` table. `0027_brief_schedule` adds the host's `brief_schedule_pass` table, one row per day the morning's brief pass ran: the operator's local date `day` (the primary key, `YYYY-MM-DD`), the `runner` that claimed it, and `claimed_at` from the database clock. The pass inserts its day's row before it starts a run, so the insert is its claim; like `runs`, the table never enters the transfer document. `0028_split_comma_tags` creates no schema object: it splits each existing comma tag on its commas, trims each part (space, tab, CR, LF), drops empty parts and parts the entity already holds, deletes the comma tag, and leaves `updated_at` alone. `0029_canonical_upstream` creates no schema object: it rewrites each `node.upstream` that an earlier release stored as a seed id with a leading zero in its sequence (`XYZ-s01`) to its canonical form (`XYZ-s1`), keeps the key, leaves every other value and `updated_at` alone, and import reads such an upstream in a transfer document the same way. Each migration runs in its own transaction, so a failed step leaves the old schema intact.

- **Newer schema than the binary.** Every normal command refuses it, on both backends. A newer schema is never downgraded; update the binary.
- **SQLite migrates on open.** The store is one file, `store.sqlite`, in the installation's data directory. Opening creates it when absent, runs it in WAL mode with foreign keys enforced, and applies every pending migration. A file that holds tables but no schema version is refused as not a Mimir store, and the file is left as found.
- **The host migrates its own store at startup,** on SQLite or PostgreSQL. A failed migration prevents serving, and a schema newer than the host supports refuses startup. The upgrade runs under a lock so two host processes (an overlapping restart) serialize, and it re-reads the version inside the lock so the loser applies nothing. The CLI never opens Postgres, and `mimir store upgrade` no longer exists. See [Upgrade the host](guides/host.md#upgrade-the-host-and-its-paired-clis).

The host's `/health` reports `schema` as the schema version it expects. A schema that differs from the build never reaches a doctor run: a local SQLite store migrates when the CLI opens it, and `mimir-host` refuses a store whose schema differs from its build before it runs. A paired CLI's `mimir doctor` never reads the host's database: it checks the host configuration, credentials, `/health`, the version window, and the device token, and points record health to `mimir-host doctor`. The host migrates its store when it starts, so a schema behind the host's build resolves with a host restart.

## Transfer document

`mimir store export <file>` writes the whole store as one JSON document, and `mimir store import <file>` reads it. It is the **portable form** of the store: backend-neutral, so it moves facts between SQLite and PostgreSQL, and it is the backup for either ([ADR 0030](decisions/0030-postgres-store-backend-shared-store-bridge.md) Decision 4, [ADR 0032](decisions/0032-sqlite-local-tier-shared-sql-store.md) Decisions 5 and 6). A store from a Norn vault enters the same way: export it with mimir v0.20, then import the document (see [Moving from a Norn vault](guides/store-transfer.md#moving-from-a-norn-vault)).

The document carries every **stored fact** and nothing derived. Its top level holds `schema_version` (the document's own version, separate from the database schema version: `17` since briefs; import also reads `1` through `16`, defaulting absent briefs to none with a zero brief counter, each project to the brief off, each task to `not_groomed`, each blocked task's owner by its `upstream`, each project to unpinned, each project's remote to none, absent worker identity to none, and absent deliveries to none with a zero delivery counter, absent decisions to none with a zero decision counter, absent checklist items to none, absent delivery findings to none, absent delivery follow-ups to none, and no `delivery` on any scratchpad or artifact, and refuses any other), `exported_at` (the only field a re-export may differ in, except that a done or abandoned task carrying a hold imports unheld, at any document version, and a decision whose `option_details` key is missing re-exports it as null), and these collections:

| Collection     | Holds                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------- |
| `projects`     | every project, archived included, with its `pinned` and `briefed` flags and its six sequence `counters` and its `remote` (a document written before `pinned` existed imports every project unpinned, before `remote` without one, and before `briefed` with the brief off) |
| `nodes`        | every node (a document written before `grooming` existed imports its tasks as `not_groomed`; one written before `block_owner` existed gives each blocked task the owner its `upstream` implies; a done or abandoned task imports with no hold, reason, or owner; an open task with no hold and a reason is refused, MMR-621, including one an earlier release's import stored) |
| `edges`        | the dependency edges                                                                      |
| `tags`         | project and node tag applications (an artifact's tags ride its own record)                |
| `annotations`  | node annotations                                                                          |
| `checklist_items` | task checklist items, each with its `task`, in project-key, task-sequence, then number order; import writes them after the nodes |
| `artifacts`    | artifacts with frozen `content`, `source_scratch`, tags, and links                        |
| `seeds`        | seeds with `description` and their own `history`                                          |
| `deliveries`   | deliveries with their own ordered `history`; import writes them after the nodes they name |
| `delivery_findings` | delivery limitations and declined findings, each with its `delivery`, in project-key, delivery-sequence, then number order; import writes them after the deliveries |
| `delivery_follow_ups` | delivery follow-up links, each with its `delivery`, in project-key, delivery-sequence, then row order; import writes them after the deliveries and seeds, in that order |
| `briefs`       | briefs with their pieces and read marks, in project-key then brief-sequence order. Import checks each brief's fields and types, the seven themes, at most four pieces, both action fields set or both null, a read mark on a brief with no pieces, a blank model, canonical UTC instants for `page_read_at`, `saved_at`, and a set `read_at`, a `page_read_at` that is not after `saved_at`, and that its id agrees with its project and sequence, is not repeated, and names a project that exists; it does not rerun the length, ids-in-prose, or citation checks |
| `scratchpads`  | scratchpads, whole, including the `delivery` of a run journal                             |
| `bodySections` | the owned prose of projects and nodes: `description` and the `next` narrative with its presence |
| `transitions`  | the `transition_log` rows, with their resume handles                                      |

Identity is preserved: every `KEY`, `KEY-seq`, `KEY-aN`, `KEY-sN`, `KEY-dN`, `KEY-qN`, and `KEY-bN`, every timestamp, and the counters. Set-valued fields (tags, links) are written in one canonical order, and transitions in one canonical order, so two stores holding the same facts export byte-identical documents (apart from `exported_at`).

Export **never refuses**: the keys make orphans, colliders, and dangling edges unrepresentable, so the document carries every stored fact and a backup is never quietly narrower than the store. A record that breaks a cross-field rule the columns do not encode exports as stored, and import refuses it with a message that names it, so a damaged backup can be repaired and imported. Export writes the document as it reads the store. Artifacts are read a page at a time, up to 100 artifacts and 8 MiB of content per page and always at least one, so artifact bodies add little to its memory; the other collections are still read whole, so its memory grows with the number of tasks and their prose (follow-up MMR-s206). An export to a file writes a temporary `<target>.<id>.partial` file beside the target and moves it into place only when the document is whole, so an export that fails or is interrupted before the document is whole, or is killed, never leaves a file at the backup's name; only a kill can leave the `.partial` file. On a volume without hard links the finished file is copied into place, never over an existing one, and a kill during that copy can leave a truncated file. Import validates the whole document before it touches the target. The preview and the apply run the same transaction, and the preview rolls it back. See the [store transfer guide](guides/store-transfer.md#back-up) for the operator workflow.

## Constraints and diagnostics

The database enforces integrity itself: a foreign key for every single-valued reference, a primary key for every identity, and a `CHECK` over each closed vocabulary. `tag.entity_id`, `scratchpad.anchors`, `seed.spawned`, `seed.requester`, `artifact.source_scratch`, `artifact.delivery`, and `scratchpad.delivery` carry no foreign key. A record that fails a constraint cannot be written. `mimir doctor` therefore reports a short list on either backend: a schema version mismatch, a dangling parent or dependency reference, a sequence counter behind its rows, an orphan artifact link or scratchpad anchor, and a stored timestamp other than the canonical UTC instant. Doctor only reports; there is no repair pass. The findings a rollout cannot produce — a dangling reference, a counter behind its rows, an orphan link — point at a hand edit of the database. A malformed timestamp can also arrive through import, which copies every timestamp but a scratchpad's and a delivery's as it stands: a v0.20 export can carry a legacy empty `updated_at`, which sorts before every real instant.

## Status

The schema is **settled and maintained**: the tables, the value sets, and the timestamp format above are the shape the store's read and write paths are built from. It moves with the model — a schema-affecting change adds a migration and updates this reference in step.

## Delivery membership

Store migration 0016 adds nullable `node.delivery`, a foreign key to
`delivery.id` carried only by tasks. The referenced delivery belongs to the
task's project. A reference is valid in two states: on a member, a live task
that is not `queued`, naming a non-terminal delivery whose phase is the task's
parent; and on a `done` task naming a `landed` delivery, wherever the task has
moved since. Import refuses and `doctor` reports (`invalid-delivery`) every
other reference. Transfer schema 10
carries this field; older documents import it as null. Import writes nodes,
then deliveries, then task references.

Membership events append `delivery_history` rows in the task transaction:
`kind=member`, `from_value=null`, `to_value=joined|left|abandoned`, and
`task` naming the task. They add no `transition_log` rows.

## Decision records

A `decision` is a project-anchored answer with identity `KEY-qN`, allocated by
`project.last_decision_seq`. It stores question, JSON string-array options,
recommended and taken option numbers, class, nullable why and delivery,
lifecycle (`provisional`, `confirmed`, `overturned`), nullable overturn_option
and outcome_note, and creation/update instants. Migration 0022 adds nullable
JSON `option_details`: null when no option has context, otherwise a list as long
as `options`, with nonblank text or null at each position and at least one
detail. Reads expand a stored null to an aligned list of nulls. Transfer schema
15 carries the stored form; a missing key, or JSON null, imports as null at every version.
Import refuses and doctor reports malformed or all-null stored lists.

`decision_task` owns unique decision/task pairs. `decision_history` records
lifecycle, link, and delivery changes in insertion order. Only link rows name a
task; birth writes no lifecycle row. Terminal decisions refuse all writes.
Overturn annotations and the lifecycle change commit in one transaction.
Transfer schema 11 carries decisions with their tasks and history and the fifth
project counter; older documents default to empty decisions and a zero counter.

## Checklist items

A `checklist_item` is a numbered item on a task ([ADR 0044](decisions/0044-checklist-items.md)),
added open and then checked or dropped for good. Migration 0018 creates it,
keyed by `(node_id, number)`; `node_id` is a foreign key to `node.id` and
carries only tasks. `number` starts at 1 per task and is never reused, so the
next number is one more than the task's highest; no counter is stored.

| Column       | Type    | Null     | Allowed / default                                                       |
| ------------ | ------- | -------- | ----------------------------------------------------------------------- |
| `node_id`    | text    | primary  | the task                                                                |
| `number`     | integer | primary  | positive, per task                                                      |
| `content`    | text    | required | not blank                                                               |
| `state`      | text    | required | `open` \| `checked` \| `dropped`                                         |
| `reason`     | text    | optional | required for `dropped`, null otherwise                                  |
| `created_at` | text    | required | the instant `add` recorded                                              |
| `settled_at` | text    | optional | null while `open`; set by `check` or `drop`, never before `created_at`  |

The row is its own log, so no `transition_log` row is written. Each verb stamps
the task's `updated_at` first, in the same transaction. Import refuses and
`doctor` reports (`invalid-checklist-item`) an item that names a missing node or
a node that is not a task, a number below 1 or used twice on one task, blank
content, a dropped item without a reason or another state with one, an open item
with a `settled_at` or a settled item without one, and a `settled_at` before its
`created_at`. Transfer schema 12 carries the items; older documents import with
none.

## Delivery findings and run journals

A `delivery_finding` is one entry of a delivery's two append-only lists, a known
limitation or a declined finding ([ADR 0042](decisions/0042-the-delivery-record.md),
MMR-691 refinement). Migration 0019 creates it, keyed by `(delivery_id, number)`;
`delivery_id` is a foreign key to `delivery.id`. `number` starts at 1 per
delivery across both kinds and is never reused, so the next number is one more
than the delivery's highest; no counter is stored.

| Column        | Type    | Null     | Allowed / default                                        |
| ------------- | ------- | -------- | -------------------------------------------------------- |
| `delivery_id` | text    | primary  | the delivery                                             |
| `number`      | integer | primary  | positive, per delivery                                   |
| `kind`        | text    | required | `limitation` \| `declined`                                |
| `text`        | text    | required | the limitation, or the finding; not blank                |
| `reason`      | text    | optional | required for `declined`, null for `limitation`           |
| `created_at`  | text    | required | the instant the verb recorded                            |

The row is its own log, so no `delivery_history` row is written. `limitation` and
`decline` stamp the delivery's `updated_at` first, in the same transaction, and
accept a delivery in any lifecycle. Migration 0019 also adds the nullable
`scratchpad.delivery` and `artifact.delivery` columns that anchor a delivery's
run journal ([ADR 0027](decisions/0027-scratchpads-are-temporary-episode-state.md),
MMR-691 refinement). Import refuses and `doctor` reports
(`invalid-delivery-finding`) an entry whose delivery is missing, a number below 1
or used twice on one delivery, blank text, a kind outside the set, a `declined`
entry without a reason or a `limitation` with one, and a `created_at` that is not
a canonical UTC instant. They also refuse and report (`invalid-run-journal`) a
pad or artifact whose `delivery` is missing or in another project, and two live
pads on one delivery.

Migration 0020 adds the indexes the since read of a delivery
([ADR 0042](decisions/0042-the-delivery-record.md), MMR-692) searches by, so no
read scans a table whole: `artifact(delivery)`, `decision(delivery)`,
`decision_history(kind, from_value)`, and `decision_history(kind, to_value)`. It
changes no column and no row, and the transfer document is unchanged.

### Delivery follow-ups (migration 0021)

`delivery_follow_up` owns a row id, `delivery_id` FK, exactly one of `task`
(node FK) and `seed` (seed FK), `linked_at`, and nullable `unlinked_at`.
Partial unique indexes allow at most one standing link per delivery and record.
Unlink keeps the row; an unlink is never recorded earlier than `linked_at` (a clock reading earlier records `linked_at`). Tasks must belong
to the delivery's project; seeds may belong to any project.

Export schema version 14 adds `delivery_follow_ups`, ordered by project key,
delivery sequence, and row id. Import assigns fresh row ids in that order;
older exports carry no links. Import and doctor reject missing references,
invalid task type or project, both or neither targets, duplicate standing
links, noncanonical UTC instants, and an unlink earlier than its link.
