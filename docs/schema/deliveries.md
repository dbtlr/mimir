# Deliveries and decisions

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

## `delivery`

One attempt to deliver a phase, or part of one, on one integration branch through one milestone pull request. Project-anchored like a seed, its own `KEY-dN` id, **not** a node: it stores no status on any node and never overrides a rollup.

| Column             | Type    | Null     | Allowed / default                                                                 |
| ------------------ | ------- | -------- | --------------------------------------------------------------------------------- |
| `id`               | text    | primary  | `KEY-dN`                                                                          |
| `project_key`      | text    | required | foreign key to `project.key`; the phase's project                                 |
| `seq`              | integer | required | per-project delivery sequence; `(project_key, seq)` is unique                     |
| `phase`            | text    | required | foreign key to `node.id`; the phase delivered, set at create and fixed for life  |
| `title`            | text    | required | display title, nonblank                                                           |
| `lifecycle`        | text    | required | `agreed` \| `running` \| `milestone` \| `landed` \| `abandoned`; starts `agreed`  |
| `hold`             | text    | required | `none` \| `stopped` \| `paused`; starts `none`, and `none` on a terminal delivery |
| `block_owner`      | text    | optional | `you` or `others` exactly while stopped, otherwise null                             |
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

A delivery's append-only log, with its own closed kind set rather than the task log's: `id` (append order), `block_owner`, `delivery_id` (foreign key), `kind` (`lifecycle` \| `hold` \| `member`), `from_value`, `to_value`, `reason`, `task`, `at`, and [`caller`](history.md#callers). A `lifecycle` row moves between two lifecycle values and a `hold` row between two hold values; neither names a task. A `member` row is an event: its `from_value` is null, its `task` (foreign key to `node.id`) is set, and its `to_value` is `joined`, `left`, `released`, or `abandoned`. Creation writes no birth row, as for seeds. Delivery history is **not** in `transition_log`.

A hold row entering or leaving `stopped` records that stop’s `block_owner`,
including a release on abandonment. All other rows have a null owner. The
history keeps the owner after the delivery clears it. A hold change and its
history commit in the same transaction.

`delivery_history` is indexed on `(delivery_id, id)`.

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

A member needs a [task check](task-checks.md#where-a-check-is-needed) before it is
staged. A rule that changes after that shows on the delivery and never refuses `land`,
which records what no check covered as the `reason` of its `lifecycle` row.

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

When the project workflow is enabled, delivery submission checks
`decision.delivery` and `decision.lifecycle` inside the transition. A
provisional record counts regardless of its class or task links. Confirmed
and overturned decisions are settled. An unrelated decision never holds
the delivery.

`decision_task` owns unique decision/task pairs. `decision_history` records
lifecycle, link, and delivery changes in insertion order. Only link rows name a
task; birth writes no lifecycle row. Terminal decisions refuse all writes.
Overturn annotations and the lifecycle change commit in one transaction.
Transfer schema 11 carries decisions with their tasks and history and the fifth
project counter; older documents default to empty decisions and a zero counter. Each row also stores its [`caller`](history.md#callers).

## Delivery findings and run journals

A `delivery_finding` is one entry of a delivery's two append-only lists, a known
limitation or a declined finding. Migration 0019 creates it, keyed by `(delivery_id, number)`;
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
run journal. Import refuses and `doctor` reports
(`invalid-delivery-finding`) an entry whose delivery is missing, a number below 1
or used twice on one delivery, blank text, a kind outside the set, a `declined`
entry without a reason or a `limitation` with one, and a `created_at` that is not
a canonical UTC instant. They also refuse and report (`invalid-run-journal`) a
pad or artifact whose `delivery` is missing or in another project, and two live
pads on one delivery.

Migration 0020 adds the indexes the since read of a delivery searches by, so no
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
