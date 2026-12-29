# Workflow settings: what applies, and how to save it

[Output contract](../output-contract-reference.md) · [Documentation](../README.md)

The [schema reference](../schema/workflow.md) defines the steps, the choices, and their
defaults. This page covers what the read and the save take and return.

## Where to call it

| Engine method | MCP tool | CLI |
| --- | --- | --- |
| `workflow` | `get` with a project ID and `view` `workflow` | `mimir workflow -p KEY` |
| `console.saveWorkflow` | None | None |
| `console.setWorkflowEnabled` | None | None |

Only the console saves. The Engine refuses the save from a paired device, an access grant
of any level, and a host agent run, and no other write takes these settings.

## Read what applies

```sh
mimir workflow -p AUR
mimir workflow -p AUR --history
mimir workflow -p AUR --revision 2 -f json
```

`workflow` takes `project`, an optional `revision` (0 for the defaults, the newest without
it), and an optional `history: true`. It returns:

| Field | Contents |
| --- | --- |
| `project`, `enabled` | The project, and whether agents follow the settings for new steps. Initially off |
| `generation` | Number of switches on this host, starting at zero |
| `revision`, `saved_at` | The revision shown, and when it was saved: 0 and null for the defaults |
| `latest_revision` | The newest revision |
| `fields` | Each merge and model choice, as `value` and `source` |
| `steps` | The nine steps in order: `step`, `stage`, `title`, `starts_with`, `leaves_behind`, and `skill` and `instructions`, each as `value` and `source` |
| `settings` | The revision's own choices, with null for each one the project does not set |
| `version` | A token for the exact project, `revision`, and `settings` shown. A save sends it back. Its form can change between releases |
| `history` | Only with `history`: the `revision` and `saved_at` of every save, newest first |

A `source` is `default` or `project`. A null `skill` is the step's default method, and a
null model leaves the choice to the agent.

The project is read as an access grant sees it: one outside the grant, or an archived one,
does not exist.

## Save a draft

`console.saveWorkflow` takes `project`, the whole of `settings`, the `revision`
and `version` the draft was opened from, and the activation `generation`
shown in Preview. It returns what `workflow` returns.

- The save is one new revision or nothing. It turns nothing on.
- A draft that equals the newest revision adds none, and the answer is that revision.
- The read must be of the newest revision, and its settings must still be the ones stored.
  A board restored from a backup can hold other settings under the same number, so
  `version` is compared too.
- To go back to an earlier revision, read it for its `settings`, and save them over the
  `revision` and `version` of the newest. The revisions between them stay.

## Refusals

| Case | Code | The refusal says |
| --- | --- | --- |
| A save from anywhere but the console | `validation` | That only the console changes the settings |
| `revision` is not the newest | `conflict` | The newest and, when it is higher and the draft's own read is still on record, the choices that changed since, such as `review.skill`. Nothing was saved |
| `revision` is the newest, but `version` is not that of its settings | `conflict` | That they are not the settings the draft was opened from, and that the board may have been restored. Nothing was saved |
| `generation` changed after preview | `conflict` | The workflow was switched. Review whether the draft would apply now before saving it again |
| A choice that is missing, unknown, or malformed | `validation` | Its place in `settings` |
| A revision that was never saved | `not_found` | Its number, and the newest |
| An unknown project, or a read of an archived one | `not_found` | Its key |
| A save to an archived project | `conflict` | That it is archived |

## Switch a saved workflow

Only the console can call `console.setWorkflowEnabled` successfully. Send
`project`, `revision`, `version` and `generation` from a read of the latest
revision, plus the desired `enabled` value. Revision zero uses the defaults.
The response is a fresh workflow view. A change increments `generation`
once without saving a new revision or publishing an open draft.

An intervening switch in either direction or a new saved revision makes
the press stale. The Engine returns `conflict`. Reread the workflow and
let the operator review it before another press. A paired device, an agent
run or a grant cannot switch the workflow.

Read [progress](progress.md) to find which revision an unfinished step
or role uses. Turning off leaves that work and its recorded results in place.
