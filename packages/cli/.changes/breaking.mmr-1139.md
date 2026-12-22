- Keep a discarded scratchpad on record instead of deleting it. It leaves `scratch list`, the overview, and its delivery's `journal`, refuses every later write, and `scratch get` still reads it. A reason is stored whenever one is given, and `scratch_discard` is no longer marked destructive (MMR-1139).
- Add `discarded_at` and `discard_reason` to `scratch get` (`discardedAt` and `discardReason` on the Engine's scratchpad) (MMR-1139).
- Change the transfer document to version 20, which carries each scratchpad's discard. Versions 1 through 19 import with every pad live (MMR-1139).

### Migration

**Affected surface.** Engine, CLI, and MCP clients of scratchpads, both stores, and transfer documents.

**Why.** Discard erased the journal and agenda, and the reason it asked for.

**Before and after.**

```sh
mimir scratch discard "$id" --expected-updated-at "$stamp" --reason "dead end"
mimir scratch get "$id"
# before: not found
# after:  the pad, with its discarded at and discard reason
```

**Steps.**

1. Update the host before its paired clients. Migration 0037 adds the columns, and stored pads stay live. The fields are additive, so the minimum client version stays. A client that was not updated reads a discarded pad without the two new fields.
2. Upgrade the destination before importing a version 20 export.

**Validation.** Discard a scratchpad with a reason, then run `mimir scratch get <id>` and check that the reason shows.
