# Ask a question or record a decision

Choose based on whether work can continue safely. The examples use Aurora’s
cache fix (`AUR-8`) and its tests (`AUR-9`). Substitute your own task IDs.

| Situation | What to record |
| --- | --- |
| The task needs clarification before anyone picks it up | `mimir groom AUR-8 needs_answers "Which iOS versions must we support?"` |
| Work has started and you need an answer to continue | `mimir block AUR-8 --on you "Can we discard the old cache?"` |
| A reversible choice lets work continue | A provisional decision linked to the affected tasks |

Grooming alone does not prevent a task from starting. A block puts work
on hold until someone replies in the console or runs
`mimir unblock AUR-8 "Yes, discard it"`. In the console, all three
cases appear under [Needs you](using-the-console.md#review-what-needs-you).

## Record the choice

Suppose the app falls back to memory when the disk is full. The agent can
implement a retry policy while you review the trade-off.

```sh
decision=$(mimir decide "When should the app retry the disk cache?" \
  --option "On next launch" --option "After space is available" \
  --recommend 1 --class product --why "Avoid polling while the app runs." \
  --task AUR-8 --task AUR-9 -f ids)
mimir get "$decision"
```

Options start at 1. The recommended option is also the one taken unless
you specify `--take`. If the tasks belong to a delivery, add
`--delivery KEY-dN` to group the decision with that attempt.

In a project with the workflow on, a provisional decision linked to a
delivery lets the team work on and stage its tasks. It holds the delivery
at the next milestone review until you confirm or overturn the decision.
Run `mimir decisions --delivery KEY-dN` to see what still needs an answer.

## Review the answer

Run `mimir decisions` to list provisional answers. Open a decision with
`mimir get`, then choose one outcome.

- To accept the choice, run `mimir confirm "$decision"`.
- To change it, give the new answer and optionally name a listed option.

```sh
mimir overturn "$decision" --option 2 "Retry as soon as space is available."
mimir get AUR-8 --col annotations
```

An overturn adds the answer to every linked task. Check both the code and
the tests against the new answer when you resume work.
