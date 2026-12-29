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

A delivery can pick up a group answer recorded before reservation through
its members. The approved set, terms and cap must still match. An added
member can inspect the earlier answer without inheriting it.
An answer naming a delivery stays in its history. For answers without a
delivery ID, a former member connects the delivery to earlier group
answers, but no longer connects it to groups approved after it left.

When the workflow checks readiness, the milestone records the number of
the answer it used. That link lets a finished delivery show its approval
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

## Task pickup

An answer for a single member of an existing group carries `member_only`.
The row keeps the earlier member order, other approved texts, permissions
and shared terms. Only the named member’s approval and permission can
change. The operator retains the merge. A member can proceed when its own
requirements hold, but the group needs confirmation before submission.
A later console go-ahead names its actual recipient and keeps the group
merge on hold. A full group answer replaces this restriction. Transfer
format 27 and later preserve and validate the distinction.

When another member has a newer, separate answer, its earlier text stays
in the group for comparison. That `agreement_member` row has `superseded`
set. Lookups of the other member's history and latest answer skip the row.
This lets an independent task receive permission without changing the
other member's approval or restoring group merge authority.

A host keeps one `pickup_reservation` row per task with a confirmed T3
reservation. It records the thread ID, system label and a request key
derived from the task, launch attempt, destination, options and displayed
version. It is written in the same transaction as the queue entry and any
permission. A matching retry can notify only the thread still named by
the board. The receipt never grants permission and does not transfer with
the board.
