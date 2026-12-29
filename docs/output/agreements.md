# Task and group agreements

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

Approval covers the exact title and description of each named task and the shared
terms. Permission to start and delegation to merge are separate choices. A
[grooming state](writes.md), note, [task check](task-checks.md) or editable
[delivery agreement](deliveries.md) grants neither permission.

## Read the answer

| Engine | CLI | MCP |
| --- | --- | --- |
| `agreement` | `mimir agreement AUR-12` | `get` with `{"id":"AUR-12","view":"agreement"}` |
| `agreement` with history | `mimir agreement AUR-d1 --history` | `get` with `{"id":"AUR-d1","view":"agreement","history":true}` |
| `recordAgreement` | `mimir agree` | `agree` on a paired device |

Use a task or delivery ID for either read. A regular `get` includes
`agreement_status` when an answer is on file. It gives the approval `state`,
the answer `number`, whether a start is `authorized`, and who merges
(`merge_by`). The full read also reports a missing approval.

| Field | Meaning |
| --- | --- |
| `id`, `version` | The requested record and the version read. Use each task’s own version for a write. |
| `status` | `state` is `missing`, `current` or `outdated`. The answer `number` is null when missing. `authorized` is separate from holds and ownership. `merge_by` is `operator` or `agent`. |
| `members` | Current task text, `id`, `version`, `status` and `waiting_on` for each task. |
| `live` | When associated with a delivery, its current ID, member IDs, terms and time cap. Compare with the recorded answer. Newly added tasks have their own versions and gain no permission. |
| `agreement` | The latest answer or null. It holds the approved text and start permission for each member in the agreed order, all shared terms, and the reply, device and time. |
| `history` | With history requested, every answer, newest first. Each carries the terms in effect at the time. |
| `changed`, `group_current`, `next` | Changed members or shared terms, whether the whole agreement still holds, and the next step. |

A task or delivery detail read that races an edit to the displayed terms can
return a conflict. Read it again before relying on the status.

After a task edit, inspect both the current and approved text. Unchanged,
independent tasks can retain permission while the group merge waits. Restoring
the exact text restores the latest applicable answer if the other terms hold.
An earlier delegation cannot override a later revocation. Still check the premise,
later rulings, holds and ownership before acting.

## When the project workflow is on

Mimir checks the current answer in the transaction that moves the work.
These checks apply even to a project with no guidance rules. An unmet
requirement returns a `conflict` with a next step and leaves the record and
its history alone.

| Operation | Requirement |
| --- | --- |
| Queue or return for corrections | No new agreement or permission |
| Start, reopen from done or abandoned, or finish directly from todo, queued or in progress | Current approval and permission to begin |
| Submit a task for review or stage it | Current approval, including after a return |
| [Submit a delivery](deliveries.md#delivery-lifecycle-writes) | Current group approval, all members staged and unheld, and all linked decisions answered |

A changed prerequisite can hold a dependent member. An independent task can
keep moving while its own approval and the shared terms hold. Reopening
can reuse a current answer. Neither a reservation nor a change of agent
grants permission.

A landed task keeps its old delivery link for history. To reopen the task
on its own, record standalone approval and permission to begin. Reopening
clears that link. The delivery keeps its history and its merge delegation
does not carry over to the task.

When finishing a task from review or staging, or landing a delivery, a late
mismatch alone does not refuse the closeout. The result includes
`agreement_changes`, an array of changed task IDs and shared differences
such as `membership`, `terms` or `time limit`. A missing answer reports
`missing approval` with the affected IDs. An empty array means the check
found no differences. The transition reason records nonempty differences
alongside any `rule_changes`. The field is absent when this check did not run.
Existing guidance, ownership, membership and hold rules still apply.

## Console pickup

The task page uses `console.pickup` with a task ID. The result is null while
the workflow is off. Otherwise it holds an `agreement` view, whether the
approval is usable (`approved`), its group context, a merge proposal,
any previous note offered as evidence and the displayed `version`. The
version also covers the settings, evidence and shared terms. It differs
from the individual task version used by `agree`.

The private console uses `console.answerPickup` with the displayed version.
For `approve` or `approve_and_start` on a standalone task it supplies the
target, method and merge owner. For a group member it preserves the shared
terms and changes that task alone. A `member_only` answer identifies the
member, keeps the other tasks’ permissions and puts the group merge on hold
until a full group agreement. The `authorize` action grants only permission
to begin the current task. None of these actions changes its lifecycle.

The T3 adapter calls `console.reservePickup` only after it receives a thread.
The reservation and any new permission commit together. A changed version
refuses the operation without a partial write. For a missed message, the
adapter looks up the receipt with `console.pickupReservation` using the
task ID and original request key. This console-only read remains available
after switch-off. It gives no permission to reserve the task again.
A paired device cannot invoke
the two console writes on the operator’s behalf. It may still record a chat
answer with `agree`.

## Record an answer

Only the CLI and MCP client of a paired device can record a chat answer. The host
records the device as `caller` and supplies `at`. This identifies the device
reporting the reply. It does not verify who spoke. [Access grants](../guides/access-grants.md)
can read agreements in their projects, including history.

Read every task before asking. Copy each version from that read into a repeated
`--task ID:VERSION`, in the agreed order, with the exact reply. For example,
replace `VERSION1` and `VERSION2` below with the versions you read.

```sh
mimir agreement AUR-12
mimir agreement AUR-13
mimir agree approve --task AUR-12:VERSION1 --task AUR-13:VERSION2 \
  --terms "Test imports and exports separately, then round-trip a file." \
  --target main --method squash --reply "Yes, start imports." --authorize AUR-12
```

On MCP send `action`, `reply` and `members` as an ordered list of `{id, version}`
objects. A write returns the full read for the first member. A stale version
refuses the entire write. Reread and compare what changed before seeking a new
answer. Never substitute a newer version into the previous answer.

- `approve` requires `terms`, `target` and `method` (`squash`, `rebase`, `merge` or
  `fast-forward`). Include the scope, member checks, combined checks and limits
  in the terms. If the operator answered before drafting, preserve the proposal
  they saw in `summary`. Omit `authorize` for approval alone. Otherwise send the
  permitted task IDs as a list, or repeat `--authorize ID`. The operator merges
  unless the agreement delegates it explicitly with `merge_by` set to `agent`
  (`--merge-by agent`).
- An approval can precede a delivery. To name an existing one, set `delivery`
  (`--delivery`). Its members, editable agreement text and time limit must
  match. Supply the cap as `time_cap_minutes` (`--time-cap`) when there is one.
  A new group needs its own answer, even for a smaller set. Membership edits
  confer no permission and previous delegation stays with the old set.
- For later answers use the same ordered members with freshly read versions.
  `authorize` adds permission for the IDs in `authorize`. `delegate` gives the
  agent the merge and `revoke` returns it to the operator. Send only the action,
  members, new reply and, for `authorize`, the named IDs.
