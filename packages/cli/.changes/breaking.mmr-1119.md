- Send notifications for new inbox entries, not for records that enter the needs-you set. A record that moves to a heavier kind, such as a blocked task that comes to hold up other work, notifies again and replaces its earlier notification on the device. A decisions bundle is one notification however many decisions it holds, one that reaches its delivery's milestone is a new entry, and each push for an inbox entry carries the app badge count (MMR-1119).
- Add `replaced_kind` to the rows of `inbox`, `inboxRead`, and `inboxDismiss`: `blocked` on a `blocked_holding` row, or `decisions` on a `decisions_milestone` row, whose entry took over from that lighter one (MMR-1119).

### Migration

**Affected surface.** Engine and MCP readers of inbox rows, `mimir inbox -f json` and `-f jsonl`, and the `-f json` output of `read` and `dismiss`.

**Why.** A read or dismissed entry leaves the inbox, so a reader could not tell a record that had grown more urgent from one that began that way.

**Before and after.**

```sh
# Task AUR-5 was blocked on you, then became priority p0.
mimir inbox -s AUR -f json    # before: { "kind": "blocked_holding", "subject": "AUR-5", … }
mimir inbox -s AUR -f json    # after:  { "kind": "blocked_holding", "replaced_kind": "blocked", "subject": "AUR-5", … }
```

**Steps.**

1. Update the host before its paired clients. The field is additive, so the minimum client version stays.
2. Accept an optional `replaced_kind` string on each inbox row. An older client accepts the key, and its `mimir inbox -f json` prints it.

**Validation.** Block a task on you, run `mimir inbox`, set its priority to `p0`, then run `mimir inbox -f json` and check that its row carries `replaced_kind`.
