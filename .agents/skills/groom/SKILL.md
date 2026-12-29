---
name: groom
description: Groom a task to an agreement that lasts, and pick up a task that has one. Use when the user names a task to work on, picks one from the board, or asks to groom one or several.
---

# Groom

Turn a task into one that a fresh agent could build without asking anything,
and get the user's yes to it once. That yes holds in every later session until
something it relied on changes.

## Check for an agreement

Read each named task in full, notes included. Read `mimir workflow` and
[progress](../../../skills/mimir/references/progress.md). Finish any
underway step with its saved method. Use the current `groom` method and
extra instructions for new grooming on an enabled project.

**When enabled**, read the [recorded answer](../../../skills/mimir/references/agreements.md)
with `mimir agreement KEY-N`. It takes the place of the agreement note in
this skill. Compare the exact approved text, later rulings, rules and
premise. Show matching old notes as evidence at pickup and confirm the
current terms once if the board lacks a current answer. Leave the rest of
the backlog alone. A task may be approved for later. Record the go-ahead
only when requested, even if both decisions came in one reply. An agent
with a grant can read the answer and wait for the operator or a paired
device to record it.

**In the ordinary process**, find the latest agreement note. [The agreement note](references/agreement.md) shows its form and the
command that compares it with the task.

**No agreement note:** [groom the task](#groom). A task marked `groomed` with no
such note still needs the user's yes.

**An agreement note:** apply later explicit changes to who merges this
agreement in order, including revocations. A clear change of authority
alone needs no new yes. Check that everything else still holds.

1. **The task.** The fingerprint in the note matches the task now, and no later
   note changes the scope or leaves a term in doubt.
2. **The premise.** Apart from this task's own work, the code still is as the
   task says. Reproduce a bug on the unfixed code.
3. **The rules.** The repository guidance and board rules it relies on still
   say what the task assumes.

When all three hold, say so and stop for a grooming request. For a request
to work on it, go to [Deliver](#deliver) without asking again. If a check fails,
explain what changed and why it matters, then groom just that part and ask
for a new yes.

## Groom

1. **Check the premise against the code.** Read the user's rulings in the notes
   and the design the task came from; a ruling outranks the task's text.
   Reproduce a bug on the unfixed code. When the premise is false, say so and
   recommend what to do with the task instead.
2. **Settle the open questions,** one at a time, the one whose answer could
   change the most first. Say what you found, recommend an answer, and say what
   the alternatives would change. Look facts up yourself. Note each answer on
   the task as the user gives it. When the answer has to be seen, offer
   `work-together`. When it is unclear whether to do the work at all, load
   `shape`.
3. **Write the task** on the board: the outcome, the user's rulings, the
   approach, what counts as done, the check that proves it, and the tasks that
   belong with it. Correct the title if it no longer fits.
4. **Read it as a fresh agent** with only the task and the repository. Every
   question that agent would have to ask goes back to step 2.
5. **Get one agreement.** Take the fingerprint of the text you wrote, show the
   user what they are agreeing to, including each choice in it that they have
   not ruled on. Propose the target, merge method and who merges, then wait
   for agreement. Only explicit delegation authorizes an agent merge.
6. **Record the yes** with `agree` on an enabled board or as an agreement
   note in the ordinary process. Mark the task `groomed` separately.

Take related tasks through steps 1 to 4 together, then ask for one yes to the
whole set. On an enabled board write one answer for the whole set. In the
ordinary process every task gets its own note.

When the user agrees with a change, make the change, take the fingerprint again,
and record that text. Ask again only if the change opens a new question.
When recording a chat answer, verify that the version you read back
matches the agreed change exactly before sending it to the board.

## Deliver

Only a request to work on, fix or build the task continues here. In T3 Code,
rename the thread to the task id and a short title. Hand the requested tasks
to [deliver](../deliver/SKILL.md) before starting any of them. Leave the rest
of an agreed set for later. For several together or a phase, use its group
method from the outset.
