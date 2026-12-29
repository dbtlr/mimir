# Projects, tasks, and dependencies

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

## `project`

A project owns a work tree and allocates its IDs. It has no parent or
rank. Project status comes from the tree. Use tags such as `workspace:mobile`
to group projects.

| Column              | Type    | Null     | Allowed / default                                                                         |
| ------------------- | ------- | -------- | ----------------------------------------------------------------------------------------- |
| `key`               | text    | primary  | `[A-Z]{2,4}`, immutable                                                                   |
| `name`              | text    | required | display name                                                                              |
| `description`       | text    | optional | Markdown prose, within the [Markdown budget](#the-markdown-budget)                        |
| `archived_at`       | text    | optional | set = archived, null = active |
| `last_seq`          | integer | required | node sequence counter, default 0                                                          |
| `last_artifact_seq` | integer | required | artifact sequence counter, default 0                                                      |
| `last_seed_seq`     | integer | required | seed sequence counter, default 0                                                          |
| `last_delivery_seq` | integer | required | delivery sequence counter, default 0                                                      |
| `last_decision_seq` | integer | required | decision sequence counter, default 0                                                      |
| `last_brief_seq`    | integer | required | brief sequence counter, default 0                                                         |
| `last_guidance_rule_seq` | integer | required | guidance rule sequence counter, default 0 |
| `last_guidance_change_seq` | integer | required | guidance change sequence counter, default 0 |
| `guidance_number` | integer | required | how many guidance changes the project has approved, default 0 |
| `next_present`      | boolean | required | whether the `## Next` narrative is set, default false                                     |
| `next_text`         | text    | optional | the narrative prose                                                                       |
| `pinned`            | boolean | required | the operator's "keep at hand" mark, default false; the console lists pinned projects first |
| `briefed`           | boolean | required | the brief switch, default false: whether the host writes daily briefs for the project |
| `remote`            | text    | optional | the normalized Git remote (`host/path`, ssh and https forms equal); not unique |
| `created_at`        | text    | required | ISO-8601 UTC                                                                              |
| `updated_at`        | text    | required | ISO-8601 UTC, every write except a brief's id allocation, which writes only `last_brief_seq` |

**`last_activity_at` is derived, not stored.** A project read reports the newest of these stamps as `last_activity_at`: the project's own `updated_at`, its nodes' `updated_at`, its `transition_log` entries (node-owned and project-keyed), its nodes' annotations, its seeds' `updated_at`, its artifacts' `updated_at`, and its scratchpads' `updated_at`. A brief is not a source, and allocating a brief id writes only `last_brief_seq`, never the project's `updated_at`, so saving a brief or marking it read does not move the project's last activity. Seed history adds no source of its own, because each history row carries the same instant as the seed's `updated_at`. One aggregate query computes it for every project at once, or for a named few when a single project is read; it needs no column and no index beyond the existing `project_key` and foreign-key ones.

Project-keyed `archive`/`unarchive` transitions append to `transition_log` with `project_key` set. Projects carry no annotations.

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
| `description`  | text    | all, optional                 | the node's Markdown prose; no length cap. The write verbs reject blocks nested more than 32 deep or more than 1,000 link and footnote definitions ([Markdown budget](#the-markdown-budget)) |
| `summary`      | text    | all, optional                 | the short list lede; the write verbs reject over 256 chars                                          |
| `lifecycle`    | text    | **task**; set by the writer   | `todo` \| `queued` \| `in_progress` \| `under_review` \| `staged` \| `done` \| `abandoned`                     |
| `hold`         | text    | **task**, optional            | `none` \| `blocked` \| `parked`; null reads as `none`                                               |
| `hold_reason`  | text    | **task**, optional            | context for the current hold; every verb that releases a hold clears it, and an import refuses an open task that has a reason with no hold (the transition reason itself rides `transition_log`)                  |
| `grooming`     | text    | **task**; set by the writer | `not_groomed` on create, then `needs_answers` \| `groomed`; null on a container |
| `block_owner`  | text    | **task**, optional            | `you` \| `others`; who can clear a `blocked` hold, set by `block` and null whenever `hold` is not `blocked` |
| `priority`     | text    | **task**, optional            | `p0` \| `p1` \| `p2` \| `p3`; null = **untriaged**                                                  |
| `size`         | text    | **task**, optional            | `small` \| `medium` \| `large`; null = **unsized**                                                  |
| `rank`         | integer | **task**, optional            | relative order, core-owned & never surfaced; null outside the rankable set                          |
| `external_ref` | text    | **task**, optional            | outward GitHub issue/PR ref                                                                         |
| `upstream`     | text    | **task**, optional            | `KEY-sN` seed pointer, reference-only   |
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

### Task status and order

Tasks store `lifecycle` for progress and `hold` for interruptions.
Initiatives and phases derive their status from their children.

**A terminal task has no hold**. `done` and `abandon` write `hold` back to `none` and clear `hold_reason` and `block_owner` in the same write, so a finished task never reads as held and `reopen` yields an unheld `in_progress` task. The release appends its own hold row to `transition_log` just before the lifecycle row. Migration `0011_terminal_hold` repaired rows written before this rule, an import applies the rule to a document that carries such a row, and the read path reads a terminal row as unheld for rows written by a process that started before migration 0011 ran.

**`grooming` is a stored judgment beside the status axes, not part of them**. It records whether a task is understood well enough to run, set only by `mimir groom` (or `create --groomed`), never inferred from the description and never a gate on `start`. The gate is the [task check](task-checks.md#where-a-check-is-needed), which is recorded apart from it. It is not derived into the status word, a change writes no `transition_log` row (the verb's optional note is an ordinary annotation), and task table rows show it only for `todo` tasks; `get` and JSON carry it at any lifecycle.

**`block_owner` is meaningful only while `hold = blocked`.** `block` records it (`--on you|others`, defaulting to `others` when the task has an `upstream` and `you` otherwise), and `unblock`, `park`, `unpark`, `done`, and `abandon` write it back to null. The read path enforces the same rule for rows written by a process that started before migration 0003 ran (the schema gate is checked once per process): the owner reads as null unless the hold is `blocked`, and a blocked row with a null owner reads as the default. The `transition_log` row does not carry the owner, so history shows that a task was blocked, not who owned each past block.

**`rank`** is the relative order, an integer-with-gaps that is **never returned to consumers** — re-spreading preserves order while changing integers. It is set only for a task in the **rankable set** (`lifecycle ∈ {todo, queued, in_progress} ∧ hold = none`); the lifecycle/hold verbs set it on entry (append-to-bottom) and clear it on exit, and `reorder` moves it.

**`priority` / `size` are nullable signals, by design** — null means _untriaged / unsized_, a real surfaceable state. The core forces no default; a consumer may impose one. Both are coarse: they filter and advise `rank`, never order it.

### Session ownership

**Resume handles**: `harness` and `session` identify the main conversation or workflow. Optional `worker_harness` and `worker_session` identify a distinct agent entrusted with the whole task lifecycle, including its Mimir updates and helper agents. Helper sessions are not stored. Same-agent tasks leave worker fields unset. `host` and `branch` describe execution context.

Engine `start` optionally takes `startExpectation: { lifecycle, harness, session }`.
The transaction refuses a changed lifecycle or main identity before writing.
The Loom CLI supplies this snapshot when deciding whether main identity can be
filled from its shell; worker identity always comes from explicit inputs.

Queue requires a nonblank main session. Start preserves established main identity and accepts explicit worker identity; matching session IDs collapse to the single-session form unless both harnesses explicitly differ. Worker harness requires a worker session, and a worker session requires a main session. Supplying a worker session without a worker harness clears any previous worker harness; omitting both preserves the assignment. Clearing the worker session clears its harness too. A queued main session cannot be cleared. Explicit reassignment through update is logged; ordinary scalar edits are not. Session IDs are compared exactly. Import preserves stored IDs and does not infer that whitespace-different IDs denote the same session; provider labels are compared with normalized whitespace.

`done`, `abandon`, `unqueue`, `park`, and `block` clear all handles and echo what they cleared. Submit and return retain the assignment through review. Reopen, unpark, and unblock restore nothing; a new session re-establishes ownership on resume. CLI environment fallback establishes absent main identity at a direct start without worker flags. Worker identity is fully explicit. It never infers handoff or overwrites established main identity. MCP and updates do not infer shell identity. PR linkage rides `external_ref`.

### The Markdown budget

A description is Markdown, and the console renders it with a GFM parser whose
time grows with the square of nesting depth. Every write that sets a
description checks the limits before saving. This covers project and node
creation and edits, seed filing and edits, and promotion into a new task.
Promotion checks the supplied description or, when omitted, the description
inherited from the seed.
A guidance draft's `wording` is held to the same limits.

- **Nesting:** at most 32 levels of quotes, list items, and footnote
  definitions on any line, whether marked on the line or continued by
  indentation. The refusal names the first line past the limit.
- **Definitions:** at most 1,000 link-reference and footnote definitions in
  one description.

The check scans the text as it is stored, a description trimmed and a `wording` as
sent, without parsing it. It does not cap the length of ordinary text. Imports preserve existing descriptions. If a
stored description exceeds either limit, the console shows its source as
plain text and explains why. Seed ledes and search excerpts use the source
text too.

## `dependency`

A dependency links a node to a prerequisite in the same table. The primary
key is the pair (`node_id`, `depends_on_node_id`). Both columns reference
`node.id`. A `CHECK` rejects self-dependencies. The write path refuses
cycles and logs each change in `transition_log`.

It also refuses a loop of waits that runs through containers. A task waits on
its own dependencies and on those of every container above it, and a container
waits on the tasks under it. `depend`, `move`, and a task create each refuse a
write whose own wait leads back to where it starts, and name the loop. A done or
abandoned task holds nothing up, so a loop that needs one is not refused. A loop
already in the store still reads, and import accepts it.

An unmet prerequisite can make a task `awaiting` and its prerequisite
`blocking`. A `blocked` hold comes from an explicit block. A dependency
with a missing endpoint appears in `doctor` findings.

## Checklist items

A `checklist_item` is a numbered item on a task,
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
