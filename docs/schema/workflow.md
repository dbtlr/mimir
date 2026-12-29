# Workflow settings

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

A project's **workflow settings** say how its work should go through nine named steps, who
is proposed to merge, and which models review. The operator saves them in the console.
[Reading the settings](../output/workflow.md) covers what each client gets.

The workflow is off in every project, and nothing turns it on yet. Settings can be saved
and read, and no agent follows them.

## `workflow_activation`

Migration 0045 stores a project's activation state on the host. The
`project_key` is the primary key and refers to the project. The `enabled`
flag and positive `generation` are separate from saved settings. A missing row
means off at generation zero. A fresh board import starts off. Saving a
revision never enables a workflow.

[Agreement checks](../output/agreements.md#when-the-project-workflow-is-on)
read activation and the relevant agreement inside the same transaction
as the transition.

## `workflow_revision`

One row for each save, keyed by `(project_key, revision)`. Numbers count up from 1 in each
project. No code updates or deletes a row, so a step that began under one revision can
always read it again.

| Column        | Type    | Null     | Allowed / default                                     |
| ------------- | ------- | -------- | ----------------------------------------------------- |
| `project_key` | text    | primary  | foreign key to `project.key`                          |
| `revision`    | integer | primary  | positive                                              |
| `saved_at`    | text    | required | the instant it was saved                              |
| `settings`    | JSON    | required | the whole of what the operator chose, as listed below |

A project without a row is at revision 0: every default applies. The row has no caller,
because only the console saves one. A save changes no other row, and it leaves the
project's `updated_at` alone.

## What a revision holds

`settings` names every choice. Null means that the project sets nothing there.

| Choice | Values | Default |
| --- | --- | --- |
| `fields.merge_owner` | `operator`, `agent` (which merges when green) | `operator` |
| `fields.task_merge_method` | `squash`, `rebase`, `merge` | `squash` |
| `fields.group_merge_method` | `squash`, `rebase`, `merge` | `rebase` |
| `fields.reviewer_model` | an exact model ID | the agent chooses |
| `fields.judge_model` | an exact model ID | the agent chooses |
| `steps.<step>.skill` | the skill that replaces the step's method | the default method |
| `steps.<step>.instructions` | text added to the method, whichever it is | none |

- The three merge choices are proposals. They grant nothing: the agreement on a task or a
  group says who may merge, and the repository's own policy still applies.
- A model ID names no provider and no machine, so one that a machine cannot offer is kept.
  It holds printable ASCII without a space.
- Instructions are trimmed, and blank ones are stored as null. Replacing a step's method
  leaves its instructions in place.
- A choice that equals its default is still the project's own. It stays if a later release
  changes the default.

## Steps

A replacement skill starts with what the step starts with, and leaves behind what it
leaves behind.

| Stage | Step | Starts with | Leaves behind |
| --- | --- | --- | --- |
| `plan` | `triage` | A seed | A ruling with its reason |
| `plan` | `shape` | An idea | A decision, and tasks if there are any |
| `plan` | `work_together` | A problem that has to be seen | Working code, a chosen approach, or neither |
| `plan` | `groom` | A task | A task someone could build without asking, and the operator's agreement |
| `build` | `pick_up` | An agreed task | Confirmation that the agreement still holds |
| `build` | `implement` | A confirmed task | A commit that passes the task's own check |
| `build` | `review` | A commit and the agreed criteria | A ruling on every finding |
| `build` | `deliver` | Reviewed work | A verified merge, or the project's equivalent |
| `close` | `close` | Delivered work | A true board, with the result, lessons, and follow-ups recorded |

Workflow settings are not [guidance](guidance.md). Guidance is what a project has settled
about its work, and a task is checked against it. No task check reads these settings.
