# Task checks: how a task stands against the rules

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

The [schema reference](../schema/task-checks.md) defines a task check, a task's states,
and the verbs that need a check. This page covers what each read and write takes and
returns.

## Where to call it

| Engine method | MCP tool | CLI |
| --- | --- | --- |
| `taskGuidance` | `get` with `view` `guidance` | `mimir get KEY-N --col guidance` |
| `checkTask` | `guidance` with `action` `check_task` | `mimir check KEY-N` |
| `exceptTask` | None: an exception is the operator's | `mimir except KEY-N` |

## On every task

Each read that returns a task as a node carries `guidance`: the `state`, `edited`, and
`rules_changed`, a count. `edited` is false and `rules_changed` is 0 unless the state is
`outdated`. A container has no `guidance`. The field quotes no rule.

Text output adds it to a task that is not finished, apart from its grooming word:
`not checked`, `2 rules changed`, `edited since its check`, or the last two together. A
task that is `current`, or has `nothing_to_check`, shows nothing in a list, and
`get` prints `guidance  current` for the first and no line for the second.

`list` and `next` filter by it with the field `guidance`, such as
`mimir next --eq guidance:outdated`. A filter only narrows: no read orders tasks by it.

## Read how a task stands

`taskGuidance` takes `id` and an optional `history: true`, and returns:

| Field | Contents |
| --- | --- |
| `task`, `state`, `edited` | The task, and how it stands |
| `title`, `description` | The task's own text at the read, the description null when there is none. A check compares these with the rules, because they are what `text` covers |
| `guidance_number` | The project's guidance number at the read. A check names it |
| `text` | The fingerprint of what was read: the title, the description, the rules in force, and the exceptions that stand. A check names it. Its form can change between releases |
| `rules_in_force` | How many rules the project has in force |
| `check` | The latest check, or null: `number`, `guidance_number`, `outcome`, `reason`, `session`, `caller`, `at`, `rules` (each with `rule`, `version`, `relation`, and `granted_in`), and, when the text was edited, the `title` and `description` it read |
| `exceptions` | The departures that stand: `rule`, `version`, and the `reason`, `check`, `caller`, and `at` of the exception that granted each |
| `checks` | How many checks the task has |
| `history` | Only with `history`: every check, newest first, each with the fields of `check` and the text it read |
| `changes` | The [changed rules](../schema/task-checks.md#changed-rules), empty unless the state is `outdated` |

Each of `changes` has `rule`, `kind`, `change` (`new`, `reworded`, or `retired`),
`relation` (what the latest check called it, or null), `before` and `now` (each a version
with its `version`, `title`, `wording`, `applies_to`, and `why`, or null), `fields` (which
of those four texts differ, for `reworded`), `replaces` (the rule that a `new` or
`reworded` one takes over from, or null), and `replaced_by` (the rule in force that took
over from a `retired` one, or null).

In text output, a blank title that a check read prints as `(none)`, as a blank description
does. `mimir get` in the `records` format shows this read's title and description in the
task's record. Every other text answer of this read, `-f table` and the MCP tool included,
prints them with the standing.

A task that was never checked has no `changes`, because everything in force is new to it:
list the rules in force in the task's project
([`mimir rules -p KEY`](guidance.md#list-rules-and-changes) or `list` with `kind` `rules`),
and read each that applies.

## Record a check

`checkTask` takes `id`, `guidance_number`, `text`, `session`, and optional `relies_on`
(rule IDs) and `reason`. The console sends no `session` and must send a `reason`.

`exceptTask` takes the same fields, and `departs_from`, one or more rule IDs, and
`reason`, both required. Its `session` is optional from a paired device.

Both return what `taskGuidance` returns.

```sh
mimir get AUR-12 --col guidance
mimir get AUR-12 --col guidance --history
mimir check AUR-12 --guidance 149 --text 5f0c2a9be1d47730 --relies-on AUR-g5 --relies-on AUR-g8
mimir except AUR-12 "The importer keeps the old path until AUR-40" --from AUR-g5 --guidance 149 --text 5f0c2a9be1d47730
```

On the CLI, `--session` defaults to the shell's agent session, as `start`'s does.

## On a delivery

A delivery's read carries `rule_changes`: each staged member that is `never_checked` or
`outdated` by a changed rule, as `task`, `state`, and `rules` (each with `rule` and
`change`, and empty for `never_checked`), in member order. `land` returns the same field
for the tasks it finished, and `done` on a staged task returns it for that task. It is
empty when a check covered everything.

## Refusals

| Case | Code | The refusal says |
| --- | --- | --- |
| `start`, `stage`, `done`, or `reopen` without the check it needs | `conflict` | Whether the task was never checked or edited, and each changed rule with its change. Its hint names the read and the check |
| `guidance_number` is not the project's | `conflict` | The present one and, when it is higher, the rules that changed since the one named, by the present board's history. After a restore, that list can leave out a rule that differs from what was read. It says nothing about `text` |
| `text` is not what a read gives now, with the number unchanged | `conflict` | That `text` is not what a read gives now, and that it covers the title, the description, the rules in force, and the exceptions that stand. It does not say which differs, or why. Its hint is to read the task again |
| A `relies_on` or `departs_from` rule that is not in force | `validation` | Its ID and state |
| A rule that does not exist, or is in another project | `not_found` | Its ID |
| A rule named twice, or in both lists | `validation` | Its ID |
| A check with no `session` from anywhere but the console, a `session` from the console, or no `reason` where one is required | `validation` | Which it was |
| A `done` task, or a container | `validation` | Its status, or what the ID is |
| A project with no rule in force | `validation` | That there is nothing to check |
| An exception through a grant or `/device/mcp` | `validation` | That the tool has no such action or field, because no tool takes an exception |

A check that could be refused for more than one of these is refused for a moved
`guidance_number` or `text` before a rule that is not in force. A rule that an
approval retires while someone is checking is therefore a `conflict` that names it.
