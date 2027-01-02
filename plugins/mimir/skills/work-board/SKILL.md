---
name: work-board
description: Only use when directed by the Mimir routing table or explicitly requested. Read-only project status, direction and next-work recommendations.
---

# Work board

Use the `mimir` skill to read the project the user named or the one
identified at session start. If neither is known, ask which project to
read. Never run `mimir bind` or infer a project from the remote for a
board read. Pass the project explicitly on scoped calls.

Start with the project overview.
Read the direction, active work and handoffs before looking at the queue.
Check details only where they could change your answer. If the board is
unavailable, say what you could verify. Never guess what is ready.

**Read only.** Use the overview's attention counts. If you need seed
reconciliation, use only a dry run where available. Ordinary triage can
annotate tasks. Avoid inbox reads that create entries. Never change a
record, reserve work or acknowledge a notification just for looking.

## Answer the question

For status, summarize what is underway, what changed, what is waiting
and whose answer would help. For direction, explain what the project
is trying to achieve and why. Stop there unless asked for a recommendation.

For next work, offer up to three choices. Recommend resuming unfinished
work first when appropriate. Weigh project direction, queue order, holds,
dependencies and what each choice unblocks. Group related tasks that can
be delivered together. For each option name the work, its IDs, why now
and what still needs settling. Say when nothing can start and what would
change that. Wait for a choice.

## Follow a selection

Answer questions about a choice read-only. A bare pick gives context.
Use `groom` to define work for later. If asked to start or resume, go
straight to `deliver`, including its group method for a group or phase.
A selection alone grants no permission to begin or merge.
