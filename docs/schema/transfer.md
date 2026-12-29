# Transfer document

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

A board export is one JSON document. It preserves record IDs, timestamps,
and project counters across SQLite and PostgreSQL. Mimir recomputes
derived values such as status and rollups. Host-only data stays on the
host, including pairing requests, device tokens, access grants, integration secrets,
push subscriptions, inbox kind settings, agent runs, and the morning brief
schedule.

Inbox entries are not host-only, but they stay out of the document too. An
export carries none, and an import opens none. The next inbox check derives
membership from the board and opens an unread entry for each member, so read
and dismissed marks do not survive a transfer.

See [local backup and restore](../guides/store-transfer.md) or
[host backup and restore](../guides/host-maintenance.md#back-up-the-store)
for commands.

## Versions and defaults

- `schema_version` identifies the [document format](../../packages/core/src/export.ts),
  independently of the database schema. Export writes version 28. Import
  accepts versions 1 through 28.
- `exported_at` is the time of export. It changes on a new export.
- Older versions can omit newer collections and counters. Import supplies
  empty collections, zero counters, and null worker and delivery references
  where the earlier format lacked them.
- A terminal task imports without a hold. An omitted `option_details` on a
  decision imports as null. Legacy upstream IDs with leading zeros normalize
  to their canonical form.

## Collections

| Collection | Contents |
| --- | --- |
| `projects` | Active and archived projects, eight counters per project, `guidance_number`, `pinned`, `briefed`, and `remote` |
| `nodes` | Initiatives, phases, and tasks |
| `edges` | Dependency edges |
| `tags` | Project and node tags. Artifact tags travel with the Artifact. |
| `annotations` | Notes on nodes |
| `checklist_items` | Items ordered by project, task sequence, then item number |
| `artifacts` | Frozen `content`, `source_scratch`, tags, and links |
| `seeds` | Seeds with descriptions and history |
| `decisions` | Decisions, linked task IDs, option details, and history |
| `deliveries` | Deliveries with ordered history |
| `delivery_findings` | Limitations and declined findings ordered by project, delivery sequence, then number |
| `delivery_follow_ups` | Links ordered by project, delivery sequence, then row order |
| `briefs` | Briefs with pieces and read marks ordered by project and brief sequence |
| `guidance_rules` | Rules with their versions, tags, and sources ordered by project and rule sequence |
| `guidance_changes` | Changes with their `guidance_number`, their drafts, removed ones included, their checks with cases, findings, and snapshots, and their `follow_ups`, ordered by project and change sequence |
| `guidance_relations` | Pairs of related rules, the lower sequence first |
| `guidance_history` | Guidance history rows in insertion order |
| `task_checks` | Each task's checks with the text they read and the rules they named, ordered by project, task sequence, then number |
| `agreements` | Answers in project and number order, with the recorded terms, ordered task versions and permission for each member |
| `workflow_revisions` | Each project's saved workflow settings, ordered by project, then revision |
| `workflow_progress` | The progress of tasks and deliveries, ordered by task or delivery ID as text, then number |
| `scratchpads` | Full Scratchpads, discarded ones included, with the `delivery` of a run journal |
| `bodySections` | Project and node descriptions and direction, including whether direction is present |
| `transitions` | Transition log and session handles |

## Compatibility checks

For documents that predate these fields, projects default to unpinned,
briefs off, and no remote. Tasks default to `not_groomed`. A blocked task’s
default owner depends on its upstream Seed. An open task with a hold
reason but no hold fails validation.

Version 18 carries `block_owner` on each delivery and history row.
A stopped delivery and a hold row entering or leaving a stop require
`you` or `others`. Every other row requires null. Import refuses an owner
that disagrees with the kind of row. In older documents a missing field
defaults to `you` for stops and their history and to null elsewhere.

Version 19 carries [`caller`](history.md#callers) on each history row of
`transitions`, `seeds`, `decisions`, and `deliveries`. Import writes the
document's values, refuses one that is not a caller, and never names the
importer. A row from an older document
imports with null. A fresh import refuses a document whose history names a
grant, as `grant:<name>`, when the target already holds a grant of that name,
revoked or not. A resume is not checked, because the host's own grants may have
written that history.

Version 20 carries `discardedAt` and `discardReason` on each Scratchpad, so
discarded pads and their reasons survive a transfer. A Scratchpad from an older
document imports live. Import refuses a reason on a pad with no `discardedAt`,
a blank reason, and a pad that is both discarded and freezing.

Import refuses a document of any version when text it would store holds
[a character that a write refuses](../output/writes.md#text-a-write-refuses): a
NUL, or half a character. The error names the record and the field, and nothing
is written. A row with no usable ID is named by its position. Text that import
drops before it checks the document, such as the hold reason of a terminal task,
is not refused. A SQLite store can hold such a character from an earlier version,
and its export then carries it. Edit the character out of the file, then import
the file again.

Import checks each Scratchpad's Journal and Agenda as data, with the check the
store runs on a write. Each list is numbered from 1 without gaps, a Journal
entry carries a canonical UTC instant, no entry or item is blank, and a reason
belongs to a superseded item, which must have one. The text itself can hold
anything a write accepts, such as line breaks or an open code fence.

Version 21 carries [guidance](guidance.md) and its two project counters. An older
document imports with no guidance and zero counters. Import writes settled
versions, retirements, and approved changes as the document states them. The check of history callers covers
`guidance_history` too. Import refuses, and `mimir-host doctor` reports:

- an ID that does not match its project and sequence, or a reference to a missing
  record or one in another project, except a follow-up seed, which can be in any;
- versions that skip a number, a retired rule with no version, and a version whose
  change is not approved;
- a draft whose text or `base_version` disagrees with its `action`, a `held` draft
  in a closed change, a `closed` draft in an open one, and two `held` drafts of one
  rule;
- a proposed rule with no draft;
- a `held` draft whose `base_version` is not its rule's current version, a `held`
  draft of a retired rule, and a `held` `add` draft of a rule that has a version;
- a `replaces` that names its own rule, a settled version that replaces a rule that
  is not retired, and a `held` draft that replaces a rule neither retired nor
  retired by the same change;
- an open change with no `held` draft, and an outcome reason that disagrees with
  the lifecycle;
- blank required text, an unordered or repeated related pair, a source that names
  both a task and an artifact or neither, a source named twice on one rule, a tag that
  no write would take, a history row that names neither a change nor a rule, and an
  instant that is not canonical UTC.

Version 22 carries each change's checks, with their findings, and its
`guidance_number`, and each project's guidance number. An older document imports with
no checks. Its approved changes are numbered from 1 in each project, by
`updated_at` and then by sequence, and the project's number is the last of them. The
check of callers covers each check's `caller` and each finding's `answer_caller`, and so
do the refusals of a grant name that a document or the store already credits. Import
also refuses, and `mimir-host doctor` reports:

- an approved change with no guidance number, one that is not approved and has one, and
  a project whose approved changes are not numbered from 1 to its own number;
- checks that skip a number, a check whose `revision` is above its change's or whose
  `guidance_number` is above its project's, and a blank session;
- blank text in a case, a reading, a finding, or an answer's reason, an instant that is
  not canonical UTC, and cases or a snapshot of another shape;
- a finished check with no cases, an unfinished one with cases or findings, and a case
  not read as intended in a check with no findings;
- findings that skip a number, a `left_open` answer with no reason, a `fixed` answer in
  a check of the change's current revision, an answer with no instant or an instant
  with no answer, and a reason, session, or caller on a finding with no answer;
- a `sent_back` row that names no check of its change.

An approved change does not need a check, because a version 21 document can hold one
that was approved without it.

Version 23 carries each change's `follow_ups`, the linked task and seed IDs in the order a
read lists them, and each check's `harness` and `host`. An older document imports with no
follow-ups and null for both. Import also refuses, and `mimir-host doctor` reports:

- a follow-up that is missing, is neither a task nor a seed, is a task in another project,
  or is named twice on one change;
- a blank `harness` or `host`.

A resume raises the project's guidance number, as it does a counter, and never lowers
it. Import also refuses a rule or change ID stated twice. It rebuilds the order in which
each rule was drafted across changes from the `member` rows of the history.

A brief needs a unique ID matching its project and sequence, an existing
project, and a nonblank model. The page read, save, and optional read mark
use canonical UTC instants. The page read cannot follow the save.
A brief holds at most four pieces and uses the seven defined themes.
Each piece has both action fields or neither. Empty briefs need a read
mark. Import skips the writer’s length, prose ID, and citation checks.

Version 24 carries [task checks](task-checks.md). An older document imports with none, so
each of its tasks reads `never_checked` in a project with a rule in force. The check of
callers covers each task check's `caller`, and so do the refusals of a grant name that a
document or the store already credits. Import refuses, and `mimir-host doctor` reports:

- a check of a missing node or one that is not a task, and checks that skip a number;
- a `guidance_number` below 1 or above its project's;
- a blank reason or session, an `exception` that has no reason or grants no departure, and
  a `fits` check that grants one;
- a departure whose `granted_in` names no `exception` check of the task, a later one, or one
  that did not grant that rule, and a `relies_on` with a `granted_in`;
- a missing rule, one named twice in a check, one in another project, a version the rule
  does not have, and one that was not in force at the check's guidance number;
- an instant that is not canonical UTC.

Version 25 carries the agreement history of each project. An older document
imports with no agreements, even if it contains an `agreements` key. A grooming
flag, annotation or delivery's editable agreement supplies no approval.
Import preserves the recorded caller and time. The caller identifies the
client that reported the answer. The backup cannot establish who spoke.

Each answer has a number counting up from 1 in its project. Every member
must be a distinct task in that project. An optional delivery must also
belong to it. The approved task text, order, start permissions and shared
terms are historical facts. Current task text and delivery membership can differ.

Import refuses a gap or repeat in the numbers, a caller other than a paired
device or the console, a noncanonical instant, or a blank reply, target, terms
or supplied summary. A later permission change must follow the latest answer
for every member, with the same members in order, task text and shared terms.
An authorization can only add permission to start. Delegation and revocation
can only change who merges. A resume compares the whole history of an
existing project, including member order, before it skips that project.

Version 26 carries [workflow settings](workflow.md) in `workflow_revisions`, each save with
its `project_key`, `revision`, `saved_at`, and `settings`. An older document imports with
none, so each of its projects has the defaults. No document turns the workflow on. A
project's revisions travel with it, so a resume refuses a project whose stored revisions
differ. Import refuses, and `mimir-host doctor` reports:

- a revision of a missing project, and revisions that skip or repeat a number;
- a `saved_at` that is not a canonical UTC instant;
- `settings` that leave a choice out, name an unknown one, or hold a malformed value.

Version 27 adds an optional `member_only` task ID to an agreement. The
console can approve that member of an existing group while keeping the
merge with the operator. A member with a newer separate answer must be
marked `superseded` in the group snapshot. Import verifies that marker
against the preceding answers and leaves the separate answer in force.
Import checks that the order, shared terms and every
other member's text and start permission are unchanged. The new answer
leaves the previous summary in the history and has none of its own. A later
console go-ahead names the member receiving permission. The group merge
still requires confirmation. A new full approval
can replace those terms. Versions 25 and 26 reject this field.

Version 28 preserves the optional `agreement_number` on a delivery's
readiness milestone. Import checks that it names an answer in the same
project for the members at that milestone. The optional `agreement_through`
on landing identifies the last project answer at closeout. Import checks
that this number exists in the project and covers the readiness answer.
Earlier formats carry neither field.

Version 28 carries [workflow progress](workflow.md#workflow_progress) in `workflow_progress`,
each entry with the `id` of its task or delivery and every field stated. An older document
imports with none, whatever it holds under that name. Progress never turns the workflow on.
A project's entries travel with it, so a resume refuses a project whose stored entries differ.
Import preserves the recorded caller, and a fresh import refuses a document in which an entry
names a grant that the target already holds. Import also refuses:

- an entry that leaves a field out, names an unknown one, or holds a value of another kind;
- an `id` that is not a task or a delivery in the entry's `project`;
- numbers that skip or repeat within one task or delivery, and a repeated `request_id`;
- a `settings_revision` above 0 that the document's `workflow_revisions` do not hold;
- a caller that is not a caller, a blank `request_id` or `request_digest`, and an instant
  that is not canonical UTC.

## Ordering and validation

Sets such as tags and links have a canonical order, as do transitions.
Export reads stored values even when a cross-field rule has been violated.
Import validates the full document before committing any board records.
Preview runs the transaction and rolls it back.

Export pages artifact content in batches of up to 100 records and 8 MiB,
always reading at least one artifact. Import stages bodies in a temporary
table as it reads the stream. Both still keep other records in memory.
A single large artifact can raise peak memory by its own size.
