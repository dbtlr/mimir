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
| `status` | `state` is `missing`, `current` or `outdated`. The answer `number` is null when missing. `authorized` is separate from holds and ownership. `merge_by` is null for local work, `operator` for handback or `agent` for a current delegation. |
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

## Acting on an answer

The board records what the operator approved. Agents check the terms,
permission to begin and delegation to merge before acting. A task or
delivery transition neither requires nor creates an answer. Existing
guidance, ownership, membership and hold rules still apply.

At a delivery milestone, the board links the current group answer if one
matches. Closing reviewed or staged work and landing a delivery can return
`agreement_changes` with changed task IDs and differences such as
`membership`, `terms` or `time limit`. An empty array means the answer
matched. If there was no answer to compare, the field is absent. Nonempty
differences appear in the transition reason alongside any `rule_changes`.

## Start in T3

A launch opens an idle thread, queues the task and records a receipt
before sending the first message. Retry uses the same request ID and
only sends a pending prompt for the assigned thread. The agreement stays
unchanged. The agent checks the
assignment and reads the terms in the conversation.
[Start a conversation in T3](../user/console-projects.md#start-a-conversation-in-t3)
explains what to do if the queue write fails.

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

### Choose where work stops

Every `approve` needs `terms` covering scope, checks and limits. Include the
proposal in `summary` if the operator answered before drafting. Omit `authorize`
for approval alone. To record permission to start, include the permitted
task IDs or repeat `--authorize ID`.

| Operator's answer | CLI options on approval | What a fresh agent sees |
| --- | --- | --- |
| Verify locally or attach a report | `--local` alone for the plan | `local only`. No push, PR or merge. |
| Prepare a PR for me | `--target main` | Operator merges. The method can stay undecided. |
| You may squash when green | `--target main --method squash --merge-by agent` | Agent merges subject to the agreed checks and limits. |

On MCP send `local: true` for local work. Omit `target`, `method` and
`merge_by`. All three are null in the saved local answer. A PR requires a
target. Its method may be null if the operator merges. Naming a method
alone never delegates a merge. Groups, delivery IDs and time caps still
require a target and method. The methods are `squash`, `rebase`, `merge`
and `fast-forward`.

To extend local work to a PR, read the current version and record the
new terms and reply with another `approve`. Include the applicable start
permission in the new answer. The task stays in its current lifecycle.
Do not start it again. Read `--history` to see both answers.

```sh
mimir agree approve --local --task AUR-12:VERSION1 --authorize AUR-12 \
  --terms "Check empty files locally." --reply "Build locally."
# After reading the new version and getting approval to publish
mimir agree approve --task AUR-12:VERSION2 --target main --authorize AUR-12 \
  --terms "Check empty files and leave a ready PR." --reply "Open that PR."
# Only after the operator explicitly delegates the merge
mimir agree delegate --task AUR-12:VERSION3 --method squash --reply "Squash when green."
```

### Groups and later answers

- An approval can precede a delivery. To name an existing one, set `delivery`
  (`--delivery`). Its members, editable agreement text and time limit must
  match. Supply the cap as `time_cap_minutes` (`--time-cap`) when there is one.
  A new group needs its own answer, even for a smaller set. Membership edits
  confer no permission and previous delegation stays with the old set.
- For later answers use the same ordered members with freshly read versions.
  `authorize` adds permission for the IDs in `authorize`. `delegate` gives the
  agent the merge and `revoke` returns it to the operator. Send only the action,
  members and new reply, plus the named IDs for `authorize`. When delegating
  a PR with no recorded method, supply `method` with `delegate`. A change
  to an existing method requires new approval. Local work cannot be delegated
  or revoked as a merge.
