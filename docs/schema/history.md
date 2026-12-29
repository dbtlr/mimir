# History, annotations, and direction

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

## `transition_log` — the transition log

The append-only history, written **in the same transaction** as the state change, by the same verb, so the state and the log can't drift.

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
| `caller`      | text    | optional | the client that made the change (see [Callers](#callers))                         |

A `CHECK` requires exactly one of `node_id` and `project_key`. `archive` is **project-keyed**; the other kinds are node-keyed.

- **Assignment changes** carry previous and resulting main/worker identity snapshots as JSON in `from_value` and `to_value`. Their `handles` echo the resulting assignment. Other scalar updates remain unlogged.
- **The edge** is the sole change carrier. A two-sided change fills `from_value` and `to_value` (lifecycle/hold/move/archive). A one-sided edge change fills only `to_value` when an edge was added, or only `from_value` when one was removed (`dependency`). A change with neither side leaves both null.
- **`reason`** is the home of transition **reasons** — an abandon/park/block reason rides its row, beside the state change it explains, not in an annotation. `done` on a staged task takes none from its caller, and records the rules [no check covered](task-checks.md#after-stage). `unblock` takes one too: the reply to the block, on the row that clears it. The block's row holds the request, so the two read together. `node.hold_reason` is still cleared, since it describes the current hold only.
- **The resume-handle echo**: a transition that _moves_ the handles records them in `handles`. `queue` and `start` record **the resulting handle state at the transition** (main identity and optional whole-task worker identity; start preserves established main identity); the clearing transitions (`done`/`abandon`, `unqueue`, `park`/`block`) record what they cleared. Claim succession therefore survives in the append-only log. `handles` is null when no handle moved.

Indexes cover `(node_id, id)`, `(at, id)`, and `(project_key, id)`. Derived flip-times (`became_ready_at`, `recently_completed`) are computed from this feed against a caller-supplied cursor, **never stored**.

## Callers

Every history table (`transition_log`, `seed_history`, `decision_history`,
`delivery_history`, and `guidance_history`) has a nullable `caller` column. The host sets it in the same
insert as the row. No Engine input carries it. A [check of a guidance change](guidance.md#guidance_check)
and the answer to a finding store one in the same way, on their own rows. So does a
[check of a task](task-checks.md#task_check), and so does an entry of
[workflow progress](workflow.md#workflow_progress), whose caller is required. Neither adds a
history row.

| Value           | Who wrote the change                                       |
| --------------- | ---------------------------------------------------------- |
| `device:<name>` | A paired device                                            |
| `grant:<name>`  | A remote client's [access grant](../guides/access-grants.md) |
| `console`       | The console, including the T3 writes for a console action |
| `agent-run`     | A host agent run. No write a run makes adds a history row. |

A write made with no caller stores null, as do rows written before schema
version 35. A test store, a fixture, and the `mimir-host` admin commands write
with no caller.

## `annotation`

Each note has an auto-incrementing `id`, the owning `node_id` (an indexed
foreign key), `content`, and `created_at`. `annotate` appends notes to
tasks, phases, or initiatives. Projects have no annotations. Reasons for
transitions live in `transition_log.reason`.

## Direction

Projects, initiatives, and phases store direction in `next_present` and
`next_text`. This text explains sequencing choices that rank and
dependencies alone cannot express.
Tasks use descriptions and annotations.

`next_present` is a stored fact the prose cannot carry. An absent narrative and an empty one are different stored states (`next_present` false versus true with null text), and the transfer document preserves the distinction. Only a store import produces the empty state; writes never do. Every projection omits the field when it is unset.

`update --direction` replaces the entire text. `--clear-direction` clears it
(`next: null` on the Engine). Blank input fails. Descriptions use the same
rule with `--clear-desc`. A change updates `updated_at`. Identical text
leaves it untouched. A concurrent change that fails the compare-and-swap
check requires a fresh read. Only `update` accepts direction.

The prose is **uncapped**. Reads: `get KEY` / `get KEY-seq` carry it by default, and `--col next` names it explicitly. Bulk paths (`list`, `next`, `tree`) pass their own facet lists and exclude it. `overview` prints only each narrative's opening, in the CLI and the MCP tool: the first paragraph, cut at 600 characters, and in the CLI a line naming `mimir get <id>` when anything was left out. The Engine's `overview` read still returns the narrative whole.
