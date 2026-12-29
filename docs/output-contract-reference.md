---
title: 'Mimir output contract'
status: accepted
date: 2026-06-04
---

# Mimir output contract

The CLI and MCP tools read the same board. **Selection** chooses records.
**Projection** adds fields to those records. **Format** controls how the
CLI prints the result.

```sh
mimir list --status blocked --eq block_owner:you --col deps -f json
```

This selects tasks blocked on you, adds their dependencies, and returns
a JSON object with a `tasks` array. Use `mimir <command> --help` for the
options accepted by a particular command.

## Find a contract

| Topic | Reference |
| --- | --- |
| Read records | [Selection, filters, dates, and search](output/selection.md) |
| Choose fields | [Columns and formats](output/columns.md) |
| Read a board | [Overview, project work, and cross-project review](output/reports.md) |
| Change records | [Write results, task ownership, and reservations](output/writes.md) |
| Check approval, permission to start and who merges | [Task and group agreements](output/agreements.md) |
| Track a phase | [Delivery records, members, and change feeds](output/deliveries.md) |
| Look up related records | [Decisions, briefs, and checklist items](output/related.md) |
| Read, search, draft, check, and rule on guidance | [Rules and changes](output/guidance.md) |
| Read and record how a task stands against the rules | [Task checks](output/task-checks.md) |
| Read a project's workflow settings | [What applies, and where it comes from](output/workflow.md) |
| Resume a step or review role | [Workflow progress](output/progress.md) |
| Handle failures | [Doctor, exit codes, and error responses](output/diagnostics.md) |

## Record IDs

`get` accepts one ID. The project key is two to four uppercase letters.
Each record type has its own sequence within a project. A task, phase,
and initiative share the node sequence.

| Record | Example | Read |
| --- | --- | --- |
| Project | `AUR` | `mimir get AUR` |
| Initiative, phase, or task | `AUR-8` | `mimir get AUR-8 --col history` |
| Artifact | `AUR-a3` | `mimir get AUR-a3 --col content` |
| Seed | `AUR-s4` | `mimir get AUR-s4` |
| Delivery | `AUR-d1` | `mimir get AUR-d1` |
| Decision | `AUR-q1` | `mimir get AUR-q1` |
| Brief | `AUR-b1` | `mimir get AUR-b1` |
| Guidance rule | `AUR-g1` | `mimir get AUR-g1` |
| Guidance change | `AUR-c1` | `mimir get AUR-c1` |

[Scratchpads](user/capturing-temporary-work.md) use UUIDs and `mimir scratch get`.
Selector flags take the relevant ID type. For example, `--scope` takes a
project key and `--parent` takes a container ID. A valid ID can still fail
when the command requires another type.

Each history row, on any record, names its `caller`: the
[client that made the change](schema/history.md#callers), or null.

## Choose an output format

Use `records` and `table` to read results. For scripts, request `-f ids`,
`-f json`, or `-f jsonl` explicitly when the command supports it. Some
reports change their default when piped. The MCP tools answer text, never JSON. For the language of messages, see the
[output voice guide](output-voice.md).
