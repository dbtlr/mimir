---
title: 'Mimir schema reference'
status: accepted
date: 2026-07-13
---

# Mimir schema reference

Mimir stores board data in SQLite or PostgreSQL. The backends share a
[logical schema](../packages/core/src/store-sql/schema.ts) and
[migration order](../packages/core/src/store-sql/migrations.ts).
Each supplies its own SQL statements and encodings.

## Shape at a glance

| Reference | Stored facts |
| --- | --- |
| [Projects and work](schema/work.md) | Projects, initiatives, phases, tasks, dependencies, and checklist items |
| [History and direction](schema/history.md) | Transitions, annotations, and direction text |
| [Supporting records](schema/records.md) | Artifacts and links, Seeds and their history, Scratchpads, tags, briefs, inbox entries, inbox kind settings, and access grants |
| [Deliveries and decisions](schema/deliveries.md) | Membership, answers, options, history, findings, follow-ups, and journals |
| [Guidance](schema/guidance.md) | Rules, their settled versions, changes, drafts, checks, links, and history |
| [Task and group agreements](schema/agreements.md) | Approved text, permission to begin and delegation to merge |
| [Task checks](schema/task-checks.md) | What a task was checked against, exceptions, how a task stands, and the verbs that need a check |
| [Workflow settings](schema/workflow.md) | A project's steps, merge proposals, and review models, as the revisions the console saved, and the progress of tasks and deliveries |
| [Closed vocabularies](#closed-vocabularies) | Allowed column values and derived statuses |
| [Schema version and migrations](schema/migrations.md) | Database versions, upgrade order, constraints, and diagnostics |
| [Transfer document](schema/transfer.md) | Portable JSON collections, defaults for older versions, and import checks |

## Store conventions

Mimir uses the same record IDs in storage, the CLI, and the console.

- **Record IDs**. The primary key of each entity table is the id every surface speaks. There is no surrogate integer id to translate at the boundary, and the primary key makes a duplicate id impossible.

  | Entity                            | Id form   | Table        |
  | --------------------------------- | --------- | ------------ |
  | project                           | `KEY`     | `project`    |
  | work node (initiative/phase/task) | `KEY-seq` | `node`       |
  | artifact                          | `KEY-aN`  | `artifact`   |
  | seed                              | `KEY-sN`  | `seed`       |
  | delivery                          | `KEY-dN`  | `delivery`   |
  | decision                          | `KEY-qN`  | `decision`   |
  | brief                             | `KEY-bN`  | `brief`      |
  | guidance rule                     | `KEY-gN`  | `guidance_rule` |
  | guidance change                   | `KEY-cN`  | `guidance_change` |
  | scratchpad                        | UUID v4   | `scratchpad` |

  `KEY` is two to four uppercase letters (`[A-Z]{2,4}`), immutable, and consumer-supplied. `seq`/`N` are per-project sequence integers, 1-based, with one sequence each for nodes, artifacts, seeds, deliveries, decisions, briefs, guidance rules, and guidance changes. A sequence component is never reused. Scratchpads are the deliberate exception to the sequenced identity grammar: their temporary identity is a cryptographically generated UUID v4.

- **Sequences are counters on `project`.** `last_seq`, `last_artifact_seq`, `last_seed_seq`, `last_delivery_seq`, `last_decision_seq`, `last_brief_seq`, `last_guidance_rule_seq`, and `last_guidance_change_seq` hold the highest sequence handed out per kind. Allocation increments the counter inside the writing transaction, so two writers never mint one identity twice. An import writes each counter to the highest imported sequence of its kind.

- **Abandon, don't delete.** To retire a task, use its lifecycle (`mimir abandon`). The row and its `KEY-seq` stay, so every reference stays stable.

- **Absent means unset.** Optional columns are nullable. A null column means "unset", and the reader supplies the documented default (a task's null `hold` reads as `none`). Presence is stored only where it is itself a fact (see [`## Next`](schema/history.md#direction)).

- **Closed vocabularies are database constraints.** Every closed vocabulary carries a `CHECK`, so a value outside the set cannot be written (see [Closed vocabularies](#closed-vocabularies)). See [constraints and exceptions](schema/migrations.md#constraints-and-diagnostics). `node.parent_id` is a deferred foreign key, checked at commit, so an import can insert a hierarchy in any order.

- **Timestamps are `text`, never a native timestamp type.** Every instant is a canonical ISO-8601 UTC string with millisecond precision and an explicit `Z` (`2026-08-05T09:30:00.000Z`). That form is an **invariant of the stored value**: the query paths, the annotation sort, and the transition cursor all compare stored stamps as raw strings, and lexical order tracks chronology only while every value shares one width, one precision, and one zone. A native timestamp round trip would reformat the value and make two exports of the same facts differ. `created_at` is set once; `updated_at` is re-stamped by the core on every write. UTC always: local time is a UI-edge rendering, never stored.

- **Encodings differ by dialect, values do not.** A boolean, a list of text, and a JSON document are stored differently on each backend, and only the dialect's codec reads or writes them:

  | Logical type    | PostgreSQL                         | SQLite                                       |
  | --------------- | ---------------------------------- | -------------------------------------------- |
  | boolean         | `boolean`                          | `integer`, `CHECK` to 0 or 1                 |
  | list of text    | `text[]`                           | `text`, a JSON array                         |
  | JSON document   | `jsonb`                            | `text`, JSON                                 |
  | append-only key | `bigserial`                        | `integer PRIMARY KEY AUTOINCREMENT`          |
  | project key     | `CHECK (key ~ '^[A-Z]{2,4}$')`     | `CHECK` of length 2 to 4 and `NOT GLOB '*[^A-Z]*'` |

  SQLite tables are `STRICT`, so a column holds only its declared type, as PostgreSQL enforces. `AUTOINCREMENT` never reuses an id, so a log's id order stays its append order.

- **Id order is append order for the six logs.** `annotation`, `transition_log`, `seed_history`, `delivery_history`, `decision_history`, and `guidance_history` carry a surrogate key (`id`), because their insertion order is the fact.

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
| `delivery.block_owner`                   | `you`, `others` (null unless stopped)                         |
| `delivery_history.block_owner`           | `you`, `others` (only on entry to or exit from a stop)        |
| `delivery.hold`                         | `none`, `stopped`, `paused`                                |
| `delivery_history.kind`                 | `lifecycle`, `hold`, `member`                              |
| `delivery_finding.kind`                 | `limitation`, `declined`                                   |
| `inbox_entry.kind`                      | `blocked_holding`, `blocked`, `delivery_stopped`, `decisions_milestone`, `decisions`, `guidance_change`, `needs_answers`, `brief` |
| `inbox_kind_setting.kind`               | the same eight kinds as `inbox_entry.kind`                 |
| `access_grant.access`                   | `read`, `write`, `manage`                                  |
| `guidance_rule.kind`                    | `principle`, `architecture`, `product`, `branding`         |
| `guidance_change.lifecycle`             | `open`, `approved`, `declined`, `withdrawn`                |
| `guidance_draft.action`                 | `add`, `reword`, `retire`                                  |
| `guidance_draft.state`                  | `held`, `removed`, `closed`                                |
| `guidance_finding.answer`               | `fixed`, `left_open` (null until answered)                 |
| `guidance_history.kind`                 | `lifecycle`, `member`, `draft`, `field`, `sent_back`       |
| `task_check.outcome`                    | `fits`, `exception`                                        |
| `task_check_rule.relation`              | `relies_on`, `departs_from`                                |
| `workflow_progress.step`                | the nine [workflow steps](schema/workflow.md#steps)        |
| `workflow_progress.role`                | `reviewer`, `judge` (null outside a review role)           |
| `workflow_progress.state`               | `waiting`, `started`, `interrupted`, `uncertain`, `completed` |
| `tag.entity_type`                       | `project`, `node`, `artifact` (seeds carry no tags; a guidance rule's are in `guidance_tag`) |
| `project.key`                           | two to four uppercase letters                              |

`node.open_ended` is a boolean, and the Agenda item state (`open`, `done`, `superseded`) lives inside the `agenda` JSON, so the application validates it rather than a `CHECK`.

The **status word** vocabulary (`ready`, `awaiting`, `queued`, `blocked`, `parked`, `in_progress`, `under_review`, `staged`, `done`, `abandoned`, and `new` for empty containers) is a **derived projection**, not a stored column.

## Derived values

Mimir calculates these values on read from the underlying records.

- **Predicates:** `ready`, `awaiting`, `blocked`, `blocking`, `stale`, `orphaned`.
  Edges declared on a container reach its tasks both ways: a task awaits its
  ancestors' prerequisites, and an unsettled task is blocking while one of its
  ancestors is still an unsettled prerequisite of an unsettled dependent.
- **Rollup:** a non-leaf node's status **distribution** (`{done:3, ready:1}`) and its `interpret()` status word — computed live over direct children, never cached.
- **Transition cursors:** `newly_ready`, `recently_completed` (a caller cursor over `transition_log`); `unconsolidated` (a tag query).
- **Flip-times / presentation:** `became_ready_at`, the seed lede.
