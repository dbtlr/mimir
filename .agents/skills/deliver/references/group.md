# Deliver several tasks on one branch

Each member goes through the steps in [the skill](../SKILL.md) under the same
rules. This page adds what the group shares: one agreement, one delivery
record (`KEY-dN`), one branch, one clock and one merge. The `mimir` skill's
`references/deliveries.md`, `references/decisions.md` and
`references/scratchpad.md` hold the board operations.

## Pick up the group

For a phase, list eligible unqueued todo tasks and identify exclusions,
including release work, prior claims, holds and outside waits. Look up an
existing attempt before creating one. For an agreed group reuse its record,
terms and journal, creating the journal if missing. Start only if agreed
and unstarted. Never start members to reserve them.

Check every member's agreement, later rulings, premise and rules as
**Pick up** says. All members belong to one phase. Then settle the group's
terms with the operator once:

- the members, and their order from the dependencies between them
- the checks each member needs and the checks the combined branch needs
- one time limit, in minutes, for the whole delivery; propose one
- target, merge method, who merges and any other limit the operator wants

Reuse each answer already on record. Record the terms, the operator's words
and each member's fingerprint as the agreement of one delivery that names
exactly these tasks, with the limit as its time cap and the shared branch.
Set and read back the lead's handles on the delivery at creation and
on handoff. In T3 use harness `t3`, host `T3CODE_ENVIRONMENT_ID` and
session `T3CODE_THREAD_ID`. A task start cannot set the delivery's wake
destination. Link one scratchpad as its run journal. Start the agreed
delivery before its first member.

On resumption, read the delivery with its history, the journal, the branch
and the delivery's decisions of every status, then
[check the clock](#the-clock) before any other work. A plain list of
decisions shows only the provisional ones and hides an answer the operator
has already overturned.

When the workflow is enabled, use `mimir progress KEY-dN` for shared
steps and each task's progress for its own work. Preserve independent
approvals when a member changes. Hold the affected work and the group
merge until the relevant terms are confirmed. A changed group needs
its own explicit delegation. Keep the journal for operational recovery.

Journal the base, outstanding work and who owns it, review revisions,
rulings, check runs, PR and next action before yielding. On each wake or
restart, reconcile these with Git, the board and the actual PR. Restore
missing watches and inspect outstanding results before repeating work.
Read changes with `get KEY-dN --since` from the last saved cursor, save
`as_of` and deduplicate event ids. Read task fields separately. When the harness supports a periodic
recovery check, keep one for the active delivery and record its id in
the journal. Use it for missed board wakes and interrupted work, leaving
PR waits to the PR watch. Otherwise state how to resume manually. Read
the latest board state before acting and avoid repeating questions.
Respect a pause even when a child finishes. Hold its result until resumed.

## Build each member

Take the delivery's ready members in order. A prerequisite counts as met for
another member once it is under review or staged. Waits outside the delivery
still hold a member unless the agreement says otherwise.

Take each member through **Implement** and **Review** once, with its own
commits that name the task. The review covers that member's commits alone.
Submit the member when its review starts and stage it when every finding is
settled and its checks pass. Record the staged commit on the task. Journal
each stage, decision, hold and change of plan as it happens.

### Open choices

Keep unresolved UI choices and dependent work, including server data
shapes, on hold for the operator's pick and required design review.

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
the release of that hold; an open hold runs until now. The delivery's
`elapsed_minutes` leaves holds in, so work the time out from the history. A
blocked member, an outage nobody recorded and time after a return all count.

Check the clock before starting each member, review, round of fixes or run
of the combined checks, and on resumption. When nothing can move until
someone answers or acts, block the delivery itself and say who can clear it.
Release a stop on others once its cause is gone. Respect the operator stops above.

At the limit, stop where you are. Save progress in a commit and push to
the shared branch when publication rules permit. Journal the progress,
open questions, branch
revision and the next action. Block the delivery on the operator, report the
time used and ask whether to continue. Releasing the hold adds no time: go on
only once the operator grants more, recorded as a new time cap with their
words in the agreement.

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

Otherwise give one fresh reviewer those interactions, the combined revision
and the earlier rulings, and ask about the interactions alone. A separate
Judge rules on every finding as in **Review**. Rulings on a member stay
closed unless this shows new evidence. A fix returns its member, and the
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
   branch, with every member staged. Submit the delivery: it is now ready to
   merge, and the clock stops. If anything later needs a change, return the
   delivery and the member first, and come back through this step.
4. **Merge** as **Deliver** says, for the whole branch. Account for every
   staged commit and verified fix. If rewriting history, preserve the old
   head, map each member to the new commits and compare complete trees
   on the same base. Stop on unexplained differences. For a changed base,
   separately review the changes it introduces. Repeat required checks
   on the pushed candidate and refresh the final board and PR checks.
5. **Land.** Verify the merge and run the remaining acceptance checks of
   every member against the landed work. Record the merge and the evidence on
   the members and in the journal, and a pull request on the delivery, which
   takes no such edit once it has landed. Then `land` the delivery, which
   completes all staged members at once. On any failure, leave the delivery
   and its members open with the next action.
6. **Close.** Remove the recovery check, freeze the journal and report as
   **Close** says for the group.
