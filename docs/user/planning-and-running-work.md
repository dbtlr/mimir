# Plan and run work

Use `mimir next` to find ready tasks in project order. Use `mimir get ID`
to see what a task depends on, who is working on it, and why it may be
on hold. Replace the Aurora IDs below with IDs from your project.

## Shape the hierarchy

```text
project → initiative → phase → task
```

- A **project** owns one work tree.
- An **initiative** states a goal or durable workstream.
- A **phase** is a testable increment toward that goal.
- A **task** is a discrete outcome with a knowable done state.

Tasks may sit directly under an initiative when a phase would add no useful
meaning. Use a checklist for steps that share one outcome.

## Track steps within a task

```sh
mimir item add AUR-8 "Try an expired link"
mimir get AUR-8
mimir item check AUR-8 1
```

Use the number returned by `item add`. To retire an open step, run
`mimir item drop AUR-8 1 "Covered by the integration test"` instead of
checking it. Both outcomes are final. Open items do not block completion.

## Order the ready queue

Rank is the work order. Priority and size are signals that help filter or judge
work, but they never override rank.

```sh
mimir next
mimir reorder AUR-8 --top
mimir reorder AUR-9 --after AUR-8
```

Rank belongs to tasks only and runs across the whole project, so `--before` and
`--after` take any ranked task in the same project. Phases and initiatives carry
no rank. To run one phase after another, depend on it: `mimir depend AUR-12 --on
AUR-11` holds every task under AUR-12 out of `next` until AUR-11 settles.

### Find a missing task

Read `mimir get AUR-8` and check its status and delivery.

- **Awaiting** means a dependency on the task or a parent has yet to settle.
- **Blocked** or **parked** means a hold is in effect.
- **Queued** means a session reserved the task. Started or finished work
  also leaves the ready list.
- For a [delivery member](deliveries.md), use `mimir next --delivery AUR-d1`.

If the task looks ready, check `mimir bind` and retry `mimir next` without
filters. For example, `--eq grooming:groomed` hides ungroomed tasks.

## Groom tasks

Ready answers whether anything stops a task from running. Grooming answers a
different question: is the task understood well enough to run? A task is
`not_groomed` until someone says otherwise, then `needs_answers` or `groomed`.
You set it with a verb. Mimir never infers it from the description.

```sh
mimir groom AUR-8 groomed
mimir groom AUR-8,AUR-9 groomed "scoped in the sign-in design"
mimir groom AUR-10 needs_answers "which store owns the lock?"
mimir create task "Add the retry wrapper" --parent AUR-4 --groomed
mimir next --eq grooming:groomed
```

List the ids first, then the state, then an optional note. A note becomes an
annotation on each task, and `needs_answers` requires one so the open questions
live beside the task. `create --groomed` is for tasks carved from a finished
design.

`next` keeps its rank order and shows each todo task's grooming state in its
rows. `--eq grooming:groomed` narrows the queue to work that is ready to pick
up. Grooming never gates `start`. In a project with rules in force, `start` needs a
[check of the task](../output/task-checks.md#record-a-check) against them. If a task you already started hits a
question, block it with `mimir block <id> --on you "the question"`. Editing a description
leaves the state alone, so re-groom a task whose edit changed what it asks.

## Record dependencies

```sh
mimir depend AUR-9 --on AUR-8
mimir undepend AUR-9 --on AUR-8
```

An unsettled dependency makes a task `awaiting`. A task that other work awaits
is `blocking`. Mimir calculates both from the dependency links.

<a name="keep-lifecycle-true"></a>

## Submit and finish a task

If the project workflow is on, check `mimir agreement AUR-8` before
starting. Approval can be for later. Starting, reopening and going directly
to done also need permission to begin. You can queue a task while waiting.
After work starts, an edit leaves the work in place. Get approval for the
revised text before submitting or staging it.

```sh
mimir start AUR-8
mimir submit AUR-8
# After approval and merge:
mimir done AUR-8
```

If review finds a problem, run `mimir return AUR-8 "Missing integration coverage"`
before marking it done. Make the change and submit again. For a group of
tasks on one branch, [stage them in a delivery](deliveries.md).

In a project with rules in force, `stage`, and `done` on a task that is not staged, are
refused when the task was never checked or a rule changed since its check. Compare the task
and the finished work with the rules, and
[check the task](../output/task-checks.md#record-a-check). With a check and no changed rule,
there is nothing more to do.

Use `abandon` when work is no longer worth completing. Use `reopen` only when a
terminal decision was wrong, not when new follow-up work appears.

## Put work on hold

```sh
mimir block AUR-8 --on others "waiting for vendor credentials"
mimir unblock AUR-8 "credentials arrived, stored in the team vault"
mimir park AUR-9 "deferred until the next release"
mimir unpark AUR-9
```

Block for an external obstruction. Park for a deliberate deferral. Both keep
the underlying lifecycle intact.

The words after `unblock` are an optional reply to the block. The task's history
keeps them beside the reason it was blocked.

A block records who can clear it. `--on you` means you must answer or act.
`--on others` means someone outside the board must, such as another team, another
project's board, or a vendor. Without `--on`, a task that has an `upstream` seed
blocks as `others` and any other task blocks as `you`, so set `--upstream` before
you block a task that waits on another board. Another task is never an owner:
waiting on a dependency stays the derived `awaiting` status.

To change an owner, `unblock` the task and `block` it again; `block` refuses a
task that already has a hold. `mimir get` shows a `block owner` line while a task
is blocked, and `--eq block_owner:you` lists the blocks waiting on you. Only blocks you own appear under **Needs you**. A stale block of either
owner still shows as going cold, so an old external block nudges you to chase
the other party.

## Record direction and context

Use direction to explain why one goal comes first. Read the existing
direction before updating it. `--direction` replaces the whole text.

```sh
mimir update AUR --direction "Finish recovery before widening sign-in work."
mimir annotate AUR-8 "Vendor sandbox reproduces the timeout."
```

Do not restate the ready queue in direction prose. `overview` already composes
direction with live state:

```sh
mimir overview
mimir tree AUR
mimir get AUR-8 --col history
```
