---
name: deliver
description: Only use when directed by the Mimir routing table or explicitly requested. Start or resume work and stop where agreed.
---

# Start or resume work

Use `mimir` and its `references/agreements.md`. Follow project checks,
review and publication order. For a phase or several tasks on one branch,
use [the group method](references/group.md) from the outset in place of
the single-task build agreement.

## Pick up

For **Start in T3**, verify the reservation belongs to this thread and
system first. Recheck before each board write, including after a wait.
After start check the active owner. If released or reassigned, stop
without changing the board or checkout. A launch requests work on
current terms. A queue or wake alone grants nothing.

Fetch the task once per step, including history in the same `get` as
the usual fields (see `mimir`). Read the agreement with history separately.
Check later decisions, ownership, holds, dependencies, guidance and rules
in force. For groups
include the delivery and each member. Inspect the results against Git and
the work in hand. Stop affected actions on a mismatch or missing evidence.

- **Resume** a current agreement at its first unmet step. Verify the
  recorded revision, branch, results and any PR. Respect later answers.
  Revoking merge permission leaves authorized implementation intact.
  A new session or preference never replaces the agreement.
- **Start** with the existing definition. Resolve gaps or changes with
  `groom` inline. Mark a settled definition groomed if needed. Reuse
  settled answers. If the agreement is missing or stale, explain what
  changed and propose the build below. A note or grooming state cannot
  stand in for approval.
- **Ship existing work** within the accepted limits. If publication was
  deferred, settle just the new terms and record a fresh approval on
  the current version. For a PR handback, the operator may choose
  the merge method later.
  Keep existing work. Never restart the task.

## Build agreement for one task

Before a new proposal in a bound clone, read
`git config --local --no-includes --get-all mimir.delivery` in the project.
Use a single recognized value as the suggested stopping point. A direct
instruction takes precedence. Never write the setting or use it as permission.

| Value | Offer |
| --- | --- |
| `local` | Verify locally. No push, PR or merge. |
| `pr` | Prepare a ready PR against the agreed target. The operator merges and can choose the method later. |
| `merge` | Propose a target, method and conditions for the agent to merge. Require explicit delegation. |

If unset, offer the choices together. For invalid, repeated or unreadable
settings, explain briefly and offer the same choices. Respect project
restrictions. For a report or expressly deferred shipping, use local terms.

Use current project requirements. If independent review is unavailable,
explain the fallback below and keep the merge with the operator.

Offer one choice covering scope, approach, checks, review and where to
stop. Say that choosing authorizes the build. Wait for the answer unless
the user already covered these terms explicitly. Once chosen, proceed
without a second start request. A start request alone can authorize
previously approved work but cannot approve new terms or delegate a merge.

Record the actual reply and applicable start permission on a paired
client against the versions shown. A grant waits for missing permission.
If the write is stale, compare again and settle any difference. Never
attach an old reply to a different version.

## Implement

**Read, inspect, then act.** Before each start, handoff, submission, stage,
publication, merge or completion, fetch the current task and agreement.
Check the other pickup facts. Inspect the results before requesting the action.
Combine independent reads within that step. Never batch the action with
its checks or another transition. Status alone confers no authority.

Require current approval and recorded start permission before building
or resuming. Run any required task check. Start once with the actual
session and branch. On resumption restore cleared ownership instead.
Confirm ownership succeeded before requesting any edit. Keep existing
work that fits. Implement and verify on the intended base in this session.

**Before handing back or pausing**, even for local work, reread the task
and agreement after verification. Inspect them before writing the handoff
or releasing ownership. A read after parking is too late. Record the
base, revision, checks and precise next action. Preserve the work and
release or transfer ownership on interruption.

- **Shipping deferred.** Stop locally. No push, PR, merge or premature
  completion. Keep the verified change available for later.
- **Local result is final.** Pass all required pre-submission checks and
  reviews first. If any fail, keep the task in progress. At the project's
  review gate, submit the in-progress task on the board. Finish any
  remaining review and checks, record evidence and confirm `under_review`
  or `staged` before `done` so agreement changes are reported. No push,
  PR or merge.
- **Delivery agreed.** Submit at the project's review gate. Continue
  through the agreed review and delivery without another shipping prompt.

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
findings through **Review**. For an explicitly agreed local merge, check
the branch and target. Verify the candidate contains exactly the reviewed
change and verified fixes. Preserve essential evidence outside temporary checkouts.

Repeat the pickup checks immediately before handoff or merge. Confirm
the current target and authority, and the method for an agent merge.
Stop on any material mismatch or unresolved finding.

- **Operator merges**, including after self-review. For a PR, hand back
  when ready for the operator. Leave the method open if undecided. Give the exact
  revision, checks and remaining steps. Leave the task under review or
  the group at its milestone. Wait for the operator to merge.
- **Agent merges when green.** Pin the merge to the verified head. For
  a PR require a merge tool that rejects a different head. Merge locally
  by commit ID only if permitted. Stop if the method cannot pin the head.

## Close

Verify a final local result against its acceptance criteria. For a merge,
check the intended target, fetching it when remote. For a PR check merged
state and the merged revision. For rewritten history
compare the landed change with the reviewed work plus verified fixes.
A successful request alone proves nothing.

Record the outcome, run remaining acceptance checks and only then mark
work done. Preserve a precise next action on any interruption. Update
changed direction, record lessons and follow-ups, resolve only satisfied
seeds and report results and declined findings with reasons.
