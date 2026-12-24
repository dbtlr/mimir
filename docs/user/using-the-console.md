# Use the operator console

Open the [host](../guides/host.md) in your browser. With the default local
setup, go to `http://localhost:64647/`. For a phone or another computer,
[set up private HTTPS access](../guides/host.md#reach-it-from-another-device).
The console has no sign-in. Keep access limited to your own devices.

## Review what needs you

Home shows work across active projects. It opens with **Inbox**: the entries
that count toward your badge, heaviest first. **See all** opens the
[inbox](#the-inbox). For the full list of what waits on you, grouped by
project, choose **Needs you** in the sidebar, or **Everything that needs you**
under **When you have a minute**.

The **Inbox** button in the top bar opens the inbox too. On a phone it shows
only a dot and its number. The installed app's icon, **Inbox** in the sidebar,
and Home show the same number: the inbox entries you have not cleared, of the
kinds whose [badge is on](../guides/host-integrations.md#set-badge-and-push-for-each-inbox-kind).
At zero the button is not shown, and Home says how many cards still need you.
The number can be lower than the Needs you count: a task that needs answers, for
example, is on that list but not on your badge by default. Opening a record in the
console, in its preview, on its page, in the queue, or in its walkthrough, marks
its entry read. Seeing it in a list does not. A delivery’s page does not mark the
decisions it counts: open their card or choose **Review**. A read or dismissed entry can come
off the number while its record still waits on you: a blocked task that holds up
no other work does once you open it, and a stopped delivery stays until it is
cleared or dismissed. Dismiss an entry from its card on Home or on the
[inbox page](#the-inbox). The CLI can read and dismiss entries too.

![Home shows two blocked tasks from the inbox, work in progress across projects, and what shipped this week.](../assets/console-overview.png)

Select a card to preview it. Choose **Open** for the full record, or act
directly from the card when it offers an action.

| When you see… | What to do |
| --- | --- |
| A task with questions | Choose **Answer…**, work through the questions, then select **Send**. |
| Provisional decisions | Choose **Review** with the decision count. Confirm or overturn each answer, then send them together. [Overturns update linked tasks](decisions.md). |
| A task blocked on you | Choose **Reply…**, answer or say what you did, then select **Reply and unblock**. The reply is optional: with an empty box, select **Unblock**. |
| A delivery stopped on you | Read the reason. Choose **Clear stop** once work can continue. |
| A guidance change, _Your call_ | Open it to read the new wording and what its check found, then approve it, send it back, or decline it. |

A reply stays on the task's timeline. If the agent was working in a T3 thread
and the host is [set up for T3](../guides/host-integrations.md), Mimir tells the
thread to read it. The line under the reply box says when it will. If T3 cannot
take the message, for example because its connection expired, the reply is still
saved, and a notice says the thread was not told and what you can do.

An unsent reply stays with its task until you send it or reload the page. A
reply answers only the request it was typed for. If that block is cleared
without it, or the agent asks something else first, nothing is sent: your words
stay where you typed them and on the task's page until you select **Discard
reply**, which you can undo.

### The Needs you page

For a long queue, choose **Work through all** at the bottom of the
Needs you page to handle one item at a time.


Bookmark `/needs-you` for the full list. **Back to the list** returns
from focus mode. Once you settle an item it leaves the list. A task that
still needs answers stays visible with its next question.

### The inbox

**Inbox** in the sidebar lists what asks for your attention across projects,
heaviest first: blocked tasks, stopped deliveries, decisions, guidance changes,
questions, and unread briefs. Entries that count toward your badge come first,
then everything else. Select an entry to preview its record and act on it. A
brief opens its own page.

A guidance change is a proposed edit to the rules a project works by. Its page
shows what each rule says now beside what it would say, what a fresh agent found
when it checked the wording, and the work that follows. **Review** reads you one
rule at a time and ends on your call: approve it, send it back, or decline it. If
the wording moves while you read, nothing is approved, and you see what changed.
You can also
[rule on it from a paired CLI](../output/guidance.md#rule-on-a-change-from-the-cli).

Choose **Dismiss** (✕) to take an entry off the inbox. You cannot undo it, but
the record does not change: if it still waits on you, it stays on the Needs you
page. An entry returns if its record needs you again or starts to hold up other
work.

## Check progress

- **Now** shows queued, active, under-review, and staged tasks. Open a task
  to see its latest notes or review its work.
- **Shipped this week** counts completed tasks over the last seven days.
- **When you have a minute** opens everything that needs you, and points to work
  that can wait, including Seeds to triage and tasks that need grooming.

For a single project, [open its Work page](console-projects.md).
Use **Brief** to review observations about the project. An unread brief
appears in the [inbox](#the-inbox), not under **Needs you**.

### When Start is held

A project can have [rules its work follows](../output/guidance.md). Start is
held on a task that was never checked against them, or whose rules or text
changed after its check. A chip on the task says which: _Not checked_,
_2 rules changed_, or _Edited since its check_. The task stays ready and keeps
its place in the queue. An agent makes the check when it picks the task up.

To see why Start is held, open the task. Its **Work** tab lists each rule that
changed. On a task that is ready, selecting **Start** leads there too. On any
other task, the **…** menu gives the reason under **Start**. Select a rule to
read its exact words, with what was added and removed marked.

If the change does not matter to the task, choose **None of these affect it…**,
or **It still fits the rules…** after an edit, and give the reason. If another
rule or the task's text changes while you write, nothing is sent. You keep your
words and see what moved, and can send them again.

A rule can also change after a task has started. **Stage** and **Mark done**
(**Approve** on a phone) are then held until the task is checked again, and so
is **Reopen** on an abandoned task. The **Work** tab says what is held and
offers the same choices, but none on a task that was never checked: an agent
makes its first check. On a staged task nothing is held, because its work is
accepted. An edit of the task's text holds only **Start** and **Reopen**.

When one task should break a changed rule, choose **Make an exception…**, pick
the rule, and give the reason. The exception lasts until that rule changes or a
later check relies on it, and no other task is affected. The rules you do not pick are recorded as fitting.
The task shows each exception in its details, under **Guidance**. An agent that
reaches the board through an access grant cannot make one.

## Settings

Open **… → Settings**. **Appearance** sets the theme for this browser.
**Notifications** sets what reaches you, in two steps:

- **Every device** holds a [Badge and a Notify switch](../guides/host-integrations.md#set-badge-and-push-for-each-inbox-kind)
  for each kind of inbox entry. Badge counts the kind on the app icon and the
  top-bar button. Notify sends a notification for it.
- **This device** turns notifications on for the browser you are using, and
  sends a test. **Notify this device about** then lists the kinds with Notify on.
  Turn one off there to silence it on this device only.

On iPhone or iPad, open the console from the Home Screen first. [Set up Web Push](../guides/host-integrations.md#turn-on-web-push-notifications) if alerts are unavailable.

**Devices** lists [pairing requests and paired CLIs](../guides/pairing.md).
**Access grants** lists the [remote agents that reach this board with a token](../guides/access-grants.md#manage-grants-in-the-console).
Create a grant there, or revoke one to stop its agent at once.
**Connections** manages [T3 Code](../guides/host-integrations.md#connect-t3-code).
**About** shows versions and links to **Record health** for store findings.

## Understand offline behavior

The installed console can show the last synchronized pages while offline.
Check the banner before relying on a value. Reconnect to send answers or
save changes. The console never queues writes for later.
