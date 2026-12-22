# Use the operator console

Open the [host](../guides/host.md) in your browser. With the default local
setup, go to `http://localhost:64647/`. For a phone or another computer,
[set up private HTTPS access](../guides/host.md#reach-it-from-another-device).
The console has no sign-in. Keep access limited to your own devices.

## Review what needs you

Home shows work across active projects. Its **Needs you** section opens the
full list of what waits on you, grouped by project.

The **need you** button in the top bar opens the same list. Its number, also on
the installed app's icon, counts inbox entries you have not cleared, for the
kinds whose [badge is on](../guides/host-integrations.md#set-badge-and-push-for-each-inbox-kind).
At zero the button is not shown, even when the list holds items.
It can be lower than the Needs you list: a task that needs answers, for
example, is on the list but not counted by default. Reading or dismissing an
entry, which the CLI and MCP can do, can also take it off the number while its
record still waits on you.

![Home shows tasks waiting on you, work in progress across projects, and what shipped this week.](../assets/console-overview.png)

Select a card to preview it. Choose **Open** for the full record, or act
directly from the card when it offers an action.

| When you see… | What to do |
| --- | --- |
| A task with questions | Choose **Answer…**, work through the questions, then select **Send**. |
| Provisional decisions | Choose **Review** with the decision count. Confirm or overturn each answer, then send them together. [Overturns update linked tasks](decisions.md). |
| A task blocked on you | Resolve the problem, open the task, and unblock it. |
| A delivery stopped on you | Read the reason. Choose **Clear stop** once work can continue. |

### The Needs you page

For a long queue, choose **Work through all** at the bottom of the
Needs you page to handle one item at a time.


Bookmark `/needs-you` for the full list. **Back to the list** returns
from focus mode. Once you settle an item it leaves the list. A task that
still needs answers stays visible with its next question.

## Check progress

- **Now** shows queued, active, under-review, and staged tasks. Open a task
  to see its latest notes or review its work.
- **Shipped this week** counts completed tasks over the last seven days.
- **When you have a minute** points to work that can wait, including Seeds
  to triage and tasks that need grooming.

For a single project, [open its Work page](console-projects.md).
Use **Brief** to review observations about the project. An unread brief
appears in the inbox separately from **Needs you**.

## Settings

Open **… → Settings**. **Appearance** sets the theme for this browser.
Under **Notifications**, turn on alerts, choose which kinds to receive,
and send a test. Choosing a kind there can only narrow what the host sends: a
kind whose [push setting](../guides/host-integrations.md#set-badge-and-push-for-each-inbox-kind)
is off sends nothing. On iPhone or iPad, open the console from the Home Screen
first. [Set up Web Push](../guides/host-integrations.md#turn-on-web-push-notifications) if alerts are unavailable.

**Devices** lists [pairing requests and paired CLIs](../guides/pairing.md).
**Connections** manages [T3 Code](../guides/host-integrations.md#connect-t3-code).
**About** shows versions and links to **Record health** for store findings.

## Understand offline behavior

The installed console can show the last synchronized pages while offline.
Check the banner before relying on a value. Reconnect to send answers or
save changes. The console never queues writes for later.
