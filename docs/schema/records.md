# Artifacts, Seeds, Scratchpads, tags, briefs, and access grants

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

## `artifact` and `artifact_link`

A frozen markdown document — not diffed or edited in place, only ever added to. **Anchored to exactly one project** (required); **linked to 0..N nodes** through `artifact_link` (optional context). No `type` classification enum and no `consolidated_at`: `spec`/`plan`/`session_log` and consolidation state are **tags**. Correct a bad artifact by attaching a new one.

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

`summary` is the artifact's optional lede — the same field a node carries, with the same 256-character cap and the same core normalization (newlines collapse to spaces, a blank stores as null). With `title` it makes the artifact's two mutable fields; `content` stays frozen. `updated_at` tracks **metadata** mutations only (retitle, re-lede, tag/untag): it is the CAS drift guard those writes co-stamp, exactly like the node, project, and seed write paths. Like every entity, artifacts **carry no tag notes**.

## `seed` and `seed_history`

A seed belongs to a project and has its own `KEY-sN` id outside the work tree.
Both `kind` and `lifecycle` are required and accept a fixed set of values.
The kind classifies the request. The lifecycle determines which triage
transitions are available.

| Column        | Type      | Null     | Allowed / default                                                         |
| ------------- | --------- | -------- | ------------------------------------------------------------------------- |
| `id`          | text      | primary  | `KEY-sN`                                                                  |
| `project_key` | text      | required | foreign key to `project.key`; the anchoring project                       |
| `seq`         | integer   | required | per-project seed sequence; `(project_key, seq)` is unique                 |
| `title`       | text      | required | display title                                                             |
| `kind`        | text      | required | `idea` \| `bug` \| `feature`                                              |
| `lifecycle`   | text      | required | `new` \| `parked` \| `promoted` \| `resolved` \| `rejected`; starts `new` |
| `requester`   | text      | optional | `KEY` of a requesting project. No foreign key                             |
| `description` | text      | optional | the Markdown prose body (the lede is derived from it), within the [Markdown budget](work.md#the-markdown-budget) |
| `spawned`     | text list | required | `KEY-seq` work nodes germinated from this seed; default empty             |
| `created_at`  | text      | required | ISO-8601 UTC                                                              |
| `updated_at`  | text      | required | ISO-8601 UTC, every write                                                 |

`seed_history` holds a seed's lifecycle transitions: `id` (append order), `seed_id` (foreign key), `kind` (the transition vocabulary), `from_value`, `to_value`, `reason`, `at`, and [`caller`](history.md#callers). Seed transitions are **not** in `transition_log`: that feed is keyed to nodes and projects.

**Lifecycle machine:** `new → parked | promoted | resolved | rejected`, `parked → new | promoted | resolved | rejected`, and `promoted → resolved | rejected`. `parked` is a seed set aside on purpose: it is not untriaged, and `unpark` returns it to `new`. `resolved`/`rejected` are terminal (a terminal seed is frozen — `patch`/`transition` refuse it); the terminal states are set only by explicit triager verbs, never derived from spawned work. `promote`/germinate moves a `new` or `parked` seed to `promoted` and appends the spawned node to `spawned` in one transaction. A park's reason is optional, so a `seed_history` reason may be null.

The task-side `upstream` column (see the node table) is the requester-side pointer at a seed — reference-only in v1, resolved by the read seam.

`seed_history` is indexed on `(seed_id, id)`.

## `scratchpad`

A Scratchpad is temporary, project-anchored state for one unsettled work episode. Its id is a canonical lowercase UUID v4 generated by the runtime. The storage seam accepts exact UUIDs only; any human-facing prefix convenience belongs above it.

| Column        | Type      | Null     | Allowed / default                                        |
| ------------- | --------- | -------- | -------------------------------------------------------- |
| `id`          | text      | primary  | UUID v4                                                  |
| `project_key` | text      | required | foreign key to `project.key`, the one required home      |
| `title`       | text      | required | display title                                            |
| `anchors`     | text list | required | same-project linked-work ids; default empty. No foreign key |
| `delivery`    | text      | optional | the `KEY-dN` this pad is the run journal of; at most one live pad per delivery, and a discarded pad is not live. No foreign key |
| `journal`     | JSON      | required | the Journal entries, an array                            |
| `agenda`      | JSON      | required | the Agenda items, an array                               |
| `freezing_at` | text      | optional | set while a freeze is staged, cleared on the guarded transitions below |
| `discarded_at` | text     | optional | set by discard; canonical ISO-8601 UTC milliseconds      |
| `discard_reason` | text   | optional | why it was discarded, trimmed; null when none or blank was given |
| `created_at`  | text      | required | canonical ISO-8601 UTC milliseconds                      |
| `updated_at`  | text      | required | canonical ISO-8601 UTC milliseconds                      |

`created_at <= updated_at` is the only relational timestamp invariant. Journal timestamps use the same canonical representation, but their numbering — not wall-clock order — is authoritative; they need not be monotonic or equal `updated_at`. A row with `freezing_at` set remains readable so the service can recover an interrupted freeze.

The write that locks an active pad checks for a source Artifact in the same transaction. If one exists, freeze returns a `conflict` without changing the pad or its token. The refusal names a conflicting Artifact only in the pad’s own project. In the write that would allocate an Artifact, freeze checks the source again and requires the current staged version before creating one. Overlapping retries of that version share the first committed Artifact. If Artifact creation fails with `validation` or `not_found`, a guarded write clears `freezing_at` and advances `updated_at` only while the same version is still staged and no Artifact exists.

Recovery can finish deleting a staged pad only when its project, delivery and frozen Journal and Agenda agree with the Artifact, including the earlier Markdown format. On a confirmed mismatch, the write checks the staged version and the identity of the single source Artifact together, clears `freezing_at` and advances `updated_at`. Freeze then returns a `conflict` and preserves both records. Once the pad is gone, retry returns the existing Artifact. Multiple Artifacts for one source remain an error.

A row with `discarded_at` set is terminal. It keeps its Journal, Agenda, anchors, and delivery, is read only by its id, and refuses every later write. A freezing pad cannot be discarded, so a row never carries both `freezing_at` and `discarded_at`. Nothing erases a discarded pad.

The service validates supplied anchors on create and metadata update, and before freeze stages a pad. Anchors must name existing work nodes in the same project. Because `anchors` is a list column with no foreign key, the database does not enforce this, and `mimir-host doctor` checks anchors. A staged pad with invalid anchors can clear or replace them only when no source Artifact exists. This guarded update clears `freezing_at` and advances `updated_at`. An uncertain failure leaves a staged pad locked for retry.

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

The whole grouping axis and classification layer is one table of opaque strings on any project, node, or artifact — `workspace:*` on projects, `release:*` on tasks, `spec`/`consolidated` classification, all uniform. Seeds do **not** carry tags: their classification (`kind`) and triage state (`lifecycle`) are intrinsic closed columns. The core does set-membership filtering composed with structural scope (`project = X AND has(tag)`) and **never parses** the string. A tag never holds a comma, because the `in` filter splits its value on commas: every write refuses one, and import refuses a transfer document that holds one. A tag is stored without outer whitespace, because the `in` filter trims each value it splits: every write and import trims each tag, keeps its inner spaces, refuses a tag that is empty or only whitespace, and stores two spellings on one record that trim to the same text as one tag. A padded tag an earlier release stored stays as it was, and `untag` removes it by its exact spelling.

A row is `(entity_type, entity_id, tag)` with the whole triple as the primary key. `entity_type` is `project`, `node`, or `artifact`, and `entity_id` is a project key or an artifact or node id. `entity_id` has no foreign key, because it points into three tables.

The store keeps **only the string**: there is **no per-tag note and no per-tag timestamp**. **A tag application carries no note on any entity**: membership is the whole signal, and note-intent routes to annotations (one-off rationale) or a tagged artifact (shared grouping metadata). The read path synthesizes a tag's `created_at` from the owning entity's own `created_at`. Removing a tag is a plain, unlogged delete (`untag`).

## `brief`

One daily brief about one project. Project-anchored like a seed, its own `KEY-bN` id, **not** a node and not an artifact. Every brief is kept; a project's latest brief is its highest `seq`.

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

A piece is the contract's `briefPieceSchema`: `theme`, `title`, `brief`, `related_records`, `action_statement`, and `action_prompt`. `read_at` is the only column that changes after the row is written. Saving refuses an archived project first, then a project whose `briefed` switch is off, both inside the write, and then one validation refusal that lists every failure: a `model` that is blank or holds [text a write refuses](../output/writes.md#text-a-write-refuses), a `page_read_at` that is not a canonical instant or is after the save, and each check the brief fails.

## `access_grant`

A remote client's credential: the projects it reaches and at which level. The
row stays after the grant is revoked. Creating a grant and a fresh import both
refuse a name that would make history, a guidance check, or an answer to a finding credit two grants; a resume import is not
checked. It is host-only data and never enters the transfer document.

| Column         | Type      | Null     | Allowed / default                                                  |
| -------------- | --------- | -------- | ------------------------------------------------------------------ |
| `name`         | text      | primary  | 1 to 128 printable characters, NFC, single-spaced                  |
| `projects`     | text list | optional | one or more project keys, with no foreign key; null, for every project, exactly when `access` is `manage` |
| `access`       | text      | required | `read`, `write`, or `manage`                                       |
| `token_hash`   | text      | required | SHA-256 of the token, unique; the token itself is not stored       |
| `created_at`   | text      | required | ISO-8601 UTC                                                       |
| `expires_at`   | text      | optional | ISO-8601 UTC; the grant is refused from this instant               |
| `last_used_at` | text      | optional | ISO-8601 UTC; written at most once every five minutes              |
| `revoked_at`   | text      | optional | ISO-8601 UTC; set once                                             |

## `inbox_kind_setting`

The operator's badge and push setting for one inbox kind, once for the whole
host. A kind has a row only after the operator changes it. It is host-only data
and never enters the transfer document.

| Column  | Type    | Null     | Allowed / default                          |
| ------- | ------- | -------- | ------------------------------------------ |
| `kind`  | text    | primary  | one of the eight inbox kinds               |
| `badge` | boolean | optional | null takes the kind's default (`0`/`1` on SQLite) |
| `push`  | boolean | optional | null takes the kind's default (`0`/`1` on SQLite) |

## `inbox_entry`

One episode of a record in an inbox kind. The row stores the episode and the operator's marks, never the record's state: membership is derived from the board on each check. It is not a node, and it never enters the transfer document.

| Column         | Type    | Null     | Allowed / default                                                                    |
| -------------- | ------- | -------- | ------------------------------------------------------------------------------------ |
| `id`           | integer | primary  | ascends with creation (`bigserial` on Postgres)                                      |
| `project_key`  | text    | required | foreign key to `project.key`                                                         |
| `subject`      | text    | required | the member: a task, delivery, guidance change, or brief id, or a decisions bundle's delivery or project key |
| `kind`         | text    | required | one of the eight inbox kinds                                                         |
| `started_at`   | text    | required | ISO-8601 UTC; when the entry opened                                                  |
| `read_at`      | text    | optional | ISO-8601 UTC; the read mark, set once                                                |
| `dismissed_at` | text    | optional | ISO-8601 UTC; the dismissed mark, set once                                           |
| `ended_at`     | text    | optional | ISO-8601 UTC; null while the entry is open                                           |

A partial unique index on `(subject, kind)` where `ended_at` is null allows one open entry for each subject and kind. The inbox check ends an entry when its subject leaves the kind, and opens a new unread one when the subject returns or moves to another kind. A marked entry also ends and reopens unread when its record entered its current state at or after the entry's latest mark, which covers a record that left the kind and returned between two checks by a recorded change. That time is the latest `hold` transition for a blocked task, the latest `hold`, lifecycle change, or note for a `needs_answers` task, the latest hold to `stopped` for a delivery, the latest decision to join for a decisions bundle, and the time a guidance change [came to await the operator](guidance.md#a-changes-state), or the time the record's project last left the archive when that is later. A brief has only the archive time. A task that moves between `blocked` and `blocked_holding` and back between two checks keeps its mark, and an unmarked entry is left alone, except a decisions bundle's: it ends and reopens when every decision the bundle now holds joined after the entry began. A tie in the same millisecond reopens. Marks stay on an ended entry.
