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

Open **Details → Workflow**. The workflow stays off while you configure it.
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
and choose which edits to keep before saving again. If you lose connection,
keep the page open and retry after reconnecting. The console never sends
the draft automatically.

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
