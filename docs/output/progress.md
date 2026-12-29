# Hand off a task or delivery

[Output contract](../output-contract-reference.md) · [Workflow settings](workflow.md) · [Agreements](agreements.md)

A progress entry records what an agent tried, the settings in use and
where to find its result. An independent task has its own history, even
inside a delivery. Use the delivery ID for work shared by the whole group.
Reading or writing progress never approves a task, changes its state or
grants permission to start or merge.

## Read before acting

```sh
mimir progress AUR-3 --history -f json
mimir progress AUR-d1
```

The Engine method is `progress({id, history?})`. MCP uses `get` with
`view: progress`. A caller needs read access to the subject's project.

| Field | Meaning |
| --- | --- |
| `id`, `project` | The task or delivery and its project |
| `enabled`, `latest_revision` | Whether new steps use the workflow and which revision is available |
| `step`, `reviewer`, `judge` | Latest entry for the current step and each of its roles, or null |
| `version` | Opaque token for the read, required for a write |
| `history` | All entries, oldest first, only when requested |
| `recorded` | On a write, the number it recorded or recovered |

A new step takes the latest saved method and its extra instructions. The
step keeps them until it finishes. A reviewer's and Judge's model choices
take effect separately when each role starts. Look up an entry's settings
with `mimir workflow -p AUR --revision N`. In a role entry the revision
identifies the model selection. The method and instructions still come
from the review step. If the workflow is switched off, finish that step
under its saved settings, then follow the ordinary project process.

## Record a change

Use `recordProgress` in the Engine or `note` with `action: progress` on
MCP. Both take the fields below. Use `id` for the task or delivery, and
the latest progress `version`. A grant needs write access to this project.
Only the host supplies the recorder, time and sequence number.

```sh
mimir record-progress AUR-3 --version VERSION --request-id start-37 \
  --step review --work-revision COMMIT --state started \
  --attempt review-37 --next "Read the reviewer model and start the reviewer"
```

Replace the placeholders with the values for this attempt. CLI options
use hyphens where the Engine uses underscores. Keep `work_revision`
fixed throughout this step, including its roles. Use a real commit or
a durable work reference. A new `request_id` identifies one write.
If its reply is lost, find the request in history or retry that exact
write. The response includes the original entry number and current view.
Reusing the ID for other content or writing over a stale read fails.
Compare the latest work and settings before deciding what to do next.

Use one of the [nine steps](../schema/workflow.md#steps) and describe the
next action in `next`. Include the harness `attempt` except when waiting.

| `state` | What to record |
| --- | --- |
| `waiting` | Work has yet to begin. Give a `reason` and a way to resume. New settings can resolve the wait. |
| `started` | Name the attempt. For a review role also give the actual `model` and `provider`. Record the same running attempt and work revision again to update its next action without restarting. |
| `uncertain` | Give the `reason` the outcome is unknown. Recover that attempt before starting another. |
| `interrupted` | Explain in `reason` how you know the attempt stopped without a result. Retry just that part with a new attempt ID. |
| `completed` | Give a durable `result` or reference. For a reviewer use `clean` only if there were no findings. |

Omit `role` for a step. Within a started review, write `reviewer` first.
Use `judge` only after the reviewer records findings. A selected model
must match its exact ID. An agent may choose any authorized provider
offering it. The host checks the reported model against the selection.
It cannot verify the provider's availability, the conversation or the
work performed. Check the actual findings and rulings before closing review.

If an uncertain attempt is confirmed running, record `started` with the
original attempt ID and work revision. Resume the parent review first if
its status was uncertain. Its method and active role selections stay fixed.

For a late finding on the same reviewed revision, record a new `judge`
under `review` with a fresh attempt ID and a `reason` identifying the
new evidence, such as a PR comment link. The original review remains
complete. A delivery already underway keeps its attempt and settings.
Finish the ruling before continuing delivery. The current view carries
the review roles into delivery of the same revision, with earlier results
available in history.

The [storage contract](../schema/workflow.md) describes transfer. Find
results in board artifacts, notes or the PR so another agent can inspect
them even after the original checkout is gone.
