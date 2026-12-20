- Add the Engine method `inbox`, `mimir inbox`, and the MCP tool `inbox`. They list one project's inbox in kind order, or every active project's through the Engine. The read first checks the board and writes inbox entries, never a record (MMR-1087).

### Migration

**Affected surface.** Engine clients, the paired `/trpc` surface, and agents that list MCP tools: the Engine gains the mutation `inbox`, so a client that mirrors the method table must know it, and an MCP client sees a new write tool.

**Why.** The inbox of entries had no read. A mutation reports the board's inbox as it stands after the check that keeps the entries current.

**Before and after.**

```sh
mimir overview -s AUR   # no inbox read
mimir inbox -s AUR      # entries in kind order
```

**Steps.**

1. Upgrade the host before paired clients. The change is additive, so the minimum client version stays.
2. Treat `inbox` as a write wherever your client separates reads from writes: it opens and ends entries.
3. Read `entries[].id` for the entry id, `subject` for the record to pass to `get`, and `decisions` for a bundle's decision ids.

**Validation.** Run `mimir inbox -s AUR -f json` against a board with a task blocked on you. Check that the task appears as a `blocked` or `blocked_holding` row.
