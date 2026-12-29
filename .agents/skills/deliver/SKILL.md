---
name: deliver
description: Deliver one agreed Mimir task, or several on one branch, through a verified merge. Use when the user requests delivery, including a phase or group. Leave ordinary edits, exploration and grooming alone.
---

# Deliver

Use `mimir` for board operations. When delivering Mimir itself, read
[its checklist](references/mimir.md) before pickup and apply it throughout.
Follow the project's checks and order, including when to open a pull
request. The lead owns the branch, board transitions and handoff. On
resumption, match the task, branch and
review record to the actual commits and continue from the first unmet step.

For several tasks together, read [the group method](references/group.md)
before **Pick up**. It says what the group adds to each step below.

## Check the project workflow

Read `mimir workflow` for the project and follow
[workflow progress](../../../skills/mimir/references/progress.md) before
each step and on resumption. Read the answer before running any project
check, even a baseline test. If a check conflicts with the applicable
instructions, pause it and ask. Use the board's `pick_up`, `implement`,
`review`, `deliver` and `close` choices for new steps when enabled.
Record starts, results and waits on the task or shared delivery. Recover
an outstanding attempt before starting another. Finish an underway step
with its saved method even after switch-off, then use the ordinary process.
If a configured method or model is missing, pause that part and name the
choice and how to resume. A failed read does not establish that the
workflow is off.

## Pick up

Read the named task with all notes, decisions, dependencies and history.
Read [the agreement](../../../skills/mimir/references/agreements.md) for
the task and its group. With the workflow on, require current approved
text, a recorded go-ahead, and explicit delegation for an agent merge.
If only an older note is available, confirm it once at pickup. A paired agent may
record the operator's answer. With a remote grant, wait for that record
from the console or a paired device. A task queued for T3 must name this
thread and system before it starts. A queue or a wake alone grants nothing.
Apply later explicit changes to merge authority. A grooming flag alone
carries no authority.

With the workflow off, preserve earlier approvals, holds and limits. Use
the ordinary agreement procedure. Require the operator's yes, the approved
text and who merges. When relying on an agreement note, compare its
fingerprint with the first 12 characters of the Git
blob ID of the exact title, one newline and the description, with no added
trailing newline. Use the full fields from the same read. For
example, with the CLI and a task ID in `$task`:

```sh
mimir get "$task" -f json | jq -j '.title, "\n", .description' | git hash-object --stdin | cut -c1-12
```

Check later rulings, the rules in force and the premise against the
checkout. Reproduce a reported bug. Carry a current agreement forward
without asking again. If it is missing or stale, settle just what is open
with the operator. When the answer changes the promise, update the task's
title or description first. Record the new agreement on the exact text
before building. For an agreement note, fingerprint the resulting text.

Record the target and permitted merge method alongside the agreement.
Reuse settled project defaults. Ask about unresolved terms before starting.
Proceed with confirmed criteria, checks, target and merge authority only
when dependencies and holds allow it. Respect an existing owner's work.
If the board requires a task check, record it against the current rules
and text before starting.

## Implement

Start the task once, before implementation, with the real session identity
and branch. For a task already in progress, verify ownership and resume.
After a hold, restore cleared handles with `update`.
Use a working branch off the intended base. Keep existing work that fits
the agreement. If the scope must change, return to **Pick up** for the
operator's decision before continuing.

Prove the agreed behavior with the project's checks. Commit the change and
record the base, commit and results.

## Review

When recording workflow progress, start the reviewer and Judge as
separate roles. Read the model choice before each role starts. Keep
the method for the entire review. After a handoff, retrieve the recorded
findings and rulings. A new Judge selection applies only to an unstarted
Judge. Record a clean review explicitly and skip the Judge in that case.

Give one independent reviewer a fresh context with the recorded agreement,
the task text it covers, the exact revision and diff, acceptance criteria,
rules and check results. Review the promise, implementation and tests in
one pass. Only when other work needs the promise before implementation,
review that promise first and carry its rulings into the implementation check.

Require the reviewer to show the supported path, observed failure, expected
behavior and consequence for this change. Compare the same case on the
base for a regression. Give the complete findings, including any later
bot reports, to a separate independent Judge. Skip the Judge when there
are no findings. On an enabled board record a late Judge against the
reviewed revision with the new evidence in `--reason`. Leave the completed
review and any ongoing delivery in place. The Judge rules on each finding using the evidence
supplied, without looking for new problems.

- **Decline** unsupported claims, duplicates and inconsequential issues
  with a short reason. Nobody needs to investigate or file speculation.
- **Separate** proven unrelated problems, however small. Link existing
  work. On this board file a task for defined work or a seed for an open
  question. Send another project's work to its board as a seed.
  Leave the patch and delivery schedule alone.
- **Fix** demonstrated regressions and missed promises within scope.
  If the remedy needs a wider agreement, return to **Pick up** first.

The author commits each fix and reruns the reported case and required
checks on that commit. Record the evidence, rulings and results on the
task with both the commit the reviewer inspected and the final verified
head. These are the same when no fixes were needed.
Keep a failed fix open. Revisit only rulings affected by new evidence.
Missing independent review or an unresolved finding holds delivery.

## Deliver

Submit the task for review at the project's review gate. Publish the
working branch to the agreed remote when the project permits. Resolve later
findings through **Review** and push any verified fixes. Before handoff or merge, confirm
the remote head matches the final verified head, contains exactly the
reviewed work plus its verified fixes and passes the required checks.
Record that head, target, checks and PR link where applicable.

Immediately before handoff or merge, read the task again, including its full
text, agreement, later notes, decisions, dependencies, rules and holds.
For a group, refresh the delivery too, including its terms, membership,
state and decisions of every status. Check each member against the agreed
set and its recorded fingerprint. Require a milestone with all members
staged, all answers applied and no holds. Reread board approvals, go-aheads and merge delegation for this exact set,
including later revocations. Resolve any mismatch before handoff or merge.
Check rules that changed after staging. Refresh the PR target, base, head, findings and check results.
Stop on any material mismatch. Reconcile it with the operator's authority,
return affected work for correction and repeat affected checks before
trying again. Save essential inputs and evidence on the task or design
record and verify recovery without the checkout.

- **Operator merges.** Hand over the exact branch or PR and leave the task
  under review. Wait for the operator to merge.
- **Agent merges when green.** Use the project's merge method and pin the
  merge itself to the final verified head. For a PR, require the merge tool
  to reject a different head. Merge the exact commit by ID directly only
  when the project permits a direct merge. Stop if the required method
  cannot pin the head. If the head changes, verify the new candidate first.

Verify the result independently. For a PR, confirm merged state, target,
the final verified head and the resulting commit. Fetch the target and
verify the merge result is there and includes the reviewed changes. For
rewritten history, compare the landed change with the reviewed work
plus all verified fixes.
A message or successful merge request alone proves nothing. Leave the
task open on any mismatch.

## Close

Record the verified merge and run any remaining acceptance checks against
the landed work. Keep a failed or pending check open with its next action.
Only then mark the task done. Record lessons and follow-ups, update
changed directions and resolve only seeds the work actually satisfies.
Preserve evidence before releasing owned previews, watches and temporary
work. Check for outstanding work and handoffs and leave a session summary
when it would help the next reader. Report what landed, what passed and each declined finding with its reason.
