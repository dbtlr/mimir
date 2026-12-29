---
name: mimir
description: Drives Mimir, the work-state store for tasks, their hierarchy, statuses, seeds, artifacts, and scratchpads, through its MCP tools or the `mimir` CLI. Use when a request names a Mimir id such as `MMR-12` or `MMR-s3`, or when work reads or changes the board - tracking tasks, checking the queue, setting up a project, or keeping a scratchpad.
---

# Mimir

Mimir holds a project's work state: the task board, the project → initiative →
phase → task hierarchy, statuses, seeds, and frozen artifacts. The board is the
record that outlives a conversation.

This skill describes how Mimir works: its records, what each status and verb
claims, and the exact command surface. Which work to take, how follow-ups are
routed, and how a session is organized belong to the user's and the project's
own process.

## MCP tools first

When the Mimir MCP tools are listed, every board read and write goes through
them. Claude Code lists them as `mcp__mimir__*` and can defer their schemas: load
the tools a step needs with ToolSearch (`select:mcp__mimir__overview,mcp__mimir__get`)
before the first call. Codex lists them under the `mimir` server. When no tools
are listed, drive the board with the CLI: both reach the same board. When
`help` is the only one, its description says why the others are missing and
what to do about it.

This skill's examples are CLI commands. Each board command is one call to one of
21 tools on a paired device. Most take an `action`.

| Tool | Its CLI commands |
| --- | --- |
| `projects`, `overview`, `next`, `tree` | The same names. |
| `search` | By `kind`: `records` (`search`, the default), and, with no CLI command, `rules` and `rule_history`. |
| `list` | By `kind`: `tasks` (`list`), `seeds`, `artifacts`, `deliveries`, `decisions`, `scratchpads` (`scratch list`), `rules` (`rules`), and, with no CLI command, `changes`. |
| `get` | `get`, `scratch get`, and, by `view`, `status` (`status`), `agreement` (`agreement`), `guidance` (`get --col guidance`), `progress` (`progress`) and, for a project, `workflow` (`workflow`). |
| `agree` | Paired device only. `agree` records `approve`, `authorize`, `delegate` or `revoke`. |
| `help` | `--help`: the fields, rules, and an example of a tool or an action. |
| `create` | `create`, by `type`: `project`, `initiative`, `phase`, `task`. |
| `create_outline` | None: it files a phase, its tasks, and their dependencies at once. |
| `edit` | `update` on a task, container, or project. |
| `task_status` | `queue`, `unqueue`, `start`, `submit`, `stage`, `return`, `done`, `abandon`, `reopen`, `block`, `unblock`, `park`, `unpark`, `archive`, `unarchive`. |
| `arrange` | `move`, `reorder`, `depend`, `undepend`. |
| `note` | `progress` (`record-progress`), `annotate`, `item_add` (`item add`), `item_check` (`item check`), `item_drop` (`item drop`), `tag`, `untag`, `groom`. |
| `seed` | `create` (`seed`), `update`, `park`, `unpark`, `promote`, `reject`, `resolve`, `triage`. |
| `decision` | `decide`, `update`, `confirm`, `overturn`. |
| `delivery` | `create`, `update`, `start`, `submit`, `land`, `return`, `block`, `unblock`, `park`, `unpark`, `abandon`, `limitation`, `decline`. |
| `guidance` | None: it drafts changes to the project's rules with `open`, `draft`, `remove`, `edit_rule`, `edit_change`, `follow_ups`, `withdraw`, and checks them with `start_check`, `finish_check`, `answer`. `check_task` is `check`. |
| `artifact` | `attach`, `update`. |
| `scratchpad` | Under `scratch`: `create`, `update`, `checkpoint`, `agenda_add` (`agenda add`), `agenda_complete` (`agenda complete`), `agenda_supersede` (`agenda supersede`), `freeze`, `discard`. |

Take a call's fields from the tool's schema, or from `help` with the `tool` and
the `action`. What the tools do differently:

- **The project is named.** The server's instructions say which project this
  clone is bound to; pass it as `project`. Only the CLI fills it in.
- **Fields have full names**, such as `description` for `--desc`, `facets` for
  `--col`, `next` for `--direction`, `anchors` for `--link` on a Scratchpad, and
  `workerSession` for `--worker-session`. `null` clears a field that can be empty.
- **Text is passed, never a file:** `content` for a document, a note, or a checkpoint.
- **Answers are text**, with every id whole. Times are UTC unless the call takes
  a `timeZone`.
- **An answer can be lost.** When a call says that it may have been carried out,
  read the record before you repeat it.

These jobs have no tool, so run them in the shell: `inbox`, `read`, `dismiss`,
`get KEY-bN`, and the rulings on a guidance change (`approve`, and `return` or
`decline` on a `KEY-cN`), which belong to the operator, and the commands that act on this
machine, `bind`, `pair`, `doctor`, `store`, `version`, `skills`, `self-update`,
and `mcp`.

## Reading the board

1. `command -v mimir` finds the binary. When it is missing, Mimir is not
   installed (`references/setup.md`).
2. `mimir bind` prints the project this clone is bound to, which is the default
   scope. A clone with no binding binds itself when its `origin` matches exactly
   one project's remote. A non-zero exit means this clone is unbound: the
   project may already exist (`projects` lists them, and `mimir bind
   KEY` binds one), or the repo may be untracked. Setting up tracking is the
   user's call (`references/setup.md`).
3. `overview` shows a bound project's rollup, direction, in-flight work, active
   Scratchpads, the ready queue, recent sessions, and hygiene
   (`references/querying.md`). On the CLI, read it as `mimir overview -f
   records`: records is the view written for reading, while piped output
   defaults to JSON, which is for scripts that pick out fields. An overview is
   a snapshot of the board when it ran. An active Scratchpad is a live
   episode's memory, kept so the next session can resume from it: read it
   before planning work it may already cover, and settle your own at its
   episode's boundary, while the conversation still remembers it
   (`references/scratchpad.md`).
4. `triage` (`mimir triage -f records`) reports a board's untriaged seeds and
   seeds ready to resolve. It also writes: it annotates the board's unsettled
   tasks whose upstream seed went terminal (resolved or rejected). It changes
   no status and is safe to repeat; `--dry-run`, or `dryRun` on the tool, reports the same and writes
   nothing (`references/seeds.md`).

## Workflow settings

`workflow` (`get` with a project id and `view: workflow` over MCP) shows what the
operator chose for each step of the project's work, from `triage` to `close`: the
skill that replaces a step's method, extra instructions, merge proposals, and
review models. Only the operator changes these settings, in the console.
A merge setting proposes terms. Only an explicit agreement delegates a merge.

Read [workflow progress](references/progress.md) for task or delivery
handoffs, before beginning a step or review role and after a settings change.
Use the board's saved method for unfinished work. When off, finish that
step and use the ordinary project process for the next one. Read
[agreements](references/agreements.md) separately for approval, permission
to begin and merge authority. Progress never grants any of them.

## The operator's inbox

`inbox` lists what asks for the operator's attention, heaviest kind first. It
checks the board before it lists, so a call writes inbox entries, never a
record. `read ID` and `dismiss ID` mark the entry a task, delivery, decision,
guidance change, or brief id names. The marks are the operator's: read means the operator
opened the record, so run one when the operator asks for it.
`references/querying.md` covers the rows and the ids the verbs take.

## Statuses and verbs

Statuses move only through verbs: `queue`, `unqueue`, `start`, `submit`,
`stage`, `return`, `done`, `abandon`, `reopen`, `park`/`unpark`, and
`block`/`unblock`.
`update` patches fields and leaves status alone. Seeds move through `promote`,
`reject`, `resolve`, and `park`/`unpark`.

Each transition records a claim and its time. Run it at the moment the claim
becomes true: a transition recorded later is a guess about the past that the
next reader takes as fact. Record a transition before you report the claim it
makes (`submit` before reporting the work ready for review, `done` before
reporting it complete), so the board is never behind the report.

