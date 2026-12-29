---
name: shape
description: Talk an idea through with the user until there is a decision, which may be no. Use when the user wants to talk through what to build, asks whether something is worth doing, or weighs a direction before any code.
---

# Shape

For a bound board, read `mimir workflow` before the `shape` step. Follow
[the project method](../../../skills/mimir/references/progress.md) when
enabled, including any replacement skill and extra instructions. Keep
pre-task work off the task list until the user decides to file it.

Turn a rough idea into a decision the user can act on. No is as good a result
as yes. This is talk: the code stays as it is, and tasks are filed only after
the user decides to build.

## Talk it through

Each turn, settle the one open question whose answer could change the most.
Start with the crux: who runs into the problem, what serves them today, and
what the whole idea rests on.

- **Ask one question at a time.** Say what you found, propose a concrete
  answer, and say what the alternatives would change. Then wait.
- **Look facts up yourself.** Check each claim the decision rests on against
  the code, the principles and architecture guides, and earlier rulings on the
  board, the user's claims and your own included. When the evidence overturns
  something, say so.
- **Argue against the idea.** Weigh the time, the added complexity, and what it
  makes harder later against how often the problem really happens. Look for a
  smaller answer.
- **Carry a principle through.** When the user answers with a rule instead of
  an option, apply it to the whole design and say what else it settles.
- **Notice when it has to be seen.** When a question is about how something
  looks or feels, or talking no longer settles it, offer to build it together.

The talk is over when no open question could change the decision. Name the
questions that are left and the work that will settle each one.

## End with a decision

State the decision and why in a few sentences, with what was ruled out, and
get the user's answer.

| Decision | What happens |
| --- | --- |
| No | Say what would change it. When the no is to a whole seed or task, `reject` the seed or `abandon` the task, with both as the reason. When it is to one approach to a task, keep the task, note the ruling on it, and correct its description where the two disagree. |
| It has to be seen | Load `work-together`. |
| Yes | File the tasks, with the user's rulings in their words. One task carries its own reasons. For several, attach the design to the phase or initiative that holds them: the decision, why, what was ruled out, and the order. |

New tasks are not groomed. Offer to groom them, and load `groom` when the user
wants that.
