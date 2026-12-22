- Store which client made each change, and add `caller` to every history entry of tasks, seeds, deliveries, and decisions. It is `device:<name>` for a paired device, `grant:<name>` for an access grant, `console`, `agent-run`, or null when none was recorded; `records` output prints it as `by <caller>` on task, delivery, and decision history (MMR-1130).
- Change the transfer document to version 19, which carries `caller` on each history row. Versions 1 through 18 import with null (MMR-1130).

### Migration

**Affected surface.** Engine, CLI, and MCP readers of history entries, both stores, and transfer documents.

**Why.** A reader could not tell which client changed a record.

**Before and after.**

```sh
mimir get AUR-8 --col history -f records
# before: … lifecycle todo -> in_progress
# after:  … lifecycle todo -> in_progress by device:laptop
```

**Steps.**

1. Update the host before its paired clients. Migration 0035 adds the column, and earlier rows keep null. The field is additive, so the minimum client version stays.
2. Upgrade the destination before importing a version 19 export.

**Validation.** Start a task from a paired CLI and run `mimir get <id> --col history -f records`. Check that the line names your device.
