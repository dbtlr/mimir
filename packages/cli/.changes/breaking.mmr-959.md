- Answer a task blocked on you from the console. _Reply…_ on its card opens the preview, where the reply is optional: _Reply and unblock_ clears the block and saves your words on the task, and _Unblock_ clears it without any. The task's page, the focus queue and the Tasks inspector take the same reply, and _Unblock…_ in More takes one for a block on others (MMR-959).
- Tell the T3 thread that waited on a block once the console clears it, on a host set up for T3. The message names the task and never carries the reply; when T3 does not take it, the reply is still saved and a notice says what you can do. The CLI and the MCP tools clear a block without telling a thread (MMR-959).
- Take an optional reply on `mimir unblock <id> [reply…]`, on the `unblock` MCP action, and as `reason` on the Engine method `unblock`. `mimir get <id> --col history` shows it on the row that cleared the block (MMR-959).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror its input schemas: `unblock` gains the optional `reason`. Older clients and scripts need no change.

**Why.** An answer to a block had nowhere to go: clearing it took no words, so the answer went into a separate note or a chat the next agent could not read.

**Before and after.**

```sh
# Before: two writes, and nothing ties the answer to the block.
mimir annotate AUR-15 "Use SQLite."
mimir unblock AUR-15

# After: one write.
mimir unblock AUR-15 "Use SQLite."
```

**Steps.**

1. Update the host before its clients: an older host does not know `reason` on `unblock`. The minimum client version stays.
2. Accept the optional `reason` in each implementation of the Engine interface, and save it on the history row that clears the block.

**Validation.** Run `mimir unblock` with a reply on a blocked task, then check that `mimir get <id> --col history` shows the words on the newest hold row.
