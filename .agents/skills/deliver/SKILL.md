---
name: deliver
description: Deliver one agreed Mimir task, or several on one branch, through a verified merge. Use only on explicit request.
disable-model-invocation: true
---

# Deliver

Use `mimir` for board operations. Follow the project's required checks and
order, including when to open a pull request. The lead owns the branch,
board transitions and handoff. On resumption, match the task, branch and
review record to the actual commits and continue from the first unmet step.

For several tasks together, read [the group method](references/group.md)
before **Pick up**. It says what the group adds to each step below.

## Pick up

Read the named task with all notes, decisions, dependencies and history.
Find the latest agreement. It must record the operator's yes, the text
fingerprint and who merges. A grooming flag alone carries no authority.

Compare the agreement's fingerprint with the first 12 characters of the Git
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
title or description first. Fingerprint the resulting text and record the
new agreement before building.

Proceed with confirmed criteria, checks, target and merge authority only
when dependencies and holds allow it. Respect an existing owner's work.
If the board requires a task check, record it against the current rules
and text before starting.

## Implement

Start the task before editing, with the real session identity and branch.
Use a working branch off the intended base. Keep existing work that fits
the agreement. If the scope must change, return to **Pick up** for the
operator's decision before continuing.

Prove the agreed behavior with the project's checks. Commit the change and
record the base, commit and results.

## Review

Give one independent reviewer a fresh context with the recorded agreement,
the task text it covers, the exact revision and diff, acceptance criteria,
rules and check results. Review the promise, implementation and tests in
one pass. Only when other work needs the promise before implementation,
review that promise first and carry its rulings into the implementation check.

Require the reviewer to show the supported path, observed failure, expected
behavior and consequence for this change. Compare the same case on the
base for a regression. Give the complete findings, including any later
bot reports, to a separate independent Judge. The Judge rules on each
finding using the evidence supplied, without looking for new problems.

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
working branch to the agreed remote. Resolve later findings through
**Review** and push any verified fixes. Before handoff or merge, confirm
the remote head matches the final verified head, contains exactly the
reviewed work plus its verified fixes and passes the required checks.
Record that head, target, checks and PR link where applicable.

- **Operator merges.** Hand over the exact branch or PR and leave the task
  under review. Wait for the operator to merge.
- **Agent merges when green.** Use the project's merge method and pin the
  merge itself to the final verified head. For a PR, require the merge tool
  to reject a different head. Merge the exact commit by ID directly only
  when the project permits a direct merge. Stop if the required method
  cannot pin the head. If the head changes, verify the new candidate first.

Verify the result independently. For a PR, confirm merged state, target,
the final verified head and the resulting commit. Fetch the target and
verify it contains the final verified head. For rewritten history, compare
the landed change with the reviewed work plus all verified fixes instead.
A message or successful merge request alone proves nothing. Leave the
task open on any mismatch.

## Close

Record the verified merge and run any remaining acceptance checks against
the landed work. Keep a failed or pending check open with its next action.
Only then mark the task done. Preserve essential evidence, lessons and
follow-ups before cleaning up owned temporary work. Report what landed,
what passed and each declined finding with its reason.
