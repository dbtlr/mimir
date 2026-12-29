---
description: Canonical terms for Mimir’s client/host boundary, access grants, task session ownership, task lifecycle steps, deliveries, and the daily brief.
---

# Mimir glossary

**Host**: The Mimir server that owns a store and serves the operator console
and its paired clients. It can run on the same machine as a client.

**Store owner**: The sole Mimir authority for a store, which is the one host
that runs it. The CLI and its MCP server reach the store through that host.

**Pairing**: The one-time exchange in which a named device asks to join a host
and an operator approves it there, after which that device holds a revocable
credential for it.
Pairing identifies a device; it is not an access boundary. A paired device
reaches the whole board. See also **Access grant**.

**Access grant**: A named, revocable credential that gives a remote client access
at one level. `read` and `write` reach the projects the grant lists. `manage`
covers every project on the host, and creates, archives, and sets up projects.
The host checks it on every call and stores its writes as `grant:<name>`. The
operator creates it on the host, its name is never reused, and it can expire. It
is not a paired device's credential, and not the **Run grant** a host agent run gets.
_Avoid_: API key, device token

**Version window**: The range of client versions a host accepts: none older
than its minimum supported client, and none whose major and minor version
pair is newer than the host’s.

**Main session**: The user conversation or workflow coordinating a task. Its
`harness` and `session` remain the primary return point during an assignment.

**Worker session**: An optional distinct session entrusted with the whole task
lifecycle. It owns implementation, task-state updates, review, and completion,
and may delegate smaller parts to helper agents. A main session working its
own task has no separate worker identity.

**Helper agent**: An agent delegated a part of a task by its responsible worker.
Its identity is not attached to the task.

**Container**: A node that holds other work: a project, an initiative, or a
phase. Its status rolls up from its direct children. Only initiatives and
phases can be open-ended.
_Avoid_: calling a task a container

**Outline**: Phases, tasks, and the dependencies between them, sent to be filed
under one existing record in a single all-or-nothing call. Its entries refer to
each other by temporary names, and Mimir stores no record of the outline itself.
_Avoid_: plan, batch

**Home**: The console's `/` page: a day title and summary, the inbox entries on
the app badge as a deck, Now, Shipped this week, and When you have a minute,
which leads with the door to everything that needs you.
`?mode=focus` is the focus queue.
_Avoid_: review page (the retired name)

**Needs you deck**: The ranked cards of the needs-you set on a Work tab or a
delivery's page, narrowed to its scope. A delivery's or a project's provisional
decisions form one bundle card. The full list is the Needs you page,
`/needs-you`, which counts the cards and the records they hold. The sidebar,
the project switcher, the Projects page, and Home count the cards alone. Home draws the same cards for the inbox entries on
the app badge alone.

**Preview panel**: A modal view of a record over the page. Close it to
interact with the list again.

**Inspector**: A non-modal view of a selection beside a list. Unlike a
preview panel, it lets the operator select another item without closing it.

**Staged**: A task whose review and checks passed and whose code is accepted
on its branch, but not yet on `main`. It is not terminal: it leaves by `done`
when the code lands, or by `return` for rework.

**Delivery**: One attempt to deliver a phase, or part of one, on one
integration branch through one milestone pull request. It is a record beside
the work tree with its own lifecycle and hold, and its tasks stay in their
phase. See also **Agent run**.

**Member**: A live task that belongs to a delivery that has not ended.
Membership reserves the task for that delivery, so the board-wide `next` leaves
it out and `queue` refuses it.

**Land**: The verb that ends a delivery when its milestone pull request
merges, moving every staged member to `done` in one transaction.

**Stopped**: A delivery's hold, set by `block`, that says the agent cannot
continue. The block owner identifies who can clear the obstacle. A stop on
`others` waits on an external party. Only a stop on `you` enters Needs you.
The console shows a stop on `you` as _Stopped_ and a stop on `others` as
_Waiting on others_.
The operator clears a stop on `you` with one exception:
when the agent stopped because its provisional decisions reached its
agreement's cap, the agent may clear the stop once the operator's confirms
bring the count under the cap.

**Paused**: A delivery's hold, set by `park`, that says the operator paused the
attempt on purpose.

