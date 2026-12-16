- Fix the order of a finished `list` (`--status done`, `abandoned`, `terminal`): rows now order by when each task finished, newest first, so an abandoned task no longer sorts after every done one and a `--limit` window no longer drops a newer abandonment (MMR-854).
- Add `finishedAt` to the Engine node view (`finished_at` in `--json` output): on a finished list's rows, a done task's completion time or an abandoned task's abandon time (its last change when the log is silent). The console files its Tasks list by it.

### Migration

**Affected surface.** An Engine host and its paired clients: a client built against the new schema reads `finishedAt` from a host that predates it and finds it absent, and the Engine schema snapshot changed.

**Why.** An abandoned task never stamped `completed_at`, so a finished list could not order or window it by when it finished.

**Before and after.**

```sh
mimir list --status terminal --limit 2   # abandoned tasks last, a newer abandon dropped
mimir list --status terminal --limit 2   # newest finish first, abandoned included
```

**Steps.**

1. Update the host before its paired clients.
2. Refresh every open console tab after the host update: an open tab keeps its old bundle until its operator refreshes it.

**Validation.** Abandon a task after finishing another, run `mimir list --status terminal --limit 1`, and check that the abandoned task comes first.
