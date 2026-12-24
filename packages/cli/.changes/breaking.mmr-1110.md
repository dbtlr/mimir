- Refuse to stage a task, or to finish one that was not staged, when a rule changed since the task was checked or it was never checked. The refusal names each changed rule. An edit of the task's text holds up neither, and a project with no rule in force refuses nothing (MMR-1110).
- Show on a delivery each staged task that no check covers against the rules as they are, with the rules that changed, so that it can be checked before the merge. JSON carries it as `rule_changes` (MMR-1110).
- Name those tasks in the answer of `land`, and in the delivery's history, and do the same for `done` on a staged task. Neither is refused, because the work is already accepted (MMR-1110).
- Show on a task's page in the console why a changed rule holds Stage, Mark done, or Reopen, with the changed words and the way to clear the check (MMR-1110).
- Let the operator make an exception from the console: pick the changed rules one task may depart from, and give the reason. The task's details keep each exception that stands (MMR-1110).
- List on a delivery's page in the console the staged tasks that need a check before the merge (MMR-1110).

### Migration

**Affected surface.** Scripts and agents that run `mimir stage` or `mimir done`, the `task_status` MCP tool, and Engine `stage` and `done`, in a project with a rule in force. Engine clients that mirror the output of `getDelivery`, `deliveryLand`, or `done`, which gain `rule_changes`. A task already in progress or under review needs a first check before `stage` or `done`.

**Why.** A rule could change while a task was being built, and the work was accepted with nobody told.

**Before and after.**

```sh
mimir stage AUR-12
# before: AUR-12 is staged
# after:  AUR-12 needs a check against the rules before stage: rules changed since its check: AUR-g5 reworded

mimir get AUR-12 --col guidance    # what changed, and the check to run
mimir check AUR-12 --guidance 150 --text 5f0c2a9be1d47730 --session SESSION
mimir stage AUR-12
```

**Steps.**

1. Update the host, and then its clients. The new output fields are additive, so the minimum client version stays. An older client is refused in the same words. Its text output prints `rule_changes:` with no usable value on each delivery it reads. Its JSON output, and the history after `land`, name the tasks.
2. Update the installed skills with `mimir skills install`, so that agents compare finished work with the rules that changed.
3. In a script that stages or finishes tasks, treat the `conflict` as work to do: compare the work with each changed rule, and check the task.

**Validation.** Approve a change to a rule while a task is under review, run `mimir stage` on it, and see that it is refused. Check the task, then stage it.
