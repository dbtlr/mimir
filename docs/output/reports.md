# Board and console reports

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Overview

`mimir overview` reads the bound project or one named by `-s KEY`.
It prints records in a terminal and JSON in a pipe. Use `-f records`,
`-f json`, or `-f jsonl` to choose explicitly. JSONL writes the report
as one object on one line.

The report is one object. `in_flight` lists all active work. `next`,
`awaiting`, and `active_scratchpads` show up to five rows each with the
full count. Awaiting tasks include `awaiting_on`. Recent sessions are
bounded and report only the number shown.

The styled `tree` and `overview` views collapse whitespace in compact rows
so each title fits on one line. Overview direction prose keeps its line breaks.

`hygiene` counts untriaged Seeds, blocked tasks, and stale tasks, with
short lists under `listings`. Parked Seeds have a count only.
`direction` includes the project and up to five containers. Each entry
shows the first paragraph up to 600 characters. Use `mimir get ID` to
read the full text.

This example omits some fields and rows.

```json
{
  "active_scratchpads": {
    "count": 1,
    "scratchpads": [
      {
        "id": "123e4567-e89b-42d3-a456-426614174000",
        "project": "MMR",
        "title": "Console parity",
        "linked_work": ["MMR-332"],
        "state": "active",
        "open_agenda": 2,
        "updated_at": "2026-08-04T12:00:00.000Z"
      }
    ]
  },
  "awaiting": {
    "count": 12,
    "tasks": [{ "id": "MMR-9", "status": "awaiting", "awaiting_on": ["MMR-2", "MMR-3"] }]
  },
  "hygiene": { "blocked": 1, "parked_seeds": 1, "stale": 2, "untriaged": 3 },
  "in_flight": {
    "count": 2,
    "tasks": [{ "id": "MMR-16", "status": "in_progress" }]
  },
  "next": { "count": 8, "tasks": [{ "id": "MMR-23", "status": "ready" }] },
  "project": {
    "distribution": { "ready": 8, "done": 5 },
    "id": "MMR",
    "status": "in_progress"
  }
}
```

The MCP `overview` tool answers the `records` view; the Engine's `console.overview`
returns the same report with camelCase fields and `Date` instants, except that
its `direction` carries each narrative whole.

## Project work

The Engine's `console.projectWork` (by project key) and `console.nodeWork` (by
node id) return the console work page for a project, or for an initiative or
phase and its whole subtree. A task id is refused (`validation`); an unknown or
archived id is `not_found`. Both **require `timeZone`**, the caller's IANA zone,
and refuse a missing or unknown zone with `validation`: it decides where the
`shipped` days begin and end, and there is no fallback zone. The page
has no CLI or MCP form yet. The field names below are the report's snake_case
specification names; the Engine returns them in camelCase (`needsYou`,
`goingCold`, `startedAt`, `submittedAt`) with `Date` instants.

The envelope is one composite object. Rows are tasks (`needs_you` also holds delivery, decision, and guidance change rows), and no section is
capped. A row appears in the first section that claims it: `now`, `needs_you`,
`frontier`, `shipped`. `going_cold` is the one exception and repeats tasks the
other sections show. Parked tasks have no row. Every task row is the lean node
object `list`/`next` emit with the section's fields folded on, and carries
`stale` (true once the task is past the stale threshold; a finished task is
never stale, so it is always false on `shipped` rows).

