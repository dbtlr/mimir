---
name: work-together
description: Explore something in code with the user when its shape is not known yet. Use when the user wants to try something, is unsure what they want, or wants to compare several approaches before choosing.
---

# Work together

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
When a task is named, read it for context and keep exploring. The board stays
as it is unless the user asks for a note.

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

The user starts this, for example with "ship it". That asks for the agreement in
step 4, and nothing is finished or published before they give it.

1. **Keep the code.** Suggest a rebuild only for code that was built just to
   compare.
2. **Say what is missing** before it can ship, such as tests, documentation,
   or an edge case you skipped.
3. **Write the task** from what was learned: the outcome, the choices the user
   made, what was tried and ruled out, what is missing, and the check that
   proves it is done.
4. **Get one agreement** on that task and on who merges. Ask for it and record
   it as [the agreement note](../groom/references/agreement.md) describes.
5. **Start the task,** finish what is missing, then load
   `autonomous-delivery`. When it is not installed, follow `finishing-work`.
