---
title: 'mimir Output Contract Reference'
status: accepted
date: 2026-06-04
last-updated: 2026-08-05
---

# mimir Output Contract Reference

The external-facing shape of Mimir's **intent envelope** — the surface both the **CLI** and **MCP** render (see glossary **Envelope**, **Output contract**). Mimir's binding of the Norn output standard adopted in [ADR 0009](decisions/0009-adopt-norn-output-and-selection-contract.md); the _why_ is there, this note holds the concrete _shape_.

> **Maintained reference, not a frozen artifact.** Seeded during design with what's locked; the build completes it (exit-code table, full verb list, error envelope, worked per-format examples) and keeps it honest. Prefer the ADRs over this note where they conflict.

## Selection vs. projection (the spine)

Commands differ in **one axis only — how they identify rows.** Everything downstream is one shared contract.

- **Set selection** (broad): `next` / `list` — `--status` universe + `--is` verdicts + field operators (§Selection & filter surface). `projects` is the project-level set: `--status active|archived|all` picks the shelf, and the binding never narrows it (`MMR-406`).
- **Identity selection** (targeted): `get <id>…` — by rendered id (grammar below).
- **Identical capabilities, selection-appropriate defaults** (below).

## Selection & filter surface (groomed 2026-06-10 — `MMR-33`/`MMR-37`; built, shipped in v0.2.0)

Supersedes `--predicate`. Three orthogonal pieces, AND-composed; **no OR** (accepted — `--in` covers within-field any-of). The DTO field renames `state` → **`status`** in the same stroke (one word on every surface; ADR 0008 Refinement).