**Reply**: The words that answer a block on a task: an answer, or what was done.
It is optional, it clears the block in the same write, and it is the reason on
the transition that clears it. A question on a task that has not started is
answered in the **Question walkthrough** instead.
_Avoid_: unblock note, resolution

**Wake**: The host's message to a T3 thread when the operator acts in the
console, so the agent reads what changed without waiting for its next
heartbeat. An action on a delivery or one of its decisions wakes the thread the
delivery's handles name. Clearing a block on a task wakes the thread the task's
handles name. A block clears those handles. With none set, it wakes the thread
named on the block that cleared them, as long as nothing has moved the task's
handles or its progress since: not another block, a park, an update, or a
lifecycle change. An agent that blocks again without restating its handles is
still told, and one that lost the task is not. The message is fixed text that
names the record and how to read it, never the operator's words.

**Decision**: A question an agent answered provisionally without stopping
its work. It records the question, the options, the recommendation, the
answer taken, and a class, and it links the tasks built on that answer. It is
`provisional` until the operator confirms or overturns it, and an overturn
annotates every linked task. A question that stops the
work stays `needs_answers` or `block --on you`. In the console, the Needs you page (`/needs-you`)
groups deliveries stopped on you, provisional decisions, guidance changes awaiting a
ruling, and tasks waiting on the operator.

**Option detail**: An optional sentence or two of context an agent gives one
option of a decision, for an answer its short text cannot carry alone. Most
options have none.
_Avoid_: option description, answer note

**Guidance**: What a project has settled for all of its work, kept as rules. It is
not a **Decision**, which answers one question in the work that raised it.

**Rule**: One piece of guidance, `KEY-gN`: a title, its wording, what it applies
to, and why it exists. Its kind is Principle, Architecture, Product, or Branding,
which sorts rules and never ranks them. A rule is proposed until a version of it is
settled, then in force, then retired.
_Avoid_: guideline, policy, ADR

**Settled version**: The exact text of a rule that took effect, numbered from v1 and
never rewritten. The newest is the one in force until the rule is retired.

**In force**: What a rule's newest settled version is until the rule is retired. An
ordinary read and search of rules returns only this.

**Rule history**: The text of a project's rules that is not in force: replaced
versions, retired rules, and drafts that never took effect. A read or search gives it
only when asked, and labels each.

**Lineage**: The retired rules that a rule took over from, followed back through each
Replaces link.
_Avoid_: ancestry, supersession chain

**Change**: One or more rules to add, reword, or retire together, `KEY-cN`, with one
reason. It is open until it is approved, declined, or withdrawn. The operator approves
or declines a change, or sends it back. An agent, or the console, withdraws one, which
is not a ruling.
_Avoid_: proposal, change set

**Draft**: The proposed text of one rule in an open change. The change holds the rule
until it closes or the rule is removed from it, so a rule has at most one draft. A
draft never alters the version in force.

**Revision**: A change's number for the exact text and set of rules a reader saw. It
goes up on each edit that a check of the change would have to read again.

**Check**: A fresh agent session's test of a change's exact text: the cases it tried,
how it read each, and what it found. It counts until the change's revision moves or
the operator sends the change back. A session that edited the change cannot check it.
_Avoid_: review, audit

**Finding**: A problem a check of a change found. It is answered as fixed or as left
open with a reason, and one without an answer keeps the change from the operator. Not a
**Declined finding**, which belongs to a delivery.

**Ruling**: The operator's answer to a change: approve it, send it back, or decline it.
It covers the whole change, and it names the revision that was shown. Only a decline
can come before a check.

**Guidance number**: How many changes a project has approved. Each approval moves it
once, so it tells a reader whether a rule was settled or retired since an earlier
read. A rule's kind, tags, and links can change without moving it.

**Task check**: A record that a task's title and description were compared with the
rules in force, up to one guidance number. It names the rules the task relies on. An
edit to that text, or a later change to a rule, leaves the task out of date until it is
checked again. Not a **Check**, which tests a change to the rules.
_Avoid_: agreement check, baseline

**Exception**: The operator's ruling that one task may depart from a rule, with a
reason, recorded as a task check. It changes no rule and covers no other task.
_Avoid_: waiver, override

