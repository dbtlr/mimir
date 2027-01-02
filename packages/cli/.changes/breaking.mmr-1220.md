- Protect [task text edits](../../docs/output/writes.md#protect-a-task-edit) against concurrent edits and later agreement answers with `mimir update --expected-version` or MCP `edit` with `expectedVersion` (MMR-1220).
- Keep your draft in Edit task when another session changes the task text or agreement. Compare the newer values and save again from the same sheet (MMR-1221).

### Migration

**Affected surface.** Engine `getNode` and `update`, the console task editor, CLI `update`, MCP `edit` and the Mimir skills.

**Why.** A draft can overwrite another session’s changes between the last read and the save.

**Before and after.** Task details with a description now include `agreement_version` for the console to send on text edits. Existing scripts can omit the version. Guarded edits now fail as a whole if the task text or latest answer differs from the one read.

**Steps.** Upgrade the host before clients, then reload open console tabs and refresh the plugin. Pass the task’s version from its agreement read when changing the title or description.

**Validation.** On a test task, change the title and try a second edit with the original version. Expect a conflict and the first title to remain.
