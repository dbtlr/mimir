- Add the Engine methods `inboxRead` and `inboxDismiss`, `mimir read` and `mimir dismiss`, and the MCP tools `read` and `dismiss`. They mark the inbox entry a task, delivery, decision, or brief id names, and never change work state: the one record write is a brief's own read mark. `mimir inbox` leads each row with the id these verbs take, and `-f ids` prints only those ids (MMR-1088).
- Change the brief read, `markBriefRead`, to mark the brief's open inbox entry read in the same transaction.

### Migration

**Affected surface.** Engine clients that mirror the method table, and agents that list MCP tools: the Engine gains the mutations `inboxRead` and `inboxDismiss`, and an MCP client sees two new write tools.

**Why.** An inbox entry had no way to be marked.

**Before and after.**

```sh
mimir inbox             # lists entries; nothing marks one
mimir inbox -f ids      # MMR-7, MMR-q3: the ids that read and dismiss take
mimir read MMR-7
mimir dismiss MMR-q3
```

**Steps.**

1. Upgrade the host before paired clients. The change is additive, so the minimum client version stays.
2. Treat `inboxRead` and `inboxDismiss` as writes wherever your client separates reads from writes.

**Validation.** Run `mimir inbox -f ids`, then `mimir read` on the first id and `mimir inbox` again. Check that a read entry of a kind that clears on read has left the list.