**Workflow settings**: What a project chooses for the nine steps its work goes through:
the skill that replaces a step's method, extra instructions, who is proposed to merge and
how, and which models review. Only the console saves them, each save is a revision, and
they are apart from **Guidance**. A project starts off. When enabled, new steps follow the saved revision.
A merge setting proposes terms and grants nothing.

**Decisions walkthrough**: The console flow that takes the operator through a
set of provisional decisions, a delivery's or a project's decisions without a
delivery, one decision per screen, and records the answers together with one
Send.
_Avoid_: decision wizard, answer flow

**Question walkthrough**: The console flow that answers one task's question,
its latest note while it needs answers, one listed question per screen, then
makes the grooming call and records both with one Send.
_Avoid_: answer dialog, grooming wizard

**Needs-you set**: The records that wait on the operator: deliveries stopped on you,
provisional decisions, guidance changes checked and awaiting a ruling, tasks blocked on
the operator, and tasks that need answers. The console lists it under "Needs you", narrowed to the page's scope
on a work page. The
**Inbox** sits over it: its entries record when each task, stopped delivery, guidance
change, or decisions bundle in the set began, and what the operator marked, and never
change the records the set derives from.

**Notification event**: What the host emits for a new inbox entry, unless the
check that found it has causes and every one of them is the recipient. An entry
that moves a record to a heavier inbox kind is a new one. The Engine's `inbox`,
`console.inbox`, `inboxRead`, `inboxDismiss`, and `markBriefRead` change no work
state, so none of them is a cause. The event names the record, carries one line of its text and the app
badge count, and gives the console path that opens it. A `brief` entry makes no
event: the morning brief pass announces briefs with its own push.

**Notifier**: The host module that compares the inbox's entries across checks
and emits a notification event for each new one, apart from a brief's, unless
the check that found it has causes and every one of them is the recipient.

**Channel**: A way a notification event reaches a device, through
`deliver(event)`. The Web Push channel encrypts each event to every subscribed
browser, and also sends the morning brief pass's one push, which is not a
notification event. It sends either only when push is on for the inbox kind and
the browser has not muted that kind. It alone applies those two settings.

**Checklist item**: A small, numbered item on a task that is added, then
checked or dropped with a reason. Checked and dropped are final, and items
gate nothing.

**Known limitation**: An edge case a delivery ships knowingly, recorded on
the delivery with `limitation`.

**Declined finding**: A review finding a delivery chose not to act on,
recorded with its reason by `decline`.

**Follow-up**: A task in the same project, or a seed on any board, that a delivery
or a guidance change links because it gave rise to the work, such as a task filed
from a review or one that brings the code into line with a new rule. The console
calls a change's follow-ups the work that follows. The link is a reference with no
role and gates nothing.

**Discarded Scratchpad**: A Scratchpad its episode ended without keeping an
artifact. It stays on record with when and why, is read by its id alone, and
takes no more writes.

**Run journal**: The Scratchpad anchored to a delivery, frozen at close-out
into an artifact that names the delivery and links every task that was ever a
member. Not the pad's numbered Journal section, which is one part of it.

**Since read**: `get KEY-dN --since <ts>`: a delivery's snapshot plus every
event after the caller's cursor, with a lagged `as_of` for the next read and
an `id` on each event so repeats can be dropped.

**Settle window**: The 5 seconds the since read's `as_of` lags the reading
process's clock, so a write that commits just after a read is read next time.
It is a best-effort bound, not a guarantee.

**Agent run**: One execution of an agent by the host, recorded as a host-owned
row with its kind, state, usage, and outcome. A run always names
its project. Its kind decides whether it also works on a task: a grooming run
does, and a run that writes a project's brief does not. An agent run is not a
task's session and changes none of its handles. It is distinct
from the run a queued task is reserved for, which is a session in an
outside harness, and from a **delivery**.

**Run grant**: The board access an agent run is given: the reads its kind
needs within its project, and any writes limited to its own task or to new
records linked only to it, such as a planning artifact. A brief run's grant has reads only. An agent run reaches the board only through its run grant.

**Brief**: A dated set of up to four observations about a project. Each
captures the writer’s judgment at the time and cites the records behind
it. A brief can be empty. Older briefs stay on record.
_Avoid_: daily briefing, digest, daily summary

**Piece**: One observation in a brief that leads to one move: a lens, a
one-sentence title, a few plain sentences, the records it cites, and an action
prompt with its button label, or neither when it asks only for attention.

