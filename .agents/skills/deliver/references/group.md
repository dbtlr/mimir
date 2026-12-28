# Deliver several tasks on one branch

Each member goes through the steps in [the skill](../SKILL.md) under the same
rules. This page adds what the group shares: one agreement, one delivery
record (`KEY-dN`), one branch, one clock and one merge. The `mimir` skill's
`references/deliveries.md`, `references/decisions.md` and
`references/scratchpad.md` hold the board operations.

## Pick up the group

Check every member's agreement, later rulings, premise and rules as
**Pick up** says. All members belong to one phase. Then settle the group's
terms with the operator once:

- the members, and their order from the dependencies between them
- the checks each member needs and the checks the combined branch needs
- one time limit, in minutes, for the whole delivery; propose one
- who merges, and any other limit the operator wants

Reuse each answer already on record. Record the terms, the operator's words
and each member's fingerprint as the agreement of one delivery that names
exactly these tasks, with the limit as its time cap and the shared branch.
Link one scratchpad to the delivery as its run journal. Then start the
delivery.

On resumption, read the delivery with its history, the journal, the branch
and the delivery's decisions of every status, then
[check the clock](#the-clock) before any other work. A plain list of
decisions shows only the provisional ones and hides an answer the operator
has already overturned.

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

A choice the agreement leaves open, about the product or the architecture,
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
Release a stop on others once its cause is gone. A stop on the operator is
theirs to clear: they release it, or tell you to go on.

At the limit, stop where you are. Commit and push what exists to the
shared branch, and journal the progress, the open questions, the branch
revision and the next action. Block the delivery on the operator, report the
time used and ask whether to continue. Releasing the hold adds no time: go on
only once the operator grants more, recorded as a new time cap with their
words in the agreement.

## Review the interactions

When every member is staged, list where one member's behavior meets
another's: shared code, or one producing what another consumes, across files
too. With no such place, record that and skip this review.

Otherwise give one fresh reviewer those interactions, the combined revision
and the earlier rulings, and ask about the interactions alone. A separate
Judge rules on every finding as in **Review**. Rulings on a member stay
closed unless this shows new evidence. A fix returns its member, and the
member is staged again once the fix is verified.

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
4. **Merge** as **Deliver** says, for the whole branch. The final verified
   head must contain every member's staged commits.
5. **Land.** Verify the merge and run the remaining acceptance checks of
   every member against the landed work. Record the merge and the evidence on
   the members and in the journal, and a pull request on the delivery, which
   takes no such edit once it has landed. Then `land` the delivery, which
   completes all staged members at once. On any failure, leave the delivery
   and its members open with the next action.
6. **Close.** Freeze the journal and report as **Close** says for the group.
