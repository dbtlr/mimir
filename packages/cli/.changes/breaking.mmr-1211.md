- Review task changes and merge terms in the private console when the project workflow is on. Approve for later or give permission to begin. An old note supplies evidence and a member answer covers only the named task (MMR-1211).
- Open a grooming conversation for work awaiting agreement. A T3 launch of an approved task grants permission only with a confirmed reservation of the same version. Retry an interrupted launch without duplicating the reservation (MMR-1211).

### Migration

**Affected surface.** Console Engine methods, T3 task launch, agreement history and transfer format 27.

**Why.** Approval, permission to begin and confirmation of a thread are separate decisions. A changed task or interrupted launch must leave the board accurate.

**Before and after.** Projects with the workflow off keep their previous launch behavior. Enabled projects use the displayed pickup version for approval and launch. The optional `member_only` field identifies an approval within a group. Older documents contain no such answers.

**Steps.** Update the host before its clients and refresh open console tabs. Migration 0046 adds the task reference and host-local reservation receipts. Implement `console.pickup`, `console.answerPickup`, `console.reservePickup` and `console.pickupReservation` in clients that implement the whole Engine. Update the destination host before importing a version 27 document.

**Validation.** In an enabled test project, approve a task for later and check `mimir agreement KEY-N`. It should show current approval without permission. Give the go-ahead and verify that the task can begin without opening a thread.
