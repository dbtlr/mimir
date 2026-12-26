---
name: groom
description: Groom a task to an agreement that lasts, and pick up a task that has one. Use when the user names a task to work on, picks one from the board, or asks to groom one or several.
---

# Groom

Turn a task into one that a fresh agent could build without asking anything,
and get the user's yes to it once. That yes holds in every later session until
something it relied on changes.

## Check for an agreement

Read each named task in full, notes included. Then find its latest agreement
note. [The agreement note](references/agreement.md) shows its form and the
command that compares it with the task.

**No agreement note:** [groom the task](#groom). A task marked `groomed` with no
such note still needs the user's yes.

**An agreement note:** check that everything it relied on still holds.

1. **The task.** The fingerprint in the note matches the task now, and no later
   note changes or questions what was agreed.
2. **The premise.** Apart from this task's own work, the code still is as the
   task says. Reproduce a bug on the unfixed code.
3. **The rules.** The repository guidance and board rules it relies on still
   say what the task assumes.

When all three hold, say so in one line, and go to [Deliver](#deliver) without
asking again. When one does not, tell the user what you found and what it means
for the task, then groom the part that changed and ask for a new yes.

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
   not ruled on, and ask for their yes and who merges. Recommend one. Then
   wait.
6. **Record the yes** as an agreement note, and mark the task `groomed`.

Take related tasks through steps 1 to 4 together, then ask for one yes to the
whole set. Every task in the set gets its own note.

When the user agrees with a change, make the change, take the fingerprint again,
and record that text. Ask again only if the change opens a new question.

## Deliver

A request to groom ends at the recorded yes. A request to work on, fix, or build
a task goes on from it:

1. Start the task on a branch, with this session's identity. In T3 Code, rename
   the thread to the task's id and a short title.
2. Load `autonomous-delivery`, or follow `finishing-work` when it is not
   installed. Deliver the tasks the user named, and leave the rest of an agreed
   set for later.

For a whole phase, load `build-run`. It asks for its own agreement, because it
adds terms such as a time limit.
