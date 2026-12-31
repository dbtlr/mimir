---
name: groom
description: In a bound Mimir project, prepare tasks for agreement or check an existing agreement when the user picks or asks to work on a task.
---

# Groom

Leave a task another agent can build without the conversation. Grooming
alone ends at agreement. Only a request to begin or resume leads to delivery.

## Check the record first

Use the `mimir` skill and its `references/agreements.md` for reads and
writes. Read the full task, notes, dependencies, decisions, rules and
current agreement. Include the delivery and every affected member for a
group.

For **Start in T3**, first verify the reservation belongs to this thread
and system. Stop on a released, reassigned or unverifiable reservation.
Recheck before any board write, including after waiting for an answer.
The explicit launch requests work on current terms. A queue or wake
alone grants nothing. Neither a launch nor a go-ahead delegates merge.

Check the premise against the project. Reproduce a reported bug.

- **Current answer.** Reuse the exact approved text and terms if the
  premise and rules still hold. Respect later corrections and revocations.
  For a grooming request, report what holds and stop. For a request to
  work, continue to **Hand off** below.
- **Older note only.** Show the prior terms, any known differences and
  the current proposal. Ask for confirmation once, even if the note
  matches exactly or the task is marked groomed. Stop and wait. Never
  copy an old answer into a new approval. Leave other tasks alone.
- **Missing or changed terms.** Settle just what is open. Show the
  changes since approval. A request to work on a task cannot by itself
  approve new or changed terms.

## Reach agreement

Before proposing merge terms, check the project's review requirements.
The operator merges by default. If independent review is unavailable,
explain any stricter project requirement or the self-review fallback in
`deliver`. Never offer an agent merge for self-reviewed work.

1. Check the evidence and the design behind the task. If its premise is
   false, explain what changed and recommend what to do instead.
2. Settle consequential choices one at a time. Give a recommendation
   and the trade-offs. Record each ruling in the user's words. Use
   `shape` to reconsider the work or `work-together` to explore it.
3. Write the outcome, approach, rulings, acceptance criteria, proving
   check and related work on the task. Read it as a fresh agent. Resolve
   any remaining questions before asking for agreement.
4. Read the resulting versions. Show the proposal, including choices the
   user has not ruled on, checks, target, merge method and who merges.
   For a set include the ordered members, shared terms and any time cap.
   Ask for one answer covering the set. If the user requested delivery,
   one reply can approve and authorize starting. Wait for that reply.
5. Record the actual reply against the versions shown. If the answer
   includes a change, update the task and reread it. Carry the answer
   only if the change matches exactly and raises no new question.
   On a stale write, compare again before proceeding. Mark grooming
   separately. Never use notes or a grooming flag to confer permission.

## Hand off

A bare selection gives no permission to start. An explicit request to do
already agreed work supplies the go-ahead. On a paired client record any
new permission for just the requested members, preserving the order and
terms of the agreement. A remote grant can read an answer and must wait
for a paired device to record a missing one.

Only on a delivery request, load `deliver` before starting work. For
several tasks together, use its group method from the outset.
