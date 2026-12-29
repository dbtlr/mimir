# Deliveries: one attempt at a phase

A delivery (`KEY-dN`) records one attempt to deliver a phase, or part of one,
on one integration branch through one milestone pull request. It sits beside
the tree, like a seed: it is not a node, and it adds no status to any node.

```sh
mimir create delivery "Ship the phase" --phase MMR-2 --agreement "Terms"
mimir deliveries                 # the bound project's attempts, oldest first
mimir deliveries --project MMR
mimir get MMR-d1                 # the whole record, history included
mimir update MMR-d1 --agreement "Revised terms" --time-cap 60
```

- **The project is the phase's.** `--phase` must name a phase; a task or an
  initiative refuses. A delivery is born `agreed` with hold `none`.
- **Terms are replaced whole.** `--agreement` replaces the agreement and
  `--clear-agreement` clears it; blank agreement text is refused.
  `--time-cap` takes a whole number of minutes, or `none` to clear it.
  These editable terms are separate from the recorded answer. Read it with
  `mimir agreement MMR-d1` (see `agreements.md`).
- **Handles.** `--branch` (the integration branch), `--host`, `--harness`, and
  `--session` (the orchestrator's) are plain fields; blank text clears one, as
  on a task. `--ref` is the milestone pull request.
- **Every read carries the history**, and elapsed time is derived from the
  first start, never stored.
- **Refusals.** A terminal delivery (`landed`, `abandoned`) refuses every
  write. An archived project hides its deliveries and refuses writes to them.
  Verbs dispatch by the id kind; see the delivery verbs below.

## Membership

Creation takes every unqueued `todo` task in the phase that is not already a
member, including held tasks. Repeat `--task KEY-N` to select tasks instead;
one ineligible task refuses the whole creation.

`update KEY-N --delivery KEY-dN` joins an unqueued `todo` task in that
delivery's phase. Leave with `update KEY-N --delivery none` before switching
deliveries, queueing, moving, or finishing it alone: `done` refuses a member,
which is finished when its delivery lands. A staged member must `return`
before leaving or being abandoned. Task abandon clears membership. Reopen
clears any delivery reference. A task naming only a terminal delivery is not a
member and cannot leave.

Task `get` carries `delivery`; delivery reads carry `members`, the live
tasks naming the attempt. Joins, leaves, and task abandons append `member`
events in the delivery history, without adding task transition rows.

## Delivery verbs

`start KEY-dN` moves agreed to running. It requires a live member, an agreement,
and no hold. `submit` moves running to milestone; `return` moves milestone
back to running with an optional reason; a blank one records none. Both refuse
a held delivery.

With the project workflow on, submit only the exact approved group with at
least one live member, all staged and unheld. Check the shared terms and
current member approvals. Resolve every provisional decision naming the
delivery. Recheck merge authority separately. Report `agreement_changes`
on landing, including late changes to shared terms.

`block KEY-dN "reason"` sets stopped; `unblock` clears stopped and takes no
reply, unlike a task's. `park KEY-dN
"reason"` sets paused; `unpark` clears paused. Block and park require an unheld,
non-terminal delivery and a reason. Delivery start takes no handle flags and
never fills identity from the shell.

Use `block KEY-dN "reason" --on others` for an external wait such as a CI
outage. Omit `--on` or pass `--on you` when the operator must act. Only
stops on `you` enter Needs you. To change the owner, unblock and block
again. `get KEY-dN` shows the current owner and keeps it in the history
after release. Pauses have no owner.

Set delivery handles with `update`; every verb preserves them. A task-only verb
(`queue`, `unqueue`, `stage`, `done`, `reopen`) refuses a delivery id: `done`
names `land`, and the others list the verbs a delivery takes.

`land KEY-dN` ends a milestone attempt. It requires at least one staged member,
every live member staged, and no hold on the delivery or any member. It
completes every staged task atomically, clearing and logging task handles.
A rule that changed after a member was staged never refuses it: `rule_changes` in the
answer, and the reason in the delivery's history, name each task no check covered. `get
KEY-dN` shows the same list before the merge, so check those tasks first.
Landed tasks retain their delivery reference.

`abandon KEY-dN "reason"` ends any non-terminal attempt and releases all live
members atomically. Worked members return to todo, clearing and logging every
resume handle with the reason; they retain holds and block owners and receive
an appended rank if unheld and rankless. Untouched todo members keep handles
and rank and write no task transition. Every release clears membership and
adds a `released` member history row. Abandon also clears and logs a delivery
hold. Terminal attempts keep their own handles and refuse further writes.

## Limitations, declined findings, and the run journal

A delivery keeps two append-only lists, numbered together from 1:

```sh
mimir limitation MMR-d3 "A cancelled run is charged its full reservation"
mimir decline MMR-d3 "Retry the clone on a fetch failure" "Filed as MMR-s55"
mimir decline MMR-d3 "Retry the clone on a fetch failure" --reason "Filed as MMR-s55"
```

- A **known limitation** is an edge case the delivery ships knowingly. A
  **declined finding** is a review finding it chose not to act on, with its
  reason. Mimir attaches no behavior to either list.
- Entries are never edited or deleted; a wrong one is corrected by a new one.
- **Any lifecycle.** Both verbs work on a `landed` or `abandoned` delivery and
  under a hold, the one exception to "a terminal delivery refuses every
  write": a finding declined after the merge belongs to the attempt it was
  found in. An archived project still refuses them.
- Blank text, a blank finding, and a missing or blank decline reason are
  `validation`; an id that is not a delivery is `validation` naming its kind.
- `get KEY-dN` shows both lists and a `journal` line: the live pad anchored to
  the delivery and the frozen journals that name it. `-f json` carries
  `limitations`, `declined`, and `journal` always.

The delivery's **run journal** is a Scratchpad linked to it: `mimir scratch
create "Run journal" --link MMR-d3`. The delivery's orchestrator freezes it at
close-out; Mimir does not enforce who. The frozen artifact names the delivery
and links every task that was ever a member, so a landed delivery still leads
to its journal. `land` and `abandon` leave the pad alone, and a terminal
delivery whose journal is still live shows it under `journal` on `get`.

## Board rules

Board-wide `mimir next` omits all members. Use `mimir next --delivery KEY-dN`
for that attempt's ready members, in rank order. A terminal delivery returns
none; a non-delivery id or an archived project refuses the read.

`mimir next --delivery KEY-dN --within` counts only waits between the
delivery's members. A prerequisite or inherited container wait outside the
delivery (the phase's initiative depending on unfinished work, another task, or
another container) does not hold a member back, and each row names the outside
waits it ignored (`ignores` in records and table, `ignored_waits` in JSON, in
project-key then numeric order). A wait between two members still holds the
later one. `--within` without `--delivery` is a usage error (exit 2). An
orchestrator uses `--within` only when its run agreement lets the delivery go
ahead of its outside waits; otherwise plain `next --delivery` is the read, and
an empty answer means the run waits.

A prerequisite under review or staged counts as settled only for a direct
dependent that is also a member of the same non-terminal delivery. This reads
lifecycle, so even a held prerequisite counts. Other dependents still await
it. `blocking` follows the same rule. Dependencies remain advisory and never
gate `start`; container dependency rules stay unchanged.

## Reading what changed: the since read

`mimir get MMR-d3 --since 2026-11-16T09:00:00Z` returns the delivery as `get` reads it plus
every event after the instant: the delivery's own history and lists, its
members' transitions, notes, and checklist items while they were members, its
decisions, and its frozen run journal. Use `-f json`; each event has an `id`.

A heartbeat keeps one cursor:

```sh
mimir get MMR-d3 --since 2026-11-16T09:00:00Z -f json   # events after it, plus as_of
# next read: pass the answer's as_of as --since; skip events whose id you saw
```

- `as_of` lags the clock by 5 seconds on purpose, so a write that commits just
  after your read is read next time. The same events come back once more:
  drop the ones whose `id` you already handled. Never parse an `id`.
- The snapshot in `delivery` is always current. Edits of the delivery's own
  fields (title, agreement, branch, handles) and of a task's fields write no
  event; read them from the snapshot or `get <task>`.
- `--since` works only on a `KEY-dN` id. Use `--at-or-after` to window a list.
- Rerun it before close-out to see what changed since you last looked.

## Follow-ups

`update KEY-dN --follow-up KEY-N --follow-up OTHER-sN` links filed work;
`--unfollow-up ID` removes a standing link. Both flags repeat. Tasks must be
on the delivery's board; seeds may be on another board. Links affect no
record's behavior. They are writable under holds and after landing or
abandoning. A terminal delivery refuses an update naming any other field.

`get` and the update echo show `follow_ups` in link order, with each record's
id, title, status, and link instant. Archived projects' records are hidden.
The since feed reports link/unlink as `follow_up`, with the linked id in
`text`, between findings and member transitions at equal timestamps. It does
not include follow-ups' own activity.
