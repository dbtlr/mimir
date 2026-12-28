# Columns and formats

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Defaults

`next` and `list` show compact rows. `get` includes the record’s scalar
fields and related data such as dependencies, tags, and children. Add
`--col history` to read a node’s transition log or `--col content` for an
Artifact’s body. Repeat `--col` or separate names with commas.

## Projection vocabulary (`--col`)

`--col` is the projection flag. Loom offers its `--fields` only on a command
whose `jsonl` view Loom appends, which is `skills status` alone: with
`-f jsonl` it keeps the named fields, and warns about one the output does not
hold. Mimir's own `json` and `jsonl` views take `--col`, and
`--fields` on them is refused with exit 2. The MCP tools take `facets` in place of `--col`.

### Bare fields

| field                                        | on    | notes                                                                                                                                                       |
| -------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` | all | [Record ID](../output-contract-reference.md#record-ids) |
| `type`                                       | all   | `task` \| `phase` \| `initiative` \| `project`                                                                                                              |
| `title`                                      | all   |                                                                                                                                                             |
| `status` | all | Derived status word |
| `parent`                                     | all   | parent's `id`, or null                                                                                                                                      |
| `priority`                                   | task  | `p0`–`p3` or null (signal)                                                                                                                        |
| `size`                                       | task  | `small` \| `medium` \| `large` or null                                                                                                                      |
| `lifecycle`                                  | task  | raw axis — `todo` \| `queued` \| `in_progress` \| `under_review` \| `staged` \| `done` \| `abandoned`                                                                                    |
| `hold`                                       | task  | raw axis — `none` \| `blocked` \| `parked`                                                                                                                  |
| `hold_reason`                                | task  | or null                                                                                                                                                     |
| `block_owner`                                | task  | who can clear a block — `you` \| `others` while `hold` is `blocked`, otherwise null; `--eq block_owner:you` filters; absent on a container |
| `grooming`                                   | task  | the stored grooming judgment — `not_groomed` \| `needs_answers` \| `groomed`; `--eq grooming:groomed` filters; absent on a container          |
| `guidance` | task | how the task stands against the project's rules: `state`, `edited`, and `rules_changed`; `--eq guidance:outdated` filters by the state; `get --col guidance` adds the [whole read](task-checks.md#read-how-a-task-stands); absent on a container |
| `harness`, `session` | task | main conversation or coordinating workflow, or null |
| `worker_harness`, `worker_session` | task | optional distinct agent entrusted with the whole task lifecycle |
| `host`, `branch` | task | execution context, or null |
| `target`                                     | phase | the milestone the phase aims at                                                                                                                             |
| `external_ref`                               | task  | GitHub issue/PR linkage, or null                                                                                                                            |
| `upstream`                                   | task  | the requester-side seed pointer (`KEY-sN`, MMR-244/245), reference-only, or null                                                                            |
| `summary` | task | Short summary, or null |
| `delivery` | task | Delivery ID, or null |
| `pinned` | project | Boolean pin. Records show `pinned yes` only when set. |
| `briefed` | project | Boolean [brief switch](../guides/host-agents.md#write-a-projects-daily-brief). Records show `briefed yes` only when set. |
| `remote` | project | Normalized Git remote (`host/path`) or null. A blank update clears it. |
| `created_at`, `updated_at` | all | UTC timestamps with milliseconds |
| `completed_at` | task | Completion timestamp or null |
| `finished_at` | task | When a finished task finished; `list` rows only. See [Finished tasks](#finished-tasks) |
| `last_activity_at` | project | [Latest project activity](../schema/work.md#project), always at least `updated_at` |

The status word summarizes the task. Check `lifecycle` and `hold` separately
before a transition. Rank is represented by row order. Its internal
integer is never returned.

### Additional columns

- `deps` includes declared prerequisites, unmet prerequisites, and dependents.
  `deps.blocking` keeps direct links even after completion and hides dependents
  in archived projects. Use `verdicts.blocking` to check whether work still waits.
- `description` reads the full description. `next` reads the direction
  narrative for a project, initiative, or phase.
- `annotations` contains chronological notes with `content` and `created_at`
  in JSON and JSONL. `get` includes them by default in structured output.
  Records show the count, and `get --col annotations` expands the notes
  in that format. On `list` and `next`, request the column explicitly.
- `artifacts` lists linked documents with ID, title, tags, and creation time. In `records`, `get` counts them unless `--col artifacts` names the column, which lists each one as `KEY-aN · title`.
  Use `get KEY-aN --col content -f records` for the frozen body.
  Artifact tables include tags, and refuse `content` with exit 2.
- `tags` lists tags. `children` lists child IDs and statuses. `distribution`
  gives counts by status for a container’s children.
- `verdicts` returns `stale`, `blocking`, and `orphaned` as booleans.
- `history` adds transition kind, previous and new values, time, reason, and
  [`caller`](../schema/history.md#callers), which is null when the change named
  none. `records` prints it as `by <caller>`, as delivery and decision history
  do.
- `links` on an Artifact feed item lists the attached node IDs in code-unit
  order. An unlinked Artifact returns an empty array.
- `items` expands a task’s [checklist](related.md#checklist-items).

### Records without node columns

`get` on an Artifact accepts only `content` and `tags`. On a seed, delivery, guidance rule or change,
decision, or brief it accepts no `--col`. Any other column exits 2 in every
format, with a hint naming what the record accepts, and prints nothing to
stdout. The MCP `get` tool refuses `facets` on these records.

### List previews and project counts

`--col lede` on `list` and `next` uses the row’s nonempty summary or
derives plain text from its description. It flattens whitespace and caps
text at 240 characters. It keeps whole sentences if that preserves at
least 120 characters. Otherwise it cuts at a word boundary and adds an
ellipsis. Missing text yields null. A failed batch read adds a warning
on stderr and returns null previews.

`leafCounts`, `artifactCount`, and `seedCounts` are project totals.
`home` gives a node’s location. In JSON the keys are `leaf_counts`,
`artifact_count`, `seed_counts`, and `home`. A column that does not apply
to the row adds nothing. Tables print these values beneath the row.

### Work sent back

`get` on a task in progress that was returned from review or from staged, or
reopened after it finished, adds `sent_back`:

```json
{ "sent_back": { "action": "return",
                 "at": "2026-12-27T09:00:00.000Z",
                 "reason": "The empty case has no test" } }
