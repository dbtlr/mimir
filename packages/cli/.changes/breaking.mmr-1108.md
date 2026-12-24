- Record that a task's title and description fit every rule in force, with `mimir check` or the `check_task` action of the `guidance` MCP tool. When a rule or the text changes later, the task reads as out of date (MMR-1108).
- Say when an unfinished task needs a check against its project's rules, in every list, tree, overview, and record: `not checked`, `2 rules changed`, or `edited since its check`. Each task in JSON carries it as `guidance`, and `--eq guidance:outdated` filters by it on `list` and `next`. It changes no order (MMR-1108).
- Read what changed since a task was checked, with the exact words of each rule, with `mimir get KEY-N --col guidance`, or `get` with `view` `guidance` over MCP. `--history` adds every check (MMR-1108).
- Let one task depart from a rule, with a reason, with `mimir except`. The exception stands until that rule changes or a later check relies on it. It is the operator's, so it has no MCP tool (MMR-1108).
- Carry task checks in the transfer document, now version 24. An export from an earlier release imports with none (MMR-1108).
- See in the console why a task's check is out of date: a chip in its lists and on its page, a held **Start** that leads to the reason, each changed rule with its words marked, and a way to clear the check with a reason (MMR-1108).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** A task kept no record of which rules it was written against, so nobody could tell when a new rule had overtaken it.

**Before and after.**

```sh
mimir list -f json
# before: each task has no "guidance"
# after:  each task has "guidance": { "edited": false, "rules_changed": 0, "state": "never_checked" }
```

**Steps.**

1. Update the host before its clients: an older host has no `taskGuidance`, `checkTask`, or `exceptTask`. Migration 0042 adds two tables and checks no existing task. The change is additive, so older clients can still read, and the minimum client version stays. They cannot record a check, which a project with a rule in force now needs.
2. Add the three methods to each implementation of the Engine interface, and treat `checkTask` and `exceptTask` as writes wherever your client separates reads from writes.
3. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** Run `mimir get KEY-N --col guidance` on a task in a project with a rule in force, run the `mimir check` command it prints, with `--session SESSION` outside an agent's shell, and check that the task reads `current`.
