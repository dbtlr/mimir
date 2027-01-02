# Record a task or group agreement

Read the task with `get` and `view` set to `agreement` before asking. For a group,
read each task in the same project and keep the agreed order. A read by delivery
ID also shows the members and their versions. Use each member's own `version`.

Only a paired client has `agree`. For MCP help use `{"tool":"agree"}`
without an action. Pass `action`, `reply` in the operator's words
and `members` as a list of `{id, version}`. The CLI takes the action as its first
argument and a `--task ID:VERSION` for each member. Replace the versions below
with the ones you read.

```sh
mimir agreement MMR-3
mimir agreement MMR-4
mimir agree approve --task MMR-3:VERSION1 --task MMR-4:VERSION2 \
  --reply "Agreed, start the first." --authorize MMR-3 \
  --terms "Run the parser and writer tests, then round-trip a file." \
  --target main --method squash
```

- `approve` records `terms` (scope, member and combined checks, limits).
  For one local task or report use `local: true` (`--local`) alone for the plan.
  No push, PR or merge. For a PR supply `target`. When the operator merges,
  `method` can remain undecided. Groups, delivery IDs, time caps and agent
  merges require both `target` and `method` (`squash`, `rebase`, `merge` or
  `fast-forward`). If the answer preceded drafting, include the proposal
  the operator saw in `summary`.
  A delivery is optional. If named, its task set, agreement text and time cap
  must match. Supply `delivery` and any `time_cap_minutes` with `--delivery` and
  `--time-cap`.
- Approval alone grants no start. Include `authorize` as a list of task IDs
  (repeat `--authorize ID`) only for tasks the operator said to start.
  For a PR the operator merges unless the agreement explicitly delegates the merge
  with `merge_by` set to `agent` (`--merge-by agent`).
- For a later answer send the same ordered members with fresh versions and
  the new reply. Use `authorize` with the additional task IDs in `authorize`,
  `delegate` to give the agent the merge, or `revoke` to return it to the
  operator. Supply the missing `method` on `delegate` if the PR has none.
  Leave out all other terms.
- To publish previously local work or change an agreed method, record a new
  `approve` on the fresh version with the new reply, complete terms and any
  applicable start permission. Keep the history. Never start the task twice.

A stale write records nothing. Reread and compare the changes before seeking a
new answer. Never attach an old reply to new text. The latest agreement can
apply again when exact text returns, including any later revocation. Unchanged
independent work can remain authorized while the group merge waits. A smaller
group needs its own answer and explicit merge delegation. Holds, ownership
and guidance checks remain separate.

## Start in T3

An explicit **Start in T3** launch requests work on current agreed terms.
The thread opens idle and receives the work prompt after queueing.
Check the task and its agreement against this thread and system. If the reservation
fails or another session owns the work, stop. If approval is missing or
outdated, settle the terms in the conversation before starting. A paired
agent can record the answer. The launch never delegates merging. A queue
or wake alone gives no permission.
