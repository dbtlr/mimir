# Decisions, briefs, and checklists

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Decisions

`decide`, `confirm`, `overturn`, `update KEY-qN`, and `get KEY-qN` return the full
decision record: id, project_key, seq, question, options, option_details,
recommended, taken, class, why, delivery, lifecycle, overturn_option,
outcome_note, created_at, updated_at, tasks, and history. Options retain input
order; tasks read in task sequence order; history reads in insertion order.
`option_details` is a list aligned with `options`, as long as it: entry N is
option N's detail, or null when that option has none, so a decision without
details reads as a list of nulls. Records and table output print a detail only
inside the Options block, under its option, never as a field line of its own. Each history row carries
kind, from_value, to_value, reason, task, at, and caller. Task `get` adds `decisions`, a
list of id/lifecycle pairs in decision sequence order. Other task reads omit it.

`decisions` returns `{ decisions, total }` in JSON, one full decision per line
in JSONL, and decision ids in `ids`. Records and table formats show full records.
It reads one project (`-p/--project`, otherwise the clone binding), oldest first
by sequence. `--status provisional|confirmed|overturned|all` defaults to
`provisional`. Repeatable `--class` selects alternative classes. `--delivery`
selects an existing same-project delivery link, including a terminal delivery; `--linked` requires at least one linked task whose
lifecycle is not `abandoned`, including done tasks. Filters combine with AND.
The cap query is `decisions --class product --class architecture --linked`,
narrowed with `--delivery` for a delivery cap. Unknown and archived projects
refuse as `not_found`.

Engine `decisions` accepts strict input with `project`, optional `status`,
`classes`, `delivery`, and `linked: true`. Omit `linked` to leave links unfiltered; `false` refuses validation. Engine dates remain `Date` values; CLI
`json` dates are ISO instants, and MCP prints them in the caller's zone. Overview adds `provisionalDecisions` in Engine and
`provisional_decisions` in CLI JSON: the count of every provisional
decision in the project, without cap filters. Records render the count with a
`mimir decisions` follow-up command.

## Briefs

`get KEY-bN` returns one saved
daily brief: id, project_key, seq, model, page_read_at, saved_at, read_at, and
pieces. `read_at` is null while the brief is unread. Each piece carries title,
theme, brief, action_statement, action_prompt, and related_records; both action
fields are null when a piece only asks for attention. Pieces read in the order
the writer returned them. Records output prints the facts one per line, with
instants in the caller's zone and a null `read_at` left out, then the numbered
pieces; `json` and `jsonl` print the record with ISO-8601 UTC instants; `ids`
prints the id. An unknown id, or a brief of an archived project, refuses as
`not_found`. Every verb other than `get`, `read`, and `dismiss` refuses a
`KEY-bN` id as a validation error that names those three. A brief cannot be
cited in another brief.

The CLI and MCP expose `getBrief` through `get`, and mark a brief read or
dismissed through `read` and `dismiss`. The host also uses
`latestBrief`, `markBriefRead`, and `saveBrief`. An unread brief is a row of the
[inbox reads](reports.md#inbox), a brief's strip is `console.briefChanges`, and the
records it cites are `console.briefRecords`. Engine
dates are `Date` values; CLI `json` dates are ISO instants, and MCP prints them
in the caller's zone.

The host also reads `packedPage` with `project` and `timeZone`. Its
result contains `project`, `markdown`, `bytes`, and `shortened`. The packed
page has ten sections and a 150,000-byte cap. Unknown or archived projects
and invalid time zones fail. There is no CLI or MCP command for this read.
See [development fixtures](../guides/development-fixtures.md) for local checks.

## Checklist items

`item add`, `item check`, and `item drop`
each return the task's whole checklist in number order, in the same shape:

```json
{ "task": "MMR-12",
  "items": [ { "number": 1, "content": "…", "state": "dropped",
               "reason": "Covered by MMR-14",
               "created_at": "2026-11-16T09:00:00.000Z",
               "settled_at": "2026-11-16T10:00:00.000Z" } ] }
```

`state` is `open`, `checked`, or `dropped`. `reason` and `settled_at` are `null`
when the record has none. `json` and `jsonl` print that object, `ids` prints the
task id, and `records` and `table` show the one item the subcommand changed as
`MMR-12 item 3. open: …`. The Engine methods `itemAdd`, `itemCheck`, and
`itemDrop` return the same object with `Date` instants, and the MCP tools
`item_add`, `item_check`, and `item_drop` answer the `records` view. The item
number is a positive whole number; the CLI refuses any other as a usage error
before the store opens, and the Engine refuses it as `validation`.

A task's `get` carries its items in number order. `json` and `jsonl` always
include `items`, an array of the item fields without `task`, empty when the task
has none; a phase, initiative, or project `get` has no `items` key. `records`
shows one line with the count by state (`2 open · 1 checked · 1 dropped`, no
line when there are no items), and `--col items` expands it to one line per item,
`2. dropped: content (reason)`. No list, overview, or board read counts items.
