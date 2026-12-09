- Refuse an id spelled with a leading zero in its sequence. `MMR-b01`, `MMR-s01`, `MMR-a01`, `MMR-d01`, `MMR-q01`, and `MMR-01` used to read as `MMR-b1`, `MMR-s1`, `MMR-a1`, `MMR-d1`, `MMR-q1`, and `MMR-1`. Every read and write on the CLI, the MCP tools, and the Engine now fails with a validation error that names the canonical id, such as `MMR-b01 is not a canonical id; use MMR-b1`. The console's decisions walkthrough refuses a padded decision or delivery id the same way.
- **Canonicalize stored upstreams.** `--upstream` used to store a padded seed id as typed. The store migration `0029_canonical_upstream` rewrites each one to its canonical id when the host or CLI first opens an existing store, on SQLite and on Postgres, and import does the same for a transfer document.

### Migration

**Affected surface.** Scripts, agent prompts, and Engine clients that spell an id with a leading zero in its sequence, such as `get MMR-01`, `--delivery MMR-d03`, or a decision answer for `MMR-q07`. Existing boards with a task whose upstream was stored padded, such as `upstream XYZ-s01`, and transfer documents exported from them.

**Why.** An id that reads as another id hides typos and gives one record two spellings, so the Engine accepts one spelling for each.

**Before and after.** Before, `mimir get MMR-b01` exited 0 and printed `id: MMR-b1`. After, it exits 1 with a validation error that says `MMR-b01 is not a canonical id; use MMR-b1`. A task stored with `upstream XYZ-s01` was skipped by `triage`, and its board's export failed to import. After the migration it reads `upstream XYZ-s1`, `triage` annotates it when `XYZ-s1` resolves, and the export imports.

**Steps.**

1. Search your scripts and prompts for ids such as `KEY-01`, `KEY-s01`, `KEY-a01`, `KEY-d01`, `KEY-q01`, and `KEY-b01`.
2. Rewrite each one without the leading zeros, as the error message names it.
3. Update the host first, then the paired CLIs. The host migrates its store when it starts; a local CLI store migrates when it first opens. The migration rewrites only an upstream that is a seed id with a leading zero, keeps its key, and does not change `updated_at`.
4. An older transfer document needs no change for a padded upstream: import reads one as its canonical id. A document that holds a comma tag is still refused until its tags are split (see the MMR-951 entry).

**Validation.** Run `mimir get <KEY>-01` and check that it exits 1 and names `<KEY>-1`. Run `mimir get <KEY>-1` and check that it still prints the task. On a board that held a padded upstream, run `mimir get <id>` and check that it shows the upstream without leading zeros.