- `scope`: `{ kind, id, title }`, where `kind` is `project`, `initiative`, or `phase`.
- `now`: queued, in-progress, and under-review tasks. Adds `started_at` (the latest queue, start, or reopen),
  `submitted_at` (the latest submit for a task under review or staged, otherwise `null`; also `null`
  when that submit's logged time is no instant, as an imported board can hold),
  `latest_note` (`{ content, created_at }` or `null`), and `scratchpads`
  (`[{ id, title }]`, the active Scratchpads anchored to the task). The agent
  context (`harness`, `session`, optional `worker_harness`/`worker_session`, `branch`, `host`, `external_ref`) is on the
  task object.
- `needs_you`: rows of four kinds, told apart by `kind`. A `delivery` row is
  a delivery stopped on `you`. A `decision` row is a provisional decision, with
  `work_built_on_it`. A `task` row is a block owned by `you` or a todo task
  whose grooming is `needs_answers`; a task under review is in `now`, not
  here. A task row adds `reason` (`blocked` or `needs_answers`) and `question`
  (the task's latest note for `needs_answers`, otherwise `null`). A
  `guidance_change` row is a change that awaits the operator's ruling, as
  `change: { id, project, seq, title, revision, rules, awaiting_since }`, where `rules`
  holds the IDs of its rules. It belongs to the project, so a phase's or an
  initiative's report leaves it out. Rows come in
  six ranks: deliveries stopped on `you`, decisions with work built on them, blocks,
  guidance changes, questions, then the other decisions. Within a rank they run newest first,
  then lowest sequence, then project.
- `frontier`: todo, un-held tasks, plus the blocked-on-others list. `runnable`
  and `next_to_unlock` hold groomed tasks that are ready or await only
  prerequisites that are in progress, under review, staged, or ready.
  - `runnable`: groomed, ready, and ranked, in `next` order. A groomed, ready
    task with no rank has no row, as `next` omits it.
  - `next_to_unlock`: `[{ prerequisite: { id, title, status }, tasks }]`, groomed
    tasks grouped by the prerequisite they wait on. A task waiting on several
    prerequisites appears under each.
  - `to_groom`: every task whose grooming is `not_groomed` and that is ready
    or awaiting, at any distance from startable, in rank order.
  - Every `runnable`, `next_to_unlock`, and `to_groom` row adds `awaiting_on`,
    the unsettled prerequisite ids (empty when ready).
  - `waiting_on_others`: tasks blocked with a block owner of `others`, started or
    not, oldest `updated_at` first (blocking clears rank). Adds `block_reason`
    (the task's hold reason, also on the row as `hold_reason`).
- `shipped`: tasks done or abandoned in the last seven calendar days, today
  included, in the caller's zone; newest first. Adds `finished_at` and
  `abandon_reason` (`null` for a done task).
- `going_cold`: every stale task in scope, oldest `updated_at` first, including
  tasks an earlier section shows; each row has `stale: true`.

## Cross-project review

The Engine's `console.review` returns the console's cross-project review across
every active project (archived projects contribute nothing). It has no CLI or MCP
form. `timeZone` is required, as on the work reads: it is the caller's IANA zone
and places the `shipped` window. A missing or unknown zone is a `validation`
refusal. Field names follow the work page's convention above.

- `needs_you`: per project with any, the work page's `needs_you` rows (tasks,
  deliveries stopped on `you`, decisions, and guidance changes), projects in urgency order (leading
  reason, then newest, then key).
- `needs_you_facts`: what the Needs you deck shows that the rows do not carry:
  each shown delivery's title and phase; each decision bundle's linked tasks
  that are not abandoned, and `at_milestone`, whether its delivery is at its
  milestone (`false` for decisions with no delivery); and, for each task row,
  `held_up` and `awaiting_on`. `held_up` lists the ids of the distinct
  unfinished tasks that wait on a task blocked on `you`. It is empty when the
  task holds up work only through its delivery or its priority, or when all that
  waits is a phase or initiative with no unfinished tasks, and `null` when
  it holds up none and for a question. `awaiting_on` lists the ids of a
  question's unsettled prerequisites, and is empty for a blocked task. The
  [inbox](#inbox) derives the same facts by the same rules, for the entries it
  lists alone; these stand whether or not an entry was read or dismissed.
- `queue`: every needs-you member as `{ kind, id }`, `kind` one of `delivery`,
  `decision`, `guidance_change`, or `task`, in the shared focus-queue order across projects.
- `now`, `shipped`: the work page's `now` and `shipped` rows across every
  active project. One set of section rules and row builders serves both, so a
  project's rows here equal its work report's rows. Across projects, `now`
  lists the latest move first (a review's `submitted_at`, otherwise its
  `started_at`) and `shipped` lists the newest first. Every row adds `project`,
  the project key.
- `projects`: every active project, pinned first, then newest `last_activity_at`
  first, then key. Each carries `key`, `name`, and counts: `needs_you`,
  `in_flight` (status `queued`, `in_progress`, `under_review`, or `staged`, the
  `now` rows), `live` (the `--status live` group: every status other than
  `done` and `abandoned`, so parked work counts), `runnable` (the work page's
  `frontier.runnable` rows: groomed, ready, and ranked), `triage`
  (`untriaged` + `going_cold` + `findings`), `untriaged` (seeds whose
  lifecycle is `new`, the `untriaged` lane), `going_cold` (tasks past the stale threshold), `findings`
  (`doctor` findings the project owns), `to_groom` (the work page's
  `frontier.to_groom` rows: ungroomed, un-held todo tasks that are ready or
  awaiting), and `waiting_on_others` (the work page's
  `frontier.waiting_on_others` rows: tasks blocked with an owner of `others`).
  The review report counts these rather than listing them (MMR-763, MMR-753).

## Inbox

`mimir inbox` and the Engine's `inbox` list one project's inbox in kind order.
With the Engine's optional `project` omitted, the read covers every active
project; the CLI names one project, as `-s KEY` or the clone binding. No MCP tool reads the inbox. A
project that does not exist or is archived is `not_found`.

The read is a mutation, not a query: it first runs the inbox check over every
active project, which opens an entry for each record newly in a kind and ends
the entry of each record that left it, and only then lists. A project argument
narrows the rows, never the check. The check writes entries, never a record.

A row is an open entry that is not dismissed. A read entry drops out when its
kind clears on read (`blocked`, `decisions`, `needs_answers`, `brief`), and
stays when its kind is persistent (`blocked_holding`, `delivery_stopped`,
`decisions_milestone`, `guidance_change`). A decisions entry whose bundle holds no decision when
the board is read is left out: its last decision settled, or its delivery
changed kind, after the check ran, and the next check ends it. Rows sort by kind
order, heaviest first. Within
`needs_answers`, a task still awaiting a prerequisite comes last. Then the
newest `started_at` leads, then the lower entry id.

Each row carries `id` (the entry id), `kind`, `clearing`, `project`, `subject`,
`title`, `started_at`, and `read_at` (`null` while unread). `subject` is the
record's id: a task, a stopped delivery, a guidance change, a brief, or, for a decisions bundle,
its delivery id, or the project key when the decisions have no delivery.
`title` is one line: the task's, delivery's, or guidance change's title, a bundle's delivery title
or its project's name, or a brief's project name. A decisions bundle adds
`decisions`, its provisional decision ids. A `needs_answers` row adds
`awaiting`. A `blocked_holding` or `decisions_milestone` row whose entry took
over from the same record's lighter entry adds `replaced_kind` (`blocked` or
`decisions`), whether or not that entry had been read or dismissed. The rows
`read` and `dismiss` return carry it too, and a bundle's `decisions`. Timestamps are ISO strings.

`-f json` prints `{ entries, total }`, `-f jsonl` one row per line, `-f ids` the
id `read` and `dismiss` take for each row (the row's `subject`, or a decisions
bundle's first decision id), and the default `table` and `records` formats one
line per entry: its kind, the id `read` and `dismiss` take, its title, and its
marks, with a decisions bundle's decision ids on an indented line beneath it.
The row's own `id` is the entry id, which no command takes and the default
formats leave out.

The Engine's `console.inbox` lists the same rows, in the same order, across
every active project, and runs the same check first, so it is a mutation too.
Each row adds `project_name` and the facts for its kind:

| Field         | Kinds                                           | Value                                                        |
| ------------- | ----------------------------------------------- | ------------------------------------------------------------ |
| `reason`      | `blocked_holding`, `blocked`, `delivery_stopped` | The hold reason, or `null`                                   |
| `held_up`     | `blocked_holding`                               | The ids of the distinct unfinished tasks that wait on it     |
| `tasks`       | `decisions_milestone`, `decisions`              | The ids of the bundle's distinct linked tasks, none abandoned |
| `rules`       | `guidance_change`                               | The ids of the rules the change holds                        |
| `question`    | `needs_answers`                                 | The latest note's text, or `null`                            |
| `awaiting_on` | `needs_answers`                                 | The ids of the unsettled prerequisites                       |
| `pieces`      | `brief`                                         | How many pieces the brief has                                |

In `held_up`, a waiting phase or initiative stands for the unfinished tasks
under it. The list is empty when the task holds up work only through its
delivery or its priority, or when all that waits is a phase or initiative with
no unfinished tasks. A decisions row always lists at least one decision in
`decisions`.

The console's server read over `console.inbox` adds `badge`, whether the row's
kind has its badge on now, and `questions`, the number of questions in the note.
The console's `/inbox` page lists these rows, grouped by `badge`.
