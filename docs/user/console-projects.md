# Find and review work in a project

From [Home](using-the-console.md), open the project switcher and type a key
or title. Use the arrow keys and Enter to switch. Pin a frequent project
with the pin icon or Alt+P. Pins follow you across devices.

![Aurora’s Work page shows Needs you and Now beside the project views and initiatives in the desktop sidebar.](../assets/console-project.png)

## Choose a view

On desktop, the sidebar lists the project views and the outline of
initiatives and phases. On smaller screens, open the drawer from the top
bar. To go back to Home, choose **All projects**.

| View | Use it to |
| --- | --- |
| Work | Check **Needs you**, see what’s running, and start a task from **Up next**. |
| Tasks | Filter the queue, inspect a task, and review changes. |
| Seeds | [Triage ideas](grooming-new-work.md), promote a request, or park it for later. |
| Guidance | Read the rules every agent on the project works by, and rule on changes to them. |
| Artifacts | Read [frozen work products](preserving-work-products.md) and follow links to the work they describe. |
| Brief | Read the latest observations and check the records they cite. |
| Details | Check the project’s status and description or [configure its workflow](#configure-a-workflow). |

Open an initiative or phase to narrow the work. On its Work page, follow
**See all** to the filtered list. The **In** filter includes tasks under
that container. Remove it to see the whole project. Bookmark the filtered
URL to return to the same scope.

## Configure a workflow

Open **Details → Workflow**. Projects start with the workflow off.
Saving settings leaves the switch where it is.
You can save a revision and [read it from the CLI or MCP](../output/workflow.md).
Only the private console can change it.

Open a step to edit it in place. Closing the step keeps your edits in the
draft. Extra instructions apply whether you use the default method or name
a replacement skill.

- Under **Review**, choose a reviewer and Judge model separately. Pick a
  suggestion from T3 or enter an exact model ID. Any authorized provider
  offering that ID can run the role. Leave a field empty to let the agent
  choose.
- Under **Deliver**, propose who merges and choose separate methods for
  one task and a group. The defaults are operator merge, squash for one
  task and rebase for a group. Only an explicit delegation in the agreement
  lets an agent merge.

Choose **Preview** to compare the changes or read the whole workflow.
**Put back** undoes one change. **Save** publishes the draft as one revision.
To restore a previous setup, open **Earlier revisions**, put one in the
draft, then preview and save it. The intervening revisions stay available.

If another save overtakes yours, compare the latest revision with your draft
and choose which edits to keep. If someone switches the workflow while
Preview is open, check whether your changes would take effect now. Continue
with the displayed state or reopen Preview. Your draft stays in the editor
until you choose **Save**. If you lose connection, keep the page open and
retry after reconnecting. The console never sends the draft automatically.

## Switch a workflow on or off

Choose **Turn on…**. Read what will change and check the saved revision
named on the button. Unsaved changes stay in the editor. You can cancel
without changing the project. When you confirm, agents use that revision
for new steps. A later save changes steps that have yet to start.

Starting a task now requires both [approval and permission to begin](#review-a-task).
Switching on supplies neither. If an agent lacks a required skill or model,
the affected work waits. Hand it to an agent with that skill or model, or
edit the setting for the step or role that has yet to begin.

Choose **Turn off…** to return to the ordinary project process. Current
steps finish under their saved settings. Existing approvals, holds and
merge limits still stand. The saved revisions remain available.

If another window saves or switches first, check the latest state and
choose again. An offline press is never sent on reconnect. When the host
doesn't answer, check the current state before trying again.

## Review a task

On desktop, select a row in **Tasks** or **Seeds** to inspect it without
leaving the list. Select another row to compare records. For a card on
**Work** or **Home**, a press opens a preview over the page. Choose **Open**
for the full record.

Read the task description, dependencies, and **Timeline**. When a task is
under review, choose the outcome that matches the work.

- **Stage** accepts the work on its branch. Use this for a [delivery](deliveries.md).
- **Mark done** completes an individual task.
- **Send back** returns it for changes. Add a reason so the next session
  knows what to fix.

On a phone, **Approve** completes the task and **Stage** is under **More**.

### Approve a task before work starts

With the project workflow on, open the task and choose **Review and approve**.
Read the title, description and marked changes. An old agreement note is
evidence only. If just a fingerprint survives, Mimir can compare it with
the task today but cannot show the old wording. Confirm the version you see.
Other tasks on the board stay as they were.

Check **Who merges**, the method and the target branch. Choose **Agent**
only if the agent may merge when the checks pass without asking again.
A project preference does not grant that permission. For a shared agreement
the sheet names the group. An answer here covers only the task in front of you.

- **Approve for later** records the agreement. Work still needs a go-ahead.
- **Approve and let it begin** also gives permission to start. An agent
  waiting on the board can then start once the normal checks pass.
- **Let it begin** gives just the go-ahead for a current agreement.

None of these opens a T3 thread. Close the sheet to leave the task for
grooming. If it changed while you were reading, compare the changes before
answering again. Reconnect before answering offline. Nothing is sent on
reconnect without a new press.

### Start a conversation in T3

From **More**, use the shortcut for a connected system or **Start in T3** to
choose launch settings. A task without current approval opens for grooming.
The agent can ask for one reply to agree and begin. For a current agreement
the launch gives permission only when T3 has confirmed a thread and Mimir
has reserved the same version for it.

If a launch is interrupted, use **Retry** in the same tab to continue that
attempt. Reloading the tab does not send a second request.
**Open in T3** takes you to a known thread even if its reservation failed.
A thread alone gives no permission. When a task changes during launch,
review the new terms before choosing again. If the thread missed its
notification, retrying the message leaves the saved agreement in place.
If T3 refuses a retry, the console keeps the attempt while you restore
its settings. **Dismiss** forgets the attempt in this tab. It does not close
any thread in T3 or release a reservation. Check T3 before starting again.
See [T3 launch recovery](../guides/host-integrations.md#recover-a-task-launch).

## Read a daily brief

With [agent runs configured](../guides/host-agents.md), open **Brief** and
turn on **Daily brief** for this project. Wait for the morning run or
choose **Refresh**. Open the cited records to check an observation.
If a piece offers an action and [T3 Code is connected](../guides/host-integrations.md#connect-t3-code),
review and edit the prompt before starting a thread.

## Open a record by ID

Enter a short path such as `/AUR-8` after the host address. It opens the
same task as `/p/AUR/8`. Seeds (`/AUR-s4`), Artifacts (`/AUR-a3`),
rules (`/AUR-g7`), and guidance changes (`/AUR-c1`) also have short paths. Archived projects appear under **Archived** in the
switcher. Use **Unarchive** to resume work on one.