- **`--status <word>`** — the selection **universe**. Vocabulary = the closed status words (`ready` `awaiting` `queued` `in_progress` `under_review` `staged` `blocked` `parked` `done` `abandoned`) + unions: **`live`** (the default — today's misnamed `all`), **`terminal`**, **`all`** (now honestly everything). Terminal selections order by `completed_at` desc (no rank outside the rankable set).
- **`--is <verdict>` / `--not-is`** — the derived verdicts that aren't statuses: `stale`, `blocking`, `orphaned` (future `buried`). Repeatable.
- **Field operators** — Norn's dogfooded `find` dialect, ported verbatim: `--eq`/`--not-eq FIELD:VALUE` · `--in`/`--not-in FIELD:V1,V2` (ANY-of) · `--has`/`--missing FIELD` · the five date ops `--on`/`--before`/`--after`/`--at-or-before`/`--at-or-after FIELD:DATE` ([ADR 0029](decisions/0029-caller-zoned-date-semantics.md)). Repeatable, AND-ed. **Queryable fields = the projection's bare fields** (no second vocabulary). **`tag` is a multi-valued pseudo-field**: `eq` = contains, `in` = any, `not-in` = none, `missing` = untagged.
- **Date filters are caller-zoned** — one grammar for every date-bearing resource: the three node timestamps, an artifact's `created_at`, a seed's `created_at`. A bare `YYYY-MM-DD` is the **caller's** calendar day, resolved through one request-wide IANA timezone — the CLI's `--tz` (default: the invoking system's zone), MCP's `tz` argument, the browser's detected zone from the console. MCP and the Engine **refuse** a bare date with no zone or an unknown one. Windows are half-open (`on` runs from the day's opening instant up to the next day's, so a 23- or 25-hour DST day is exactly that long); `after` starts at the next day's opening instant and `at-or-before` ends there. A timestamp must carry `Z` or a numeric offset — zone-less is refused — and `before`/`after` are strict where `at-or-before`/`at-or-after` include the instant. `on` takes a bare date only.
- **Text search (`-q`/`--query`, `q`; `MMR-78`, `MMR-454`)** — a case-insensitive substring over a node's **title or its rendered id**, so `q=mmr-45` finds `MMR-45`, `MMR-450`, and any title naming them. `%` and `_` act as LIKE wildcards. `list` and `next` share it on CLI, MCP, and the Engine's `openTasks` (`q`). The artifact feed's `q` stays title-only.
- **Composition rule:** `--status` picks the universe; operators filter within it. No mode-switching on flag presence.

**Value faults warn, structural faults fail.** A well-formed request matching nothing is an _empty set_, not an error: an enum miss (`priority:p9`) → **exit 0, empty result, warning**. Unknown field, operator-on-incompatible-type, or an unreadable date (`created_at:notadate`, `created_at:2026-02-30`, a zone-less timestamp, a bare date with no caller zone) → **usage, exit 2** (the caller's program is wrong — an unreadable bound is a question that cannot be answered, not a selection that matches nothing). Warnings are the non-fatal member of the diagnostic family — stderr, mirroring the error envelope, with zod-style correction info:

```json
{
  "warning": {
    "code": "no_match_value",
    "field": "priority",
    "value": "p9",
    "message": "p9 is not a priority",
    "expected": ["p0", "p1", "p2", "p3"]
  }
}
```

Human formats render a `⚠` note line on stderr next to the `0 tasks` count. MCP (no stderr, no exit codes) folds `warnings` into the response payload beside the result.

**The transition log is deliberately not a query surface.** It exists as carved-out substrate (ADR 0003); consolidation runs read it raw and shape it themselves. "What got done since X" is a stored-fact query: `list --status done --at-or-after completed_at:<ts>`.

## Identity grammar (addressability contract)

_Groomed 2026-06-10 from dogfood findings; implementation: `MMR-32`._

Every entity has **exactly one rendered id**, and every surface speaks it — echoes, errors, facets, deps, history, JSON DTOs, MCP envelopes. Internal integer ids never cross the surface.

| entity                            | rendered id                           | example  |
| --------------------------------- | ------------------------------------- | -------- |
| project                           | bare `KEY`                            | `MMR`    |
| tree node (initiative/phase/task) | `KEY-seq`                             | `MMR-22` |
| artifact                          | `KEY-aN` (project-scoped, like tasks) | `MMR-a1` |

- **Any id-position accepts the full grammar; the _verb_ rejects types it can't act on** as a behavioral error (`done MMR` → "MMR is a project, not a task"). No per-verb parser carve-outs.
- **Selector flags are not id-positions** — `--scope` takes a project `KEY`, `--parent` a container id; their narrowness is behavioral too.
- Supersedes the Phase-3 `#N` artifact echo (global integer, shell-hostile `#`) — a pre-release contract fix, no external consumers.

## Projection vocabulary (`--col`)

`--col` is the projection flag. Help also lists Loom's `--fields` on every
command with `--format`, but Mimir's `json` and `jsonl` views are its own, and
Loom refuses `--fields` on them with exit 2. The MCP tools do not take it.

One **flat, closed** vocabulary on every selection front-end — _the dot-facet prefix is dropped_ (groomed 2026-06-10, `MMR-38`). The dot was a Norn carryover whose justifying condition doesn't travel: Norn fences structural facets from a _dynamic, user-defined_ frontmatter namespace; Mimir's schema is closed, so no collision exists and the punctuation only taxed callers. Some columns return sets — the heavy/cheap distinction lives in **defaults** and help grouping, not syntax.

### Bare fields

| field                                        | on    | notes                                                                                                                                                       |
| -------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                         | all   | rendered `KEY-seq`; always-present identity (the `records` header — Mimir's analog of Norn's `.path`). Surrogate int never exposed (ADR 0006).              |
| `type`                                       | all   | `task` \| `phase` \| `initiative` \| `project`                                                                                                              |
| `title`                                      | all   |                                                                                                                                                             |
| `status`                                     | all   | the single derived **status word** (ADR 0008 + Refinement; field renamed from `state` 2026-06-10, `MMR-37`); for a non-leaf it is `interpret(distribution)` |
| `parent`                                     | all   | parent's `id`, or null                                                                                                                                      |
| `description`                                | all   |                                                                                                                                                             |
| `priority`                                   | task  | `p0`–`p3` or null (signal, ADR 0007)                                                                                                                        |
| `size`                                       | task  | `small` \| `medium` \| `large` or null                                                                                                                      |
| `lifecycle`                                  | task  | raw axis — `todo` \| `queued` \| `in_progress` \| `under_review` \| `staged` \| `done` \| `abandoned`                                                                                    |
| `hold`                                       | task  | raw axis — `none` \| `blocked` \| `parked`                                                                                                                  |
| `hold_reason`                                | task  | or null                                                                                                                                                     |
| `block_owner`                                | task  | who can clear a block (ADR 0001, `MMR-438`) — `you` \| `others` while `hold` is `blocked`, otherwise null; `--eq block_owner:you` filters; absent on a container |
| `grooming`                                   | task  | the stored grooming judgment (ADR 0033) — `not_groomed` \| `needs_answers` \| `groomed`; `--eq grooming:groomed` filters; absent on a container          |
| `harness`, `session` | task | main conversation or coordinating workflow, or null |
| `worker_harness`, `worker_session` | task | optional distinct agent entrusted with the whole task lifecycle |
| `host`, `branch` | task | execution context, or null |
| `target`                                     | phase | the milestone the phase aims at                                                                                                                             |
| `external_ref`                               | task  | GitHub issue/PR linkage, or null                                                                                                                            |
| `upstream`                                   | task  | the requester-side seed pointer (`KEY-sN`, MMR-244/245), reference-only, or null                                                                            |
| `pinned` | project | the operator's pin (`MMR-493`) — `true` \| `false`, always present on a project, absent on every other node; written with `update KEY --pinned`/`--not-pinned` (MCP `update` `pinned`, Engine `updateProject` `pinned`), and refused on a task, container, seed, or artifact. The `records` view shows a `pinned  yes` row only while it is set |
| `briefed` | project | the brief switch (`MMR-863`, [ADR 0048](decisions/0048-the-daily-brief.md)) — `true` \| `false`, always present on a project, absent on every other node; written with `update KEY --briefed`/`--not-briefed` (MCP `update` `briefed`, Engine `updateProject` `briefed`), and refused on a task, container, seed, or artifact. The `records` view shows a `briefed  yes` row only while it is set |
| `remote` | project | the normalized Git remote (`MMR-543`, ADR 0036) — `host/path`, or null; present on every project view. Written with `create project --remote` and `update KEY --remote` (MCP `create`/`update` `remote`, Engine `create`/`updateProject` `remote`); a blank clears it on update; refused on a task, container, seed, or artifact. The `records` view shows a `remote` row only while it is set |
| `created_at` / `updated_at` / `completed_at` | all   | ISO-ms-`Z` UTC; rendered local only at the edge                                                                                                             |
| `last_activity_at`                           | project | `MMR-494` — the newest instant of anything in the project: its own row, nodes, transitions, annotations, seeds, artifacts, scratchpads. ISO-ms-`Z` UTC, never null, never before `updated_at`; a project with no children reports its own `updated_at`. Rides every project read and list on the Engine, MCP, and CLI `json`/`jsonl`/`records`. Absent on a task or container |

**`status` and the raw axes deliberately coexist.** `status` is the glance; `lifecycle`/`hold` are the detail a script automating a _transition_ must read (it can't reliably parse the collapsed word back into axes). `next` shows only `status`; `get` shows both.

**`rank` is not a field.** Per ADR 0007 the numbers are core-owned; array _order_ carries the intent. A consumer wanting another order filters/sorts by signals (`priority`, `size`), never rank.

### Set-valued columns (heavier — same flat vocabulary)

- `deps` — what this node depends on, plus the derived `blocking` reverse set.
- `annotations` — freeform in-flight notes. On `get` (a cheap default facet there — `list`/`next` omit it unless requested via `--col annotations`), structured formats (`json`/`jsonl`) carry the full array (`content` + `createdAt`, chronological); the styled `records` view stays a compact count (`annotations  3`) unless `--col annotations` is given, which expands every entry onto its own line with its timestamp and content — one entry per line, since unlike `history`'s terse machine tokens, annotation prose can itself contain `; ` or span multiple lines (MMR-361).
- `artifacts` — attached artifacts: **`id` (`KEY-aN`), required `title`, tags, `created_at`** (groomed 2026-06-10, `MMR-34`: title is a required column — CLI defaults to the `--file` basename, MCP requires it; `attach` grows `--tag`; classification stays tags per ADR 0004, never a kind enum). **Bodies** via `get KEY-aN --col content` — realigning with this note's original `get <artifact-id>` intent, which Phase 3 under-delivered (the `#N` echo was unaddressable).
- `lede` _(`MMR-454`)_ — the one-line list preview, opt-in on `list`/`next` rows (`--col lede`). The row's stored `summary` when non-empty, else the lede derived from its description at read time (plain text, whitespace flattened; text over 240 characters is cut at its last whole sentence within the budget, with no ellipsis, when that keeps at least 120 characters, and otherwise at a word boundary with "…" — the seed rule of ADR 0021 and its MMR-935 refinement), else `null`. Live and terminal rows alike. Descriptions are read in one batch for the rows returned; if that read fails the rows carry `lede: null` and a note goes to stderr. Without the column no `lede` key appears. The CLI table shows it as a dim second line; `records` as a `lede` row.
- `abandonReason` _(`MMR-849`)_ — why an abandoned task was abandoned, opt-in on `list` rows only (`--col abandonReason`; the Engine's `list` `facets`). `get`, `next`, `tree`, `projects`, and `projectsByRemote` refuse it. Set on abandoned rows only: the reason on the task's latest lifecycle transition when that transition is the abandon, else `null` (an abandon given no reason, or a log whose latest lifecycle entry is something else). Other rows carry no key. The latest transitions are read in one batch for the rows returned; if that read fails the abandoned rows carry `null` and a note goes to stderr. Without the column no key appears. `json`/`jsonl` carry it as `abandon_reason`, `null` included; `records` shows an `abandon reason` row only when there is a reason, leaving the row out for `null`; the table does not show it.
- `links` _(`MMR-454`, artifact feed)_ — each `artifacts` feed item (`mimir artifacts -f json`, the MCP `artifacts` tool, the Engine's `artifacts`) carries `links`: the rendered ids (`KEY-seq`) of the records the artifact is attached to, in code-unit order — the same ids `get KEY-aN` shows, always present, `[]` when the artifact is attached to nothing.
- `content` — an **artifact's** frozen body. The one deliberately heavy column; opt-in always.
- `history` — the transition log (`kind`, from→to, `at`, `reason`). Heavy; opt-in even on `get`.
- `lastRun` _(`MMR-945`)_ — a done or abandoned task's last run, opt-in on `get` and `list` (`--col lastRun`; the MCP tools' `col`) and on every Engine node read (`facets`). It is the work run's handles (ADR 0026 Decision 3), not an agent run: the host's agent card uses `lastRun` for the last agent run (ADR 0041), a different thing. `done` (a delivery `land` completes through it), `abandon`, `park`, `block`, and a release to `todo` (`unqueue`, a delivery's release of a worked member) clear a task's live run handles (`harness`, `session`, `worker_harness`, `worker_session`, `branch`, `host`) and record what they cleared on their transition; this facet reads those handles back from the task's latest such transition. Only those transitions count. A claim (`start`, `queue`) and an `update` record the handles they set, not ones they cleared, so they never count: a handle an `update` cleared before `done` does not come back, and an `update` after `done` does not replace the run. One handle-keyed object holding only the handles that were set, or `null` when no transition cleared any. Set on done and abandoned tasks only; every other node carries no key, and a live task keeps its handles on the task. The database picks one row per task, so the rest of the log is not read. `json`/`jsonl` carry it as `last_run`, `null` included; `records` shows a `last run` row (`branch=… · session=…`) only when it holds handles; the table does not show it.
- `tags` — tags on this node.
- `children` — child nodes (`id` + `status`) for tree navigation.
- `distribution` — a non-leaf's rollup breakdown (`{done:3, ready:1}`); pairs with the `status` label (ADR 0008).
- `leafCounts`, `artifactCount`, `seedCounts`, `home` _(`MMR-920`)_ — the project tallies and a row's location. `json`/`jsonl` carry `leaf_counts`, `artifact_count`, `seed_counts`, and `home`. The three tallies are a project's (`get KEY`), and `home` is every other node's; a column asked of a node it does not apply to adds nothing in any format. `records` shows a row for each (`leaf counts  done:4, ready:2` or `(none)`, `artifact count  3`, `seed counts  1 open of 5`, `home  MMR > MMR-5 title`, with `›` for `>` and `∞` for an open-ended parent in colour), and `table` joins the ones asked for onto one dim line under the row, as `lede` does, with any run of whitespace in a parent's title collapsed to one space.
- `verdicts` — the non-status derived predicates in one read: `{stale, blocking, orphaned}` booleans (the `--is` vocabulary; the status word carries everything else). Added at Phase 4 (`MMR-14`) for the API record's always-on derivation; opt-in via `--col verdicts` on the CLI/MCP.

## Selection-appropriate defaults

- **`next` / `list`** (broad) → lean: **`id, status, priority, parent, title`** — `parent` is the row's hierarchy anchor (added `MMR-87`; `description` stays out, it's one `get` away once a row is picked). The `table` rows also show the task's `grooming` word (`MMR-464`, ADR 0033); the structured formats carry it as the `grooming` field on every task.
- **`get <id>`** (targeted) → full record: all scalar fields + cheap set columns (`deps`, `tags`, `children`, `distribution`, `annotations`, `artifacts`); heavy `history`/`content` stay opt-in.
- A broad "full structured dump" modifier (`--all-cols`) includes every bare field + cheap facet, excludes heavy/expensive facets (Norn's `--all-cols` semantics).

## Formats (two-layer split)

_Layout style_ — the styled formats `records` + `table` (colors, icons, spacing) — is **evolvable and never parsed**; the _structural contract_ (`ids`/`json`/`jsonl`) is a **versioned promise**. Structured formats never emit ANSI; set-returning commands lead with a count.

**`isTTY` governs _decoration_ only, never _information_ (`MMR-87`).** The default is `table` for a set, `records` for a single node — **the same fields whether interactive or piped**; a pipe only drops the ANSI (color is already suppressed by `plain = NO_COLOR || !isTTY`). `ids`/`json`/`jsonl` are **explicit `-f` opt-ins**: `ids` for a genuine shell pipeline, `json`/`jsonl` to parse the embedded facet arrays. The non-TTY consumer is overwhelmingly an agent reading to decide (the ADR 0011 skill path), for whom bare ids carry no decision information; the old "pipe → `ids`" default optimized for a `| xargs` consumer that barely exists. (`status` is json everywhere; the `self-update` **report** keeps its split — prose in a terminal, json piped — see `MMR-59`.)

| format    | role                                                                                                                                   | stable?                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `table`   | **set-view default** (`next`/`list`, piped or TTY) — one task per line; icon+color highlight `state` (TTY only); rank order, count-led | no — styled, never parse it |
| `records` | **detail default** (`get`, piped or TTY) — bold `id` header + aligned `label  value` rows                                              | no — styled, never parse it |
| `ids`     | **explicit opt-in** (`-f ids`) — one `KEY-seq` per line; the composable pipeline / id-capture form                                     | yes                         |
| `json`    | one-shot — tight wrapper `{ total, returned, starts_at, tasks: [ … ] }` (array key = unit)                                             | yes, versioned              |
| `jsonl`   | streaming — one object per line, no wrapper                                                                                            | yes                         |

Wrapper carries nothing derivable (`truncated = returned < total`). Array key names the unit (`tasks`; other units as verbs are added).

### The `table` format (set-view rendering)

One task per line — `id`, a `state` cell, `priority`, `grooming`, `parent`, `title` — scannable top-to-bottom in rank order, led by a count line. State is highlighted by an **icon + color**, but the state **word** is always present in the cell: color/icon only _highlight_, so `--ascii` and NO*COLOR fallbacks lose nothing ([ADR 0009](decisions/0009-adopt-norn-output-and-selection-contract.md) / Norn's "color is decoration, never information"). The \_roles* — a distinct icon + color per **State word** — are fixed; the exact glyph set and palette are a **brand-pass deferral** (Mimir's own identity, not Norn's).

```
8 tasks

MMR-16   ● ready      p1   groomed         MMR-2    write the first migration
MMR-23   ● ready      p2   not_groomed     MMR-2    core rollup functions
MMR-09   ◔ awaiting   p0   needs_answers   MMR-5    mcp read tools
```

(glyphs illustrative — pending the brand pass.)

The `grooming` cell is a word, never a symbol, and shows only for a `todo` task: a started or settled task, and every container, leaves it blank (ADR 0033 reads the state before start only). The column is dropped when no row in the set has a state to show. It never changes which tasks `next` returns or their order; `--eq grooming:groomed` narrows the set.

## Layout style — adopted, brand deferred

Adopt Norn's tool-agnostic **primitives** (count line, record block, table rows, separator, glyph set, ≤4-space indentation) and **house principles**: counts-before-contents; color is decoration, never information; structured formats never carry style; quiet by default (no banners/celebration); lowercase house style; NO_COLOR/`--ascii` lose nothing. Of the deferred brand pass, **voice is now settled** — tone, mood, casing, tags, separators, and message grammar live in the [Output Voice Guide](output-voice.md) (MMR-213); palette and identity glyphs remain deferred.

## The `overview` composite (report kind, MMR-278)

`mimir overview [-s KEY]` is a **`report`-kind** read (like `triage`):
styled sections in a terminal, one JSON envelope when piped — `-f json` forces
the envelope, `-f records` forces the sections. The set formats are category
errors here: `-f table`, `-f jsonl`, and `-f ids` are **usage** (exit 2) with a
hint at `mimir list` (a composite is not one table / a row stream / an id set).
It reads **one project** — bare uses the bound scope, `-s KEY` names it, and `-s
all` is a usage error (`'-s all' is retired`, with a hint to name a project; `mimir
projects` lists the keys). Every board read is one project.

The envelope is one composite object — never the set wrapper. Task objects are
the same **lean projection** `list`/`next` emit; each `awaiting` task adds an
`awaiting_on` array of upstream ids. Every section carries its **true `count`**
even where its array is capped (`next`/`awaiting` and
`active_scratchpads.scratchpads` cap at `OVERVIEW_CAP`, currently 5;
`in_flight` is uncapped). `active_scratchpads.count` likewise reports the true
total before the cap. `hygiene` carries the `untriaged`, `blocked`, and `stale`
counts, each with a capped `listings` head, plus `parked_seeds`: a count of the
board's parked seeds with no listing, because a parked seed is set aside on
purpose and never flagged. `direction` carries the project's `## Next`
narrative as `project` and up to five containers' narratives, with the true
`count`. Each narrative is its opening only, in every format: the first
paragraph, cut at 600 characters at a word boundary, followed by a line naming
`mimir get <id>` when anything was left out (MMR-825). `get` prints it whole.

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

The MCP `overview` tool returns the identical envelope; the Engine's `console.overview`
returns the same report with camelCase fields and `Date` instants, except that
its `direction` carries each narrative whole.

## The work page (console report, MMR-469)

The Engine's `console.projectWork` (by project key) and `console.nodeWork` (by
node id) return the console work page for a project, or for an initiative or
phase and its whole subtree. A task id is refused (`validation`); an unknown or
archived id is `not_found`. Both **require `timeZone`**, the caller's IANA zone,
and refuse a missing or unknown zone with `validation`: it decides where the
`shipped` days begin and end (ADR 0029), and there is no fallback zone. The page
has no CLI or MCP form yet. The field names below are the report's snake_case
specification names; the Engine returns them in camelCase (`needsYou`,
`goingCold`, `startedAt`, `submittedAt`) with `Date` instants.

The envelope is one composite object. Rows are tasks (`needs_you` also holds delivery and decision rows), and no section is
capped. A row appears in the first section that claims it: `now`, `needs_you`,
`frontier`, `shipped`. `going_cold` is the one exception and repeats tasks the
other sections show. Parked tasks have no row. Every task row is the lean node
object `list`/`next` emit with the section's fields folded on, and carries
`stale` (true once the task is past the stale threshold; a finished task is
never stale, so it is always false on `shipped` rows).

- `scope`: `{ kind, id, title }`, where `kind` is `project`, `initiative`, or `phase`.
- `now`: queued, in-progress, and under-review tasks. Adds `started_at` (the latest queue, start, or reopen),
  `submitted_at` (the latest submit for a task under review, otherwise `null`),
  `latest_note` (`{ content, created_at }` or `null`), and `scratchpads`
  (`[{ id, title }]`, the active Scratchpads anchored to the task). The agent
  context (`harness`, `session`, optional `worker_harness`/`worker_session`, `branch`, `host`, `external_ref`) is on the
  task object.
- `needs_you`: rows of three kinds, told apart by `kind`. A `delivery` row is
  a stopped delivery. A `decision` row is a provisional decision, with
  `work_built_on_it`. A `task` row is a block owned by `you` or a todo task
  whose grooming is `needs_answers`; a task under review is in `now`, not
  here. A task row adds `reason` (`blocked` or `needs_answers`) and `question`
  (the task's latest note for `needs_answers`, otherwise `null`). Rows come in
  five ranks: stopped deliveries, decisions with work built on them, blocks,
  questions, then the other decisions. Within a rank they run newest first,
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

## The review report (console report, MMR-477, MMR-504)

The Engine's `console.review` returns the console's cross-project review across
every active project (archived projects contribute nothing). It has no CLI or MCP
form. `timeZone` is required, as on the work reads: it is the caller's IANA zone
and places the `shipped` window. A missing or unknown zone is a `validation`
refusal. Field names follow the work page's convention above.

- `needs_you`: per project with any, the work page's `needs_you` rows (tasks,
  stopped deliveries, and decisions), projects in urgency order (leading
  reason, then newest, then key).
- `needs_you_facts`: what the Needs you deck shows that the rows do not carry:
  each shown delivery's title and phase, and each decision bundle's linked
  tasks that are not abandoned.
- `queue`: every needs-you member as `{ kind, id }`, `kind` one of `delivery`,
  `decision`, or `task`, in the shared focus-queue order across projects.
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

## Doctor diagnostics

`mimir doctor [-s KEY] [--format …]` is read-only and non-gating. A successful
diagnostic read exits `0` even when findings exist. Human findings print to
stderr as severity-tagged lines, `[err]` or `[warn]`, in the short spelling the
[Output Voice Guide](output-voice.md) sets; the wire `severity` field keeps
`error` / `warn`. JSON and JSONL findings carry `check`, `severity`, `node`,
`where`, and `message`, plus:

- `code` — stable issue code;
- `scopeKey` and `stem` — canonical identity derived from the node's `KEY-seq`;
- `locator` — the issue location, `<table>/<key>`;
- `evidence` — rule-specific structured facts;
- `remedy` — optional action to resolve the finding, printed beneath the human message as an indented `fix: <remedy>` line.

Doctor has no repair pass and no `--fix` flag. Follow each finding's remedy.
Local record findings are fixed by hand at the database.
A scoped run naming a project key the store does not hold warns
`doctor scope 'KEY' matched 0 records` on stderr, so a stale scope never reads
as a clean scan.

With `[host]` configured, the Loom CLI diagnoses client setup directly:
host configuration without `[store]`, credentials present at exactly
`0600`, matching credential origin, reachable `/health`, compatible version
window, and token acceptance through one `projects` call. Checks stop at the
first error. Broken configuration, credentials, and remote responses become
findings with remedies and exit `0`. Client checks are install-wide, even with
`-s KEY`; they never open a local store or scan host records.

Human output includes each passed check before the first failure, any finding
and its remedy, then guidance to run `mimir-host doctor` inside the host
container for record health. JSON and JSONL retain the findings-only contract:
an array or one finding per line, without passed checks or guidance. A clean
remote run emits `[]` as JSON. Clean JSONL retains the existing single newline,
with no findings. Remote findings use
`remote-config`, `remote-credentials`, `remote-origin`, `remote-health`,
`remote-version`, or `remote-token` as their `check` and `code`. Their `node`,
`stem`, and `scopeKey` are `client`; the `locator` names the file or endpoint.

The host serves record findings to the console's Record-health panel through
its `doctor` server function (optionally scoped to one project key), grouped by
project:

```json
{
  "scanned_at": "2026-10-03T12:00:00.000Z",
  "finding_total": 1,
  "groups": [
    {
      "project": "MMR",
      "finding_count": 1,
      "records": [
        {
          "id": "MMR-2",
          "cause": "dangling parent",
          "severity": "error",
          "locator": "node/MMR-2",
          "field": "parent_id",
          "value": "MMR-404",
          "evidence": { "parent_id": "MMR-404" },
          "note": "MMR-2 names parent MMR-404, which no node row holds"
        }
      ]
    }
  ],
  "scope": null
}
```

`scope` is `null` for an unscoped scan, and `{ "key", "matched_records" }` for
a `?project` scan. A store-level finding, such as a schema-version mismatch,
groups under the project word `store`.

## Write contract (mutations)

Mutations are high-level verbs (never a raw `status` patch — glossary **Lifecycle verb**). Canonical names are `*_task`/`*_node`; the CLI renders them tersely.

| concern          | verb(s)                                                   | notes                                                                                                          |
| ---------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| lifecycle        | `queue(session)` · `unqueue(reason)` · `start` · `submit` · `return(reason?)` · `done` · `abandon(reason?)` · `reopen(reason?)`                     | `queue` reserves todo work; `start` accepts todo or queued; `unqueue` requires a reason and clears handles; `done` stamps `completed_at`; `done` and `abandon` release any hold, logging the release; `reopen` returns an unheld task; reasons ride the transition log                                                |
| hold             | `park(reason?)` · `unpark` · `block(reason?, on?)` · `unblock` | sets/clears the `hold` overlay; never touches lifecycle. `block`'s `on` is `you` \| `others` (who can clear it); omitted, it is `others` when the task has an `upstream`, else `you`. `unblock`, `park`, `done`, and `abandon` leave no owner. Queued tasks must be unqueued first. A held task is refused, so changing an owner is `unblock` then `block` |
| grooming         | `groom(ids, state, note?)`                                | sets the stored grooming judgment on tasks (ADR 0033); `needs_answers` requires the note; never touches lifecycle or hold, writes no transition-log row |
| dependency edges | `depend(id, --on ids)` · `undepend`                       | **not** `block` — edges produce derived `awaiting`/`blocking`; the spec's `block_task`-for-edges is superseded |
| structural       | `move(id, --to parent)`                                   | validates cycle/type                                                                                           |
| data             | `update(id, fields)`                                      | scalar patch; `status` excluded; identity changes are audited and a queued session cannot be cleared                                                                           |

- **Every mutation echoes the affected node** in the **lean projection** (`id, title, state, priority, size`) — a write needs no follow-up `get` (Norn's "prevent the extra turn"). In `--json` it returns the bare node object, **not** the set wrapper. (`attach` echoes the artifact id `{"artifact":{"id"}}`; `create project` echoes `{"project":{"key","name"}}` — the two echo exceptions.)
- Every status-bearing verb appends its history entry in the same per-document atomic write as the state change (ADR 0003). A plan spanning independent documents may partially succeed and follows ADR 0023's verify-and-retry contract rather than cross-document rollback.

### Verb surface (Phase 3 — CLI; MCP mirrors with named args)

| verb                                        | CLI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| start · done                                | `mimir done <id>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| abandon                                     | `mimir abandon <id> [reason]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| park/unpark · block/unblock                 | `mimir park <id> [reason]` · `mimir unpark <id>` (a seed id parks an untriaged seed or returns a parked one to untriaged, and echoes the seed; MCP `park`/`unpark` take a seed id the same way, and the Engine's `seedPark`/`seedUnpark` do too) · `mimir block <id> [reason] [--on you\|others]` · `mimir unblock <id>`. `--on` names who can clear the block and is refused on every other verb except `depend`/`undepend` and the date filters; MCP `block` and the Engine's `block` take the same `on`. The echoed node carries `block_owner` |
| depend · undepend                           | `mimir depend <id> --on <ids>` (comma-sep)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| move                                        | `mimir move <id> --to <parent>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| reorder                                     | `mimir reorder <id> --top\|--bottom\|--before <id>\|--after <id>` — ranked tasks only (phases and initiatives don't rank; terminal, held, and under-review tasks are outside the rank); the rank spans the whole project, not one parent; `--before`/`--after` take any ranked task in the same project                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| update                                      | `mimir update <id> [--title --desc --clear-desc --priority --size --target --ref]`; on a container it also takes `--direction` and `--clear-direction`; on a project `KEY` it patches `--name --desc --clear-desc --direction --clear-direction` `--remote` (`MMR-543`), and `--pinned`/`--not-pinned` (`MMR-493`: a converse pair like `--open-ended`; both at once is a usage error; any other id refuses them, a seed with exit 2), and `--briefed`/`--not-briefed` (`MMR-863`: the same pair rules). `--no-pinned` and `--no-briefed` turn their field off as the `--not-` flags do (MCP `pinned: false` and `briefed: false`), and an update that names neither flag of a pair leaves that field as it was. `--clear-desc` and `--clear-direction` send `null` (MCP `clear-desc` and `clear-direction`); blank `--desc` or `--direction` text is refused with a `validation` error that names the clear flag, and a clear flag with its text flag is a usage error. |
| annotate                                    | `mimir annotate <id> <text>` (or stdin)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| create                                      | `create project --key K --name N [--repo --path]` · `create <initiative\|phase\|task> "title" --parent <KEY\|id> [signals] [--tag <t>…]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| attach                                      | `mimir attach <id> --file <path> [--title <t>] [--tag <t>…] [--link <ids>]` → echoes `KEY-aN`; `title` required (CLI defaults to the file basename; MCP requires it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| groom _(`MMR-464`, ADR 0033)_ | `mimir groom <ids> <state> [note]` — `<state>` is `not_groomed` \| `needs_answers` \| `groomed`; ids are space- or comma-separated and run up to the state word, and everything after it is the note, written as an annotation on each task (required for `needs_answers`). One transaction: a bad id changes nothing. Echoes `{"groomed":{"ids","state"}}` under `-f json` and the ids under `-f ids`. MCP mirrors it as the `groom` tool (`ids`, `state`, `note`) with the same echo; the Engine's `groom` takes `{ids, state, note?}`. `create task --groomed` (MCP `groomed`, Engine `create` `groomed`) creates the task already `groomed`; it is refused on any other type. |
| tag · untag _(`MMR-31`, shipped in v0.2.0)_ | `mimir tag <ids> <tag>…` · `mimir untag <ids> <tag>…` — ids comma-list × tags variadic; reaches all three entity types per the identity grammar; `untag` is a plain row delete, **not** transition-logged (membership is a fact-about-now); vocabulary free-text, conventions live in consumers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| seed · seeds _(`MMR-245`)_                  | `mimir seed "<title>" -k <kind> [-p KEY] [--desc …]` files a grooming-queue seed (`KEY-sN`; target + requester default from the bound board; an empty requester self-files) · `mimir seeds [-p KEY\|all] [--requester KEY] [--status <s>] [--sort asc\|desc] [--grouped]` reads the queue (live + oldest-first by default; `-p all` = every active board; `--grouped` = the lane view). Echoes the seed record (`-f ids` prints the `KEY-sN`). The wire carries `lane` (untriaged/ready/promoted/parked/settled) so consumers derive nothing. The default `live` queue is `new` + `promoted`; a parked seed is listed by `--status parked` or `all`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| get KEY-sN _(`MMR-245`)_                    | `mimir get KEY-sN` reads one seed (the resolved view + `## Seed Description` prose) — the id grammar routes s-ids to the seed reader, matching MCP `get_seed` / the Engine's `getSeed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| promote _(`MMR-245`, `MMR-259`)_            | `mimir promote KEY-sN --parent <node> [--priority --size --desc --title --tag…]` creates a task from the seed (or `--link KEY-seq` records existing work), appends the `spawned` link, and moves `new → promoted` (repeatable while promoted; `--parent`/`--link` are mutually exclusive). The default/records and `json` echo carry the seed plus a sibling `created` (the spawned task id) in create mode — on MCP too. `-f ids` is the odd one out: it prints the spawned task id (create mode) or the linked id (`--link` mode) — the id a composer wants for `ID=$(mimir promote … -f ids); mimir update $ID …` — never the seed id, and a repeated promote echoes the newly spawned id each time                                                                                                                                                                                                                                                                                                                                                                                   |
| reject · resolve _(`MMR-245`)_              | `mimir reject KEY-sN "<reason>"` · `mimir resolve KEY-sN "<resolution>"` — the terminal seed transitions; reason **required**; both reachable from `new` or `promoted`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| update KEY-sN _(`MMR-245`)_                 | `mimir update KEY-sN [--title --kind --desc --clear-desc]` patches a live seed (the id grammar routes s-ids to the seed store); `resolved`/`rejected` seeds refuse patches. A node-only flag (`--priority`, `--size`, …) on a seed update is a **usage error (exit 2)**, not a validation error. `--upstream KEY-sN` on `create task` / `update KEY-seq` sets the requester-side seed pointer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| triage _(`MMR-246`)_                        | `mimir triage [KEY] [--dry-run] [--format …]` — the explicit-run reconciliation pass over ONE board (bare = the bound board). Three checks: (a) untriaged seeds (parked seeds are only counted, as `parked`), (b) ready-to-resolve seeds, (c) the board's own tasks whose `upstream` seed went terminal → an **idempotent** annotation (`upstream KEY-sN resolved\|rejected: <reason>`, the marker head `upstream <KEY-sN> <resolved\|rejected>` is the machine-recognizable idempotency key) + an unblock **suggestion**. **Writes by default** (running it is the intent); **never transitions**; `--dry-run` previews with no writes. A **report, never a gate** — always **exit 0** (like `doctor`). Format is the `report` split (human in a terminal, `json` piped; `--format json`/`jsonl` for the machine shape — `jsonl` is the composite report on one line, not a per-record stream; `ids` prints the check-(c) task ids). MCP `triage` mirrors 1:1; **the Engine does not serve it** (the report is operator/agent-facing; the console's triage surface is the seeds queue UI, MMR-247). Timer/eventual-consistency mode is **deferred** |
| scratch _(`MMR-331`, ADR 0028)_             | `mimir scratch create\|list\|get\|update\|checkpoint\|agenda add\|complete\|supersede\|freeze\|discard` — the temporary episode-state noun group. Create/list default to the bound project (`-s KEY`; list also accepts `all`); UUID-addressed reads and mutations are global. Create takes no concurrency token and returns a Scratchpad receipt with `updated_at`. Existing-Scratchpad mutations require `--expected-updated-at` and refuse stale values; update, checkpoint, and agenda operations return the next `updated_at` token. Freeze returns an Artifact receipt and discard returns a discard receipt, neither with `updated_at`. `get` alone returns the full Journal + Agenda. `checkpoint` accepts inline content or `--file`; repeated `--link` values replace linked work and `--clear-links` clears it. Freeze is retryable; discard with open Agenda requires `--force --reason`. MCP mirrors these as `scratch_*` tools with `expected_updated_at` and `linked_work`; the Engine's parity is detailed below.                                                                       |
| projects _(`MMR-406`)_                      | `mimir projects [--status active\|archived\|all]` lists projects key-ordered in the set formats (`-f json` wraps rows under `projects`). It ignores the binding scope — projects are the scope dimension — and takes no `-s`. `--status archived` is the sole opt-in to archived projects ([ADR 0015](decisions/0015-project-archive-frozen-and-hidden.md)); MCP mirrors it as the `projects` tool, the Engine as `projects` (`status`). Each row carries `pinned` (`MMR-493`) and `briefed` (`MMR-863`); the listing stays key-ordered, so a client that wants pinned projects first sorts on it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| search _(`MMR-447`)_ | `mimir search <query> [-s KEY\|all] [-n 1..100]` finds any record — task, phase, initiative, project, seed, or artifact — by ID, title, or description. An ID query (`mmr-12`, `MMR-s4`, a bare key, or a bare suffix such as `12` or `s4`) returns that record first, then up to eight linked records newest first, each with its `link` label; a bare suffix resolves in the current project, or lists every active project's match when there is none. Other text matches titles holding every term, then descriptions holding every word whole (with a `snippet`); only when neither finds anything do titles holding each term's characters in order match, as a fuzzy fallback for an abbreviation or a typo. The bound project is the current one and ranks first; `-s all` clears it. `-f json` wraps hits under `results` with `returned`, `starts_at`, and `total`; each hit has `kind`, `id`, `project`, `title`, `updated_at`, `lifecycle`, `finished`, `match` (`id`\|`title`\|`description`\|`link`), and `link` or `snippet` only where they apply. For an ID query, `total` counts the record and the links returned. An empty query or a limit outside 1 to 100 is refused, and an unknown current project is not found. MCP mirrors it as the `search` tool (`query`, `scope`, `limit`); the Engine as `console.search` (`query`, `project`, `limit`), returning `{items, total}`. Archived projects never appear. |
| packed page _(`MMR-859`)_ | No command and no MCP tool yet. The Engine serves it as `packedPage` (`project`, `timeZone`, both required), returning `{project, markdown, bytes, shortened}`: one Markdown page that packs the project's board in ten sections, cut to 150,000 bytes, with `shortened` true when the page says text was cut to fit. An unknown or archived project is not found, and a missing or unknown time zone is refused. `bun run packed-page <KEY> [store.sqlite]` prints it from a development store. |

The Engine exposes Scratchpad parity through `scratchList` and `scratchGet` and
the matching create, update, checkpoint, agenda, freeze, and discard writes.
Collection rows use `items` plus `total`; detail alone carries the Journal and
Agenda. A list row has the Overview's active-Scratchpad row shape, including
`linked_work`, on the Engine, MCP, and the CLI's structured formats. Every
existing-Scratchpad mutation requires `expected_updated_at`; create takes no
token. `scratchList` scopes one board by `project`.

- **IDs** are `KEY-seq` (nodes) / bare `KEY` (projects), resolved in the transport; **`--parent` is polymorphic** (bare KEY = project; KEY-seq = node). Lists are comma-separated (CLI) / arrays (MCP). MCP mirrors these as **named args** — no positionals, no files/stdin (`content` is a required arg).
- **`create`** takes an explicit type (not inferable from parent). **`attach`** is node-first (infers the owning project) and enforces the **project-consistency rule**: all node refs (primary + links) must share one project, validated _before_ any write.

## Exit codes

Adopted from Norn — keyed to selection mode:

- **Identity selection** (`get`) and **any mutation** → **non-zero** on a missing named target or an invariant violation (a real failure).
- **Predicate selection** (`next` / `list`) → **exit 0 on empty** — a predicate matching nothing is not an error.

**Concrete taxonomy (Phase 3):** coarse `0` / `1` / `2` — `0` success (incl. an empty predicate set) · `2` usage (bad invocation: arg parse, unknown command/flag/value) · `1` operational (any core `MimirError`). The precise category lives **only** in the envelope `code`; the exit status stays coarse. Source = _where_ the failure arises: the transport's arg layer → 2; a core `MimirError` → 1.

## Error rendering (two families)

Errors flow through the same selection→format pipeline as success, but **stream is orthogonal to format**: success → stdout, error → stderr (always); stdout stays empty on failure.

- **Machine (`json` / `jsonl`):** Loom's failure envelope, `{"error":{"code","exitCode","message","hints"}}` — `code` is a kebab-case string, `exitCode` the process exit code (1 or 2), `message` one sentence, and `hints` an array of strings (empty when no remediation is offered).
- **Human (`records` / `table` / `ids`):** `mimir: <message>` on stderr, then each hint on its own line.
- **MCP:** a failed tool call sets `isError`, carries the message as text content, and carries the failure as `structuredContent.failure` (`code`, `exitCode`, `message`, `hints`).
- **Envelope `code` vocabulary:** `usage · not-found · validation · conflict · invariant` — Mimir's own usage code plus the four core `MimirError` codes in kebab case — and Loom's parser codes (`unknown-option`, and the like) for a fault the parser raises. `usage` and the parser codes exit 2; the domain codes exit 1.

## Help tiers

`-h` terse (synopsis + flags); `--help` fuller, **with usage examples**.

## Resolved (Phase 3)

The former build-time TBDs are settled and implemented (merged 2026-06-05; mimir-build-roadmap Phase 3): the **error envelope** + stream discipline (§Error rendering), the **exit-code taxonomy** (§Exit codes), and the **per-verb argument shapes** (§Verb surface). The intent verb list is the verbs in the Write contract. The CLI `--json` _input_ form was declined (YAGNI) — MCP is the structured-input path; the CLI takes flags/positionals (with stdin for `annotate`/`attach` content only). A blank id flag (`--on`, `--to`, `--before`, `--after`) is a usage error, exit 2.

- **Per-format worked examples** for each command.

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

## Delivery records

`create delivery`, `get KEY-dN`, and `update KEY-dN` return a delivery object.
`deliveries` returns `{ deliveries, total }` in JSON and one delivery per line
in JSONL. Records and table formats show the record fields. The object carries
`id`, `project_key`, `seq`, `phase`, `title`, `lifecycle`, `hold`, `hold_reason`,
`agreement`, `external_ref`, `branch`, `host`, `harness`, `session`,
`time_cap_minutes`, `created_at`, `updated_at`, `elapsed_minutes`, and `history`.
Nullable fields are explicit nulls. Engine timestamps are `Date` values; CLI
and MCP timestamps are ISO strings. History entries carry `kind`, `from_value`,
`to_value`, `reason`, `task`, and `at`.

- **Every surface carries the whole history.** `create delivery`, `get KEY-dN`,
  `update KEY-dN`, and `deliveries` each return the full log, so an empty
  `history` always means an empty log. `get KEY-dN` is a detail read like
  `get KEY-sN`, which always carries a seed's description: `--col` changes
  nothing for a delivery.
- **Elapsed minutes** are derived from the first lifecycle row entering
  `running`, never below zero, and are null before that transition.
- **The project is the phase's.** `create delivery` takes `--phase`; a phase
  id that does not exist is `not_found`, and a task, initiative, or another
  record's id is a `validation` error. The Engine's `deliveryCreate` takes no
  `project`.
- **Terms.** Agreement is replaced whole, and `--clear-agreement` clears it;
  blank `--agreement` text is refused with a `validation` error that names
  `--clear-agreement` (on create, that omitting the flag starts without one).
  Blank `--branch`, `--host`, `--harness`, or `--session` text clears that
  handle, as on a task; `--ref` has no clear form, as on a task.
  `--time-cap` takes a plain positive decimal whole number up to 2147483647, or
  `none` to clear the cap; any other text is a usage error.
- **Refusals.** `deliveries` refuses an unknown or archived project as
  `not_found` with the create hint, as `seeds` does. `get KEY-dN` reads a
  delivery of an archived project as not found, and every write to one is a
  `conflict`. A terminal delivery refuses every write. `get` and `update` on
  the delivery Engine methods refuse another record's id as a `validation`
  error, and a verb that cannot act on a delivery refuses its `KEY-dN` id as a `validation` error.

## Delivery membership

Task records carry nullable `delivery`. Delivery reads and write echoes carry
`members`, an array of live task ids naming the delivery, in task sequence
order. `deliveryCreate` accepts optional `tasks`: omission sweeps eligible
tasks in the phase; an explicit list selects only those tasks atomically.
Engine `update` accepts nullable `delivery` to join or leave. CLI and MCP
`update --delivery none` sends null; repeatable `create delivery --task`
selects tasks. `done` on a member is a `validation` error whose hint names
`land KEY-dN` first, then leaving with `update <task> --delivery none` to
finish the task alone.

### Delivery lifecycle writes

`start`, `block`, `unblock`, `park`, `unpark`, `submit`, `return`, and `abandon`
dispatch a `KEY-dN` to the corresponding `deliveryStart`, `deliveryBlock`,
`deliveryUnblock`, `deliveryPark`, `deliveryUnpark`, `deliverySubmit`,
`deliveryReturn`, or `deliveryAbandon` Engine method. `land KEY-dN` calls
`deliveryLand`. CLI and MCP echo the complete delivery object in JSON, as
`get KEY-dN` does, including members and history. Block, park, and abandon
require a nonblank reason; return accepts an optional reason. The other
methods accept only the id. A blank optional reason is stored as null. Delivery
start refuses task handle flags and skips shell identity fill; block refuses
`--on`.

A verb that does not act on a delivery (`queue`, `unqueue`, `stage`, `done`,
`reopen`, `archive`, `unarchive`) refuses a `KEY-dN` with a `validation` error
before it checks its own inputs. The hint of `done` names `land KEY-dN`; every
other hint lists the verbs a delivery takes. A lifecycle refusal's hint names
the step the delivery's current lifecycle allows, and a land refused by an
unstaged member names the steps that bring that member to `staged`.

The `records` view of a delivery hangs every further line of a multi-line
value or history reason under the column where that value began, so a reason
cannot print a line that reads as a history row.

Lifecycle and hold changes append delivery history rows. Land completes every
staged member atomically and retains its reference. Abandon releases every
live member with a member row whose `from_value` is null, `to_value` is
`released`, and `task` is the released task id. Worked members return to todo
and log cleared handles and the delivery reason; todo members retain handles
and rank and log no task transition. Release retains task holds and block
owners. A held delivery's abandon logs its hold release before its terminal
lifecycle row. Elapsed minutes become non-null after the first start and
continue to derive from that original row after return or termination.

## Delivery selection in next (MMR-684)

`next --delivery KEY-dN` (Engine `next.delivery`, optional string; MCP
`next.delivery`) selects only ready members of that delivery, in rank order.
The project scope and existing filters still apply. A delivery outside the
selected project refuses. Without the flag, `next` excludes every member.
A terminal delivery lists no members; a non-delivery id or an archived
project refuses. The set output shape is unchanged.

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
kind, from_value, to_value, reason, task, and at. Task `get` adds `decisions`, a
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
`classes`, `delivery`, and `linked: true`. Omit `linked` to leave links unfiltered; `false` refuses validation. Engine dates remain `Date` values; CLI and
MCP dates are ISO instants. Overview adds `provisionalDecisions` in Engine and
`provisional_decisions` in CLI and MCP JSON: the count of every provisional
decision in the project, without cap filters. Records render the count with a
`mimir decisions` follow-up command.

## Briefs

`get KEY-bN` ([ADR 0048](decisions/0048-the-daily-brief.md)) returns one saved
daily brief: id, project_key, seq, model, page_read_at, saved_at, read_at, and
pieces. `read_at` is null while the brief is unread. Each piece carries title,
theme, brief, action_statement, action_prompt, and related_records; both action
fields are null when a piece only asks for attention. Pieces read in the order
the writer returned them. Records output prints the facts one per line, with
instants in the caller's zone and a null `read_at` left out, then the numbered
pieces; `json` and `jsonl` print the record with ISO-8601 UTC instants; `ids`
prints the id. An unknown id, or a brief of an archived project, refuses as
`not_found`. Every other verb refuses a `KEY-bN` id as a validation error that
names `get`. A brief cannot be cited in another brief.

The Engine reads and writes briefs through `getBrief`, `latestBrief`,
`markBriefRead`, and `saveBrief`, which the host's brief run calls; the CLI and
MCP have no verb for them. The console's inbox is `console.briefInbox`, a
brief's strip is `console.briefChanges`, and the records it cites are
`console.briefRecords`. Engine
dates are `Date` values; CLI and MCP dates are ISO instants.

## Checklist items

`item add`, `item check`, and `item drop` ([ADR 0044](decisions/0044-checklist-items.md))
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
`item_add`, `item_check`, and `item_drop` return the `json` view. The item
number is a positive whole number; the CLI refuses any other as a usage error
before the store opens, and the Engine refuses it as `validation`.

A task's `get` carries its items in number order. `json` and `jsonl` always
include `items`, an array of the item fields without `task`, empty when the task
has none; a phase, initiative, or project `get` has no `items` key. `records`
shows one line with the count by state (`2 open · 1 checked · 1 dropped`, no
line when there are no items), and `--col items` expands it to one line per item,
`2. dropped: content (reason)`. No list, overview, or board read counts items.

## Delivery limitations, declined findings, and the run journal

`limitation KEY-dN <text>` and `decline KEY-dN <finding> <reason>`
([ADR 0042](decisions/0042-the-delivery-record.md), MMR-691 refinement) each
return the delivery as `get KEY-dN` reads it. The Engine methods
`deliveryLimitation` and `deliveryDecline` return it with `Date` instants, and
the MCP tools `limitation` and `decline` return the `json` view. `decline` takes
the reason as trailing words or `--reason`; a blank text, a blank finding, and a
missing or blank reason are `validation` on every transport.

`get KEY-dN` carries three fields beyond the record, in `json`, `jsonl`, and the
Engine, always present:

```json
{ "limitations": [ { "number": 1, "text": "…", "created_at": "2026-11-16T09:00:00.000Z" } ],
  "declined":    [ { "number": 2, "finding": "…", "reason": "…", "created_at": "2026-11-16T09:05:00.000Z" } ],
  "journal":     { "scratchpad": "123e4567-e89b-42d3-a456-426614174000", "artifacts": ["MMR-a7"] } }
```

Each list is in number order, and the two lists number together. `journal.scratchpad`
is the live pad anchored to the delivery, or `null`; `journal.artifacts` lists
the ids of the frozen journals that name the delivery, oldest first. `records`
prints a `journal: scratchpad <uuid>; frozen <ids>` line (either part left out
when absent, and no line when there is neither), then a `Limitations` and a
`Declined` section, before `History`. Each entry is one numbered line:
`N. <at> — <text>` for a limitation and `N. <at> — <finding> (<reason>)` for a
declined finding. A section with no entries is omitted. The `deliveries` rows do not carry these fields.

A pad's views (`scratch get`, `scratch list`, the overview row) and an artifact's
views (`get KEY-aN`, `artifacts`) carry `delivery`: the `KEY-dN` the pad or
frozen journal names, or `null`. The `scratch freeze` receipt carries it too.

## The since read on a delivery

`get KEY-dN --since <instant>` ([ADR 0042](decisions/0042-the-delivery-record.md),
MMR-692 refinement) answers the delivery's change feed. `--since` takes a zoned
ISO 8601 timestamp (`Z` or an offset) and is accepted only on a delivery id. The
Engine method is `deliverySince({ id, since })` and returns `Date` instants; the
`get` MCP tool takes `since` and returns the `json` view:

```json
{ "delivery": { "id": "MMR-d3", "...": "the delivery as plain get reads it" },
  "since": "2026-11-16T09:00:00.000Z",
  "as_of": "2026-11-16T09:14:55.000Z",
  "events": [
    { "id": "MMR-q4/history/7", "at": "2026-11-16T09:10:02.311Z", "record": "MMR-q4",
      "kind": "lifecycle", "task": null, "number": null,
      "from": "provisional", "to": "overturned", "reason": "Phase is the review unit",
      "text": null } ] }
```

- `events` holds every event strictly after `since`, oldest first, in the
  total order the ADR defines. Every event carries all ten fields; a field a
  kind does not use is `null`. `kind` is one of `lifecycle`, `hold`, `member`,
  `limitation`, `declined`, `dependency`, `assignment`, `note`, `item`,
  `decided`, `link`, `delivery`, or `journal`.
- `as_of` is the reading process's clock minus 5 seconds, never earlier than
  `since`. Pass it as the next `--since` and drop events whose `id` you have
  seen: the overlap is the settle window. Event ids are opaque; compare them,
  do not parse them.
- A `get` of any other id with `--since` is a `usage` error naming `list`,
  `next`, `artifacts`, and `seeds`, whose `--at-or-after` windows a list. A
  value that is not a zoned ISO 8601 instant whose UTC year is 0100 to 9999
  (the range of Mimir's canonical instants) is a `usage` error before the store opens.
  A missing or archived delivery is `not_found`.
- `records` prints the delivery as `get` does, a `since: <since> as_of: <as_of>`
  line (both in ISO form, ready to pass back), then one line per event:
  `<time> <record> <kind>[ #<number>][: <from> → <to>][ <task>][ <text>][ — <reason>]`,
  with the time in the caller's zone. A missing `<from>` or `<to>` prints as `—`.
  In plain output (`--ascii`, `NO_COLOR` set, or output that is not a terminal,
  such as a pipe), the arrow prints as `->` and both dashes as `-`. `ids`
  prints the delivery id.

### Delivery follow-ups

`get KEY-dN` and the `deliveryUpdate` echo carry `follow_ups`, in insertion
order, as `{id, title, status, linked_at}`. Only standing links to records in
active projects appear. A task's status is its derived status word; a seed's
is its lifecycle. Engine `linked_at` values are Dates; JSON uses UTC strings.
Records output prints `follow-up: <id> <status> <title>` per visible link.

The since feed adds `follow_up` between findings and member transitions.
Its `record` is the delivery, `text` the linked id, and `task` and `number`
are null. Link events have `from: null`, `to: linked`; unlink events have
`from: linked`, `to: unlinked`. IDs are
`KEY-dN/follow-up/<row>/linked` or `KEY-dN/follow-up/<row>/unlinked`.
Rows whose linked project is archived yield no events.
