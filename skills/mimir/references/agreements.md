# Record a task or group agreement

Read the task with `get` and `view` set to `agreement` before asking. For a group,
read each task in the same project and keep the agreed order. A read by delivery
ID also shows the members and their versions. Use each member's own `version`.

Only a paired client has `agree`. Pass `action`, `reply` in the operator's words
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

- `approve` records `terms` (scope, member and combined checks, limits), `target`
  and `method` (`squash`, `rebase`, `merge` or `fast-forward`). If the answer
  preceded drafting, include the proposal the operator saw in `summary`.
  A delivery is optional. If named, its task set, agreement text and time cap
  must match. Supply `delivery` and any `time_cap_minutes` with `--delivery` and
  `--time-cap`.
- Approval alone grants no start. Include `authorize` as a list of task IDs
  (repeat `--authorize ID`) only for tasks the operator said to start.
  The operator merges unless the agreement explicitly delegates the merge
  with `merge_by` set to `agent` (`--merge-by agent`).
- For a later answer send the same ordered members with fresh versions and
  the new reply. Use `authorize` with the additional task IDs in `authorize`,
  `delegate` to give the agent the merge, or `revoke` to return it to the
  operator. Leave out all other terms.

A stale write records nothing. Reread and compare the changes before seeking a
new answer. Never attach an old reply to new text. The latest agreement can
apply again when exact text returns, including any later revocation. Unchanged
independent work can remain authorized while the group merge waits. A smaller
group needs its own answer and explicit merge delegation. Holds, ownership
and guidance checks remain separate.

## Pickup from the console

Check `mimir get KEY-N` and `mimir agreement KEY-N` again when a T3 thread
opens or wakes. Wait for the reservation to name this thread. A launch
message cannot approve work or give permission. If the agreement is
missing, use earlier notes only as evidence, settle the exact terms and
ask for one reply to agree and begin. A paired agent may record that
answer. A remote agent waits for the operator or a paired device.

A console answer may cover just one member of a shared agreement.
`member_only` identifies it. A `group confirmation` difference holds the
group submission and merge until the operator confirms the whole set.
Never infer permission for another member or inherit an earlier delegation.
