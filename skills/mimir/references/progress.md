# Resume a workflow from the board

Read `mimir workflow -p KEY` and `mimir progress KEY-N --history` before
choosing a method. Use the delivery ID for shared steps and each task ID
for its own steps. On MCP use `get` with `view: workflow` on the project
and `view: progress` with `history: true` on the task or delivery.

Check the task, [agreement](agreements.md), later rulings, guidance,
dependencies, holds and ownership. Match the recorded work revision and
results against Git, the PR and the actual attempt. A progress entry
changes none of those facts. Never use it as approval or permission to
start or merge.

## Choose the next action

- With no unfinished step, use the latest workflow. When it is off, follow
  the ordinary project process. Keep existing approvals, holds, merge limits
  and completed work. A project setting can only propose merge terms.
- For a new step on an enabled project, use its named skill in place of
  the default method, with the step's extra instructions in either case.
  Check that it can deliver the specified outcome. If the skill is missing,
  record `waiting` and name the step, skill and how to resume on another
  machine or after an operator changes the setting. If instructions conflict
  with the method or an agreement, pause that part and ask. Continue
  independent work.
- A step already started keeps its method and instructions even after
  switching off. Use its recorded settings revision, for example
  `mimir workflow -p AUR --revision 2`. After it finishes read the workflow
  again. A change to a future step does not invalidate completed work.
- For `started` or `uncertain`, find the actual attempt and recover its
  result. If it is still running, follow that harness's completion channel.
  If you confirm an uncertain attempt is running, restore `started` with
  the original attempt ID. Recover the parent before reporting its roles.
  If status is unknown, record `uncertain`, explain what would settle it
  and pause that part. Record `interrupted` only after confirming the
  attempt stopped without a result. Start a fresh attempt for that part
  alone, keeping its saved method and model. Never repeat a completed
  step or role without new evidence.

## Record one change

Use `mimir record-progress` or MCP `note` with `action: progress`.
Use the opaque version from the subject's progress read. Use a unique
request ID for each write. After a lost reply, read progress and find
that request before retrying the identical input. A stale write needs a
fresh comparison. Never start another worker merely to get a new receipt.

```sh
mimir progress AUR-3 -f json
mimir record-progress AUR-3 --version VERSION --request-id begin-17 \
  --step review --state started --work-revision COMMIT \
  --attempt review-17 --next "Start the reviewer"
```

Replace the sample identifiers with the real ones. Keep the same work
revision for the whole step. Use a commit or durable work reference.
Record one of `triage`, `shape`, `work_together`, `groom`, `pick_up`,
`implement`, `review`, `deliver` and `close` when it has a task or delivery.
Keep pre-task work in its ordinary location. Do not create a task for
tracking alone.

To update the next action while work continues, record `started` again
with the same attempt and work revision, a fresh version and a new request
ID. Include the latest commit or evidence in the next action. This updates
the handoff without launching another worker.

Include `--attempt` for every state except `waiting`, which means the
work has yet to start. Give `--reason` for waiting, uncertain or interrupted
work. For `completed`, include `--result` with a durable location or
outcome. Store evidence such as findings and rulings in the task,
an artifact or the PR before its original context goes away. Put the
specific next action in `--next`. MCP uses the same fields with underscores
in place of hyphens, plus `id` for the subject.

## Carry a review across agents

Start the review step once. Record the reviewer and Judge separately
under it with `--role reviewer` or `--role judge`. Before each role starts,
read the latest selection for that role. If the workflow was switched off
during review, finish with the review's saved settings. Use the exact
selected ID on any authorized provider offering it. When unset, choose
normally. Record the actual `--model`, `--provider` and attempt at start.
A role already running keeps its selection.

If the selected model is unavailable, record that role as waiting, name
the model and propose a handoff or explicit change. Recheck the selection
before starting the role. Do not silently substitute another model.

A completed reviewer reports `--result clean` only when there were no
findings. Skip the Judge then. Otherwise preserve the findings reference
and send those findings once to the Judge. Record the rulings, verify the
fixes and complete the step. An unstarted Judge can take a new selection
without rerunning the reviewer. A missing result never means clean.

When new findings arrive on that revision after review, keep the original
review complete. Record only a fresh Judge under `--step review` with
`--role judge` and the new evidence reference in `--reason`. Keep the
same work revision for delivery. Finish the ruling before advancing it.