- `queue <id> --harness <h> --session <s>` reserves a task before work is
  dispatched (`todo → queued`) and keeps it out of `next`. `unqueue <id>
  "reason"` releases the reservation when the run is cancelled before a worker
  starts. A cancelled run's reservation left unreleased is false: it tells the
  board a run will take the task.
- `start <id>` claims the work has begun (`todo` or `queued` → `in_progress`).
  Run it before the first edit: work done before `start` was never claimed. A
  session may hold any number of `in_progress` tasks; each carries its own
  handles.
- `submit <id>` claims the work is ready for its review gate (`in_progress →
  under_review`). The task leaves `next` and keeps its handles, and work done
  in response to that review needs no status change. `return <id> "what to
  change"` sends it back to `in_progress`. Reading the task then shows what to
  change, on its `returned` row. A reopened task shows its reason on
  `reopened`. Act on that reason before you submit again.
- `stage <id>` claims the review and checks passed and the code is accepted on
  its branch, but not yet on `main` (`under_review → staged`). It keeps the
  handles and stays out of `next`; `done` lands when the code reaches `main`,
  and `return` sends it back to `in_progress`.
- `done <id>` claims the work is complete and verified. Verified means a test
  that exercises the change passes, you ran the behavior and saw it work, or,
  for a change with no runtime behavior, you read the result back. A project
  that gates completion, for example on merge, holds the task in
  `under_review` until the gate clears.
- `block <id> "reason"` records an external obstruction and `park <id>
  "reason"` a deliberate deferral; `unblock` and `unpark` lift them. `unblock <id>
  "reply"` records what answered the block. The reason
  is the next reader's context. `block --on you|others` names who can clear
  it: `you` when the operator must act, `others` when someone outside the
  board must. Without `--on`, a task with an `upstream` seed is `others` and
  any other task is `you`. To change an owner, `unblock` and `block` again.
- `abandon <id> "reason"` ends a task that will not be done; it stays on the
  record with its reason. `reopen <id> "reason"` only corrects a terminal call
  that was wrong: a premature `done` or a wrongly abandoned approach. New work
  found after a genuine `done` is a new task.
- `annotate <id> "note"` appends a ruling, a surprise, or a scope change to
  a task's notes. A seed takes no `annotate`. To add a note to a seed, read
  its `description` (`mimir get KEY-sN -f json`), then pass the old text plus
  the note to `update KEY-sN --desc`, which replaces the whole description.
  On the tool, also send `expected` with the description you read, and the edit
  is refused if another writer changed it in between. The CLI has no such guard,
  so there that writer's edit is lost. A resolved or
  rejected seed refuses `update`: annotate the task the note concerns, or
  plant a new seed that names the old one.
- `item add <task> "text"`, `item check <task> N`, and `item drop <task> N
  "reason"` keep a task's checklist: small numbered items that are open, then
  checked or dropped for good (`references/authoring.md`).

`references/status-model.md` defines every status word, rollup, and the
derived `ready`, `awaiting`, and `stale` states.

- `limitation KEY-dN "text"` records an edge case a delivery ships knowingly,
  and `decline KEY-dN "finding" "reason"` records a review finding it chose not
  to act on. Both append to the delivery's numbered lists, in any lifecycle
  (`references/deliveries.md`). A delivery's run journal is a Scratchpad
  created with `--link KEY-dN` (`references/scratchpad.md`).
- `get KEY-dN --since <instant>` reads what changed on a delivery after the
  instant. A heartbeat passes the answer's `as_of` back as the next `--since`
  and drops event ids it has seen (`references/deliveries.md`).

## Task owners

`--harness` and `--session` identify the main user conversation or workflow
that holds a task. `--worker-session`, with `--worker-harness` when known,
identifies a distinct agent that owns the whole task lifecycle; a main agent
working its own task leaves the worker fields unset. A helper handling a piece
of a task does not change its identity. Shell auto-fill can supply main
identity on `queue` or an initial `start`; worker identity, `update`, and the
tools take explicit values. `references/authoring.md` covers finding a
session id and recording a handoff.

