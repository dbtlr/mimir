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
| `guidanceRules` | `list` with `kind` `rules` | `mimir rules` |
| `guidanceSearch` | `search` with `kind` `rules`, or `rule_history` for text that is not in force | None |
| `guidanceChanges` | `list` with `kind` `changes` | None |
| `guidanceOpen` | `guidance` with `action` `open` | None |
| `guidanceDraft` | `guidance` with `action` `draft` | None |
| `guidanceRemove` | `guidance` with `action` `remove` | None |
| `guidanceEditRule` | `guidance` with `action` `edit_rule` | None |
| `guidanceEditChange` | `guidance` with `action` `edit_change` | None |
| `guidanceFollowUps` | `guidance` with `action` `follow_ups` | None |
| `guidanceWithdraw` | `guidance` with `action` `withdraw` | None |
| `guidanceStartCheck` | `guidance` with `action` `start_check` | None |
| `guidanceFinishCheck` | `guidance` with `action` `finish_check` | None |
| `guidanceAnswer` | `guidance` with `action` `answer` | None |
| `guidanceApprove` | None: the ruling is the operator's | `mimir approve KEY-cN` |
| `guidanceSendBack` | None: the ruling is the operator's | `mimir return KEY-cN` |
| `guidanceDecline` | None: the ruling is the operator's | `mimir decline KEY-cN` |

`inboxRead` and `inboxDismiss` (`mimir read KEY-cN` and `mimir dismiss KEY-cN`) take a
change's ID. Every other verb refuses a rule's or a change's ID as `validation`. An unknown ID,
or one in an archived project, refuses as `not_found`.

## Read a rule

`getGuidanceRule` takes `id` and three optional fields:

- `version`: a settled version's number. The answer labels it when it is not the
  current one.
- `draft: true`: also return the draft an open change holds.
- `history: true`: also return every version, the rules it took over from, and the
  rule's history rows.

The answer has these fields:

| Field | Contents |
| --- | --- |
| `id`, `project_key`, `seq`, `kind`, `state`, `created_at`, `updated_at`, `retired_at` | The rule |
| `guidance_number` | The project's [guidance number](../schema/guidance.md#the-guidance-number) at the read |
| `current_version` | The highest version's number, or null for a proposed rule |
| `version` | The version asked for, else the one in force: `version`, `title`, `wording`, `applies_to`, `why`, `replaces`, `change_id`, `settled_at`. Null for a proposed or retired rule read without a `version` |
| `held_by` | The open change that holds the rule, or null |
| `tags`, `related`, `sources` | Tags in text order, related rule IDs by sequence, then source tasks and artifacts by ID |
| `draft` | Only with `draft`: the held draft, or null |
| `versions` | Only with `history`: newest first. Each has the fields of `version`, and `reason`, the reason of the change that settled it |
| `retired_by` | Only with `history`: for a retired rule, the `change` that retired it and its `reason`, or null when an import carried the retirement without one. Null for any other rule |
| `lineage` | Only with `history`: the rules it took over from, as below |
| `history` | Only with `history`: its rows in insertion order |

`lineage` follows Replaces links back from every version of the rule, and from every
version of each rule it reaches, nearest first and each rule once. Each entry has `id`,
`title`, `state`, `replaced_by` (the rule that took over from it), `versions`, and
`retired_by`, with the wording in `versions`.

`held_by` says that a draft exists without quoting it. Text output labels anything
not in force: `draft`, `replaced by v3` with the number of the current version, or
`retired`.

## Read a change

