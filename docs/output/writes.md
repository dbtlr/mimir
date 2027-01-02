# Write results and task ownership

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Write results

Use a lifecycle command to change status. `update` edits fields such as
the title, description, or priority. A state change and its transition
history commit together. When several commands form a workflow, check
which ones succeeded before retrying.

Task lifecycle commands return the affected record in JSON. For example,
`mimir start AUR-8 -f json` returns an object with `id` and `status`.
`create project` returns a `project` object with `key` and `name`.
`attach` returns an `artifact` object with an `id`. For shell scripts,
`-f ids` captures an ID without parsing display text.

Agents write through the [MCP tools](../guides/remote-mcp.md#what-the-agent-can-do), which group
these operations and name fields as the Engine does. Use `mimir <command> --help` for argument order and
accepted options.

## Protect a task edit

Before drafting, read the [agreement](agreements.md) for the task. Even
without an approval, it returns the current text and a version. For a group
use the version of the member you are editing.

```sh
mimir agreement AUR-8
# Replace VERSION with the task version from that read.
mimir update AUR-8 --title "Check empty files" --expected-version VERSION
```

MCP `get` with `view: "agreement"` supplies the same version. Pass it as
`expectedVersion` to MCP `edit` or Engine `update` when changing the title,
setting the description or clearing it. The host compares the task ID,
title, description and latest agreement answer in the write transaction.
A new answer matters even with identical text. Notes and priority changes
alone leave the version valid. The version grants no permissions.

A mismatch returns `conflict` and saves none of the fields in that update.
Keep the draft, reread the task and agreement history, and reconcile the
differences before trying again. Omitting the version preserves the
unconditional behavior for existing callers. If the host or client cannot
use the guard, upgrade before retrying a guarded edit.

### Edit task in the console

An Engine `getNode` for a task that includes its description also returns
`agreement_version`, even if the description is empty or the task has no
approval. The console keeps that version with the text you opened. A refresh
in the background cannot silently change the basis for your save.

If a title or description edit conflicts, compare the notice above the
fields with your draft. Include any changes you want to keep before saving
again. If the board changes again, the editor pauses again. If the newer
text could not load, **Check again** retrieves it before you can save.
Separate changes such as tags may already have saved. The footer reports
partial saves and the next attempt skips successful writes.

## Text a write refuses

Stored text cannot hold a NUL character (U+0000) or half a character. Half a
character is an unpaired UTF-16 surrogate, which is left when a program cuts
an emoji in two. A write that holds either is refused with a `validation`
error that names the field, and nothing is saved. The refusal is the same on
SQLite and PostgreSQL. A search or another read that is given either is refused
in the same way.

Two inputs that Mimir only compares with stored text can hold a NUL: the tags
passed to `untag`, and the earlier values that a seed edit expects. You can
therefore still remove a NUL that an earlier version saved in a SQLite store.
Half a character is refused there too. An earlier version saved it in a tag or
a seed as U+FFFD (`�`), so use that character to match it.

## Tasks and containers

| Operation | Behavior |
| --- | --- |
| `create` | Takes a record type explicitly. `create project "Aurora" --key AUR --yes` confirms the immutable key. Other work uses `--parent`. |
| `start`, `submit`, `stage`, `return` | Move a task through work and review. `stage` accepts reviewed work on the branch. `return` sends it back to work. In a project with a rule in force, `start` is refused until the task [has a check](task-checks.md#record-a-check) that holds, and `stage` until one covers each rule as it is now. On a [guidance change](guidance.md#rule-on-a-change-from-the-cli), `return` is a ruling. |
| `done`, `abandon`, `reopen` | Completion and abandonment release holds. Reopening returns a terminal task to unheld work in progress. An abandoned task needs a check as `start` does. `done` needs one as `stage` does, except on a staged task: that `done` succeeds, and its answer carries `rule_changes`, [what no check covered](task-checks.md#on-a-delivery). [Delivery members](deliveries.md#delivery-membership) finish with `land`. |
| `block`, `unblock`, `park`, `unpark` | Change the hold without changing progress. Unqueue a reserved task first. `unblock` takes an optional reply, the answer or what was done, and records it as the transition's reason. To change a block owner, unblock and block again. |
| `depend`, `undepend` | Add or remove prerequisites with `--on`. These edges determine `awaiting` and `blocking`. |
| `move` | Changes the parent with `--to` after checking the hierarchy and cycles. |
| `reorder` | Moves a ranked task within the project using `--top`, `--bottom`, `--before`, or `--after`. The other task can have a different parent. |
| `annotate` | Appends a note to a node. Accepts text or stdin. |

`block --on you` marks work waiting for the operator. `--on others` marks
an external wait. With no owner specified, a task with an upstream Seed
defaults to `others`. Other tasks and deliveries default to `you`.

`mimir unblock AUR-8 "Yes, discard it"` answers a block and clears it in
one write. Read the request and the reply with `mimir get AUR-8 --col history`:
the block's `reason` is the request, and the `reason` on the entry that
leaves `blocked` is the reply, or null when there was none.

A transition does not approve work. Inspect [agreement changes](agreements.md#acting-on-an-answer)
on completion from review or staging for late edits.

## File a phase with its tasks in one call

The Engine method `createOutline` files phases, tasks, and the dependencies
between them in one transaction: every record, or none. It is for a client
that cannot script one `create` after another. The CLI has no command for it.
A [remote agent](../guides/remote-mcp.md) calls it as the `create_outline` tool,
which answers with the same facts as text.

```json
{
  "parent": "AUR-1",
  "entries": [
    { "name": "import", "type": "phase", "title": "Import" },
    { "name": "schema", "type": "task", "parent": "import", "title": "Write the schema", "priority": "p1" },
    { "name": "loader", "type": "task", "parent": "import", "title": "Load the rows", "dependsOn": ["schema", "AUR-8"] }
  ]
}
```

- `parent` is an existing initiative or phase. Each entry goes under it unless
  the entry's own `parent` names a phase in the outline.
- `name` is temporary: entries use it to refer to each other, and it is not
  stored. It starts with a lowercase letter, so it never reads as a record ID,
  and holds up to 64 letters, digits, hyphens, and underscores.
- `dependsOn` lists names in the outline and IDs of existing records.
- The other fields are the ones `create` takes for a phase or a task.
- An outline holds 1 to 100 entries. File a larger plan as several outlines.

Each record gets the values and history that a separate `create` and `depend`
would give it. Tasks rank in the order given, after the project's ranked tasks.
IDs also follow that order, except that a phase listed after one of its
tasks is filed just before that task.

The answer lists the entries in the order given. `ids` pairs each name with its
new ID:

```json
{
  "preview": false,
  "ids": [
    { "name": "import", "id": "AUR-20" },
    { "name": "schema", "id": "AUR-21" },
    { "name": "loader", "id": "AUR-22" }
  ],
  "parent": { "id": "AUR-1", "type": "initiative", "title": "Launch" },
  "entries": [
    { "name": "import", "id": "AUR-20", "type": "phase", "title": "Import", "parent": null, "dependsOn": [] },
    { "name": "schema", "id": "AUR-21", "type": "task", "title": "Write the schema", "parent": "import", "dependsOn": [] },
    {
      "name": "loader", "id": "AUR-22", "type": "task", "title": "Load the rows", "parent": "import",
      "dependsOn": [
        { "name": "schema", "id": "AUR-21", "title": "Write the schema" },
        { "name": null, "id": "AUR-8", "title": "Choose the format" }
      ]
    }
  ]
}
```

An entry's `parent` is the name of its phase, or null under the outline's own
parent. In `dependsOn`, `name` is null for a record that already existed.

With `preview: true`, the same checks run and nothing is written. The answer
is the same, with an empty `ids` and a null `id` for each new record.

A refusal writes nothing and lists every problem, one on each line, with the
entry it concerns:

```text
the outline has 2 problems:
schema: invalid priority: p9; priorities: p0, p1, p2, p3
loader: AUR-99 doesn't exist
```

An entry whose name is malformed or already taken is shown by its position, such
as `entry 3 ("schema")`. The error code is the problems' own code when they
share one, and `validation` otherwise. Input that is malformed is refused before
those checks, with its own message: a missing or unknown field, a value of the
wrong JSON type, [text a write refuses](#text-a-write-refuses), no entries or
too many, or an outline `parent` written with a leading zero. An
[access grant](../guides/access-grants.md) also refuses an ID outside its
projects first, as a record that doesn't exist.

## Editing and grooming

- `--clear-desc` and `--clear-direction` send null. Blank text fails
  validation. Combining a clear flag with its text flag is a usage error.
  Direction applies to projects, initiatives, and phases.
- Project updates accept `--name`, `--remote`, `--pinned`, and `--briefed`.
  `--not-pinned` and `--not-briefed` switch those settings off. Passing both
  sides of a pair is a usage error. Omitted settings stay unchanged.
- `groom` takes task IDs separated by spaces or commas, a state, and an
  optional note. `needs_answers` requires a note. The other states are
  `groomed` and `not_groomed`. A note becomes an annotation on each task.
  A bad ID rejects the entire write. JSON contains `groomed` with `ids` and
  `state`. Only `create task` accepts `--groomed`.

## Seeds and triage

`seed` files an idea, bug, or feature. `seeds` lists new and promoted
Seeds oldest first. `--grouped` displays lanes. `--status all` includes
parked and settled Seeds. `get KEY-sN` reads one Seed with its description and
its history: when its state changed, from what to what, by which
[`caller`](../schema/history.md#callers), and the reason given. In JSON each
`history` entry has `at`, `caller`, `from`, `reason`, and `to`. Filing a Seed,
editing it, or promoting it again changes no state, so none of them adds an
entry. Lists and write receipts carry no history. The MCP `get` tool shows
it as well, and `history: false` leaves it out.

- `park` sets an untriaged Seed aside. `unpark` returns it to the queue.
- `promote` takes either `--parent` to create a task or `--link` to record
  existing work. In create mode the response includes `created` alongside
  the Seed. `-f ids` prints the new or linked task ID. A Seed can be
  promoted more than once.
- `resolve` and `reject` require a reason. Settled Seeds refuse edits.
  Live Seeds accept title, kind, and description changes. A task can point
  to a Seed through `--upstream`.

`triage` reports untriaged Seeds, promoted Seeds ready to resolve, and
tasks whose upstream request has settled. It counts parked Seeds separately.
By default it adds one annotation per upstream resolution and suggests
unblocking without changing the task’s status. The marker
`upstream KEY-sN resolved` or `upstream KEY-sN rejected` prevents duplicates.
`--dry-run` previews the report. JSONL emits a single report. `ids` prints
the affected task IDs.

## Inbox marks

`mimir read ID` and `mimir dismiss ID` mark the
open inbox entry that a record's id names, and print what they marked. They take
a task, a delivery, a decision, a guidance change, or a brief id; the ids that
`mimir inbox -f ids` prints are exactly these. A project, seed, artifact, or
guidance rule id is refused as the wrong kind, an id that names no record is `not_found`, and a word no argument
takes exits 2 before anything is written.

- A task names the open entry whose subject is that task. A delivery names its
  `delivery_stopped` entry only. A decision names the open bundle entry that holds
  it, which is its delivery's or, with no delivery, its project's. A guidance change
  names its `guidance_change` entry, and a brief its own `brief` entry.
- A mark on a bundle covers every decision the bundle holds when it is written.
  The reply lists the bundle's decision ids on a second line
  (`decisions: KEY-q1, KEY-q2`), read just after the mark: a decision recorded in
  between is listed there too, and the next check reopens the bundle for it.
  The bundle is the one the decision is in at that moment, so a decision that
  moves to another delivery as the call starts marks its new bundle, or nothing.
- The Engine's `inboxRead` and `inboxDismiss` also take `decisions`, the ids the
  caller showed. A bundle holding a provisional decision outside that list takes
  no mark, and the reply is the entry as it stands: the mark asked for, `read_at`
  or `dismissed_at`, is `null` unless an earlier call had set it. Listed ids the bundle no longer
  holds are fine. A list on a record that is not a decision, or one naming
  something other than a decision, is `validation`. The CLI has
  no such input, so its marks cover the bundle as it stands.
- Each verb first runs the inbox check, which writes entries and never a record,
  then marks the entry in a second transaction. A record with no open entry
  exits 0, says so, and sets no mark on any entry (`-f json` prints
  `{ entry: null, id }`). The check before it may still open or end other
  entries, and `read` on a brief still sets that brief's own read mark.
- A mark keeps its first value: a second `read` or `dismiss` on an entry that
  is still open returns it unchanged. A second `read` on a brief finds no
  entry, because the first one ended it. `dismiss` is allowed on every kind. A mark never changes the
  record: no history row, no `updated_at`, no status.
- `read` on a brief also sets the brief's own read mark, in the same transaction
  as its entry's. The daily brief's own read (`markBriefRead`) marks the entry
  the same way and runs no check. On a brief that is not its project's latest,
  `read` marks the brief and says there is no entry. `dismiss` on a brief leaves
  it unread.

## Artifacts and tags

`attach` infers the project from a node ID or takes `--project` without
a node. Every linked node must belong to that project. A file supplies
the default title. Use `--title` for inline content or stdin.
`tag` and `untag` take a comma-separated ID list and one or more tags.
`tag` stores each tag without outer whitespace and refuses an empty
tag. `untag` matches a tag by its exact spelling.
Projects, nodes, and Artifacts can carry tags. Removing a tag leaves no
transition history.

## Scratchpads

`scratch create` returns a receipt with `updated_at`. Each later write
requires the latest `--expected-updated-at`. Update, checkpoint, and
Agenda writes return a new timestamp. A stale value fails. Repeated
`--link` arguments replace linked work. `--clear-links` removes it.

Only `scratch get` includes the full Journal and Agenda. Freeze returns
an Artifact receipt and can be retried. Discarding with an open Agenda
requires `--force` and `--reason`. Neither final receipt has `updated_at`.

A discarded Scratchpad stays on record. `scratch list` and `overview` leave it
out. `scratch get` reads it, and its `discarded_at` and `discard_reason` are
null on a live pad. Every later write is refused with `validation`, saying the
pad was discarded. A reason is stored whenever one is given; a blank one counts
as none.
The Engine uses `expected_updated_at` for changes to existing Scratchpads.

## Queued run reservations (MMR-564)

`queue <id> --session <run-id>` reserves an unheld todo task. Its harness, host,
branch, and session flags carry the run's handles. `start <id>` accepts a queued
task, preserves main identity, and accepts explicit worker identity for a whole-task handoff. `unqueue <id> "reason"`
returns the reservation to todo, clearing handles and logging what was cleared.
Queue and unqueue are also Engine methods and actions of the `task_status` MCP tool; their required
session and reason inputs are validated on every surface. Queued work appears
in `list --status queued`, the console's Now section, and stale hygiene, while
`next` excludes it.

## Main and worker session identity (MMR-568)

`harness` and `session` identify the main conversation or coordinating workflow.
The optional `worker_harness` and `worker_session` fields identify a distinct
agent entrusted with the whole task. Helpers are untracked, and direct work
uses only the main identity. Engine arguments spell the worker fields
`workerHarness` and `workerSession`; CLI flags are `--worker-harness` and
`--worker-session`. Both fields support ordinary string selection.

Queue records main identity. Start preserves it and accepts worker flags for an
explicit handoff. An incidental shell environment cannot replace the main
session or create a worker assignment. Worker fields are fully explicit; supplying
worker flags on a direct start also requires an explicit or established main session. Updates remain explicit and identity
changes append assignment history. Park, block, unqueue, and settlement clear
all handles; submit and return preserve them.
