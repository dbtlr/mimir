# Guidance

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

Guidance is what a project has settled for all of its work: a principle, an
architecture constraint, a product rule, or a branding rule. Each piece is a
**rule** with frozen, numbered versions. Agents and the operator revise rules
through a **change**, which holds one draft for each rule it touches. A draft
never alters the version in force. A fresh reader **checks** the change, and the
operator then rules on it: approve it, send it back, or decline it.

Guidance is separate from [decisions](deliveries.md), artifacts, and
Scratchpads, and shares no table with them.

## `guidance_rule`

| Column        | Type    | Null     | Allowed / default                                                    |
| ------------- | ------- | -------- | -------------------------------------------------------------------- |
| `id`          | text    | primary  | `KEY-gN`                                                             |
| `project_key` | text    | required | foreign key to `project.key`                                         |
| `seq`         | integer | required | per-project rule sequence; `(project_key, seq)` is unique            |
| `kind`        | text    | required | `principle` \| `architecture` \| `product` \| `branding`             |
| `retired_at`  | text    | optional | the instant a settled change retired the rule                        |
| `created_at`  | text    | required | the instant of its first draft                                       |
| `updated_at`  | text    | required | the last write to the rule or its draft                              |

The number is allocated with the rule's first draft and is never reused, even
when that draft is removed or its change is closed. A kind sorts and filters. It
never ranks one rule above another.

A rule's state is derived:

| State      | When                                         |
| ---------- | -------------------------------------------- |
| `proposed` | It has no version.                           |
| `in_force` | It has a version and no `retired_at`.        |
| `retired`  | It has `retired_at`.                         |

## `guidance_version`

The settled text of a rule, keyed by `(rule_id, version)`. Versions count up from
1 without gaps, and the highest is the current one. `MMR-g7 v2` names one exactly.
No code updates or deletes a row.

