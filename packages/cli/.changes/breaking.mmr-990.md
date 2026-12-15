- **Guard a seed edit against a change made elsewhere (MMR-990).** The Engine's `seedUpdate` takes an optional `expected`: what each saved field (`title`, `kind`, `description`) held when the edit began. When a guarded field has changed since, the update is refused as a `conflict` that names the changed fields, and nothing is saved. The check runs inside the write on SQLite and Postgres. A guard on a field the update does not save is refused as a validation error.
- **Keep a newer seed description when a console edit started from older text.** Edit on a seed's page and in the desktop Seeds inspector sends the guard, so a save made over a cached or since-replaced value is refused rather than overwriting the newer text. The sheet stays open on the draft and says which fields changed. If another session settles the seed, an open draft stays available to copy. A change to a field the edit leaves alone still lets the save through.

### Migration

**Affected surface.** Engine clients that call `seedUpdate`, locally or over the remote wire. The CLI's `update KEY-sN` and the MCP seed update send no guard and behave as before.

**Why.** An edit that began from cached or older text could silently overwrite a description another session had just saved.

**Before and after.** Before, `seedUpdate({ id, description })` always replaced the stored text. After, `seedUpdate({ id, description, expected: { description: 'Text the edit began from.' } })` replaces it only while the stored text is still that, and otherwise refuses with a `conflict`. A call without `expected` is unchanged.

**Steps.**

1. Update the host before a paired client that sends `expected`: an older host refuses the unknown input.
2. To guard an edit, pass in `expected` the value each saved field held when the edit began, and only for fields the update saves.
3. On a `conflict`, read the seed again and make the edit over its current values.

**Validation.** Call `seedUpdate` with `expected.description` set to text other than the stored description, and check that it fails with a `conflict` and the stored description is unchanged. Call it again with the stored text as `expected.description`, and check that it saves.
