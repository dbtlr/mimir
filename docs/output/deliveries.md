# Delivery records and change feeds

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Delivery records

`create delivery`, `get KEY-dN`, and `update KEY-dN` return a delivery object.
`deliveries` returns `{ deliveries, total }` in JSON and one delivery per line
in JSONL. Records and table formats show the record fields. The object carries
`id`, `project_key`, `seq`, `phase`, `title`, `lifecycle`, `hold`, `hold_reason`, `block_owner`,
`agreement`, `external_ref`, `branch`, `host`, `harness`, `session`,
`time_cap_minutes`, `created_at`, `updated_at`, `elapsed_minutes`, and `history`.
Nullable fields are explicit nulls. Engine timestamps are `Date` values; CLI
`json` timestamps are ISO strings, and MCP prints them in UTC unless the read passes `timeZone`. History entries carry `kind`, `from_value`,
`to_value`, `block_owner`, `reason`, `task`, `at`, and `caller`. A stopped delivery shows
who can clear the obstacle. Its hold history keeps that owner on both entry
and release, even after the current owner returns to null. Other history
entries have a null owner.

- **Every surface carries the whole history.** `create delivery`, `get KEY-dN`,
  `update KEY-dN`, and `deliveries` each return the full log, so an empty
  `history` always means an empty log. `get KEY-dN` is a detail read like
  `get KEY-sN`, which always carries a seed's description and history. Neither takes a
  `--col`: naming one [exits 2](columns.md#records-without-node-columns).
- **Elapsed minutes** are derived from the first lifecycle row entering
  `running`, never below zero, and are null before that transition.
- **The project is the phase's.** `create delivery` takes `--phase`; a phase
  id that does not exist is `not_found`, and a task, initiative, or another
  record's id is a `validation` error. The Engine's `deliveryCreate` takes no
  `project`.
- **Recorded approval.** `get` includes [`agreement_status`](agreements.md) when
  a paired device has recorded an answer for the delivery. Editing the
  delivery's `agreement` never records a new approval.
- **Terms.** Agreement is replaced whole, and `--clear-agreement` clears it;
  blank `--agreement` text is refused with a `validation` error that names
  `--clear-agreement` (on create, that omitting the flag starts without one).
  Blank `--branch`, `--host`, `--harness`, or `--session` text clears that
  handle, as on a task; `--ref` has no clear form, as on a task.
  `--time-cap` takes a plain positive decimal whole number up to 2147483647, or
  `none` to clear the cap; any other text is a usage error.
- **Refusals.** `deliveries` refuses an unknown or archived project as
  `not_found` with the create hint, as `seeds` does. `get KEY-dN` reads a
  delivery of an archived project as not found, and every write to one is a
  `conflict`. A terminal delivery refuses every write. `get` and `update` on
  the delivery Engine methods refuse another record's id as a `validation`
  error, and a verb that cannot act on a delivery refuses its `KEY-dN` id as a `validation` error.

## Delivery membership

Task records carry nullable `delivery`. Delivery reads and write echoes carry
`members`, an array of live task ids naming the delivery, in task sequence
order. `deliveryCreate` accepts optional `tasks`: omission sweeps eligible
tasks in the phase; an explicit list selects only those tasks atomically.
Engine `update` accepts nullable `delivery` to join or leave. CLI
`update --delivery none` sends null, and the MCP `edit` tool takes `delivery` as null; repeatable `create delivery --task`
selects tasks. `done` on a member is a `validation` error whose hint names
`land KEY-dN` first, then leaving with `update <task> --delivery none` to
finish the task alone.

### Delivery lifecycle writes

`start`, `block`, `unblock`, `park`, `unpark`, `submit`, `return`, and `abandon`
dispatch a `KEY-dN` to the corresponding `deliveryStart`, `deliveryBlock`,
`deliveryUnblock`, `deliveryPark`, `deliveryUnpark`, `deliverySubmit`,
`deliveryReturn`, or `deliveryAbandon` Engine method. `land KEY-dN` calls
`deliveryLand`. The CLI's `json` view echoes the complete delivery object, as
`get KEY-dN` does, including members and history, and MCP answers the
`records` view. Block, park, and abandon
require a nonblank reason; return accepts an optional reason. The other
methods accept only the id, and the CLI refuses words after it: a delivery's
`unblock` takes no reply, unlike a task's. A blank optional reason is stored as null. Delivery
start refuses task handle flags and skips shell identity fill.

When the project workflow is on, submitting a delivery requires at least
one live member. The set must match a [current group agreement](agreements.md#when-the-project-workflow-is-on).
Every member must be staged and unheld. Every decision referencing this
delivery must be confirmed or overturned, including those with no task
link. A conflict names the obstacles and leaves the delivery running.
Readiness grants no merge permission. At `land`, late agreement differences
appear in `agreement_changes` and in the delivery history alongside any
changes to guidance.

`block KEY-dN "reason" --on others` records an external wait. The optional
`on` input to the MCP `delivery` tool's `block` action and to Engine `deliveryBlock` accepts `you` (the
default) or `others`. Only deliveries stopped on `you` enter Needs you.
To change the owner, unblock and block again. Unblocking or abandoning
clears the owner. A pause has no owner and `park` refuses `--on`.

A verb that does not act on a delivery (`queue`, `unqueue`, `stage`, `done`,
`reopen`, `archive`, `unarchive`) refuses a `KEY-dN` with a `validation` error
before it checks its own inputs. The hint of `done` names `land KEY-dN`; every
other hint lists the verbs a delivery takes. A lifecycle refusal's hint names
the step the delivery's current lifecycle allows, and a land refused by an
unstaged member names the steps that bring that member to `staged`.

The `records` view of a delivery hangs every further line of a multi-line
value or history reason under the column where that value began, so a reason
cannot print a line that reads as a history row.

Lifecycle and hold changes append delivery history rows. Land completes every
staged member atomically and retains its reference. Abandon releases every
live member with a member row whose `from_value` is null, `to_value` is
`released`, and `task` is the released task id. Worked members return to todo
and log cleared handles and the delivery reason; todo members retain handles
and rank and log no task transition. Release retains task holds and block
owners. A held delivery's abandon logs its hold release before its terminal
lifecycle row. Elapsed minutes become non-null after the first start and
continue to derive from that original row after return or termination.

## Delivery selection in next

`next --delivery KEY-dN` (Engine `next.delivery`, optional string; MCP
`next.delivery`) selects only ready members of that delivery, in rank order.
The project scope and existing filters still apply. A delivery outside the
selected project refuses. Without the flag, `next` excludes every member.
A terminal delivery lists no members; a non-delivery id or an archived
project refuses. The set output shape is unchanged.

`next --delivery KEY-dN --within` (Engine `next.within`, optional boolean; MCP
`next.within`) counts only waits inside the delivery. A
member is listed when it is `todo` with hold `none` and a rank, and every
effective prerequisite (its own or one an ancestor declares) that is a member
task of the same delivery is settled, the same-delivery rule included. Every
other unsettled prerequisite, every container prerequisite included, is
ignored. Each row then carries `ignored_waits`, the ids of the prerequisites
it ignored in project-key, then numeric-sequence order (`MMR-2` before
`MMR-10`), `[]` when none; the field is absent from every row without
`--within`. `records` prints an `ignores` line naming them on each row that
ignored one, and `table` adds an `ignores` detail under each such row, as it
shows a `--col` facet. `--within` without
`--delivery` is a `usage` error (exit 2) in the CLI, raised before any request is
sent; the Engine, and so the MCP tool, refuses it as `validation`.

## Delivery limitations, declined findings, and the run journal

`limitation KEY-dN <text>` and `decline KEY-dN <finding> <reason>` each
return the delivery as `get KEY-dN` reads it. The Engine methods
`deliveryLimitation` and `deliveryDecline` return it with `Date` instants, and
the MCP tool `delivery` answers with the text of the `records` view. `decline` takes
the reason as trailing words or `--reason`; a blank text, a blank finding, and a
missing or blank reason are `validation` on every transport.

`get KEY-dN` carries three fields beyond the record, in `json`, `jsonl`, and the
Engine, always present:

```json
{ "limitations": [ { "number": 1, "text": "…", "created_at": "2026-11-16T09:00:00.000Z" } ],
  "declined":    [ { "number": 2, "finding": "…", "reason": "…", "created_at": "2026-11-16T09:05:00.000Z" } ],
  "journal":     { "scratchpad": "123e4567-e89b-42d3-a456-426614174000", "artifacts": ["MMR-a7"] } }
```

Each list is in number order, and the two lists number together. `journal.scratchpad`
is the live pad anchored to the delivery, or `null` (a discarded pad is not live); `journal.artifacts` lists
the ids of the frozen journals that name the delivery, oldest first. `records`
prints a `journal: scratchpad <uuid>; frozen <ids>` line (either part left out
when absent, and no line when there is neither), then a `Limitations` and a
`Declined` section, before `History`. Each entry is one numbered line:
`N. <at> — <text>` for a limitation and `N. <at> — <finding> (<reason>)` for a
declined finding. A section with no entries is omitted. The `deliveries` rows do not carry these fields.

A pad's views (`scratch get`, `scratch list`, the overview row) and an artifact's
views (`get KEY-aN`, `artifacts`) carry `delivery`: the `KEY-dN` the pad or
frozen journal names, or `null`. The `scratch freeze` receipt carries it too.

## The since read on a delivery

`get KEY-dN --since <instant>` answers the delivery's change feed. `--since` takes a zoned
ISO 8601 timestamp (`Z` or an offset) and is accepted only on a delivery id. The
Engine method is `deliverySince({ id, since })` and returns `Date` instants; the
`get` MCP tool takes `since` and answers with the text of the `records` view, which ends each
event line with the event's `id` in brackets. The `json` view:

```json
{ "delivery": { "id": "MMR-d3", "...": "the delivery as plain get reads it" },
  "since": "2026-11-16T09:00:00.000Z",
  "as_of": "2026-11-16T09:14:55.000Z",
  "events": [
    { "id": "MMR-q4/history/7", "at": "2026-11-16T09:10:02.311Z", "record": "MMR-q4",
      "kind": "lifecycle", "task": null, "number": null,
      "from": "provisional", "to": "overturned", "reason": "Phase is the review unit",
      "text": null } ] }
```

- `events` holds events strictly after `since`, oldest first. Ties use
  [source order](../../packages/core/src/deliveries/since.ts), then record
  ID, row number (absent first) and event ID. Every event carries all ten
  fields. Unused fields are `null`. `kind` is one of `lifecycle`, `hold`, `member`,
  `limitation`, `declined`, `follow_up`, `dependency`, `assignment`, `note`,
  `item`, `decided`, `link`, `delivery`, or `journal`.
- `as_of` is the reading process's clock minus 5 seconds, never earlier than
  `since`. Pass it as the next `--since` and drop events whose `id` you have
  seen: the overlap is the settle window. Event ids are opaque; compare them,
  do not parse them. The overlap is best effort. A late commit or clock skew
  beyond five seconds can hide an event. Use the delivery snapshot to
  check current state.
- A `get` of any other id with `--since` is a `usage` error naming `list`,
  `next`, `artifacts`, and `seeds`, whose `--at-or-after` windows a list. A
  value that is not a zoned ISO 8601 instant whose UTC year is 0100 to 9999
  (the range of Mimir's canonical instants) is a `usage` error before the store opens.
  A missing or archived delivery is `not_found`.
- `records` prints the delivery as `get` does, a `since: <since> as_of: <as_of>`
  line (both in ISO form, ready to pass back), then one line per event:
  `<time> <record> <kind>[ #<number>][: <from> → <to>][ <task>][ <text>][ — <reason>]`,
  with the time in the caller's zone. A missing `<from>` or `<to>` prints as `—`.
  In plain output (`--ascii`, `NO_COLOR` set, or output that is not a terminal,
  such as a pipe), the arrow prints as `->` and both dashes as `-`. `ids`
  prints the delivery id.

### Rules that changed on a delivery

`get KEY-dN` and the `deliveryUpdate` echo carry `rule_changes`: each staged member that
[no check covers](task-checks.md#on-a-delivery) against the rules as they are. `land`
answers with the same field for the tasks it finished, and records it as the `reason` of
its history row. A list of deliveries leaves it out. Records output prints a
`Rules no check covered` heading, then a line for each task, such as
`AUR-3: AUR-g1 reworded, AUR-g4 new` or `AUR-5: never checked`, and nothing when it is empty.

### Delivery follow-ups

`get KEY-dN` and the `deliveryUpdate` echo carry `follow_ups`, in insertion
order, as `{id, title, status, linked_at}`. Only standing links to records in
active projects appear. A task's status is its derived status word; a seed's
is its lifecycle. Engine `linked_at` values are Dates; JSON uses UTC strings.
Records output prints `follow-up: <id> <status> <title>` per visible link.

The since feed adds `follow_up` between findings and member transitions.
Its `record` is the delivery, `text` the linked id, and `task` and `number`
are null. Link events have `from: null`, `to: linked`; unlink events have
`from: linked`, `to: unlinked`. IDs are
`KEY-dN/follow-up/<row>/linked` or `KEY-dN/follow-up/<row>/unlinked`.
Rows whose linked project is archived yield no events.
