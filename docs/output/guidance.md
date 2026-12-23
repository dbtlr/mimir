# Guidance: rules and changes

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

A rule is `KEY-gN` and a change is `KEY-cN`. The [schema reference](../schema/guidance.md)
defines their fields, states, and refusals. This page covers what each read and
write takes and returns.

## Where to call it

| Engine method | MCP tool | CLI |
| --- | --- | --- |
| `getGuidanceRule` | `get` with a rule's ID | `mimir get KEY-gN` |
| `getGuidanceChange` | `get` with a change's ID | `mimir get KEY-cN` |
| `guidanceRules` | `list` with `kind` `rules` | None |
| `guidanceChanges` | `list` with `kind` `changes` | None |
| `guidanceOpen` | `guidance` with `action` `open` | None |
| `guidanceDraft` | `guidance` with `action` `draft` | None |
| `guidanceRemove` | `guidance` with `action` `remove` | None |
| `guidanceEditRule` | `guidance` with `action` `edit_rule` | None |
| `guidanceEditChange` | `guidance` with `action` `edit_change` | None |
| `guidanceWithdraw` | `guidance` with `action` `withdraw` | None |
| `guidanceDecline` | None: the ruling is the operator's | None |

Every other verb refuses a rule's or a change's ID as `validation`. An unknown ID,
or one in an archived project, refuses as `not_found`.

## Read a rule

`getGuidanceRule` takes `id` and three optional fields:

- `version`: a settled version's number. The answer labels it when it is not the
  current one.
- `draft: true`: also return the draft an open change holds.
- `history: true`: also return every version and the rule's history rows.

The answer has these fields:

| Field | Contents |
| --- | --- |
| `id`, `project_key`, `seq`, `kind`, `state`, `created_at`, `updated_at`, `retired_at` | The rule |
| `current_version` | The highest version's number, or null for a proposed rule |
| `version` | The version asked for, else the one in force: `version`, `title`, `wording`, `applies_to`, `why`, `replaces`, `change_id`, `settled_at`. Null for a proposed or retired rule read without a `version` |
| `held_by` | The open change that holds the rule, or null |
| `tags`, `related`, `sources` | Tags in text order, related rule IDs by sequence, then source tasks and artifacts by ID |
| `draft` | Only with `draft`: the held draft, or null |
| `versions`, `history` | Only with `history`: newest version first, and history in insertion order |

`held_by` says that a draft exists without quoting it. Text output labels anything
not in force: `draft`, `replaced by v3` with the number of the current version, or
`retired`.

## Read a change

`getGuidanceChange` takes `id` and an optional `history: true`. It returns `id`,
`project_key`, `seq`, `title`, `reason`, `lifecycle`, `revision`, `outcome_reason`,
`created_at`, `updated_at`, `sessions`, and `drafts`. `sessions` lists the distinct
sessions that edited it, first edit first. `drafts` lists its rules in the order
they joined: for an open change the held ones, and for a closed change the ones it
closed with. Each has `rule`, `action`, `base_version`, `title`, `wording`,
`applies_to`, `why`, `replaces`, `edit`, `state`, `created_at`, and `updated_at`.
With `history`, the answer adds the change's rows as `history` and its removed drafts as
`removed_drafts`.

## List rules and changes

`guidanceRules` takes `project` and optional `state` (`in_force` by default,
`proposed`, `retired`, or `all`), `kind`, and `tag`. Each row has `id`, `kind`,
`state`, `title`, `applies_to`, `current_version`, `settled_at`, `held_by`, and
`tags`, without the wording. A proposed rule's `title` and `applies_to` come from
its latest draft. On the `list` tool `kind` picks the list, so the filter is
`ruleKind`. Rows sort by kind (principle, architecture, product, branding),
then by sequence.

`guidanceChanges` takes `project` and an optional `lifecycle` (`open` by default,
any other, or `all`). Each row has `id`, `title`, `lifecycle`, `revision`, `rules` (their IDs),
`created_at`, and `updated_at`, oldest first.

## Write

Every write returns the whole change, except `guidanceEditRule`, which returns the
rule. The answer carries each draft's `edit`, which the next save needs.

| Method | Takes |
| --- | --- |
| `guidanceOpen` | `project`, `title`, `reason`, `drafts` (one or more), `session` |
| `guidanceDraft` | `id` (the change), `draft`, `session` |
| `guidanceRemove` | `id` (the change), `rule`, `session` |
| `guidanceEditRule` | `id` (the rule) and any of `kind`, `tag`, `untag`, `relate`, `unrelate`, `source`, `unsource` |
| `guidanceEditChange` | `id` (the change) and `title`, `reason`, or both |
| `guidanceWithdraw` | `id` (the change), `reason` |
| `guidanceDecline` | `id` (the change), `reason` |

A `draft` is one of these:

- **Add a rule:** `action: "add"`, `kind`, `title`, `wording`, `applies_to`, `why`, and
  optional `replaces`, `tags`, `related`, and `sources`. The answer has the new
  rule's ID.
- **Draft a proposed rule again:** `action: "add"`, `rule`, and the fields that
  change, once no open change holds it. The rest start from its latest draft. Its
  kind, tags, and links stay as they are; `guidanceEditRule` changes them.
- **Reword a rule:** `action: "reword"`, `rule`, and the fields that change. The rest
  start from the version in force.
- **Retire a rule:** `action: "retire"` and `rule`.
- **Save over a draft:** `rule`, `edit`, and the fields that change. `edit` is the
  number of the draft that was read, and it is required once the change holds the
  rule. `replaces: null` clears it. An `action` of `retire` or `reword` switches the
  draft: `retire` takes no other field and clears the text, and `reword` starts the
  fields it omits from the version in force.

`guidanceOpen` writes the change and all its drafts, or nothing. `session` is
required except from the console, which must leave it out
([Sessions](../schema/guidance.md#sessions)).

## Refusals

| Case | Code | The refusal says |
| --- | --- | --- |
| Another open change holds the rule | `conflict` | Which change, and how long it has been open. Its hint is to add the edit there or wait |
| `edit` is older than the draft | `conflict` | The current `edit`, with the draft's full text in the hint |
| `edit` is missing for a rule the change holds | `validation` | The same as an older `edit` |
| The change is closed | `conflict` | Its lifecycle. Its hint is to open a new change |
| A change's only rule is removed | `validation` | Its hint is to withdraw the change |
| No `session`, or one from the console | `validation` | Which of the two it was |
| A retired rule is reworded or retired | `validation` | Its hint is to add a rule that replaces it |
| `replaces` names a rule that stays in force | `validation` | Its hint is to retire that rule in the same change |
| A proposed rule is reworded or retired | `validation` | Its hint is to draft it with `add` |
| A rule is removed, or switched from `retire` to `reword`, while a draft beside it replaces it | `validation` | Which draft names it |