Carrying a task's handles means owning its status. The owner (the worker when
worker fields are set, otherwise the main session) makes its transitions, and
a helper working on part of it does not. A `queued` or `in_progress` task tells
everyone that someone is working on it, so a session that stops working one
releases it (`park`, `block`, `unqueue`, or a terminal verb) or hands it off
(`update` with the new owner's identity; annotate why when it helps). An
`under_review` or `staged` task keeps its handles at its gate, and `done` or
`return` lands when the verdict does.

Holds, terminal verbs, and `unqueue` clear every handle and keep the former
owners in history; `submit`, `stage`, and `return` keep them. `reopen`, `unpark`, and
`unblock` restore none, so whoever resumes the task re-states identity with
`update`. These queries find what a session carries:

```sh
mimir list --status in_progress --eq session:<main-session> --missing worker_session
mimir list --status in_progress --eq worker_session:<worker-session>
mimir list --status under_review --eq session:<main-session>
mimir list --status under_review --eq worker_session:<worker-session>
mimir list --status staged --eq session:<main-session>
mimir list --status staged --eq worker_session:<worker-session>
mimir list --status queued --eq session:<main-session>
```

A queued task must be unqueued before `park` or `block`.

## Task and group agreements

A task or delivery with a recorded answer shows whether approval is current,
whether work may start and who merges. Use `get` with `view` set to `agreement`
or `mimir agreement KEY-N` for the approved and current text, versions, changes,
affected dependencies and next step. Add `history: true` or `--history` to see
every answer. Check the premise and later rulings. Grooming, notes, task checks
and edits to delivery terms grant no permission.

When the project workflow is on, queueing can precede approval. Start,
reopen and direct completion need both current approval and permission to
begin. Recheck approval at submission and staging, including after corrections.
Read the conflict before retrying. At closeout report any `agreement_changes`
alongside changes to guidance.

Only a paired device can record the operator's actual chat answer with `agree`.
The host identifies the device and time. It cannot verify the speaker.
See `references/agreements.md` for the versions each answer needs, the start
permissions it grants and the scope of a merge delegation.

## Grooming state

A task carries a grooming state beside its status: `not_groomed`,
`needs_answers`, or `groomed`. `groomed` means the task can be worked without
more questions; expect a `not_groomed` or `needs_answers` task to need some.
The state gates nothing. The `groom` verb sets it with an optional note, and
`needs_answers` requires the note to name the open questions.
`mimir next --eq grooming:groomed` narrows the ready queue to groomed work. A
question that stops a started task is recorded with `block`
(`references/authoring.md`).

## Tasks and seeds

A **task** is committed work in the tree (`create task`, plus `depend` when it
gates other work). A **seed** is a record on a board's grooming queue that
commits to no work; the owning board's triage promotes it into tasks, resolves
it, rejects it, or parks it.

A seed title must fit on one line and be at most 120 characters. Put longer
text in `--desc` or after the first newline in the same quoted argument.
An explicit `--desc` takes precedence over that body. The same title limit
applies when you change a seed with `update --title`.

Only a board's owners create tasks on it: a board's tasks are the work its
owners committed to. Mimir does not enforce this. Another board's work reaches
it as a seed, however fully shaped the fix, and that board's triage decides
what it commits. A seed filed on another board records the bound board as the
requester. Read the target board's key from `mimir projects` first.

```sh
mimir seed "Export drops links" -k bug -p KEY --desc "Links disappear after an export and restore."
```

The `seed` tool takes the target board as `project`, and records a requester
only when you pass your own board as `requester`. When a task waits on that seed,
`mimir update <id> --upstream KEY-sN` records the edge, and a later `block`
defaults to `others`. Triage annotates the task when the seed settles.
`references/seeds.md` covers filing, triage, and `upstream`.

## Guidance

A project's **guidance** is what it has settled for all of its work, kept as
rules (`KEY-gN`). A rule in force governs the work it applies to. It changes only when the operator approves a
change, which puts every rule the change holds in force at once. A draft, a replaced
version, or a retired rule does not, and every answer labels it as such.

- **Find the rules before you plan, groom, or review.** Call `search` with `kind` `rules` and words
  from the work, or `list` with `kind` `rules` for all of them, and filter it with
  `ruleKind`, `tag`, `related`, or `replaces`. On the CLI, `mimir rules` is that list, with
  `--kind` for `ruleKind`. A search hit shows at most an
  excerpt: `get` each rule that applies and follow what it says. `mimir search` never finds a rule.
- **Ask for history by name.** `search` with `kind` `rule_history` finds only replaced
  versions, retired rules, and drafts, and labels each. `get` with `history` gives a
  rule's versions with the reason for each, and the rules it took over from. Follow
  only text labelled `in force`. When you have not read the history, do not guess at a reason.
- **Read the rest.** A `state` on `list`, or `version`, `draft`, or `history` on
  `get`, asks for what is not in force. The CLI has `mimir rules --state all`,
  `mimir get KEY-gN`, and `mimir get KEY-cN`, and no search of rules or list of changes.
- **Propose an edit.** Rules change through a **change** (`KEY-cN`), which holds a
  draft for each rule it touches. Call the `guidance` tool with `open`, a title,
  a reason, the `drafts`, and your `session` id. A draft that rewords or retires a
  rule names the `base_version` you read, the version in force: when a newer one has
  settled, the refusal gives its text. One open change holds a rule at
  a time: when another holds it, the refusal names that change, so add your edit
  there or wait.
- **Save over a draft.** Read the change, then call `draft` with your `session`
  and a `draft` that has the `rule`, the `edit` number you read, and the fields
  that change. When the draft has moved on, the refusal gives the newer text:
  work your edit into it and save over its `edit`. To change the title or reason, call
  `edit_change` with the `revision` you read, which is refused the same way.
- **Check a change from a fresh session.** A change reaches the operator only after a
  check of its exact text. The session that edited a change cannot check it, so hand the
  check to another one, and never pass another session's id as your own: Mimir cannot
  prove the id, so a false one leaves the operator trusting a check nobody made.
  1. `start_check` answers with the change and the check's number. From a T3 thread, pass
     `T3CODE_THREAD_ID` as `session`, `t3` as `harness`, and `T3CODE_ENVIRONMENT_ID` as `host`.
  2. Try each draft on real cases, hard ones included. Read the rules in force it touches.
  3. `finish_check` records each case, how the wording read there, whether that is what
     the change intends, and each finding. An empty list of findings says there were none.
     Only the session that started the check can finish it, through the same grant or device.
- **Answer every finding** with `answer`: `fixed` once an edit dealt with it, or
  `left_open` with the reason the wording stays. Either session can answer. An edit to a
  draft, the set of rules, or the change's title or reason needs a new check. An edit to a
  rule's tags or links does not.
- **Link the work a change calls for** with `follow_ups`: a task in the project, or a seed
  on any board, such as one that brings the code into line. It takes no `session`, works on
  a closed change too, and needs no new check. `unfollow_ups` removes a link.
- **Leave the ruling to the operator.** Approving a change, sending it back, and declining
  it are the operator's. Never run `mimir approve`, or `mimir return` or `mimir decline`
  on a `KEY-cN`, unless the operator asks for that ruling on that change. The CLI cannot
  tell you from them, so this instruction is what holds. Say that the change awaits their
  ruling, and name its ID. When they do ask, read the change first and pass what it shows,
  such as `mimir approve KEY-c1 --revision 4 --checks 2`. If the ruling is refused because
  the change moved on, show the operator what changed and ask again.
- **Close a change opened by mistake** with `withdraw` and a reason. One that awaits the
  operator cannot be withdrawn: ask them to decline it or send it back.

### Turn a discovery into a rule

Most of what an agent learns on a task stays on that task. A discovery that should change
how later work is planned becomes a proposed rule, in three steps:

1. **Note it while you work.** When a task's guidance is current, build from the task alone:
   its text says what the rules it relies on ask of it. `annotate` the task with each choice
   it left to you and whatever a later task may need to know, with the evidence; record one
   that needs the operator's judgment as a decision (`references/decisions.md`). When
   something the task rests on is wrong, `block` it at once and say what you found. Leave the
   rule change to step 2.
2. **Decide at the task's review**, or before you mark it `done` when it has none. Ask of each
   note: what goes wrong in another task that chooses otherwise, and what on the board shows
   it? A failure, a measurement, or the operator's own words can show it. A good reason for
   the choice does not, and neither does how often it was made: one task can show a rule, and
   ten can share a habit. When nothing shows it, `annotate` the task with the reason it stays
   there, and that is its whole record.
3. **Qualify it before you propose it.** Establish the promise to keep, apart from the way this
   task kept it; a case the rule must govern; a near case that stays free to differ, or why
   there is none; and the earlier tasks, the rules in force, and the open and declined changes
   that bear on it (`list` with `kind` `changes` and `lifecycle` `all`). Reword a rule that
   covers the ground before you add one beside it. Then `open` the change. Name every task it
   came from in its `reason`, the earlier ones too, and for a new rule also in `sources`. Hand
   the check to a fresh session with only the change's ID. Keep your cases and doubts off the
   board until it finishes, because the checker reads the change's `reason` and the task's
   notes; then note on the task any it missed.

A reviewer who may only read reports what steps 2 and 3 found. The session that runs the work
writes the notes and opens the change.

### Check a task against the rules

A task's title and description are what an agent builds from, so each task records when
they were last compared with the rules in force. A read of an unfinished task that needs a
check says `not checked`, how many rules changed, or that the task was edited since its
check. A list row with none of these needs no check; `search` and `status` never say.

`start` is refused until the check holds, and so is `reopen` of an abandoned task. Whoever
picks a task up checks it, after its last edit and before `start`. A task keeps its place in
`next` until then: leave the ones you are not taking unchecked, unless you are grooming them.

`stage`, and `done` on a task that is not staged, are refused when a rule changed since the
check, or when there is none. Compare the finished work with each changed rule, then check
the task again as below. With no changed rule there is nothing more to do, and an edit of the
text holds up neither. A rule can still change after `stage`: read the delivery before you
merge, and check each task under `Rules no check covered`. `land`, and `done` on a staged
task, then succeed and record what no check covered.

1. Read how it stands: `get` with `view` `guidance`, or `mimir get KEY-12 --col guidance`.
   It gives the task's title and description, the exceptions that stand, the words of each
   rule that changed, and the `guidance_number` and `text` that a check names. For a task
   never checked, list the rules of the task's project (`mimir rules -p KEY` on the CLI) and
   read each that applies.
2. Compare the title and description from step 1, and not another read's, with every one of
   those rules.
3. When the task fits, and its text says what each rule it relies on asks of it, record it
   with `check_task` or `mimir check`. List the rules that shaped the task in `relies_on`;
   leave it out to keep the ones the last check named. When the check is refused because a
   rule, the text, or an exception moved on, go back to step 1.

When it does not, edit it until it does, groom it again, and go back to step 1. When its fit
is unclear, leave it unchecked and set its grooming to `needs_answers` with the question.

To judge many changes, you can give the task and the changed rules to a fresh reader that
only reports which rules the task breaks and why. Where an access grant is set up, give it a
`read` grant, which can record nothing. The result is yours to record, as above.

```sh
mimir check KEY-12 --guidance 149 --text 5f0c2a9be1d47730 --relies-on KEY-g5
```

**An exception is the operator's.** `mimir except` lets one task depart from a rule. Run it
only when the operator asks for that exception: say which rule the task breaks and why, and
wait for their answer. A later check keeps an exception until its rule changes, unless
`relies_on` names that rule, which ends it.

## Scratchpad writes

Every write to an existing Scratchpad requires its latest `updated_at`,
including updates, checkpoints, Agenda changes, freeze, and discard. Read the
value from `mimir scratch get <uuid> -f json` and pass it unchanged as
`--expected-updated-at`. A tool's answer shows it as `updated at`, for
`expectedUpdatedAt`.

```sh
mimir scratch checkpoint <uuid> "Settled the API shape" --expected-updated-at <timestamp>
```

Creation and each write that leaves the Scratchpad active return a token for
the next write. A discard keeps the pad on record with its `--reason`, but
takes it off the lists and refuses every later write. If Mimir refuses a stale token, reread the Scratchpad and
review what changed before retrying with the fresh value.

## Finishing records

Three records describe a finished piece of work, and each stands alone: the
task's transition, a container's `## Next` direction (groom-next, distinct
from the `groom` verb), and a `session_summary` artifact. When a boundary gets
all three, they go in that order, because each reads the one before it:
groom-next reads the board after the transition, and the summary describes
where things ended up. A summary records context worth getting back; a
boundary that produced none skips it rather than inventing one.
`references/finishing.md` covers how to write each one.

## Ids and commands

- Ids share one grammar: a project is `KEY` (`MMR`); a task, phase, or
  initiative is `KEY-seq` (`MMR-16`); an artifact is `KEY-a3`; a seed is
  `KEY-s3`; a delivery is `KEY-d1`; a decision is `KEY-q1`; a guidance rule is `KEY-g1` and a
  guidance change `KEY-c1`; a daily brief is
  `KEY-b1`, read with `mimir get KEY-b1`, marked with `read` and `dismiss`, and refused by every other verb. A Scratchpad is a UUID that only the
  `scratch` subcommands and the `get` and `scratchpad` tools take.
- Work-state verbs are flat (`mimir done MMR-16`, `mimir resolve MMR-s3 <reason>`).
  Scratchpad operations group under `mimir scratch`, a task's checklist under
  `mimir item`, and installation commands
  (`store`, `skills`) group under their noun. `self-update` replaces the binary.
- Every create and mutation echoes the affected id. Capture it and compose with
  it: a tool's result carries it, and on the CLI
  `ID=$(mimir create task "…" --parent MMR-2 -f ids)` captures it. Sequence
  numbers are never reused, so a guessed id writes to the wrong row.
- Inside a bound repo, CLI commands default to the bound project. `-s KEY` targets
  another project; a board read names exactly one project, and there is no
  `-s all`. `mimir projects` lists the active project keys whatever the
  binding; `--status all` adds the archived ones, and a loop over its keys is
  the cross-project sweep.
- `mimir get <id>` reads any record by id.
- Use the verbs and flags the references show. The surface is exact, and a
  guessed flag can write the wrong field without an error. Before your first
  create, update, or restructure, open the matching reference below.
  `mimir <cmd> --help` lists a command's flags; the reference teaches the
  workflow around it. Renamed verbs keep no alias; the unknown-command
  error names the replacement when there is one.

## Routing

Read the matching reference before you act in its area.

| You need to…                                                            | Read                         |
| ----------------------------------------------------------------------- | ---------------------------- |
| Set up tracking: install, bind, create a project, backfill history      | `references/setup.md`        |
| Add or restructure work: tasks, phases, deps, artifacts, annotations    | `references/authoring.md`    |
| Ask the board questions: queues, triage, drill-down, reports, scripting | `references/querying.md`     |
| Keep an unsettled episode across compaction: Journal, Agenda, freeze    | `references/scratchpad.md`   |
| Record finished work: transition, groom-next, summarize                 | `references/finishing.md`    |
| Understand a status word, group, or rollup                              | `references/status-model.md` |
| Classify with tags                                                      | `references/tags.md`         |
| File or triage grooming-queue records: ideas, bugs, cross-board asks    | `references/seeds.md`        |
| Record an attempt to deliver a phase: create, read, and update it       | `references/deliveries.md`   |
| Record an answer without stopping work: link, confirm, or overturn it | `references/decisions.md` |
