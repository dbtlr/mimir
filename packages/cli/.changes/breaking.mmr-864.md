- **Add the brief store (MMR-864).** A project's daily brief now has its own record, `KEY-bN`, saved by the host's brief run. The store holds each brief's model, the page time, its pieces, and a read mark. Engine clients can call `saveBrief`, `getBrief`, `latestBrief`, and `markBriefRead`, and the console gains `console.briefInbox`. `get KEY-bN` prints one brief, and every other verb refuses a brief id. Migration `0026_brief_store` adds the `brief` table and a brief counter on each project, and the transfer document is now version 17.

### Migration

**Affected surface.** Stores that hold the Mimir schema, store export and import documents, and Engine clients.

**Why.** The daily brief's saved result needs a record of its own, with an id and a read mark, so the console can show an unread brief once.

**Before and after.** Before, no brief was stored, and the schema version was 25. After, the `brief` table exists, each project carries `last_brief_seq`, and the schema version is 26. `store export` writes transfer document version 17 with a `briefs` list and a brief counter on each project. An import of version 16 or older still works and imports no briefs. A build older than this one cannot import version 17.

**Steps.**

1. Update the host first. It migrates its store when it starts.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 26, that `mimir doctor` passes, and that `mimir store export` reports transfer version 17.
