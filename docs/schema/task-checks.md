# Task checks

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

A task's title and description are what an agent builds from. A **task check**
records that someone compared them with the project's [guidance](guidance.md), and
up to which [guidance number](guidance.md#the-guidance-number). When a rule changes
later, or the text does, Mimir can say what the check did not see.

A task check is separate from a [check of a guidance change](guidance.md#checks),
which tests a rule's wording before the operator rules on it. It is also separate from
[grooming](work.md#task-status-and-order), which says whether a task is understood.
Mimir stores task checks and never makes one.

## `task_check`

Keyed by `(node_id, number)`. Numbers count up from 1 in each task. No code updates or
deletes a row.

| Column            | Type    | Null     | Allowed / default                                                 |
| ----------------- | ------- | -------- | ----------------------------------------------------------------- |
| `node_id`         | text    | primary  | foreign key to `node.id`, a task                                  |
| `number`          | integer | primary  | positive                                                          |
| `guidance_number` | integer | required | the project's guidance number the check read, at least 1          |
| `title`           | text    | required | the title it read, [as a read returns it](#edited-text)           |
| `description`     | text    | optional | the description it read, as a read returns it: trimmed, and null when blank |
| `outcome`         | text    | required | `fits` \| `exception`: `exception` exactly when the operator granted a departure in this check |
| `reason`          | text    | optional | nonblank when set; required for an `exception` and from the console |
| `session`         | text    | optional | the agent session that made it; null from the console, and from a paired device's exception that names none |
| `caller`          | text    | optional | the [caller](history.md#callers) that recorded it                 |
| `at`              | text    | required | the instant it was recorded                                       |

## `task_check_rule`

The rules a check named, keyed by `(node_id, number, rule_id)`.

| Column     | Type    | Null     | Allowed / default                                                    |
| ---------- | ------- | -------- | -------------------------------------------------------------------- |
| `node_id`, `number` | text, integer | primary | foreign key to `task_check`                            |
| `rule_id`  | text    | primary  | foreign key to `guidance_rule.id`, in the task's project             |
| `version`  | integer | required | the version in force at the check                                    |
| `relation` | text    | required | `relies_on` \| `departs_from`                                        |
| `granted_in` | integer | optional | for `departs_from`, the number of the `exception` check that granted it, this one or an earlier one; null for `relies_on` |

- `relies_on` names a rule that shaped the task. `departs_from` names a rule the
  operator let this task break. An `exception` has at least one with its own number in
  `granted_in`. A later check of either outcome [carries](#exceptions) the ones that still
  stand, so the latest check always says which rules the task departs from.
- A check covers every rule in force at its guidance number, named or not. The names say
  which ones mattered.
- An exception belongs to its task. It changes no rule, and no other task takes it over.

## How a task stands

A task's standing is derived on every read, from its highest-numbered check, its present
text, and the project's settled guidance. It is never stored, and no read writes
anything. A draft never counts. The first line that matches decides:

| State           | When                                                                      |
| --------------- | ------------------------------------------------------------------------- |
| `nothing_to_check` | The project has no rule in force                                       |
| `never_checked` | The task has no check                                                     |
| `outdated`      | Its text was [edited](#edited-text), or a rule [changed](#changed-rules), since its latest check |
| `current`       | Otherwise                                                                 |

The state does not depend on the task's lifecycle, hold, grooming, priority, or rank, and
it changes none of them. A task that is not `current` keeps its place in every order.

A task that existed before task checks reads `never_checked`. No migration or import
gives a task a check it did not have. One that was already in progress or under review
therefore needs a first check before `stage` or `done`, once its project has a rule in
force.

### Edited text

The text was edited when the task's title or description differs from what the check
holds. Both are the text a read returns, the description trimmed and a blank one null, so
an export and import of the board edits nothing. They are compared as text and never by
time, so text that is put back is no longer edited. No other field, note, tag,
dependency, or checklist item counts, and a move does not either.

### Changed rules

A rule changed when what is in force now differs from what was in force at the check's
guidance number. The list holds the net effect, one row for each rule:

| Change     | At the check    | Now                                                               |
| ---------- | --------------- | ----------------------------------------------------------------- |
| `new`      | not in force    | in force                                                          |
| `reworded` | in force        | in force, with a different title, wording, Applies to, or reason  |
| `retired`  | in force        | retired                                                           |

- What was in force at a guidance number follows from the approved changes up to it: a
  rule's highest version settled by one of them, unless one of them retired it.
- A rule that was settled and retired since the check is not listed, and neither is one
  whose text is back to what the check read. The versions between are in the
  [rule's history](../output/guidance.md#read-a-rule).
- A `retired` rule names the rule in force that took over from it, if one did, whether
  that rule is new or was in force before. Taking over does not by itself make a rule
  `reworded`.
- A retirement that an import carried without its change has no guidance number. It
  counts as `retired` for a check that named the rule, and as earlier than any other.
- Rules the check named come first, then the others, each in the order a
  [list of rules](../output/guidance.md#list-rules-and-changes) has.

## Recording a check

A check names what it read: the project's `guidance_number`, and `text`, a fingerprint
that the read gives. `text` covers the task's title and description, every rule in force by
its ID, its version, and its title, wording, Applies to, and reason, and each
[exception](#exceptions) that stands, by its rule, the check that granted it, and its
reason. It is worked out when one task is read or checked, and no list carries it. The same
read gives the title and description that `text` covers, so whoever checks a task compares
those, and not the words of another read. When either value is not what a read gives now,
the check is refused as a `conflict`, and nothing is written. A check is therefore accepted
only for the title, the description, the rules in force, and the exceptions that were read,
whether an edit, an approval, an exception, a restore, or an import came between.

- A `relies_on` rule must be in force. The check stores its version.
- A check that leaves out `relies_on` keeps the rules the latest check relied on, at their
  versions in force, without the retired ones. An empty list names none.
- `relies_on` never keeps a rule that the check departs from.
- It is refused for a `done` task, and in a project with no rule in force. An `abandoned`
  task takes one, because `reopen` can need it.
- It stamps the task's `updated_at` and writes no `transition_log` row, as grooming does.

A check says that the task fits. For a task that does not, there is nothing to record:
the task stays as it stands until it is groomed again, which edits its text, and then
checked. One whose fit is unclear stays too, with the question in its
[grooming](../user/planning-and-running-work.md#groom-tasks) note.

### Exceptions

An **exception** is recorded the same way, with one or more rules to depart from and a
reason. It covers the other rules as a `fits` check does.

- **It stands until its rule changes.** Each later check carries every departure whose
  rule has not [changed](#changed-rules), at the version in force, and its `granted_in`
  leads to the reason and to who granted it. A new rule, an edit to the task, or a second
  exception never asks the operator for the first one again.
- **It lapses when its rule changes.** The task is `outdated`, and the change says that the
  task departed from that rule. An agent records a `fits` check if the task now fits.
  Otherwise the operator grants another exception.
- A check that names the rule in `relies_on` ends the departure, because the task now
  follows the rule.

## Where a check is needed

| Verb    | Refused as a `conflict` when                                                          |
| ------- | ------------------------------------------------------------------------------------- |
| `start` | The task is `never_checked` or `outdated`                                             |
| `reopen` | The same as `start`, on an `abandoned` task                                          |
| `stage` | The task is `never_checked`, or `outdated` by a changed rule                          |
| `done`  | The same as `stage`, on a task that is not `staged`                                   |

- A task with `nothing_to_check` is refused by none of them, whatever its latest check read.
- The refusal names each changed rule and its change, or says that the task was edited or
  never checked. Its hint is how to read the changes and record a check.
- The verb decides in its own transaction. A verb and an approval at the same moment take
  one order: the verb sees the new rules, or it finished before they were in force.
- Text edited after `start` does not hold up `stage` or `done`. The read still shows it.
- `queue` is not refused. It reserves a task for an agent, which makes the check before
  its `start`. A launch in T3 queues, so it works the same way.
- `return`, and `reopen` of a `done` task, need no check. The next `stage` or `done` is held
  to the table, so a task with no changed rule since its check needs no other.
- `reopen` of an `abandoned` task is held like a `start`, because the task may never have
  been started.

### After `stage`

A staged task's code is accepted, so nothing refuses it for a rule that changes later.

- A delivery's read lists each staged member that is `never_checked` or `outdated` by a
  changed rule, so that it can be checked before the merge.
- `land`, and `done` on a staged task, succeed. Each records the same list as the `reason`
  of its own history row, and gives it in its answer: a changed rule by its ID and change,
  and a task that was never checked by that alone.

## Who can write

| Write              | Console          | Paired device | `write` or `manage` grant, and `/device/mcp` | Agent run |
| ------------------ | ---------------- | ------------- | -------------------------------------------- | --------- |
| Record a check     | yes, with a reason | yes, with a session | yes, with a session                    | no        |
| Record an exception | yes             | yes           | no                                           | no        |

An exception is the operator's. As with a [ruling](guidance.md#who-can-write), a paired
device can record one because the operator's CLI runs there, and history names the device.
Every caller that can read a task can read how it stands. A `read` grant can record
nothing, so an agent that only judges can be given one.
