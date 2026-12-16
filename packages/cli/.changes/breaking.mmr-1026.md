- Change every MCP tool to answer the text its command prints in a pipe, with no `structuredContent` on success: the record's fields for one record or a write's echo, and a table for most lists. `list`, `next`, `overview`, `triage`, and `status` answer their `records` view, so every column `col` offers arrives (MMR-1026). A failed call still carries `structuredContent.failure`. Coding agents read the text in place of one compact JSON line with every null field.

### Migration

**Affected surface.** An MCP client program that reads a successful tool call's `structuredContent`. Coding agents that read tool results need no change.

**Why.** Claude Code shows the model a result's `structuredContent` in place of its text, so every Mimir tool result reached agents as raw JSON.

**Before and after.**

```sh
# Before: the get tool answered structuredContent {"id":"MMR-3","type":"task",…}
# After: the get tool answers the records text; a program takes JSON from the CLI
mimir get MMR-3 -f json
```

**Steps.**

1. Find each program that calls a Mimir MCP tool and reads `structuredContent` from a successful result.
2. Move that read to the CLI with `-f json` or `-f jsonl`, which keep the versioned machine contract.

**Validation.** Run the program against the new release and check that it reads its values from the CLI's JSON.
