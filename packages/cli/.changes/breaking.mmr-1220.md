- Protect [task text edits](../../docs/output/writes.md#protect-a-task-edit) against concurrent edits and later agreement answers with `mimir update --expected-version` or MCP `edit` with `expectedVersion` (MMR-1220).

### Migration

**Affected surface.** Engine `update`, CLI `update`, MCP `edit` and the Mimir skills.

**Why.** A draft can overwrite another session’s changes between the last read and the save.

**Before and after.** Existing scripts can omit the version. Guarded edits now fail as a whole if the task text or latest answer differs from the one read.

**Steps.** Upgrade the host before clients, then refresh the plugin. Pass the task’s version from its agreement read when changing the title or description.

**Validation.** On a test task, change the title and try a second edit with the original version. Expect a conflict and the first title to remain.
