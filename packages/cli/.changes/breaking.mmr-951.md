- **Refuse a comma in a tag (MMR-951).** A tag never holds a comma now, because the `in` filter splits its value on commas, so a tag such as `a,b` could never be matched by `tag in a,b`, and the console's Tag field missed it. Every write that sets tags (`create`, `tag`, `attach`, `promote`, `scratch freeze`, and the same calls over MCP and the Engine) refuses a comma in a tag with a validation error that names the tag. Importing a transfer document that holds a comma tag is refused the same way, naming the tag.
- **Split existing comma tags.** The store migration `0028_split_comma_tags` runs when the host or CLI first opens an existing store, on SQLite and on Postgres.

### Migration

**Affected surface.** Scripts, agents, and integrations that write a tag containing a comma, such as `mimir tag MMR-1 'a,b'` or `--tag 'a,b'`. Transfer documents exported before this change that hold a comma tag. Existing boards that hold such a tag.

**Why.** The `in` filter reads a comma as a separator between values, so a tag with a comma matched `eq` but never `in`. Refusing the comma makes every comma-free tag matchable by `in`.

**Before and after.** Before, `tag MMR-1 'a,b'` stored one tag `a,b`, which `list --in tag:a,b` did not find. After, the write fails with a validation error. An existing tag `a,b` is now two tags, `a` and `b`, and `list --in tag:a,b` finds the record.

**Steps.**

1. Update the host first, then the paired CLIs. The host migrates its store when it starts; a local CLI store migrates when it first opens.
2. The migration splits each existing comma tag on its commas, trims each part, drops empty parts, and drops a part that the same record already has as a tag. The comma tag itself is removed. It does the same for tags on tasks, phases, initiatives, projects, and artifacts. It does not change `updated_at`.
3. Change any script that writes a tag with a comma to pass one tag per argument: `mimir tag MMR-1 a b`.
4. To import a transfer document that holds a comma tag, split that tag in the document first, then import it: a node or project tag becomes one `entity_id`/`tag` pair per part in the document's `tags` list, and an artifact tag becomes one entry per part in that artifact's `tags` array.

**Validation.** Run `mimir tag <id> 'a,b'` and check that it fails with `a tag can't hold a comma`. On a board that held a comma tag, run `mimir list -s <KEY> --in tag:a,b` and check that the record is listed, and `mimir get <id> --col tags` shows `a` and `b`.
