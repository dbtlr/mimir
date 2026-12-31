---
name: groom
description: Groom a task to an agreement that lasts, and pick up a task that has one. Use when the user names a task to work on, picks one from the board, or asks to groom one or several.
---

# Groom

Turn a task into one that a fresh agent could build without asking anything,
and get the user's yes to it once. That yes holds in every later session until
something it relied on changes.

## Check for an agreement

Read each named task in full, notes included. Read the
[board agreement](../../../skills/mimir/references/agreements.md) with
`mimir agreement KEY-N`. Check permission to begin separately from approval
and merge delegation. Honor later rulings and revocations. If no answer is
on file, check the latest [agreement note](references/agreement.md).
If neither exists, [groom the task](#groom). A grooming flag alone supplies
no approval.

For **Start in T3**, check that the board names this thread and system.
The launch sends its prompt after queueing. Stop if the reservation
has been released or belongs to someone else. The explicit launch requests work on
current agreed terms. If terms are missing or stale, settle them in the
thread and ask for one answer to approve and begin. Never infer a go-ahead
from a queue or wake alone.

Check what still holds before relying on either form of agreement.

1. **The task.** Compare the exact approved text, or the fingerprint when
   relying on a note. No later ruling may leave the terms in doubt.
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
6. **Record the yes** with `agree` on a paired device. A remote grant
   can read the answer and wait for a paired device to record it.
   Mark the task `groomed` separately.

Take related tasks through steps 1 to 4 together, then ask for one yes to the
whole set and write one answer for the whole set.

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
