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

MCP uses the command path joined by underscores (`create_task`,
`scratch_checkpoint`). Options retain their declared names, such as
`worker-session`. Use `mimir <command> --help` for argument order and
accepted options.

## Tasks and containers

| Operation | Behavior |
| --- | --- |
| `create` | Takes a record type explicitly. `create project "Aurora" --key AUR --yes` confirms the immutable key. Other work uses `--parent`. |
| `start`, `submit`, `stage`, `return` | Move a task through work and review. `stage` accepts reviewed work on the branch. `return` sends it back to work. |
| `done`, `abandon`, `reopen` | Completion and abandonment release holds. Reopening returns a terminal task to unheld work in progress. [Delivery members](deliveries.md#delivery-membership) finish with `land`. |
| `block`, `unblock`, `park`, `unpark` | Change the hold without changing progress. Unqueue a reserved task first. To change a block owner, unblock and block again. |
| `depend`, `undepend` | Add or remove prerequisites with `--on`. These edges determine `awaiting` and `blocking`. |
| `move` | Changes the parent with `--to` after checking the hierarchy and cycles. |
| `reorder` | Moves a ranked task within the project using `--top`, `--bottom`, `--before`, or `--after`. The other task can have a different parent. |
| `annotate` | Appends a note to a node. Accepts text or stdin. |

`block --on you` marks work waiting for the operator. `--on others` marks
an external wait. With no owner specified, a task with an upstream Seed
defaults to `others`. Other tasks and deliveries default to `you`.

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
parked and settled Seeds. `get KEY-sN` reads one Seed with its description.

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
The Engine uses `expected_updated_at` for changes to existing Scratchpads.

## Queued run reservations (MMR-564)

`queue <id> --session <run-id>` reserves an unheld todo task. Its harness, host,
branch, and session flags carry the run's handles. `start <id>` accepts a queued
task, preserves main identity, and accepts explicit worker identity for a whole-task handoff. `unqueue <id> "reason"`
returns the reservation to todo, clearing handles and logging what was cleared.
Queue and unqueue are also uniform Engine methods and MCP tools; their required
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
