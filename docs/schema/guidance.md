# Guidance

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

Guidance is what a project has settled for all of its work: a principle, an
architecture constraint, a product rule, or a branding rule. Each piece is a
**rule** with frozen, numbered versions. Agents and the operator revise rules
through a **change**, which holds one draft for each rule it touches. A draft
never alters the version in force.

Guidance is separate from [decisions](deliveries.md), artifacts, and
Scratchpads, and shares no table with them. No Engine method puts a draft in
force yet, so on a board a rule stays proposed. Import can carry settled
versions.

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
| `outcome_reason` | text    | optional | required when declined or withdrawn, null while open             |
| `created_at`     | text    | required | the instant it opened                                            |
| `updated_at`     | text    | required | the last write to the change or a draft in it                    |

Every lifecycle but `open` is final, and a closed change refuses every write.
`declined` means the operator said no. `withdrawn` means the change was taken
back without a ruling. No method sets `approved` yet.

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

It never goes down or returns to an earlier value, so restoring earlier wording
gives a new revision.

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
| `kind`       | text        | required | `lifecycle` \| `member` \| `draft` \| `field`                 |
| `from_value`, `to_value` | text | optional | what changed; see below                                   |
| `reason`     | text        | optional | the reason given with a close                                 |
| `session`    | text        | optional | the agent session that made the edit                          |
| `caller`     | text        | optional | the [caller](history.md#callers)                              |
| `at`         | text        | required | the instant of the write                                      |

- `lifecycle`: the change's lifecycle before and after. Opening writes no row.
- `member`: `to_value` is `added` or `removed`.
- `draft`: the draft's `edit` before and after.
- `field`: `from_value` and `to_value` are JSON objects that hold only the edited
  fields of the rule or the change.

Every row and the write it records commit in one transaction.

### Sessions

Every write to a draft or to the set of rules in a change names the agent session
that made it. A write from the console is the operator's and names none. From any
other caller, a write without a session is refused. The session is declared by
its caller, not proved. The sessions that edited a change are the distinct
`session` values of its `member` and `draft` rows.

## Who can write

| Write                                                  | Console | Paired device | `write` or `manage` grant, and `/device/mcp` | Agent run |
| ------------------------------------------------------ | ------- | ------------- | -------------------------------------------- | --------- |
| Open a change, save a draft, add or remove a rule      | yes     | yes           | yes                                          | no        |
| Edit a rule's kind, tags, and links, or a change's title and reason | yes | yes  | yes                                          | no        |
| Withdraw a change                                      | yes     | yes           | yes                                          | no        |
| Decline a change                                       | yes     | yes           | no                                           | no        |

An archived project refuses every write.

## Reads

An ordinary read returns rules in force. A caller asks for anything else by
name, and the answer labels it.

- A list of rules returns those in force unless it asks for `proposed`,
  `retired`, or `all`.
- Reading a rule returns its version in force. Its draft, an earlier version, and
  its history are each asked for. A rule that is not in force answers with its
  state and how to read the rest, without its text.
- Reading a change returns its drafts, because the change is what was asked for.
- Search, the overview, the packed page, and briefs leave guidance out.
