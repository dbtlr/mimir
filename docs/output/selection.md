# Selection, filters, and search

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

## Scope and status

`list`, `next`, `search`, `seeds`, and `scratch list` read one project.
The clone binding supplies the default. Pass `-s KEY` to choose another
project. For a cross-project report, iterate over `mimir projects -f ids`.
`-s all` is invalid.

- `projects` ignores the binding and lists projects in key order.
  `--status active` is the default. `archived` selects archived projects
  and `all` includes both. JSON wraps rows under `projects`.
- `next` lists ready tasks in rank order. It omits delivery members unless
  [a delivery is selected](deliveries.md#delivery-selection-in-next). Under
  `--delivery KEY-dN --within`, it lists the members that are ready counting
  only the delivery's own waits, and their status may read `awaiting`.
- `list` defaults to live tasks. `--status` accepts `live`, `terminal`,
  `all`, or a [status word](../schema-reference.md#closed-vocabularies).
  Terminal selections order by when each task finished, newest first:
  `completed_at` for a done task; for an abandoned task, its abandon
  transition's time, or `updated_at` when the log holds no abandon as its
  latest lifecycle transition. To include a container type, use e.g. `mimir list --status all --eq type:initiative`.

## Filters

Conditions combine with AND. To match any of several values for a field,
use `--in`. A display column is not necessarily a filter field.

| Option | Meaning |
| --- | --- |
| `--is`, `--not-is` | Test `stale`, `blocking`, or `orphaned`. |
| `--eq FIELD:VALUE`, `--not-eq` | Match or exclude a value. For `tag`, test membership. |
| `--in FIELD:A,B`, `--not-in` | Match any listed value or exclude all of them. |
| `--has FIELD`, `--missing FIELD` | Test whether a field is set. `--missing tag` finds untagged rows. |
| `-q`, `--query` | Match a case-insensitive substring in the title or rendered node ID. The artifact feed searches titles only. |

For example, `mimir list --status done --at-or-after completed_at:2026-01-01`
finds completed work by timestamp. To inspect the changes to a specific task,
use `mimir get AUR-8 --col history`.

## Dates

A bare `YYYY-MM-DD` means a calendar day in the caller’s IANA time zone.
The CLI defaults to the system zone and accepts `--tz`. The console uses
the browser’s zone. MCP and Engine calls with bare dates require a valid
zone.

`--on` accepts only a date. It includes local midnight and excludes the
next midnight, including on 23- and 25-hour days. For a date, `--before`
excludes that day and `--after` starts at the next midnight.
`--at-or-before` and `--at-or-after` include the named day.

Timestamps require `Z` or a numeric offset. `--before` and `--after` are
strict. `--at-or-before` and `--at-or-after` include the instant.

## Warnings and failures

An empty selection succeeds. An unknown enum value such as
`--eq priority:p9` produces a warning and no matches. An unknown field,
incompatible operator, or invalid date is a usage error (exit 2).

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

Human formats render a `⚠` note line on stderr next to the `0 tasks` count. The MCP tools print them after the result.

## Search by ID or text

`mimir search <query> [-s KEY] [-n 1..100]` searches one project.
A full ID or a suffix such as `8` or `s4` selects the record first,
then up to eight linked records, newest first. Each link carries a label.
Through an [access grant](../guides/access-grants.md), the eight come only
from the projects the grant covers.
Text searches prefer titles with every term, followed by descriptions
with every word and a matching snippet. If neither matches, search tries
the characters in order in titles.

JSON contains `results`, `returned`, `starts_at`, and `total`. A hit has
`kind`, `id`, `project`, `title`, `updated_at`, `lifecycle`, `finished`,
and `match` (`id`, `title`, `description`, or `link`). Only relevant
hits include `link` or `snippet`. ID totals include returned links.
The `search` MCP tool takes `query`, `project`, and `limit`. It searches these records
unless its `kind` is `rules` or `rule_history`, which
[search guidance](guidance.md#search-rules).
