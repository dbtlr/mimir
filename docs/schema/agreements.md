# Task and group agreements

[Schema reference](../schema-reference.md) · [Commands and output](../output/agreements.md)

An agreement records the operator’s answer about one task or a set in one
project. A task can be approved for later, authorized to start, or both.
Merge authority is separate. A task check records a comparison with project
rules. Neither a check nor the task’s grooming state grants approval.

## What stays on the board

Each answer adds a numbered `agreement` row in its project and one
`agreement_member` per task, in the agreed order. The number starts at one.
Each answer keeps its own snapshot, including the exact task titles and
descriptions, start permissions, the shared terms, proposed summary when
supplied, merge target, method and owner. The time and recorder come from
the host. The reply reports the operator’s words. The recorder identifies
the device that reported them.

Local answers have null `target`, `method` and `merge_by`. For a PR that
the operator will merge, only `method` can be null. A later delegation
can supply the missing method. A new approval records a change from local
work to a PR without rewriting the earlier answer. Only a complete merge
plan can cover a delivery.

A delivery can pick up a group answer recorded before reservation through
its members. The approved set, terms and cap must still match. An added
member can inspect the earlier answer without inheriting it.
An answer naming a delivery stays in its history. For answers without a
delivery ID, a former member connects the delivery to earlier group
answers, but no longer connects it to groups approved after it left.

A milestone records the number of the current group answer if one matches. That link lets a finished delivery show its approval
even when a single task was approved before reservation and reopened
after landing. The milestone confers no permission. The landing records
how far the project’s answer history had reached. A revocation between
readiness and landing stays visible, even after the task reopens. During
that interval, an answer without a delivery ID must match the readiness
members, terms, time limit, target and method, or name a specific member
for a member-only answer. A shared task alone cannot link a different group.
A new approval after landing belongs to the new work. Older milestones without
a recorded number keep their existing history.

An approval can name an existing delivery. Its live membership, agreement
text and time cap must match when recorded. The order comes from the answer.
The editable delivery text alone confers no authority. A later instruction
can add start permission for selected members or change who merges for that
same ordered set. A changed set needs its own delegation.

A write names the version of every task seen before the answer. It compares
them within the transaction that records the entire answer. A stale version
refuses the write for the whole group. A version covers the current task
text and the latest answer, so an intervening delegation also matters.
The [transfer document](transfer.md) preserves full history. An older board
starts without recorded approvals.

## What holds today

Read the newest answer for the task or delivery. Compare each stored member
with the current task text and latest applicable answer. A different title
or description invalidates that member. The same text restored brings its
latest answer back into effect unless superseded. A later revocation still
stands. Comparing text avoids treating a tag change as an edit.

A changed member holds up its dependents within the group, including
dependencies inherited through a phase or initiative. Independent
members can still have permission to begin. A changed set or shared terms
requires confirmation. The group cannot rely on its merge delegation while
any part is outdated. Read the recorded answer to see the original terms
alongside the current state.

## Earlier member answers

Earlier console answers can carry `member_only`. The row names the member
whose approval or permission changed. The merge stays with the operator
until a new group answer. Transfer format 27 and later preserve this distinction.

When another member has a newer, separate answer, its earlier text stays
in the group for comparison. That `agreement_member` row has `superseded`
set. Lookups of the other member's history and latest answer skip the row.
This lets an independent task receive permission without changing the
other member's approval or restoring group merge authority.

A host keeps a `pickup_reservation` row for each confirmed T3 launch,
keyed by task and request. Queueing the task records its thread and the
pending work prompt together. Acknowledgement clears the prompt. The
receipt stays after cancellation so a retry cannot restore an old launch
after another one. Receipts convey no authority and stay on that host.
