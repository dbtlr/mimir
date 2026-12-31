---
name: work-together
description: Explore something in code with the user when its shape is not known yet. Use in a bound Mimir project for trying ideas or comparing approaches.
---

# Work together

Keep pre-task work off the task list until the user decides to file it.

The user steers and you build, so that both of you can see what the work
should be. Code here is provisional: it can be rough, change direction, or be
thrown away. Work in short turns until the user ends it or moves the work into
delivery.

## Explore

1. Take the smallest step that shows something: a screen, an output, a
   behavior. Build it instead of describing options.
2. Show the result. Say what you learned and what you would try next.
3. Wait for the user. Their reaction picks the next step.

Keep the work local, with a commit wherever the user may want to come back.
When a task is named, read it with the `mimir` skill for context and keep
exploring. Leave the board alone unless the user asks for a note.

## Compare approaches

Use this when the user wants several approaches side by side.

1. **Agree what to compare on.** Propose the approaches and two to four points
   that would decide between them, then wait for the user's answer. Build
   nothing before it.
2. **Build every approach,** separately, and only far enough to judge it on
   those points. Work through all of them without stopping, in parallel where
   that helps.
3. **Show them side by side** in one table: a row for each approach, a column
   for each point, and what you ran or saw as evidence. Recommend one.
4. **Let the user choose.** They may pick one, combine several, or reject them
   all. Then say in a sentence what ruled out each of the others.

## Move to delivery

When the user says "ship it", keep the code. Suggest a rebuild only for
code built just to compare. Check the message they answered.

Draft the task locally, including the choices, rejected options, remaining
work and proving check. Before writing to the board, compare the draft with
the user's rulings and the summary they answered.

- If the summary covered **what ships, what remains and how to verify it**
  and the draft matches, carry the yes forward without asking again.
- If the summary was incomplete or a material term is new or changed,
  show the difference and wait for agreement. If the user declines or
  hasn't answered, leave the board intact and stop here.

Settle the target and merge method if the project leaves them open.
The operator merges unless they explicitly delegate. Use the `mimir` skill
and its `references/agreements.md` to create or update the task.

Before recording the answer, read the title, description, version and
agreement history together. Repeat this check after any stale write.

- Match the stored text to the agreed draft exactly. Stop and settle
  any difference with the user.
- Check for later answers even when the text matches. Reuse what is
  already recorded. A revocation stands until the user explicitly
  delegates again. If the order or meaning is unclear, stop and ask.

On a paired client, record only the outstanding answer using the version
from that same read. Include the summary, reply and permission to begin
for a new approval. Hand off to `deliver` once the answer is recorded.
