---
name: triage
description: Rule on seeds by asking whether to do the work at all. Use when the user wants to triage or go through seeds, or asks whether a seed such as MMR-s12 is worth doing.
---

# Triage

For a bound board, read `mimir workflow` before the `triage` step. Follow
[the project method](../../../skills/mimir/references/progress.md) when
enabled, including any replacement skill and extra instructions. Keep
pre-task work off the task list until the user decides to file it.

Decide whether each seed should become work. The answer is no unless the seed
earns a yes, and that holds for bugs too. Most seeds were written by an agent
deep in one problem, so look at the evidence afresh.

You recommend and the user rules. Triage ends with rulings on the board. The
work itself starts later, from a task.

## Choose the seeds

Take the seeds the user named. For a general pass include all untriaged
seeds and those ready to resolve. Read each in full. For a promoted seed,
check what its tasks delivered. Resolve only if they satisfied the ask.
An abandoned task alone proves nothing.
Leave out any seed that this session filed, and say so: it needs a reader who
did not write it.

## Judge each seed

1. **Separate evidence from opinion.** Keep what was observed. Set aside the
   seed's view of its importance and its proposed fix. Check the evidence
   against today's code, and check what was already decided: the user's rulings
   on the seed or its tasks, and the history of the text or code it would
   change. A ruling stands unless the facts have moved.
2. **Name the path that reaches it,** starting from something a person or agent
   really does: a command, a screen, a tool call, stored data. For an idea,
   name who runs into the lack and what already serves them today. A test that
   calls an internal function is not a path. With no path the answer is no,
   and the better question may be whether that code should exist.
3. **Argue for not doing it.** Weigh how bad it really is and how often it
   really happens against the time, the added complexity, and the tests kept
   from then on. Say what is unknown instead of guessing.
4. **If it survives, ask whether it is the right work.** Look for a larger
   cause and a smaller answer, and search the board for other seeds and open
   tasks with the same cause.
5. **Recommend one:**
   - **No.** Say what would change the answer.
   - **Not now.** Name the event it waits for. Without one, the answer is no.
   - **Do it differently.** Say what to do instead of the seed's fix.
   - **Do it as written.**

A seed is a matter of fact when the work already shipped or it repeats
an existing request with no new evidence or requester to track. Close it
yourself and list it on the sheet with the evidence. Everything else waits for the user.

## Show one sheet

Put the whole pass in one reply, with seeds that share a cause in one entry.
Write each entry so that someone who has not read the seed can rule on it, and
label its parts:

- **Heading:** the seed ids, what they are about in plain words, and your
  recommendation
- **Seen:** what was observed, and the path that reaches it
- **Why not:** the case against, with what is unknown
- **Why it might still be worth it:** the best case for it
- **What happens:** for a yes, the task it becomes and its parent, or the open
  task that takes it on

List the seeds you closed and the ones you left out at the end. Then ask the
user to agree to the sheet or name the exceptions, and wait.

## Record the rulings

Write what the user ruled, in words that make sense without this conversation.
`skills/mimir/references/seeds.md` has the seed commands.

| Ruling | On the board |
| --- | --- |
| No | `reject`, with the reason and what would change it |
| Not now | Record the deferral and the event it waits for as described below. |
| Do it, or do it differently | `promote` to a task whose description holds the evidence, the path, the case against and why it lost, and what to do. It still needs grooming. |
| Already shipped | `resolve`, with where it shipped |
| Exact duplicate | `reject`, naming the record that covers it |

**Not now.** Park only a new seed, with the event it waits for. Leave a
promoted seed promoted. For a promoted or already parked seed, append
the ruling and event to its description with `update`, preserving the
existing text. A seed takes no annotations. If the event is a task or
phase, annotate that record with the seed id.

When an ask adds evidence or a requester needs to follow an existing task,
use `promote --link` after agreement and add the evidence to that task. For several
seeds with one cause, promote the first and link the others to the same task.

The pass is done when every seed on the sheet has a ruling and a reason on the
board.
