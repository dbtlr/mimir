---
name: work-together
description: Only use when directed by the Mimir routing table or explicitly requested. Explore ideas in code and compare approaches.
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
When a task is named, use `mimir` to read it for context and keep exploring.
Before drafting, save the current title, description and version from
the agreement read below. Leave the board alone unless the user asks for a note.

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

## Take the work forward

When asked to build or ship the result, keep the code. Suggest a rebuild
only for a throwaway comparison. Draft the task locally with the choices,
rejected options, remaining work and proving check.

Compare the draft with the user's rulings and the summary they answered.
Use the build agreement in `deliver`. Carry an explicit yes forward when
the summary covered what ships, what remains, checks and stopping point.
If something material is missing or changed, show just the difference
and wait. Leave the board untouched until agreed.

For an existing task, compare against the text and version used to draft
the proposal. Immediately before editing, use MCP `get` with the task ID,
`view: "agreement"` and `history: true`, or `mimir agreement ID --history`.
Check the matching current member, including its version. If the baseline
is missing or anything changed, stop and reconcile before writing.
Respect later answers even when the text matches. A revocation stands
until explicitly reversed.

Skip an unchanged edit. Otherwise write only changed fields. Task edits
cannot reject a concurrent write, so coordinate with any other active
editor first. After creating or editing, repeat the agreement read.
Verify the stored text matches the agreed draft exactly and inspect
any new answers. On a mismatch or stale write, settle the difference
before proceeding.

Reuse current answers. Record only what is missing with the version
from the verified read and the actual reply. For a new `approve` include
the applicable start permission and, if the user answered before drafting,
the proposal as `summary`. For start permission alone use `authorize` with only
`action`, `members`, `reply` and `authorize`. Continue with `deliver` in this
session.
