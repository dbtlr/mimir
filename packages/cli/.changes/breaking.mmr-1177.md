- Show why a task was sent back when it is read. `mimir get`, the MCP `get` tool, and the Engine's `getNode` now say when a task in progress was returned or reopened, and the reason given, until it is submitted, finished, or abandoned. JSON carries it as `sent_back` (MMR-1177).
- Show the reason on the task's page in the console, on a card of its own headed "Sent back" or "Reopened" (MMR-1177).

### Migration

**Affected surface.** Engine clients that mirror the output of `getNode`, which gains the optional `sentBack`. Scripts that read `mimir get -f json` see the new key `sent_back` on such a task.

**Why.** The reason was only in the task's history, so an agent that picked up a returned task could submit the same work again.

**Before and after.**

```sh
mimir return AUR-12 "The empty case has no test"
mimir get AUR-12
# before: lifecycle  in_progress, and no reason
# after:  returned   2026-12-27 09:00 UTC — The empty case has no test
```

**Steps.**

1. Update the host, and then its clients. The field is additive, so the minimum client version stays. An older client leaves it out.
2. Update the installed skills with `mimir skills install`, so that agents look for the reason.

**Validation.** Return a task with a reason, run `mimir get` on it, and see the reason. Submit it, and see that the reason is gone.