| Column       | Type    | Null     | Allowed / default                                          |
| ------------ | ------- | -------- | ---------------------------------------------------------- |
| `rule_id`    | text    | primary  | foreign key to `guidance_rule.id`                          |
| `version`    | integer | primary  | positive                                                   |
| `title`      | text    | required | one line, nonblank                                         |
| `wording`    | text    | required | Markdown, nonblank, within the [Markdown budget](work.md#the-markdown-budget) when drafted |
| `applies_to` | text    | required | one plain sentence, nonblank                               |
| `why`        | text    | required | why the rule exists, nonblank                              |
| `replaces`   | text    | optional | the retired rule this one took over from                   |
| `change_id`  | text    | required | foreign key to the `guidance_change` that settled it       |
| `settled_at` | text    | required | the instant it took effect                                 |

## `guidance_change`

| Column           | Type    | Null     | Allowed / default                                                |
| ---------------- | ------- | -------- | ---------------------------------------------------------------- |
| `id`             | text    | primary  | `KEY-cN`                                                         |
| `project_key`    | text    | required | foreign key to `project.key`                                     |
| `seq`            | integer | required | per-project change sequence; `(project_key, seq)` is unique      |
| `title`          | text    | required | one line, nonblank                                               |
| `reason`         | text    | required | why the rules change, nonblank                                   |
| `lifecycle`      | text    | required | `open` \| `approved` \| `declined` \| `withdrawn`; starts `open` |
| `revision`       | integer | required | starts at 1; see [Revision](#revision)                           |
| `guidance_number` | integer | optional | the project's [guidance number](#the-guidance-number) this approval made; set exactly when approved, and unique in the project |
| `outcome_reason` | text    | optional | required when declined or withdrawn, the optional note when approved, null while open |
| `created_at`     | text    | required | the instant it opened                                            |
| `updated_at`     | text    | required | the last write to the change, a draft in it, a check of it, or its [follow-ups](#follow-ups) |

Every lifecycle but `open` is final, and a closed change refuses every write except to its
[follow-ups](#follow-ups).
`approved` means its drafts took effect. `declined` means the operator said no.
`withdrawn` means the change was taken back without a ruling.

## `guidance_draft`

One rule's place in one change. A row is kept when the rule leaves the change or
the change closes.

| Column         | Type       | Null     | Allowed / default                                                      |
| -------------- | ---------- | -------- | ---------------------------------------------------------------------- |
| `id`           | append-only | primary | row order is the order rules joined                                    |
| `change_id`    | text       | required | foreign key to `guidance_change.id`                                    |
| `rule_id`      | text       | required | foreign key to `guidance_rule.id`, in the same project                 |
| `action`       | text       | required | `add` \| `reword` \| `retire`                                          |
| `base_version` | integer    | optional | the version in force when drafted; null exactly for `add`              |
| `title`, `wording`, `applies_to`, `why` | text | optional | the proposed text; all set for `add` and `reword`, all null for `retire` |
| `replaces`     | text       | optional | the rule this one would take over from; null for `retire`              |
| `edit`         | integer    | required | starts at 1, or at one past its last `edit` when the rule rejoins the change; goes up on each save that changes the draft |
| `state`        | text       | required | `held` \| `removed` \| `closed`; starts `held`                         |
| `created_at`, `updated_at` | text | required | when the rule joined, and the last save                            |

A partial unique index on `rule_id` where `state` is `held` lets one open change
hold a rule. `removed` marks a rule taken out of its change. `closed` marks a
rule that was in the change when it closed. Both free the rule, and it can be
drafted again. A rule that is still proposed is drafted again as an `add` that
names it, and keeps its number.

- A second change that drafts a held rule is refused as a `conflict`. The refusal
  names the holding change and how long it has been open.
- A save names the `edit` it was made over. When the draft has moved on, the save
  is refused as a `conflict` that carries the newer text and its `edit`.
- A `reword` or `retire` that joins a change names the `base_version` it was made
  over. When another version is in force, it is refused as a `conflict` that carries
  that version's text.
- A save that changes nothing is accepted and writes nothing.
- `replaces` names another rule in the project that is retired, or that the same
  change retires. While a held draft names a rule the change retires, that rule
  can neither leave the change nor stop being retired by it.
- A save can switch a held draft between `reword` and `retire`. Switching to
  `retire` clears the text and `replaces`. Switching to `reword` starts from the
  version in force. No save switches to or from `add`.
- A change always holds at least one rule. Removing its only one is refused.

### Revision

A change's `revision` identifies the exact text and set of rules a reader saw.

| Edit                                                                                 | Revision |
| ------------------------------------------------------------------------------------ | -------- |
| A draft's `action`, `title`, `wording`, `applies_to`, `why`, or `replaces`           | goes up  |
| A rule joins the change or leaves it                                                 | goes up  |
| The change's own `title` or `reason`                                                 | goes up  |
| A rule's `kind`, tags, related rules, or sources                                     | the same |
| The change's [follow-ups](#follow-ups)                                               | the same |

It never goes down or returns to an earlier value, so restoring earlier wording
gives a new revision.

An edit of the change's `title` or `reason` names the `revision` it was made over.
An edit that changes nothing is accepted, whatever revision it names, and writes
nothing. Any other is refused as a `conflict` that carries the newer text when a field
it would change was itself edited after that revision, or when the change has not
reached that revision. Another edit since then, such as a draft saved beside it, does
not refuse it.

## Checks

A **check** is a fresh reader's test of a change's exact text. An agent session
starts one, reads the change, tries the wording on cases, and finishes with what
it found. Mimir stores checks and never starts one.

### `guidance_check`

Keyed by `(change_id, number)`. Numbers count up from 1 in each change.

| Column            | Type    | Null     | Allowed / default                                                 |
| ----------------- | ------- | -------- | ----------------------------------------------------------------- |
| `change_id`       | text    | primary  | foreign key to `guidance_change.id`                               |
| `number`          | integer | primary  | positive                                                          |
| `revision`        | integer | required | the change's `revision` when the check started                    |
| `guidance_number` | integer | required | the project's guidance number when the check started              |
| `snapshot`        | JSON    | required | the exact text it read; see below                                 |
| `session`         | text    | required | the agent session that checks, nonblank                           |
| `caller`          | text    | optional | the [caller](history.md#callers) that started it                  |
| `harness`         | text    | optional | the agent harness the session runs in, such as `t3`, nonblank     |
| `host`            | text    | optional | the machine or environment the session runs on, nonblank          |
| `started_at`      | text    | required | the instant it started                                            |
| `finished_at`     | text    | optional | the instant it finished; null until then                          |
| `cases`           | JSON    | optional | the cases it tried; set exactly when finished, with at least one  |

- `snapshot` is `{title, reason, drafts}`. Each draft has `rule`, `action`,
  `base_version`, `title`, `wording`, `applies_to`, `why`, and `replaces`, in the
  order the rules joined. The Engine copies it when the check starts, and nothing
  changes it. The text in force beside a draft is the settled version that
  `base_version` names.
- `cases` is a list of `{case, reading, as_intended}`: the situation tried, how the
  wording was read there, and whether that is what the change intends.
- `harness`, `host`, and `session` say where to find the agent that checks, as a task's
  [resume handles](work.md) do. They are declared when the check starts and never
  change. Nothing depends on `harness` or `host`, so a check that names neither is as good
  as one that names both.
- A finished check is never changed or finished again. A check that never finishes
  stays on record and counts for nothing.

### `guidance_finding`

A problem a check found, keyed by `(change_id, check_number, number)`. Numbers count
up from 1 in each check. Findings are written when the check finishes.

| Column                                    | Type    | Null     | Allowed / default                             |
| ----------------------------------------- | ------- | -------- | --------------------------------------------- |
| `change_id`, `check_number`               | text, integer | primary | foreign key to a finished `guidance_check` |
| `number`                                  | integer | primary  | positive                                      |
| `text`                                    | text    | required | the problem, nonblank                         |
| `answer`                                  | text    | optional | `fixed` \| `left_open`; null until answered   |
| `answer_reason`                           | text    | optional | required when `left_open`; null until answered |
| `answer_session`, `answer_caller`         | text    | optional | who answered; the console names no session; null until answered |
| `answered_at`                             | text    | optional | set exactly when answered                     |

- `left_open` says why the wording stays as it is.
- `fixed` says that a later edit dealt with it, with an optional note on how. It is
  refused until the change's
  revision is past the check's, because the text that has the problem is otherwise
  still the text up for approval.
- An answer is given once. Any caller that can draft can answer, the drafting and
  checking sessions included.

### Who may check

A session that edited a change ([Sessions](#sessions)) cannot start a check of it. The console starts no
check, because it has no session. The session is declared by its caller, not proved, so
this stops an agent that checks its own work by habit and not one that gives another name.

A check is finished by the session that started it, through the same
[caller](history.md#callers). The host verifies the caller, so one grant or device
cannot finish a check that another started by giving its session's name. Sessions that
share a grant or a device share a caller, and between them only the declared session
tells. A session that starts a check through a grant cannot finish it from a paired
device: it starts another check there.

Several checks of one change can run at once, so a check that crashed never blocks
the next.

### A change's state

A closed change's state is its lifecycle. An open change's state is derived on every
read from its checks and its latest `sent_back` row, and is never stored.

A check is **current** when its `revision` is the change's and its `number` is above
the one that the latest `sent_back` row names, if there is such a row. The first line
that matches decides:

| State                 | When                                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| `awaiting_operator`   | A current check is finished, and every finding of every check of the change has an answer |
| `being_checked`       | The highest-numbered current check is not finished                           |
| `changed_since_check` | Its highest-numbered finished check read an earlier revision, and its `number` is above the one the latest `sent_back` row names |
| `needs_check`         | Otherwise                                                                    |

- A finding without an answer holds the change back, whichever check found it. Neither
  an edit nor a later clean check covers it: it is answered as `fixed` or `left_open`.
- An unfinished check does not take a change away from the operator. Mimir cannot tell a
  crashed check from a slow one, so the read gives the time it started.
- An edit that moves the [revision](#revision) ends `awaiting_operator` at once.

`awaiting_operator` is the one state that waits on the operator. It puts the change in
the needs-you set and opens an [inbox entry](records.md#inbox_entry) of the kind
`guidance_change`. That kind sorts after `decisions`, stays until the change leaves the
state or the operator dismisses it, and starts with its badge on and its push off. The
change entered the state at the earliest `finished_at` among its current checks or the
latest `answered_at` among its findings, whichever is later. Another clean check
therefore does not reopen an entry the operator dismissed.

## Rulings

The operator rules on a change as one unit. Every ruling names the `revision` the
operator was shown. When the change has moved on, the ruling is refused as a
`conflict` that names the current revision and what changed since: each rule edited,
added, or removed, and the change's title or reason. Nothing is written.

A check is **settled** when it is finished and every finding has an answer. An approval
also names `settled_checks`, the number of settled checks the operator was shown. When
another was settled since, the approval is refused as a `conflict` that names it, because
the operator has not seen what it found or how a finding was answered.

A ruling is held to these in order: the change is open, the revision matches, the state
allows the ruling, and the settled checks match. The first that fails is the refusal,
so an edit made while the operator reads is always refused with what changed.

| Ruling    | From                | What it does                                                          |
| --------- | ------------------- | --------------------------------------------------------------------- |
| Approve   | `awaiting_operator` | Puts every draft in force and closes the change as `approved`. A note is optional |
| Send back | `awaiting_operator` | Keeps the change open with its drafts. Its checks stop counting, so it needs a new one. A reason is required |
| Decline   | any open state      | Closes the change as `declined` and frees its rules. A reason is required |

Approval is one transaction:

- each `add` draft becomes version 1 of its rule, and each `reword` draft the
  version after its `base_version`, with the draft's `replaces`;
- each `retire` draft sets its rule's `retired_at`;
- the drafts close, the change closes, and the guidance number goes up by one;
- the `lifecycle` row is written.

A reader sees all of it or none. Two approvals at the same moment each get their own
guidance number.

There is no undo. To go back, open a change with the earlier wording.

A change that is `awaiting_operator` cannot be withdrawn: the refusal's hint is that the
operator can decline it or send it back.

### The guidance number

`project.guidance_number` counts the project's approvals, from 0. One approval moves
it once, however many rules the change held.

A check that is current still counts after another change is approved. The change's
read lists the changes approved since its highest-numbered finished check started,
which are those with a `guidance_number` above that check's. A check that was sent back
no longer counts here.

## Follow-ups

A change can link the work it calls for, such as a task that brings the code into line
with a new rule. `guidance_follow_up` holds the standing links.

| Column      | Type | Null     | Allowed / default                                             |
| ----------- | ---- | -------- | ------------------------------------------------------------- |
| `change_id` | text | required | foreign key to `guidance_change.id`                           |
| `task`      | text | optional | foreign key to a task in the change's project                 |
| `seed`      | text | optional | foreign key to a seed in any project                          |

Each row names exactly one of `task` and `seed`, and each `(change_id, task)` and
`(change_id, seed)` pair is unique.

- A link can be added or removed in every lifecycle, because work is often filed after
  the ruling. An archived project still refuses it.
- A link gates nothing. It moves no [revision](#revision) and changes no state, check, or
  inbox entry, so linking work never asks for a new check. A ruling is not refused over
  a link that was added or removed while the operator read.
- An edit names no session, and does not make its caller one of the
  [sessions](#sessions) that edited the change. The session that links the work can
  therefore still check the change.
- Links are listed with tasks first, by sequence, then seeds by project key and
  sequence. A read leaves out a record in an archived project and keeps its link.

## Links and tags

These describe a rule in any state. They can be edited at any time, and they
belong to the rule, not to a version or a draft.

- `guidance_tag` holds unique `(rule_id, tag)` pairs, under the same text rules as
  every other tag.
- `guidance_relation` holds unique pairs of rules in one project, stored once with
  the lower sequence in `rule_id` and the higher in `related_id`. Both rules show
  the link. A rule is never related to itself.
- `guidance_source` holds the tasks and artifacts a rule came from: `rule_id` and
  exactly one of `task` and `artifact`, in the rule's project. Each
  `(rule_id, task)` and `(rule_id, artifact)` pair is unique.

## `guidance_history`

An append-only log in insertion order.

| Column       | Type        | Null     | Allowed / default                                             |
| ------------ | ----------- | -------- | ------------------------------------------------------------- |
| `id`         | append-only | primary  | row order                                                     |
| `change_id`  | text        | optional | the change written through; null for an edit outside a change |
| `rule_id`    | text        | optional | the rule written; null for a write to the change alone        |
| `kind`       | text        | required | `lifecycle` \| `member` \| `draft` \| `field` \| `sent_back`  |
| `from_value`, `to_value` | text | optional | what changed; see below                                   |
| `reason`     | text        | optional | the reason or note given with a close, or the reason a change was sent back |
| `session`    | text        | optional | the agent session that made the edit                          |
| `caller`     | text        | optional | the [caller](history.md#callers)                              |
| `at`         | text        | required | the instant of the write                                      |

- `lifecycle`: the change's lifecycle before and after. Opening writes no row.
- `member`: `to_value` is `added` or `removed`.
- `draft`: the draft's `edit` before and after.
- `field`: `from_value` and `to_value` are JSON objects that hold only the edited
  fields of the rule or the change. An edit of a change's follow-ups holds `follow_ups`, the
  linked IDs before and after.
- `sent_back`: `to_value` is the number of the change's latest check at that moment,
  finished or not. That check and every earlier one stop being current.

A check and an answer keep their own caller and times, so they write no row here.

Every row and the write it records commit in one transaction.

### Sessions

Every write to a draft, to the set of rules in a change, or to the change's title or
reason names the agent session that made it. A write from the console is the operator's and names none. From any
other caller, a write without a session is refused. The session is declared by
its caller, not proved. The sessions that edited a change are the distinct
`session` values of its `member`, `draft`, and `field` rows. An edit of its
[follow-ups](#follow-ups) names none.

## Who can write

| Write                                                  | Console | Paired device | `write` or `manage` grant, and `/device/mcp` | Agent run |
| ------------------------------------------------------ | ------- | ------------- | -------------------------------------------- | --------- |
| Open a change, save a draft, add or remove a rule      | yes     | yes           | yes                                          | no        |
| Edit a rule's kind, tags, and links, or a change's title and reason | yes | yes  | yes                                          | no        |
| Link or unlink a change's follow-ups                   | yes     | yes           | yes                                          | no        |
| Withdraw a change                                      | yes     | yes           | yes                                          | no        |
| Start and finish a check                               | no      | yes           | yes                                          | no        |
| Answer a finding                                       | yes     | yes           | yes                                          | no        |
| Approve a change, send it back, or decline it          | yes     | yes           | no                                           | no        |

An archived project refuses every write.

A paired device can rule because the operator's own CLI runs on one. The host cannot
tell the operator from an agent that runs that CLI, so there only the agent's
instructions hold it back. History names the device either way.

## Reads

An ordinary read returns rules in force. A caller asks for anything else by
name, and the answer labels it.

- A list of rules returns those in force unless it asks for `proposed`,
  `retired`, or `all`.
- Reading a rule returns its version in force. Its draft, an earlier version, and
  its history are each asked for. A rule that is not in force answers with its
  state and how to read the rest, without its text.
- Reading a change returns its drafts and checks, because the change is what was asked
  for.
- A search of rules finds those in force. A search of their history finds only the text
  that is not, and labels each hit.
- A rule's history follows its Replaces links back to the rules it took over from, with
  the reason for each change.
- The search of other records, the overview, the packed page, and briefs leave guidance
  out. The overview and the packed page say only how a task
  [stands](task-checks.md#how-a-task-stands); a search result and a brief do not. Reading
  that in full quotes the rules that changed. A task, an artifact, or a decision that quotes a retired rule is still found.
