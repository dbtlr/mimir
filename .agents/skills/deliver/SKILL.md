---
name: deliver
description: In a bound Mimir project, deliver agreed work on request, including a group or phase. Leave ordinary edits, exploration and grooming alone.
---

# Deliver

Use the `mimir` skill for board operations, including its
`references/agreements.md` for reading and recording answers. Follow the
project's checks, review method and publication order. For several tasks
on one branch, read [the group method](references/group.md) before pickup.
It adds to the same steps.

## Pick up

Read the task in full, its history, later rulings, decisions, dependencies,
holds, owner, rules and agreement. For a group include every member and the
delivery. Verify the premise against the code and the rules in force.
On resumption compare the saved evidence with the actual revision,
branch and review results. Continue at the first unmet step.

**Before each start, submission, stage and merge, read first and act
separately.** Fetch the current records and inspect the results. Compare
the terms below, ownership, holds, dependencies, rules and later rulings
with the work in hand. Stop the affected action on a mismatch or missing
evidence. Only then issue the transition in a separate call. Never batch
it with its checks or the next transition. The board can accept a change
of status even when approval is stale.

- **Approved scope.** Match the text and terms, including changes to
  prerequisites and the group. If missing or stale, use `groom` to settle
  only the difference. An old note alone needs one confirmation at pickup.
  Never import it as approval. Reuse current answers across sessions.
- **Permission to begin.** Require the recorded go-ahead for this version.
  An explicit request to do approved work supplies it. If missing, record
  that request before starting or ask if the user has yet to give it.
  Only a paired client can record answers. A remote grant waits for the
  missing answer. A queue, a status or a new owner grants nothing.
- **Who merges.** The operator merges unless explicitly delegated in
  the current agreement. Apply later revocations. Losing delegation
  leaves permission to do already authorized work intact.

For Start in T3, verify that the task belongs to this thread and system
before acting. A launch requests work on current agreed terms. Stop on a
released or reassigned reservation. With missing or stale terms, ask in
that thread for one reply approving the terms and authorizing work.

## Implement

Respect ownership, holds and dependencies. Run any required task check
against the current rules and text. Start each task once before editing,
with its actual session and working branch. Work off the intended base.
Restore cleared handles on resumption. Keep existing work that fits the
agreement. Return to **Pick up** for material changes.

Prove the agreed behavior with the project's checks. Record the base,
commit and results. Submit at the project's review gate.

## Review

Unless the project specifies a different method, give one independent
reviewer the agreement, task, exact revision and diff, acceptance criteria,
rules and check results. Review the promise, implementation and tests
together. Review a promise earlier only if another task must rely on it
before implementation.

Require the supported path, observed failure, expected behavior and
consequence. For a regression compare with the base. Give every finding,
including later reports, to a separate independent Judge. Skip the Judge
if there are no findings. Have the Judge rule on the supplied evidence
without looking for new issues.

- **Fix** a proven regression or missed promise in scope. Ask before
  widening the agreement.
- **Separate** a proven unrelated problem. Link existing work or file a
  task for defined work or a seed for an open question.
- **Decline** unsupported claims, duplicates and inconsequential issues
  with reasons. Leave speculation off the board.

**When delegation is unavailable**, follow any stricter project requirement.
Otherwise review the change yourself. Compare each criterion to the diff
and checks, exercise the failure paths and examine untested risks. Rule
on findings using the same evidence standard. Record and disclose the
self-review and its limits. **The operator must merge this work**, even
when the agreement delegated merging. Carry this restriction through
handoffs and the whole group. Never treat an interrupted review or an
unresolved finding as a clean result.

Commit fixes and repeat the reported cases and required checks. Keep
the reviewed revision, rulings and verified head together on the task.
Revisit only rulings affected by new evidence.

## Deliver

Publish only where agreed. If there is a PR, check its actual head,
target, base, outstanding comments and required checks. Resolve later
findings through **Review**. For local delivery check the local branch
and target. The candidate must contain exactly the reviewed change
and verified fixes. Preserve essential evidence outside temporary checkouts.

Repeat the pickup checks immediately before handoff or merge. Confirm
the current target, merge method and authority. Stop on any material
mismatch or unresolved finding.

- **Operator merges**, including after self-review. Hand over the exact
  revision, checks and remaining steps. Leave the task under review or
  the group at its milestone. Wait for the operator to merge.
- **Agent merges when green.** Pin the merge to the verified head. For
  a PR require a merge tool that rejects a different head. Merge locally
  by commit ID only if permitted. Stop if the method cannot pin the head.

## Close

Verify the actual result on the intended target, fetching it when remote.
For a PR check merged state and the merged revision. For rewritten history
compare the landed change with the reviewed work plus verified fixes.
A successful request alone proves nothing.

Record the merge, run remaining acceptance checks and only then mark
work done. Preserve a precise next action on any interruption. Update
changed direction, record lessons and follow-ups, resolve only satisfied
seeds and report results and declined findings with reasons.