**Lens**: The question a piece answers, one of seven fixed themes such as
`momentum`, `forgotten`, or `outdated`. A piece’s `theme` field holds it.
_Avoid_: category, piece type

**Packed page**: One Markdown document that packs a project's board, capped by
size, for an agent to read in one pass. It is derived each time it is read.
Not a console page.
_Avoid_: board dump, snapshot

**Writer**: The agent the host runs to write a brief. It starts from the
packed page in its prompt, may open records on the project's board read-only
to check a claim, cannot write, and returns the brief as structured output.
Which model it runs is a host setting.

**Action prompt**: The text a piece offers as the first message of an agent
thread. The operator reads it, and can edit it, before starting the thread.
_Avoid_: action text, suggested task

**Brief switch**: A project's on or off setting that decides whether the host
writes briefs for it. It starts off.

**Strip**: The line under a brief that counts what changed on its project
between the previous brief's page time and this brief's, each count opening
its list. A project's first brief has none.

**Inbox**: The Engine's inbox of entries across kinds: the open entries that are
not dismissed, and that are not read entries of a kind that clears on read, in
kind order. The `inbox` read checks every active project first, so it writes
entries (never a record), then lists them for all projects or one. `console.inbox`
lists every project's rows with the facts the console shows for each. The console's
`/inbox` page lists them all in two groups: the kinds that count toward the app
badge, then everything else. An unread brief is in the inbox but not part of the
needs-you set.
_Avoid_: brief feed, notifications

**App badge**: The count on the installed app's icon: the inbox entries of every
project whose kind has its badge on. The console's top-bar alert, the sidebar's
Inbox count, Home's Inbox, and the first group of the `/inbox` page show the
same number. Because the inbox leaves out what the operator has cleared, some
kinds have their badge off, and a bundle of decisions is one entry, it can be
lower than the needs-you set.

**Inbox kind**: The class core derives for each thing the operator may need to
see: a needs-you task or delivery, a bundle of provisional decisions (one per
delivery, or one per project for decisions with no delivery), a guidance change that
awaits a ruling, or an unread brief. The kinds, heaviest first, are
`blocked_holding`, `blocked`, `delivery_stopped`, `decisions_milestone`,
`decisions`, `guidance_change`, `needs_answers`, and `brief`. A kind sets its sort order, whether
an entry clears when read or stays until its state stops holding, and its
default badge and push settings, which the operator can change for the whole
host. The classifier derives a kind from board
facts; it is never stored on a record and never declared by anyone.

**Inbox entry**: One stored episode of a record in an inbox kind: when it
began, when the operator read or dismissed it, and when it ended. An entry ends
when its record leaves the kind, and a record that returns or moves to another
kind gets a new unread entry. A record that left and returned between two
checks gets one too when its return is recorded: a marked entry ends when its
record entered its current state at or after the entry's latest mark. That
covers a block, a park or unpark, a delivery stop, a lifecycle change or a new
note on a task that needs answers, a guidance change coming to await a ruling, a
decision joining a bundle, and a project leaving the archive. A task that moves between `blocked` and `blocked_holding`
and back between two checks keeps its mark. A bundle's entry, marked or not, also
ends when every decision the bundle now holds joined after the entry began.
Entries hold only these attention marks; the record's own state is never
changed by them, and membership is derived from the board on each check. `read`
and `dismiss` set the marks; a mark keeps its first value. The console sends
`read` when the operator opens the entry's record: its preview, the inspector,
its page, the focus queue, or a walkthrough, once the content shows on a
visible page. A list never marks one, and a view that still shows an earlier
block, stop, or question does not mark the entry of the next. A delivery's page
marks its stop and not its decisions, which it only counts: their preview, the
focus queue, and their walkthrough do. A mark on a bundle covers it as it
stands, unless the caller lists the decisions it showed: a bundle holding any
other decision then takes no mark.

**Holding up other work**: A task blocked on the operator is holding up other
work when any one of these holds: a dependent still waits on it (edges drawn on
any of its ancestors count), it is a member of a delivery that has not landed or
been abandoned, or its priority is p0 or p1. Such a task is the
`blocked_holding` inbox kind; any other task blocked on the operator is
`blocked`. Rank and age do not count.
