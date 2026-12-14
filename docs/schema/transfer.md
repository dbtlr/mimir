# Transfer document

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

A board export is one JSON document. It preserves record IDs, timestamps,
and project counters across SQLite and PostgreSQL. Mimir recomputes
derived values such as status and rollups. Host-only data stays on the
host, including pairing requests, device tokens, integration secrets,
push subscriptions, agent runs, and the morning brief schedule.

See [local backup and restore](../guides/store-transfer.md) or
[host backup and restore](../guides/host-maintenance.md#back-up-the-store)
for commands.

## Versions and defaults

- `schema_version` identifies the [document format](../../packages/core/src/export.ts),
  independently of the database schema. Export writes version 17. Import
  accepts versions 1 through 17.
- `exported_at` is the time of export. It changes on a new export.
- Older versions can omit newer collections and counters. Import supplies
  empty collections, zero counters, and null worker and delivery references
  where the earlier format lacked them.
- A terminal task imports without a hold. An omitted `option_details` on a
  decision imports as null. Legacy upstream IDs with leading zeros normalize
  to their canonical form.

## Collections

| Collection     | Holds                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------- |
| `projects`     | every project, archived included, with its `pinned` and `briefed` flags and its six sequence `counters` and its `remote` (a document written before `pinned` existed imports every project unpinned, before `remote` without one, and before `briefed` with the brief off) |
| `nodes`        | every node (a document written before `grooming` existed imports its tasks as `not_groomed`; one written before `block_owner` existed gives each blocked task the owner its `upstream` implies; a done or abandoned task imports with no hold, reason, or owner; an open task with no hold and a reason is refused, MMR-621, including one an earlier release's import stored) |
| `edges`        | the dependency edges                                                                      |
| `tags`         | project and node tag applications (an artifact's tags ride its own record)                |
| `annotations`  | node annotations                                                                          |
| `checklist_items` | task checklist items, each with its `task`, in project-key, task-sequence, then number order; import writes them after the nodes |
| `artifacts`    | artifacts with frozen `content`, `source_scratch`, tags, and links                        |
| `seeds`        | seeds with `description` and their own `history`                                          |
| `decisions` | decisions, linked task IDs, option details, and history |
| `deliveries`   | deliveries with their own ordered `history`; import writes them after the nodes they name |
| `delivery_findings` | delivery limitations and declined findings, each with its `delivery`, in project-key, delivery-sequence, then number order; import writes them after the deliveries |
| `delivery_follow_ups` | delivery follow-up links, each with its `delivery`, in project-key, delivery-sequence, then row order; import writes them after the deliveries and seeds, in that order |
| `briefs`       | briefs with their pieces and read marks, in project-key then brief-sequence order. Import checks each brief's fields and types, the seven themes, at most four pieces, both action fields set or both null, a read mark on a brief with no pieces, a blank model, canonical UTC instants for `page_read_at`, `saved_at`, and a set `read_at`, a `page_read_at` that is not after `saved_at`, and that its id agrees with its project and sequence, is not repeated, and names a project that exists; it does not rerun the length, ids-in-prose, or citation checks |
| `scratchpads`  | scratchpads, whole, including the `delivery` of a run journal                             |
| `bodySections` | the owned prose of projects and nodes: `description` and the `next` narrative with its presence |
| `transitions`  | the `transition_log` rows, with their resume handles                                      |

## Ordering and validation

Sets such as tags and links have a canonical order, as do transitions.
Export reads stored values even when a cross-field rule has been violated.
Import validates the full document before committing any board records.
Preview runs the transaction and rolls it back.

Export pages artifact content in batches of up to 100 records and 8 MiB,
always reading at least one artifact. Import stages bodies in a temporary
table as it reads the stream. Both still keep other records in memory.
A single large artifact can raise peak memory by its own size.
