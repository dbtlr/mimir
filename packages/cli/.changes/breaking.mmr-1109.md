- Refuse to start a task that was never checked against its project's rules, or whose text or rules changed since its check. The refusal names each changed rule. It covers `mimir start`, the MCP tools, and the console, and `reopen` of an abandoned task as well. A project with no rule in force refuses nothing, and `next` keeps its order (MMR-1109).
- Tell an agent that a T3 launch gives such a task to check it before starting it (MMR-1109).

### Migration

**Affected surface.** Scripts and agents that start a task, or reopen an abandoned one, in a project with a rule in force: `mimir start`, `mimir reopen`, the `task_status` MCP tool, and Engine `start` and `reopen`. Every existing task in such a project needs a first check.

**Why.** An agent could build from a task written before the rules it breaks.

**Before and after.**

```sh
mimir start AUR-12
# before: AUR-12 starts
# after:  AUR-12 needs a check against the rules before start: rules changed since its check: AUR-g5 reworded

mimir get AUR-12 --col guidance    # what changed, and the check to run
mimir check AUR-12 --guidance 149 --text 5f0c2a9be1d47730 --session SESSION
mimir start AUR-12
```

**Steps.**

1. Update the host, and then its clients, so that each has `mimir check`. An older client is refused as well, and cannot record the check.
2. Update the installed skills with `mimir skills install`, so that agents check a task when they pick it up.
3. In a script that starts tasks, treat the `conflict` as work to do: compare the task with the rules, and check it. Do not check it blindly. For a task never checked, `mimir rules -p KEY`, `list` with `kind` `rules` over MCP, or the project's Guidance page names the rules.

**Validation.** Run `mimir start` on a task that `mimir list` marks `not checked`, and see that it is refused. Check the task, then start it.
