- Change the host's `runs` table so a run can have another kind and belong to no task (MMR-862). `kind` now admits `brief` beside `groom`, `task` may be null, and `project` stays required. The table requires a task only for a `groom` run, and admission refuses a `groom` run with no task and a `brief` run with one. Every existing run keeps its row, and migration `0025_brief_foundation` carries the change on SQLite and Postgres. No command or Engine method changes.

### Migration

**Affected surface.** Stores that hold the host's `runs` table, and any build older than this one that opens a store this build has migrated.

**Why.** The daily brief's run belongs to a project, not a task, so the table must admit a run with no task and a second kind.

**Before and after.** Before, `runs.task` was required and `runs.kind` allowed only `groom`. After, `runs.task` is nullable, `kind` allows `groom` and `brief`, and the table requires a task only for a `groom` run; admission refuses a `groom` run with no task and a `brief` run with one. The store's schema version is now 25.

**Steps.**

1. Update the host first. It migrates its store when it starts.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 25, and that `mimir doctor` passes.
