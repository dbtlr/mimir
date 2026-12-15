- Change every write that sets tags to trim each tag and refuse a tag that is empty or only whitespace (MMR-995). This covers `create`, `tag`, `attach`, `promote`, and `scratch freeze`, and the same calls over MCP and the Engine. A tag keeps its inner spaces, and two spellings that trim to the same tag are stored as one tag. A trimmed tag is now found by both `--eq tag:<tag>` and `--in tag:<tag>`.
- Change transfer import, preview included, to trim tags and store spellings on one record that trim to the same tag as one tag. Import refuses a document that holds an empty or whitespace-only tag, names the record, and writes nothing.

### Migration

**Affected surface.** Scripts, agents, and integrations that write a tag with leading or trailing whitespace, or an empty tag, such as `mimir tag MMR-1 ' a '`, `mimir tag MMR-1 ''`, or an MCP agent that splits `a, b` into `a` and ` b`. Transfer documents that hold such tags. Existing boards keep their stored tags unchanged.

**Why.** The `in` filter trims each value and drops empty values. It silently missed records with padded or empty tags.

**Before and after.** Before, `mimir tag MMR-1 ' a '` stored ` a `, which `mimir list --in 'tag:a'` did not find, and `mimir tag MMR-1 ''` stored an empty tag. After, the first command stores `a`, which `--in 'tag:a'` finds, and the second fails with `a tag can't be empty or only whitespace`. A transfer document with a tag ` a ` imports it as `a`. A document with an empty tag is refused and names the record that holds it.

**Steps.**

1. Update the host first, then the paired CLIs. The host enforces the rule for every client.
2. Remove empty tags from scripts and agent prompts. Use the stored spelling for `untag` and `--eq`. For example, after tagging a task with ` a `, pass `a` to remove or find the new tag.
3. To find a padded tag that an earlier release stored, use `--eq` with its exact spelling, such as `mimir list -s MMR --eq 'tag: a '`. To replace it, run `mimir tag <id> a`, then `mimir untag <id> ' a '`. `untag` matches the exact spelling.
4. To import a transfer document that holds an empty or whitespace-only tag, remove that tag from the document's `tags` list or from the artifact's `tags` array, then import it again. A `resume` that finishes an import an earlier release started refuses a record that holds a padded tag, because the earlier release stored the padded spelling and the import now compares the trimmed one. Finish a partial import before upgrading, or import the original document into a clean target. Editing tags on the partial target can also change timestamps and leave the conflict unresolved.

**Validation.** Run `mimir tag <id> ' a '` and check that `mimir get <id> --col tags` shows `a` and `mimir list -s <KEY> --in tag:a` lists the record. Run `mimir tag <id> ' '` and check that it fails with `a tag can't be empty or only whitespace`.
