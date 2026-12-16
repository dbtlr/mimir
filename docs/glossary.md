---
description: Canonical terms for Mimir’s client/host boundary, task session ownership, task lifecycle steps, deliveries, the daily brief, and media.
---

# Mimir glossary

This glossary defines the client and host boundary terms used in
[ADR 0034](decisions/0034-engine-interface-and-trpc-wire.md),
[ADR 0035](decisions/0035-tanstack-start-container-host.md),
[ADR 0038](decisions/0038-device-pairing-and-the-version-window.md), and
[ADR 0041](decisions/0041-agent-runtime-on-the-host.md), the task lifecycle
terms used in [ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md),
the delivery terms used in [ADR 0042](decisions/0042-the-delivery-record.md),
the decision record in [ADR 0043](decisions/0043-the-decision-record.md),
the daily brief terms used in [ADR 0048](decisions/0048-the-daily-brief.md), and
the media terms used in [ADR 0049](decisions/0049-media-records-and-the-blob-seam.md).

**Host**: The Mimir server that serves the operator console and remote clients
and owns their shared store.

**Store owner**: The sole Mimir authority for a store, either a local CLI or
one host. Remote clients access a host-owned store through that host.

**Pairing**: The one-time exchange in which a named device asks to join a host
and an operator approves it there, after which that device holds a revocable
credential for it.
Pairing identifies a device; it is not an access boundary.

**Version window**: The range of client versions a host accepts: none older
than its minimum supported client, and none whose minor version is newer than
the host's.

**Main session**: The user conversation or workflow coordinating a task. Its
`harness` and `session` remain the primary return point during an assignment.

**Worker session**: An optional distinct session entrusted with the whole task
lifecycle. It owns implementation, task-state updates, review, and completion,
and may delegate smaller parts to helper agents. A main session working its
own task has no separate worker identity.

**Helper agent**: An agent delegated a part of a task by its responsible worker.
Its identity is not attached to the task.

**Container**: A node that holds other work: a project, an initiative, or a
phase. Its status is a rollup over its direct children
([ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md)). The All projects
sidebar and navigation drawer list containers under Home. On desktop
project pages the sidebar pairs project links with an initiative and phase
outline ([ADR 0050](decisions/0050-desktop-task-list-width.md)). Neither
outline lists ordinary tasks. Only initiatives and phases can be open-ended; ADR
0001's open-ended refinement (MMR-204) says "a project is never a container" in
that sense alone.
_Avoid_: calling a task a container

**Home**: The console's `/` page
([ADR 0013](decisions/0013-ui-embedded-spa.md)): a day title and summary,
Needs you as a deck, Now, Shipped this week, and When you have a minute.
`?mode=focus` is the focus queue.
_Avoid_: review page (the retired name)

**Needs you deck**: Home's ranked cards of the needs-you set. A delivery's or a
project's provisional decisions form one bundle card, so the deck counts cards
while the top-bar alert counts records
([ADR 0019](decisions/0019-meridian-console-design-system.md), MMR-721 and
MMR-723 refinements). The full list is the Needs you page, `/needs-you`.

**Preview panel**: A modal view of a record over the page. Close it to
interact with the list again ([ADR 0019](decisions/0019-meridian-console-design-system.md)).

**Inspector**: A non-modal view of a selection beside a list. Unlike a
preview panel, it lets the operator select another item without closing it.

**Staged**: A task whose review and checks passed and whose code is accepted
on its branch, but not yet on `main`. It is not terminal: it leaves by `done`
when the code lands, or by `return` for rework
([ADR 0001](decisions/0001-task-status-two-axes-derived-rollup.md)).

**Delivery**: One attempt to deliver a phase, or part of one, on one
integration branch through one milestone pull request. It is a record beside
the work tree with its own lifecycle and hold, and its tasks stay in their
phase ([ADR 0042](decisions/0042-the-delivery-record.md)). Not to be confused
with an agent run.

