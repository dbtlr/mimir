---
name: groom
description: Only use when directed by the Mimir routing table or explicitly requested. Define a task so someone can build it later.
---

# Groom a task

Leave a clear definition another agent can use without this chat.

1. Read the task, notes, dependencies and history in one `get` using
   the combined fields in `mimir`. Reuse that read within this step.
   Check decisions, rules and any earlier agreement separately.
   For Start in T3 verify the reservation before acting and again
   before each write, including after waiting for an answer.
2. Explain what happens today and what should change. Check the premise
   against the project. Reproduce a reported bug. If the premise fails,
   explain why and recommend what to do.
3. Settle only consequential gaps, one at a time. Recommend an answer
   and explain the trade-offs. Use `shape` to reconsider the work or
   `work-together` to explore it. Preserve settled answers.
4. Save the outcome, boundaries, decisions in the user's words, acceptance
   criteria and how to verify them on the task. For title or description
   changes follow “Edit existing task text” in `mimir`. Use the version
   you drafted against. On conflict preserve both drafts and reconcile
   before changing the grooming state. Read the result back. If a question
   remains, record it with `needs_answers`. Once the definition is settled,
   mark it `groomed`. Leave an already clear, current definition alone.

**Grooming alone ends here.** Leave publication, merge choices and the
build agreement for start. Never call `agree`, reserve work, start a task
or edit code just to groom. Preserve prior agreements and their history.
A changed definition may put an earlier approval out of date.

If the user already asked to start, return to `deliver` in this conversation.
Do not ask for another start request.
