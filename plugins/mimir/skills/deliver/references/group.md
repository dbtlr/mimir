# Deliver several tasks on one branch

Each member goes through the steps in [the skill](../SKILL.md) under the same
rules. This page adds what the group shares: one agreement, one delivery
record (`KEY-dN`), one branch, one clock and one merge. The `mimir` skill's
`references/deliveries.md`, `references/decisions.md` and
`references/scratchpad.md` hold the board operations.

## Pick up the group

Look for an existing attempt first. Resume it with its terms, branch and
journal. For a new phase delivery, list eligible unqueued tasks and
explain exclusions such as prior claims, holds and outside waits.

Check each member as **Pick up** says. Require one recorded group answer
covering the following terms. Individual approvals alone cannot approve a
group. Reuse current answers. Use `groom` for gaps in a member's
definition. For missing or changed terms present one group proposal
and wait for agreement. Record the reply, ordered versions and actual
start permissions on a paired client before reservation.

- The exact members from one phase, ordered by dependency
- Checks for each member and for the combined result
- One time limit for the whole delivery, in minutes. Propose one if missing.
- Target, merge method, who merges and any other limits

Reserve the exact approved set in one delivery, even when only some
members may start. Never start tasks to reserve them. Copy the agreed
terms verbatim and match the time cap. Verify the stored terms and
membership against the answer. Set and read back the lead's actual
session and branch at creation and handoff.

Start the delivery once, just before its first authorized member.
The delivery's `authorized` flag reports whether **all** members can
start. Even when it is false, an individual member may have permission.
Check each member's own recorded go-ahead immediately before starting it.
Leave members without permission reserved and unstarted.

Keep one linked scratchpad for handoff. Save the base, current revision,
outstanding work and owners, decisions, evidence and next action. After
interruption, compare the delivery history and all decisions, including
overturned ones, with the journal, branch and any PR. Check the clock
before resuming. Recover outstanding results before repeating work.
Respect pauses even if a worker has finished. Say how to resume manually
when automatic notifications are unavailable.

## Build each member

Take the delivery's ready members in order. A prerequisite counts as met for
another member once it is under review or staged. Waits outside the delivery
still hold a member unless the agreement says otherwise.

Take each member through **Implement** and **Review** once, with its own
commits that name the task. The review covers that member's commits alone.
Repeat **Pick up** separately before each member and delivery transition.
Inspect the results before acting, even between submission and staging.
If a prerequisite changes, pause its dependents. Continue independent
authorized work where the shared terms still hold. Submit each member at
the review gate. Stage it after all findings are settled and checks pass.
Record the staged commit on the task. Journal each stage, decision, hold
and change of plan as it happens.

### Open choices

Pause unresolved design choices and dependent work for the operator's
pick and any review the project requires.

Any other open product or architecture choice within the agreement
belongs to the operator. Keep building on a provisional answer:

1. Count the delivery's provisional decisions of either class. With fewer
   than three, record a decision with the options, your recommendation, the
   answer taken and why. Link the delivery and every member it affects,
   including members not started yet.
2. With three open, leave the question unanswered. Block each member that
   needs the answer on the operator, with the question and its options as
   the reason. Carry on with every member that does not need it.
3. When the operator answers a held question, record the answer on the
   members it holds and unblock them. When a ruling brings the count under
   three, take the oldest held question through step 1 first, then unblock
   the members that waited on it.

When only the decision cap stopped the delivery, clear that stop once
the operator's confirmations free capacity. For every other operator stop,
wait for release or an explicit instruction to continue.

Confirm or overturn a decision only to record the operator's own answer to
that question. A choice that would widen the scope waits for the operator's
approval before anything is built on it.

### The clock

The limit covers the time from the delivery's first start until it is ready
to merge. Subtract only the intervals its history records between a hold and
the release of that hold. An open hold runs until now. The delivery's
`elapsed_minutes` leaves holds in, so work the time out from the history. A
blocked member, an outage nobody recorded and time after a return all count.

Check the clock before starting each member, review, round of fixes or run
of the combined checks, and on resumption. When nothing can move until
someone answers or acts, block the delivery itself and say who can clear it.
Release a stop on others once its cause is gone. Respect the operator stops above.

At the limit, stop where you are. Save progress in a commit and push to
the shared branch when publication rules permit. Journal the progress,
open questions, branch revision and the next action. Block the delivery
on the operator, report the time used and ask whether to continue.
Releasing the hold adds no time. Continue only after the operator approves
the revised terms and the recorded answer and delivery limit match again.

## Change the group

Only the operator can authorize dropping work or abandoning an attempt.
Preserve the branch, reusable revisions, answers and outstanding work in
the journal. Stop outstanding work safely. On abandonment, close the
authorized draft, abandon the delivery, end watches and recovery checks, and
freeze the journal.

For a smaller delivery, return a milestone to running. Check dependents
and agree on the remaining scope and terms before proceeding. Return a
staged task before removing it from membership. Park unfinished work with
its recovery details. Rebuild from the agreed base with only retained
changes and fixes. Verify excluded behavior is gone, recheck dependencies
and affected interactions, then repeat staging checks and combined checks.

## Review the interactions

When every member is staged, list where one member's behavior meets
another's: shared code, or one producing what another consumes, across files
too. With no such place, record that and skip this review.

Otherwise apply **Review** to the interactions alone on the combined
revision, carrying the earlier rulings. If any member or the combination
needed self-review, hand the whole merge to the operator. Keep prior rulings
unless this shows new evidence. A fix returns its member, and the
member goes through submit, checks and stage again once the fix is verified.
Record declines and known limitations on the delivery with `decline` and
`limitation`. Link filed follow-ups with `update KEY-dN --follow-up`.
Apply these recording rules to member reviews and late findings too.

## Merge and close together

1. **Get every answer.** Read the delivery's decisions of every status and
   its members' holds again. Present each provisional decision and each held
   question to the operator and wait. Passing checks and merge authority do
   not stand in for an answer. Go on only when no decision is provisional
   and no member is held.
2. **Carry each correction.** An overturned decision is a ruling on every
   task it links. Return each staged member it changes, fix it, verify it
   as a fix under **Review** and stage it again. Look again only at the
   interactions the correction changed.
3. **Check the combination.** Run the agreed checks on the final head of the
   branch, with every member staged. Recheck the complete group answer,
   permissions, decisions, holds and shared terms. Submit the delivery for
   milestone review. The clock stops. Return the delivery and affected
   members before rework, then come back through this step.
4. **Hand off or merge** as **Deliver** says, for the whole branch.
   Repeat the group checks and read merge delegation and revocations
   immediately beforehand. A milestone grants no authority.
   Account for every staged commit and verified fix. If rewriting history,
   preserve the old head, map each member to the new commits and compare trees
   on the same base. Stop on unexplained differences. For a changed base,
   separately review the changes it introduces. Repeat required checks
   on the final candidate and refresh the board and any PR.
5. **Land.** Verify the merge and run the remaining acceptance checks of
   every member against the landed work. Record the merge and the evidence on
   the members and in the journal, and any pull request on the delivery, which
   takes no such edit once it has landed. Then `land` the delivery, which
   completes all staged members at once. On any failure, leave the delivery
   and its members open with the next action.
6. **Close.** End any recovery check, freeze the journal and report as
   **Close** says for the group.