**Member**: A live task that belongs to a delivery that has not ended.
Membership reserves the task for that delivery, so the board-wide `next` leaves
it out and `queue` refuses it.

**Land**: The verb that ends a delivery when its milestone pull request
merges, moving every staged member to `done` in one transaction.

**Stopped**: A delivery's hold, set by `block`, that says the agent cannot
continue without the operator. The operator clears it, with one exception:
when the agent stopped because its provisional decisions reached its
agreement's cap, the agent may clear the stop once the operator's confirms
bring the count under the cap.

**Paused**: A delivery's hold, set by `park`, that says the operator paused the
attempt on purpose.

**Wake**: The host's message to a delivery's T3 thread when the operator acts on
the delivery or one of its decisions in the console, so the agent reads what
changed without waiting for its next heartbeat
([ADR 0040](decisions/0040-outbound-integrations-and-host-secrets.md)).

**Decision**: A question an agent answered provisionally without stopping
its work. It records the question, the options, the recommendation, the
answer taken, and a class, and it links the tasks built on that answer. It is
`provisional` until the operator confirms or overturns it, and an overturn
annotates every linked task
([ADR 0043](decisions/0043-the-decision-record.md)). A question that stops the
work stays `needs_answers` or `block --on you`. In the console, Home's Needs you deck and the Needs you page (`/needs-you`)
group stopped deliveries, provisional decisions, and tasks waiting on the operator.

**Option detail**: An optional sentence or two of context an agent gives one
option of a decision, for an answer its short text cannot carry alone. Most
options have none
([ADR 0043](decisions/0043-the-decision-record.md)).
_Avoid_: option description, answer note

**Decisions walkthrough**: The console flow that takes the operator through a
set of provisional decisions, a delivery's or a project's decisions without a
delivery, one decision per screen, and records the answers together with one
Send ([ADR 0019](decisions/0019-meridian-console-design-system.md)).
_Avoid_: decision wizard, answer flow

**Question walkthrough**: The console flow that answers one task's question,
its latest note while it needs answers, one listed question per screen, then
makes the grooming call and records both with one Send
([ADR 0019](decisions/0019-meridian-console-design-system.md)).
_Avoid_: answer dialog, grooming wizard

**Needs-you set**: The records that wait on the operator: stopped deliveries,
provisional decisions, tasks blocked on the operator, and tasks that need
answers. The console lists it under "Needs you", narrowed to the page's scope
on a work page
([ADR 0019](decisions/0019-meridian-console-design-system.md)). The notifier
reads it across every active project
([ADR 0045](decisions/0045-operator-notifications.md)).