```

`action` is `return` or `reopen`. `reason` is null when none was given or it
was blank. `at` is a UTC instant; when an imported history row holds no
instant, it is the task's `updated_at`. The value comes from the task's latest
lifecycle transition, so a second return replaces the first, and `history`
keeps both. A note, a hold, or a change of assignment leaves it in place. It
goes when the task leaves `in_progress`: when it is submitted, finished, or
abandoned, or when its delivery is abandoned and releases it to `todo`. Every
other task, container, and project omits the key.

No column names it, and `--col` does not remove it. `records` prints one row,
`returned` or `reopened`, with the time and then the reason, which keeps its
line breaks. The table does not show it. Lists, trees, reports, and the
answers of writes omit it.

### Finished tasks

- `--col abandonReason` applies to `list` only. An abandoned task gets
  `abandon_reason` from its latest lifecycle transition if it was an
  abandonment. A missing reason yields null. A refused batch read fails
  the list.
- `finished_at` appears on the finished rows (done or abandoned) of a
  `list`: `completed_at` for a done task; for an abandoned task, its
  abandon transition's time, or `updated_at` when the log holds no abandon
  as its latest lifecycle transition. `get` and trees omit it.
- `--col lastRun` on `get` and `list` returns `last_run` for done or
  abandoned tasks. This is the most recent set of cleared work handles,
  distinct from a host agent run. Completion, abandonment, holds, and
  release to `todo` can clear handles. Claims and explicit edits do not
  count. Only populated handles appear. If none were cleared the value
  is null.

Other rows omit these keys. The records view prints only non-null values.

### Node table columns

For `get`, `list`, and `next`, request compact columns beneath the row with
`--col`. The default format for `list` and `next` is `table`, and `get` uses
it when requested with `-f table`.

| Column | Table value |
| --- | --- |
| `deps` | IDs under `depends on`, `awaiting on`, and `blocking`. Inherited prerequisites and inherited dependents show their source as `via ID`. |
| `tags` | Tag names. Names with whitespace appear in quotes. |
| `children` | Child IDs and their status words. |
| `artifacts` | Linked Artifact IDs. |
| `distribution` | Direct-child counts by status. |
| `verdicts` | The verdicts that hold. |
| `lede`, `home`, `leafCounts`, `artifactCount`, `seedCounts` | The previews, locations, and totals described above. |

Empty collections display `(none)`. Columns that do not apply to a row
are omitted.

Use `-f records` for `annotations`, `description`, `history`, `lastRun`,
and `next`, as well as `items` on `get` and `abandonReason` on `list`.
A node table request for any of these columns exits 2, names the columns
that require records, and prints no rows.

```sh
mimir get AUR-8 -f table --col deps,tags
mimir next -s AUR --col deps,tags
mimir list -s AUR -f records --col tags,history
```

## Formats

| Format | Result |
| --- | --- |
| `table` | A count and compact rows. Default for `next` and `list`. |
| `records` | Labeled fields. Default for `get`. |
| `ids` | One ID per line, suitable for shell variables and pipelines. |
| `json` | One JSON value. Task lists contain `total`, `returned`, `starts_at`, and `tasks`. |
| `jsonl` | One JSON object per line. A composite report occupies a single line. |

The styled formats can change. Structured formats omit ANSI decoration.
Styled views show stored Unicode directional controls and line and paragraph
separators as visible escapes such as `\u202e`, `\u2028`, and `\u2029`.
The escape preserves ordinary text in every script. Literal backslashes
double where they would otherwise be read as part of a control escape.
JSON and JSONL decode to the original values.

For `list` and `next`, `returned < total` indicates a partial result.
A task table shows the ID, status, priority, grooming, parent, and title, then
[what an unfinished task's check lacks](task-checks.md#on-every-task), if anything.
Grooming appears on `todo` rows only. Structured task results retain
the field after work starts.
