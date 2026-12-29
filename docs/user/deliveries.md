# Deliver a phase in one pull request

Use a delivery when several tasks in a phase will land together. You can
review each task separately and keep it staged until the pull request merges.
For one task with its own pull request, use the [task lifecycle](planning-and-running-work.md#submit-and-finish-a-task).

## Choose the tasks

Suppose phase `AUR-2` has two tasks, `AUR-4` for handling expired recovery
links and `AUR-5` for testing the message. Substitute IDs from your board.
Choose unqueued `todo` tasks in the same phase.

```sh
delivery=$(mimir create delivery "Recovery links" --phase AUR-2 \
  --task AUR-4 --task AUR-5 --branch fix/recovery \
  --agreement "Show a new-link action and test it." -f ids)
mimir get "$delivery"
```

Check the members before you start. Omitting every `--task` includes all
eligible tasks in the phase. The branch name records where the work happens.
Create the branch and pull request in your usual Git workflow.

## Work through the members

```sh
mimir start "$delivery"
mimir next --delivery "$delivery"
```

A delivery reserves its members. Ordinary `mimir next` leaves them out.
If you created the delivery without an agreement, set it with
`mimir update "$delivery" --agreement "…"` before starting.

When the project workflow is on, check `mimir agreement "$delivery"` for
the [recorded answer](../output/agreements.md). The editable text on the
delivery describes the plan. Only the recorded answer can authorize a task
to start. Check that the set of tasks, terms and time limit still match.

For each ready member, start the task, do the work, and submit it for review.
Stage it only after its checks and review pass. In a project with rules in force, `stage`
also needs a [check of the task](../output/task-checks.md#record-a-check) that covers the
rules as they are now.

```sh
mimir start AUR-4
# Implement and verify the fix.
mimir submit AUR-4
# After review accepts the change on the branch:
mimir stage AUR-4
```

Repeat for `AUR-5`. To send a task back, use
`mimir return AUR-4 "Cover the offline case"`, then submit and stage it
again after the fix. A delivery member cannot finish with `mimir done`.

## Land after the merge

With the workflow on, submission requires the whole approved group to be
staged and unheld. Resolve every [provisional decision](decisions.md)
linked to the delivery first. Recheck the agreement and who may merge
before merging. If you discover a mismatch after the merge, report the
`agreement_changes` that `land` records in the delivery history.

1. Check `mimir get "$delivery"` and the member tasks. Each live member
   must be staged before the delivery can land. Under `Rules no check covered`, the delivery
   lists each staged task that a rule has overtaken. The delivery's page in the console
   lists them too, and each leads to its task. Check those tasks before you merge.
2. Run `mimir submit "$delivery"` for milestone review. If the pull request
   needs changes, use `mimir return "$delivery"` to resume work.
3. After the pull request merges, run `mimir land "$delivery"`. This marks
   the staged tasks done together. It does not merge the pull request. A rule that changed
   after `stage` never stops it: the answer and the history name the tasks no check covered.
4. Run `mimir get "$delivery"`. Expect `landed` and an empty list of live
   members. The history still lists the tasks that joined.