**Notification event**: What the host emits when a record enters the needs-you
set, unless the check that found the entry has causes and every one of them is
the recipient. It names the record,
carries one line of its text, and gives the console path that opens it. A channel
delivers it to a device
([ADR 0045](decisions/0045-operator-notifications.md)). A new brief is not a
needs-you entry, so the push the morning brief pass sends is not a
notification event (ADR 0045's MMR-872 refinement).

**Notifier**: The host module that compares the needs-you set across checks
and emits a notification event for each new entry, unless the check that found
it has causes and every one of them is the recipient
([ADR 0045](decisions/0045-operator-notifications.md)).

**Channel**: A way a notification event reaches a device, through
`deliver(event)`. The Web Push channel encrypts each event to every subscribed
browser, and also sends the morning brief pass's one push, which is not a
notification event
([ADR 0045](decisions/0045-operator-notifications.md), MMR-872 refinement).

**Checklist item**: A small, numbered item on a task that is added, then
checked or dropped with a reason. Checked and dropped are final, and items
gate nothing ([ADR 0044](decisions/0044-checklist-items.md)).

**Known limitation**: An edge case a delivery ships knowingly, recorded on
the delivery with `limitation` ([ADR 0042](decisions/0042-the-delivery-record.md),
MMR-691 refinement).

**Declined finding**: A review finding a delivery chose not to act on,
recorded with its reason by `decline`.

**Follow-up**: A task in the delivery's project, or a seed on any board, that
a delivery links because the attempt gave rise to it, such as work filed from
a review or a cleanup task. The link is a reference with no role and gates
nothing ([ADR 0042](decisions/0042-the-delivery-record.md), MMR-693
refinement).

**Run journal**: The Scratchpad anchored to a delivery, frozen at close-out
into an artifact that names the delivery and links every task that was ever a
member. Not the pad's numbered Journal section, which is one part of it
([ADR 0027](decisions/0027-scratchpads-are-temporary-episode-state.md), MMR-691
refinement).

**Since read**: `get KEY-dN --since <ts>`: a delivery's snapshot plus every
event after the caller's cursor, with a lagged `as_of` for the next read and
an `id` on each event so repeats can be dropped
([ADR 0042](decisions/0042-the-delivery-record.md), MMR-692 refinement).

**Settle window**: The 5 seconds the since read's `as_of` lags the reading
process's clock, so a write that commits just after a read is read next time.
It is a best-effort bound, not a guarantee.

**Agent run**: One execution of an agent by the host, recorded as a host-owned
row with its kind, state, usage, and outcome
([ADR 0041](decisions/0041-agent-runtime-on-the-host.md)). A run always names
its project. Its kind decides whether it also works on a task: a grooming run
does, and a run that writes a project's brief does not. An agent run is not a
task's session and changes none of its handles. It is distinct
from the run a queued task is reserved for (ADR 0026), which is a session in an
outside harness, and from a **delivery**.

**Run grant**: The board access an agent run is given: the reads its kind
needs within its project, and any writes limited to its own task or to new
records linked only to it, such as a planning artifact. A brief run's grant has reads only. An agent run reaches the board only through its run grant, never through the Engine directly. Not
to be confused with a capability in ADR 0012's sense, a feature of the core.

**Brief**: A project's dated set of up to four pieces, written once by the
writer starting from the project's packed page, and replaced as the latest by
the next one; older briefs stay on record. A brief with no pieces is valid. It is
judgment over the board, not a record of its state
([ADR 0048](decisions/0048-the-daily-brief.md)). Not the per-project
knowledge documents [ADR 0026](decisions/0026-work-state-composition.md)
calls briefs, whose work-state sections it retired; not a piece's `brief`
field, which is that piece's few sentences; and not what an agent run is told,
which the host's runner code also calls a run's brief.
_Avoid_: daily briefing, digest, daily summary

**Piece**: One observation in a brief that leads to one move: a lens, a
one-sentence title, a few plain sentences, the records it cites, and an action
prompt with its button label, or neither when it asks only for attention.

**Lens**: The question a piece answers, one of seven fixed themes such as
`momentum`, `forgotten`, or `outdated`. A piece's `theme` field holds it. Not
the console's light or dark theme, and not a view of a project, which
[ADR 0013](decisions/0013-ui-embedded-spa.md) also calls a lens.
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

**Inbox**: A read the Engine serves and the console lists: for each active
project, its latest brief that has pieces, while that brief is unread, newest
first, so at most one per project. An unread brief is not part of the
needs-you set and does not count toward the app badge.
_Avoid_: brief feed, notifications

**Media**: An image or video uploaded to a project, held as a permanent record
with the id `KEY-mN`. The record keeps the facts about the file, and its bytes
live in a blob store. Removing media deletes its bytes and keeps the record.
_Avoid_: attachment, upload (for the record), artifact

**Embed**: A `![alt](mimir:KEY-mN)` reference in stored Markdown, which the
console shows inline. It is the only image reference that renders inline, and
a write refuses one that names no media in its own project.

**Media link**: The fact that a node or a seed has a media record. An embed in
the record's text creates its link in the same write, and `media link` adds
one without an embed. A link stays until `media unlink` removes it.

**Blob store**: Where media bytes live, behind one seam: an S3-compatible bucket
on a host, or a directory on a CLI-only install, in development, and in tests.
Only the store owner reads and writes it: on a host, the host.
_Avoid_: bucket (for the seam), file store