`getGuidanceChange` takes `id` and an optional `history: true`. It returns `id`,
`project_key`, `seq`, `title`, `reason`, `lifecycle`, `state`, `revision`,
`guidance_number`, `outcome_reason`, `created_at`, `updated_at`, `sessions`, `drafts`,
`checks`, `settled_checks`, `sent_back`, `approved_since`, and `follow_ups`. `state` is the
[derived state](../schema/guidance.md#a-changes-state). `sessions` lists the distinct
sessions that edited it, first edit first. `drafts` lists its rules in the order
they joined: for an open change the held ones, and for a closed change the ones it
closed with. Each has `rule`, `action`, `base_version`, `title`, `wording`,
`applies_to`, `why`, `replaces`, `edit`, `state`, `created_at`, and `updated_at`.
With `history`, the answer adds the change's rows as `history`, its removed drafts as
`removed_drafts`, and each check's `snapshot`.

| Field | Contents |
| --- | --- |
| `checks` | Highest number first. Each has `number`, `revision`, `guidance_number`, `current`, `session`, `caller`, `harness`, `host`, `started_at`, `finished_at`, `cases`, and `findings`. `current` says whether it still counts. `cases` is null until it finishes |
| `findings` | In order, each with `number`, `text`, `answer`, `answer_reason`, `answer_session`, `answer_caller`, and `answered_at` |
| `settled_checks` | How many of its checks are finished with an answer to every finding. An approval names it |
| `sent_back` | The latest time it was sent back: `at`, `reason`, and `check`, the last check that stopped counting. Null when it never was |
| `follow_ups` | The [work the change calls for](../schema/guidance.md#follow-ups), tasks first. Each has `id`, `title`, and `status`: a task's derived status word, or a seed's lifecycle. A record in an archived project is left out |
| `approved_since` | For an open change with a finished check that was not sent back, the changes approved since the highest-numbered one started, oldest first: `change`, `guidance_number`, and `rules`. Otherwise empty |

An answer to an [access grant](../guides/access-grants.md#know-what-each-level-can-do) hides the ID, title, and
status of a follow-up in a project the grant does not cover, as a delivery's does. It hides the
ID in the `history` rows too, in the values before and after.

Text output leads with the state in words, and says who checked which revision, with the
check's harness and host when it has them. It prints `follow-up: <id> <status> <title>` for
each follow-up it lists. A
change in `needs_check` whose current check has finished lacks only answers, so its text
reads "checked, with findings to answer", as does the refusal of a ruling on it. Each
draft of an approved change is labelled with what it became, `settled as v2` or
`retired`, and any other draft `draft`. A list
row has no checks to tell the two apart, so it reads "needs a check or an answer".

## List rules and changes

`guidanceRules` takes `project` and optional `state` (`in_force` by default,
`proposed`, `retired`, or `all`), `kind`, `tag`, `related` (a rule's ID: only the rules
related to it), and `replaces` (a rule's ID: only the rules whose current version took
over from it). It returns the project's `guidance_number` and `rules`. Each row has `id`, `kind`,
`state`, `title`, `applies_to`, `current_version`, `settled_at`, `held_by`, and
`tags`, without the wording. A proposed rule's `title` and `applies_to` come from
its latest draft. On the `list` tool `kind` picks the list, so the filter is
`ruleKind`. Rows sort by kind (principle, architecture, product, branding),
then by sequence.

`mimir rules` takes each of these as an option, with the clone's bound project by default:

```sh
mimir rules
mimir rules -p AUR --kind architecture --tag parser
mimir rules --state all -f json
```

Its text gives each rule's ID, version, state, kind, title, and what it applies to, then when
it was settled, the change that holds it, and its tags, where it has them. `json`
adds `total`, how many rules it lists, to the answer. `jsonl` is one rule on each line, and
`ids` is one ID on each line.

`guidanceChanges` takes `project` and an optional `lifecycle` (`open` by default,
any other, or `all`). Each row has `id`, `title`, `lifecycle`, `state`, `revision`,
`rules` (their IDs), `created_at`, and `updated_at`, oldest first.

## Search rules

`guidanceSearch` takes `project`, `query`, and optional `history` and `limit` (1 to 100,
20 by default). It returns the project's `guidance_number`, `hits`, `total`, which
counts every hit and not only the ones returned, and `rules_in_force`, how many rules
the project has in force.

Without `history` it finds rules in force, and nothing else. With `history: true` it
finds only text that is not in force: replaced versions, every version of a retired rule, and
drafts that never took effect, whether their change is open, declined, or withdrawn, or
let the rule go. No other read searches that text.

A hit is one text of one rule:

| Field | Contents |
| --- | --- |
| `rule`, `kind`, `title`, `applies_to` | The rule, with the title and Applies to of that text |
| `version` | Its version, or null for a draft |
| `current_version` | The rule's highest version, or null for a proposed rule |
| `status` | `in_force`, `replaced`, `retired`, or `draft` |
| `change` | The change that settled the version, or that holds or held the draft |
| `match` | `title` or `text` |
| `snippet` | For a `text` match, plain text around the first matched word, or from the start when the word stands only in markup, such as a code block. It is an excerpt of Applies to, the wording, and the reason for existing, run together |

A text matches when its title contains every term of the query, or when its title,
Applies to, wording, and reason for existing together hold every word whole. Title
matches come first, then rules by kind and sequence, then the newest text of a rule. A
query word with a letter outside ASCII, such as `naïve`, or with a typographic
apostrophe is looked for only in titles, and on SQLite a title's own capital outside
ASCII, such as `É`, matches no query. The `list` of rules shows them all.

A snippet can hold all of a short rule, but it does not mark where the wording ends, so it
is not the rule: read the rule for its wording, with its `version`, or with
`draft` for the draft an open change holds. A draft that no open change holds is read
in its `change`, with `history`.

Text output gives the guidance number, names each hit with its version, such as
`AUR-g7 v2`, and labels a hit that is not in force as every other read does. When nothing matches, it says how many rules
are in force and names the reads that list them and the others.

The [record search](selection.md#search-by-id-or-text) leaves guidance out, and so do the
overview, the packed page, briefs, and every read of work. The overview, the
packed page, and each read that returns a task as a node say only
[how it stands](task-checks.md#on-every-task). A search result and a brief do not say it. The
rules that changed since a task's check are quoted in [the read made for that](task-checks.md#read-how-a-task-stands).

## Write

Every write returns the whole change, except `guidanceEditRule`, which returns the
rule. The answer carries each draft's `edit`, which the next save needs.

| Method | Takes |
| --- | --- |
| `guidanceOpen` | `project`, `title`, `reason`, `drafts` (one or more), `session` |
| `guidanceDraft` | `id` (the change), `draft`, `session` |
| `guidanceRemove` | `id` (the change), `rule`, `session` |
| `guidanceEditRule` | `id` (the rule) and any of `kind`, `tag`, `untag`, `relate`, `unrelate`, `source`, `unsource` |
| `guidanceEditChange` | `id` (the change), `revision` (the one that was read), `title`, `reason`, or both, and `session` |
| `guidanceWithdraw` | `id` (the change), `reason` |
| `guidanceFollowUps` | `id` (the change), and `follow_ups`, `unfollow_ups`, or both: the IDs of the tasks and seeds to link and unlink |
| `guidanceStartCheck` | `id` (the change), `session`, and optional `harness` and `host` |
| `guidanceFinishCheck` | `id` (the change), `check` (its number), `cases` (one or more), `findings` (none or more texts), `session` |
| `guidanceAnswer` | `id` (the change), `check`, `finding` (its number), `answer` (`fixed` or `left_open`), `reason` (required for `left_open`, a note on `fixed`), `session` |
| `guidanceApprove` | `id` (the change), `revision`, `settled_checks`, and optional `note` |
| `guidanceSendBack` | `id` (the change), `revision`, `reason` |
| `guidanceDecline` | `id` (the change), `revision`, `reason` |

A `draft` is one of these:

- **Add a rule:** `action: "add"`, `kind`, `title`, `wording`, `applies_to`, `why`, and
  optional `replaces`, `tags`, `related`, and `sources`. The answer has the new
  rule's ID.
- **Draft a proposed rule again:** `action: "add"`, `rule`, and the fields that
  change, once no open change holds it. The rest start from its latest draft. Its
  kind, tags, and links stay as they are; `guidanceEditRule` changes them.
- **Reword a rule:** `action: "reword"`, `rule`, `base_version`, and the fields that
  change. The rest start from the version in force.
- **Retire a rule:** `action: "retire"`, `rule`, and `base_version`.
- **Save over a draft:** `rule`, `edit`, and the fields that change. `edit` is the
  number of the draft that was read, and it is required once the change holds the
  rule. `replaces: null` clears it. An `action` of `retire` or `reword` switches the
  draft: `retire` takes no other field and clears the text, and `reword` starts the
  fields it omits from the version in force.

`base_version` is the number of the version in force that was read, the rule's
`current_version`. It is required when a `reword` or a `retire` joins a change, in
`guidanceOpen` and `guidanceDraft` alike. No other draft takes it: a new or proposed rule
has no version, and a save over a draft names its `edit`.

`guidanceEditChange` is refused when a field it would change was edited after the
`revision` it names. An edit of anything else in the change since then does not refuse it.

`guidanceOpen` writes the change and all its drafts, or nothing. `session` is
required except from the console, which must leave it out
([Sessions](../schema/guidance.md#sessions)).

### Link the work that follows

`guidanceFollowUps` writes every link and unlink it names, or nothing. It takes a change
in any lifecycle and no `session`. The answer is the whole change, with its `revision` and
`state` as they were.

### Check a change

1. `guidanceStartCheck` answers with the change as the check will be held to it. The
   new check is first in `checks`, and its `number` is what the next call names. In T3,
   `session` is the thread's ID, `harness` is `t3`, and `host` is the environment's ID.
   With all three, a console whose host has T3 Code set up links to the thread.
2. The reader tries the drafts on cases, and reads the rules in force that they touch.
3. `guidanceFinishCheck` records the cases and findings. It takes the `session` that
   started the check, through the same grant or device. A check of text that has since
   moved on is still recorded, and `current` is false.

A case that was not read as intended needs at least one finding, so that the problem
has an answer before the change reaches the operator.

### Rule on a change from the CLI

`mimir get KEY-cN` prints the drafts, the checks, and the revision. Each ruling takes
the revision, and an approval also takes how many checks were settled:

```sh
mimir approve AUR-c1 --revision 4 --checks 2
mimir return AUR-c1 "Say which parsers" --revision 4
mimir decline AUR-c1 "Too broad" --revision 4
```

`approve` takes an optional note as its words. A ruling that
leaves out a number it takes is a usage error whose hint is the read. `return` and `decline` keep what they do on a task and a
delivery.

## Refusals

| Case | Code | The refusal says |
| --- | --- | --- |
| Another open change holds the rule | `conflict` | Which change, and how long it has been open. Its hint is to add the edit there or wait |
| `edit` is not the draft's current one | `conflict` | The current `edit`, with the draft's full text in the hint |
| `edit` is missing for a rule the change holds | `validation` | The same as an `edit` that is not current |
| `base_version` is not the version in force | `conflict` | The version in force, with its full text in the hint |
| `base_version` is missing for a `reword` or a `retire` that joins a change | `validation` | The same as a `base_version` that is not in force |
| `base_version` on any other draft | `validation` | Its hint is to leave it out |
| An edit that would change a title or reason that was edited after the `revision` it names, or any change over a `revision` the change has not reached | `conflict` | The current `revision` and which of the two were edited, with the change's title and reason in the hint |
| The change is closed | `conflict` | Its lifecycle. Its hint is to open a new change |
| A change's only rule is removed | `validation` | Its hint is to withdraw the change |
| No `session`, or one from the console | `validation` | Which of the two it was |
| A retired rule is reworded or retired | `validation` | Its hint is to add a rule that replaces it |
| `replaces` names a rule that stays in force | `validation` | Its hint is to retire that rule in the same change |
| A proposed rule is reworded or retired | `validation` | Its hint is to draft it with `add` |
| A rule is removed, or switched from `retire` to `reword`, while a draft beside it replaces it | `validation` | Which draft names it |
| A ruling names another `revision` | `conflict` | The current one, and which rules or fields changed since |
| Approve or send back in a state other than `awaiting_operator` | `conflict` | The state, and what it still needs: a check, or an answer to a named finding |
| An approval names another number of `settled_checks` | `conflict` | Each check that was settled since. Its hint is to read the change again |
| Withdraw a change that is `awaiting_operator` | `conflict` | Its hint is to ask the operator to decline it or send it back |
| A check started by a session that edited the change, or by the console | `validation` | Which of the two it was. Its hint is to use a fresh session |
| A check finished by another session, or through another grant or device | `validation` | The caller and the session that started it |
| A check finished twice, or a finding answered twice | `conflict` | When it was finished or answered |
| A case not read as intended, with no finding | `validation` | Which case |
| `fixed` while the check's revision is still the change's | `validation` | Its hint is to edit the draft, or leave the finding open with a reason |
| A check or a finding that does not exist | `not_found` | Its number |
| A blank `harness` or `host` | `validation` | Which field |
| A follow-up that does not exist, or whose project is archived | `not_found` | Its ID |
| A follow-up that is not a task or seed, or a task in another project | `validation` | Its ID and what it is |
| A link that already stands, an unlink of one that does not, an ID named twice, or no ID at all | `validation` | The ID, or that one is needed |

A ruling that could be refused for more than one of these is refused for the first: the
change is closed, the revision differs, the state does not allow it, or another check
was settled.

A draft of a rule that the change already holds is refused for its `edit` before its
`base_version`. When two sessions add the same rule to one change, the second is therefore
answered with the draft that the first one saved.
