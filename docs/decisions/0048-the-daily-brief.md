---
title: 'ADR 0048: The daily brief — agent-written judgment over a derived page'
description: Each project with its brief switch on gets a daily brief, up to four pieces an agent writes starting from one packed page of the board, which it may check by reading the board but cannot change, and the host checks before it saves them. A brief is its own project-anchored record with an id, `KEY-bN`, and a page, `/p/KEY/bN`. Every brief is kept, and the inbox lists each project's latest brief that has pieces, while it is unread.
status: accepted
date: 2026-12-03
---

# ADR 0048: The daily brief — agent-written judgment over a derived page

A **daily brief** is up to four **pieces** about one project. Each piece is
one observation that leads to one move. An agent, the **writer**, writes the
brief starting from one **packed page** of the project's board, and may open
records on the board, read-only, to check a claim before it makes it. The host
checks the brief before it saves it. Each piece cites the records it rests
on. A piece's action opens an **action prompt** that the operator reads and
can edit before it starts an agent thread. A project gets briefs only while
its **brief switch** is on. New briefs collect in the **inbox** until the
operator reads them.

Home shows what needs the operator, what is running, and what shipped, and
each fact there is derived from the board. What Home cannot show is
judgment: which opportunity is worth taking next, which line of work has
reached its end, which ready task a later change made stale. A read of the
board can list candidates. It cannot say that a release is due because a
device check passed, or that a phase needs shaping because its description
is out of date. The daily brief is where Mimir pays an agent to make that
judgment across a whole project.

The daily brief is phase MMR-442. The tasks that build the code this record
binds are named under _Consequences_.

## Decision

### A brief is judgment over derived facts

The host derives everything that is true of the board: the packed page that
the writer starts from, the checks on what it writes, and the strip of counts
under a brief. The writer only selects, ranks, and explains. It cites records
and never lists them.

This keeps the spine ("store facts and primitives, never derived state") and
ADR 0026's rule that work state is composed into views at read time, never
written into knowledge documents. ADR 0026 calls those documents briefs, and
retired their work-state sections because each was a cached rollup: the
busiest were re-authored at nearly every session boundary to restate mostly
unchanged facts, and they drifted whenever that upkeep went unpaid. A daily
brief is not one of them:

- **It is a dated record, written once and never edited.** A piece restates
  board facts only as evidence for its judgment, and cites the records they
  come from. Nothing keeps a brief current: the next brief is a new record,
  and the old one stays as what the writer said that day. That is the shape
  of a session summary, which ADR 0026's Decision 4 keeps as a frozen,
  queryable record.
- **It orders nothing on the board.** A brief changes no rank and feeds no
  ready queue, so it is not a second ordering authority; what to work on next
  stays ready and rank, as Decision 2 holds.
- **It stores its writer's model as provenance.** Decision 3 keeps model and
  token counts out of a task's resume handles because the session holds them.
  A brief's model says which writer made the judgment, so it is part of the
  record. A brief stores no token counts.
- **The facts beside it are derived.** Each count in the strip under a brief
  is a read, not text the writer wrote.

### The brief and its pieces

A **brief** belongs to one project. It records which model wrote it, its
pieces in the writer's order, and two instants: when its packed page was read
and when it was saved. The schedule's comparison and the strip's window use the
page time, so a change made while the writer ran is newer than the brief that
missed it. A project's latest brief is the one saved last, which is also the
one with the highest id. A brief has up to four pieces. A brief with no pieces
is valid: it says that nothing was worth saying.

A **piece** has six fields:

| Field              | Holds                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------- |
| `theme`            | The piece's lens: one of the seven themes below                                        |
| `title`            | The claim, in one sentence                                                             |
| `brief`            | One to four short, plain sentences that support the claim                              |
| `related_records`  | The ids of the records the piece rests on, the most telling first                      |
| `action_statement` | The label of the button that starts work on the piece, two to six words, or `null`     |
| `action_prompt`    | The first message for the agent the action starts, or `null`                           |

A piece whose action fields are both `null` asks only for the operator's
attention or a decision.

The **lens** names the question a piece answers. The seven themes are fixed,
so the console can style each one, and two pieces may share a theme:

| Theme            | The question                                                             |
| ---------------- | ------------------------------------------------------------------------ |
| `momentum`       | Where is progress heading now, and what next move keeps it going?        |
| `next_direction` | A line of work has reached its end. What comes next?                     |
| `opportunity`    | What is not obvious, but would make a real difference if done?           |
| `seed_pattern`   | Does a theme run through the waiting seeds that should be handled as one? |
| `forgotten`      | What dropped out of sight that deserves to come back?                    |
| `outdated`       | What on the board is stale or no longer true?                            |
| `urgent`         | What needs attention now, before anything else?                          |

### The host checks every brief

The host refuses a brief, whole, when any of these fails. The check reports
every failure, not only the first. A run may submit a corrected brief again;
whether and how often it retries is the brief run's rule (MMR-865).

- What the writer returns names its project (`project`) beside its pieces,
  and that must be the project the brief is for.
- A brief has at most four pieces, and a `theme` outside the seven is refused.
- A `title` is 1 to 90 Unicode code points and not blank. A piece's `brief`
  is not blank and at most 800 code points. An `action_statement` is at most
  60 code points, and an `action_prompt` at most 1,200.
- `action_statement` and `action_prompt` are both set or both `null`. A set
  one is not blank.
- No `title`, `brief`, `action_statement`, or `action_prompt` holds a hidden
  character: a format character (`\p{Cf}`: zero-width characters and joiners,
  bidi overrides, tag characters), a control character other than a line
  break or a tab, a supplementary variation selector (U+E0100 to U+E01EF), or
  two variation selectors in a row, which can encode any text; one U+FE0F
  after an emoji is ordinary presentation and passes. A reader cannot see one, but a model reads it, so an
  instruction a prompt injection in board text planted there would reach the
  agent a piece's action starts unseen. An emoji joined by a zero-width joiner
  is refused with them. The failure is `<field>_invisible`.
- A piece cites at least one record and at most 20, and no id twice. Each id
  in `related_records` resolves to a record in an active project in the store.
  It need not be the brief's own project, because a board's text names
  records on other boards. Any record with a rendered id may be cited (a
  task, phase, or initiative, a seed, an artifact, a delivery, or a decision)
  except a bare project key and a brief.
- No record id appears in a `title`, a piece's `brief`, or an
  `action_statement`. An `action_prompt` may name record ids. Each one must
  resolve as a cited record must, and may be of the same kinds only.

A **record id**, for these checks, is text in a rendered id form with a
hyphen and a suffix (`KEY-12`, `KEY-s3`, `KEY-a4`, `KEY-d1`, `KEY-q2`,
`KEY-b5`, where `KEY` is two to four uppercase letters), matched
case-sensitively, with no letter or digit directly before or after it, whose
key names a project in the store. A bare project key is not an id for this
check, and neither is a word such as `UTF-8` whose prefix names no project.

The host cannot check that a claim is true, only that its citations resolve.
Nor can it check that the writer looked: the prompt asks the writer to open
the records a claim rests on before it says that something is stale,
forgotten, duplicated, or already done, and the host cannot tell whether it
did. The other rules of the form (one to four sentences, two to six words for
an action, plain words) are the prompt's to ask for, not checks. So is the
product's vocabulary: the brief and the console name kinds of work as
planning, shaping, grooming, and workflow, never as the name of a
tool-specific procedure. The prompt asks the writer for those words, and
console copy follows them.

### One brief per project, behind its switch, only on change

- **A project has one line of briefs.** There is no cross-project brief, and
  Home carries none.
- **Each project has a brief switch, on or off.** It is board data on the
  project, set through the Engine, so the console, the CLI, and MCP can all
  read and change it. It starts off, for projects that exist when the switch
  ships and for every new project.
- **A brief is written only for a project whose switch is on.** The host
  refuses a brief run for a project whose switch is off. An archived project
  never gets a brief, whatever its switch says
  ([ADR 0015](0015-project-archive-frozen-and-hidden.md)).
- **The schedule writes only on change; a request writes regardless.** The
  schedule writes a brief for a project whose switch is on when the project
  has no brief yet, or when its last activity is newer than its latest
  brief's page time. What counts as activity is the MMR-871 refinement
  below: the project's board activity, not the project read's
  `last_activity_at`. A brief's own save and its read mark do not count as
  activity. A request (Refresh) writes a brief
  whether or not the project changed. On an unchanged project, the new
  brief's strip covers a short window, and if the new brief has pieces, it
  displaces an unread brief from the inbox.

### The writer reads the board, cannot change it, and is replaceable

The host owns the packed page, the prompt, the brief's schema, and the
checks. The writer receives the page inside the prompt, and its run grant
gives it reads of the project's board and nothing else: no writes, no file or
shell access, and no other way to act. It may cite a record on another board
that the page or a record names, but it cannot open it. A read the grant
refuses, or one that fails, is reported to the writer, which carries on; only
the run's outcome decides whether a brief is saved. It returns one brief as
structured output. Which model the writer runs is a host setting, and any writer that
can be given read-only board tools can replace it, so changing the writer
changes no contract.

The first writer is Claude Fable 5.2 on the host's agent runtime
([ADR 0041](0041-agent-runtime-on-the-host.md)), as a run of its own kind.

### The packed page

The **packed page** is one Markdown document per project, read from the
Engine and capped by size: the project and its direction; open initiatives
and phases with their directions; recent session summaries; recently finished
tasks; work in motion; the ready queue in rank order; parked and stale tasks;
waiting seeds; and provisional decisions and live deliveries. It is the
writer's starting point, given whole in its prompt. The page is a
read, derived each time, served by the Engine method `packedPage`, which the
host's brief run calls (MMR-865); a development command prints the same
read. It has no CLI command and no MCP tool yet, so other agents cannot read
it until it gains one.

### The strip

The **strip** is one line under a brief that counts what changed on the
project between the previous brief's page time and this brief's. Each count
opens its list. A project's first brief has no strip.

MMR-867 settled three counts:

| Count | Counts | Opens |
| --- | --- | --- |
| Tasks finished | the project's done tasks, by `completed_at` | the Tasks list, status `done` |
| Sessions | the project's artifacts tagged `session_summary`, by `created_at` | the Artifacts list, tag `session_summary` |
| New seeds | the project's seeds in any lane, by `created_at` | the Seeds list |

The console Engine read `console.briefChanges` takes a brief id, so every
brief has its strip, not only the latest. The **predecessor** is the project's
brief with the next lower sequence. The window starts one millisecond after
the predecessor's page time and ends at this brief's page time, both bounds
inclusive at millisecond precision, so a record on the shared edge counts
under one brief only. Equal or out-of-order page times give an empty window,
and every count is zero. Each count's list link carries the same two bounds
(`atOrAfter`, `atOrBefore`) beside its own filter, so the list shows the
records the count counted. The read also returns the predecessor's id and
save time, by which the strip names it. A first brief has no predecessor, and
the read returns null. An unknown brief id is refused as reading that brief
is.

The console Engine read `console.briefRecords` (MMR-868) takes a brief id
and returns each record its pieces cite, once each in reading order, with its
kind and title, read with one statement per record kind. A cited record whose
project has been archived since, or an id that names no record, reads as
missing; an unknown brief is refused as reading it is.

### The action prompt reaches a thread only through the operator

A piece's action opens its action prompt in an editable field beside the
launch settings that _Start in T3_ already has. Starting sends the text the
operator saw as the thread's first message. Nothing is filed: one action can
cover one task, several, or none. Text an agent wrote reaches a thread only
through that field and an explicit start, because board text can quote other
boards and review bots, and the started agent can have full access: its
launch mode is whatever [ADR 0040](0040-outbound-integrations-and-host-secrets.md)
allows for the provider. The writer reads board text through its tools as
well as on the page, so such text can steer what it writes, but its tools
cannot write: the only path from that text to an agent with full access is
still the operator's reviewed start. The operator reading the text is the
safeguard, so the field shows the whole action prompt before the thread can
be started.

### Storage: a brief is its own record, and every brief is kept

A brief is a project-anchored record beside the work tree, shaped like a
seed ([ADR 0020](0020-seeds-grooming-queue-entity.md)) and a delivery
([ADR 0042](0042-the-delivery-record.md)). It is not a node and not an
artifact.

| Part      | Shape                                                                                         |
| --------- | --------------------------------------------------------------------------------------------- |
| Id        | `KEY-bN`, allocated per project like seeds and deliveries, never reused                       |
| Written   | When its packed page was read, when the host saved the brief, and the model that wrote it     |
| Pieces    | The pieces in the writer's order, saved with the brief in one write and never changed after   |
| Read mark | When the console first showed the operator its pieces, or none while it is unread             |

- **Only the host's brief run saves a brief, and saving refuses a brief that
  fails the checks.** The host supplies the model's name. The writer cannot
  write, so when its run returns, the host saves the output through the
  Engine method `saveBrief`, which takes the run's project beside the
  writer's return and checks that the two name the same project. Nothing but
  the brief run is meant to call `saveBrief`, and it has no CLI command or MCP
  tool. The wire carries it as it carries every Engine method, so a paired
  device could call it; a paired device acts as the operator
  ([ADR 0038](0038-device-pairing-and-the-version-window.md)), and every check
  above still applies. Reading briefs and marking one read are open to every
  client: the Engine methods `getBrief`, `latestBrief`, and `markBriefRead`,
  and the console view `console.briefInbox`, which spans every project as
  `console.review` does ([ADR 0034](0034-engine-interface-and-trpc-wire.md)'s
  console views). Of these, only `getBrief` reaches the CLI and MCP, through
  `get KEY-bN`. `latestBrief` and `markBriefRead` are recorded exceptions in
  the CLI's surface test until an agent needs them.
  Saving also refuses when the project is archived or its switch is off at
  the moment of the save, so a run that outlives a switch-off saves nothing.
  A run that fails, times out, or returns a brief the checks refuse saves
  nothing. The latest brief stays the latest, with its read mark, and the
  run's own record says why it failed.
- **A brief with no pieces is saved but never unread.** It becomes the
  project's latest, so the schedule's window moves forward. Its read mark is
  set when it is saved, and marking it read again changes nothing. It does not
  enter the inbox, it triggers no push, and it does not displace an unread
  brief.
- **Every brief is kept.** A new brief becomes the project's latest; the
  older ones stay readable by id. Nothing prunes them: a brief is a few
  kilobytes, about a megabyte a year for a project briefed daily.
- **The read mark is the only part of a brief that changes.** A brief is
  read when the console has shown the operator its pieces, on the brief's own
  page or on its project's page. A page that shows only a link, a title, or a
  count does not mark it. Where the project page shows the pieces is the
  console's design (MMR-866). The mark is set once and never cleared. The
  host keeps it in the store, so a brief read on one device is read on every
  device. Anything recorded about a piece later, such as the thread its
  action started, is a row of its own, keyed by the brief's id and the
  piece's position.
- **A brief follows its project's archive state**, as a seed, a delivery, and
  a decision do ([ADR 0015](0015-project-archive-frozen-and-hidden.md)):
  every write refuses while the project is archived, its
  briefs leave the inbox, and `get KEY-bN` resolves `not_found`, as a direct
  read of an archived project's delivery or decision does.
- **The store export carries briefs and their read marks**, so a brief's
  record, and the strip window that depends on the previous brief, survive a
  move between stores. Import checks a brief's shape and that its project
  exists. Shape is the fields and their types, the seven themes, at most four
  pieces, and both action fields set or both `null`. Import does not rerun the
  length bounds, the check for ids in prose, or the citation checks, which
  applied when the brief was saved; the id grammar may have grown since.

### Unread briefs and the inbox

- **The inbox** lists, for each active project, its latest brief that has
  pieces, while that brief is unread, newest saved first. It is a read the Engine
  serves and the console lists. It holds at most one brief per project: a new
  brief with pieces replaces an older unread one in the inbox, and the older
  one stays on record unread. The switch governs only whether new briefs are
  written: turning it off leaves the project's briefs, and an unread brief
  stays in the inbox until it is read.
- **An unread brief is not a needs-you entry.** It is not in the needs-you
  set ([ADR 0045](0045-operator-notifications.md)), and it changes neither the
  needs-you count, the top-bar alert, nor the app badge. A brief offers
  moves; it does not wait on the operator.

### Addressing: a brief has an id and a page

- **The id grammar gains `KEY-bN`** beside `KEY-aN`, `KEY-sN`, `KEY-dN`, and
  `KEY-qN` ([ADR 0006](0006-human-readable-node-ids.md)). `get KEY-bN` reads
  a brief, a dispatch extension like those
  [ADR 0024](0024-cli-command-taxonomy.md)'s amendments record for `KEY-dN`
  and `KEY-qN`. Every verb that cannot act on a brief refuses its id as a
  behavioral error, not a parse error.
- **A brief's page is `/p/KEY/bN`**, the id split at its hyphen under its
  project. A task or container, a seed, and an artifact have pages of that
  shape ([ADR 0013](0013-ui-embedded-spa.md), MMR-444 refinement), and so does
  a delivery, at `/p/KEY/dN`; a decision has none. A view segment is never `b` followed by
  digits.
- **A bare brief id, `/MMR-b4`, redirects to the brief's page** by grammar,
  as a bare node, seed, or artifact id and a bare project key do. A bare
  delivery or decision id does not redirect today.
- **A project's page shows its latest brief.** Where on the page, how the
  pieces flow on a phone and a desktop, and what the page shows when the
  latest brief has no pieces, are the console's design.
- **The inbox is `/inbox`**, a top-level page beside `/needs-you`. An inbox
  entry opens its brief's page, and the morning push opens the inbox.
- **Every link to one brief names its id**, so a read mark always lands on the
  brief the operator saw, even when a newer brief was saved after the page
  loaded.
- **A piece has no id of its own.** Anything that must name a piece names its
  brief and the piece's position in it, from 1 to 4.

## Open options: other writers

These writers are neither chosen nor rejected. Each takes the same page,
prompt, and schema, so replacing the first writer changes none of them. Each
must still meet the rule that the writer reads the board and nothing else:

- **Gemini 4 Neon through the Antigravity CLI.** Its one-shot mode takes a
  JSON schema and enforces it. It is an agent harness with tools of its own,
  so it would need confining to board reads. That confinement, a way to give
  it read-only board tools, a sign-in that holds unattended, and the
  provider's terms for this use are not yet proved.
- **A T3 thread.** The host hands the prompt to a thread on any provider T3
  runs. A scheduled brief then depends on T3 being reachable, and the thread
  is an agent harness whose tools would need confining to board reads.
- **A direct API call.** No agent runtime at all, but the host would need a
  tool loop of its own to serve the writer's board reads. It is billed per
  token instead of on the subscription the runtime uses.

## Why

- **Judgment cannot be derived.** Every fact the brief rests on is already a
  read; what was missing was a view of which of them matter. The agent run is
  spent only on that.
- **The prompt matters more than the model.** In trial rounds on one
  project's board on one day, six writers, asked for five prose formats with
  an id behind every claim, all produced dense paragraphs strung with ids.
  The same writers, asked for a few pieces through named lenses with ids kept
  to the citations, produced briefs short enough to read on a phone. The
  fields and the checks hold every writer to that shape.
- **A writer that can open a record can check a claim before it makes it.**
  The records that answer a claim are often not on the page. In two later
  trial rounds on 2026-12-03, with one writer (Claude Fable 5.2) on four
  boards and one run per arm, each claim in each brief was checked against
  the board and, where it was about the product, the code. A wrong statement is one that check found partly
  true or false. Briefs from the page alone held 5 wrong statements in 69
  claims, none false; briefs from the page with read-only board access held
  8 wrong statements in 59 claims, 2 false. Access bought a shorter, more
  accurate brief on a quiet board, and on a busy board a defect that no page
  carried, found in a record the page did not hold. In both rounds the writer
  dropped a claim that something was forgotten after it opened the record and
  found it set aside on purpose; in an earlier round, page-only writers made
  that false claim three times out of three. Access cost 19 to 37 lookups per
  brief and more sentences, with more wrong ones on busy boards. Nearly all
  the errors, in every arm, were in sentences that framed a record as the
  only one, the last one, fully done, or neglected, not in what the records
  said, so the prompt asks for a record behind such words.
- **The page keeps the first read cheap and the same for every writer.** The
  writer starts with the whole page in its prompt, so it reads the board
  only to check what the page raised, and every writer starts from the same
  view. The page would also serve any agent orienting on a project, once it
  has a public read.
- **Four pieces stays the limit.** In the same later rounds, with five pieces
  allowed (3 briefs, 74 claims, 10 wrong statements, 1 false), a busy board
  used four or five and a quiet one two. Of the extra pieces, one was worth
  having, and one was weak and held that round's only false claim.
- **Off by default spends nothing unasked.** When the feature ships, or a
  project is created, no brief run spends the writer's quota, and the inbox
  holds only briefs for projects whose switch was turned on.
- **Its own record, because a brief changes after it is written.** Its read
  mark is set after the brief is saved, and an artifact's content is frozen
  ([schema reference](../schema-reference.md),
  [ADR 0041](0041-agent-runtime-on-the-host.md)), so an artifact brief would
  need its read mark somewhere else. Its own record also keeps the checks at
  the one write that creates a brief, keeps daily briefs out of the project's
  artifacts, and keeps the brief's save out of the project's activity, which
  decides whether the next brief is written.
- **Every brief is kept, because Mimir deletes no record and later reads need
  the earlier ones.** ADR 0006 allocates ids that are never reused, and its
  MMR-197 refinement holds that no Mimir verb deletes a numbered record;
  ADR 0015 rejects deleting even a project because it breaks ADR 0003's
  append-only rule. The strip's window runs from the previous brief. A
  record of the thread a piece started names its brief. Judging whether
  briefs change what the operator picks up, and auditing a confident wrong
  claim, both need each brief as it was written.
- **An id, because a brief is named from outside its project page.** The
  inbox, a started thread, and the CLI each point at one brief. A read mark
  set by project alone could mark a newer brief the operator never saw. Each
  record kind in Mimir has one rendered id, and `KEY-bN` gives a brief a
  `get`, a page, and a bare-id redirect.

## Considered and rejected

- **A derived "since you were away" list, with a read mark.** It restates
  what Home's Shipped and the momentum lens already cover, and it needs a
  per-operator mark to know where "away" began. The strip keeps the plain
  facts beside a selective brief, and its window is the previous brief, which
  needs no mark.
- **Prose formats.** Five were tried, in the same trial rounds on one
  project's board on one day: a slate of what is ready, questions first,
  bets, a state of play, and one thing. Every one came out too dense to read,
  with record ids strung through the paragraphs. Structured fields let the
  console control layout and style, and let the host check the content.
- **A brief on Home.** Briefs belong to projects and arrive on a schedule.
  One place for the new ones fits better than a longer Home, and Home's
  sections stay derived.
- **Filing a task from a piece's action.** An action may already be one task,
  several, or none, so a task is the wrong container. The action starts a
  thread from reviewed text instead.
- **The writer reading the board live, in place of the packed page.** In the
  same trial rounds, on one project's board on one day, it cost about the
  same and took 1.3 to 2.6 times as long. Without the page, each writer
  spends its tool calls finding what one read gives it, and writers no longer
  start from the same view of the board.
- **The page alone, with no tools** (considered, not taken). In the later
  trial rounds it made the fewest wrong statements and no false ones, it
  needs no lookups, and any model can do it with only a prompt and a schema. It
  was not taken because a page-only writer cannot open the record that
  answers a claim: it cannot find a defect held in a record the page leaves
  out, and in an earlier round it called work forgotten that had been set
  aside on purpose three times out of three.
- **A brief as an artifact, with a separate read mark.** The artifact gives
  an id for free, `KEY-aN`, and a mutable mark on a frozen artifact has a
  precedent: the `unconsolidated` tag, read as a worklist
  ([ADR 0002](0002-general-purpose-primitives-not-baked-in-semantics.md)).
  It does not carry over, because the core never interprets a tag (ADR 0002,
  [ADR 0005](0005-grouping-axis-is-tags.md)), so the checks, the inbox, and
  the exclusion from project activity could not rest on one. The spine
  prefers a general primitive plus a derivation when a consumer's convention
  is enough; a brief needs the core to check, list, and exclude it, as a
  seed and a delivery do. An artifact is also Markdown, not structured
  fields, and a brief every day would crowd the project's artifacts.
- **A brief as host transport data, like the runs table.** It keeps the
  Engine contract unchanged, but the CLI, MCP, and other agents could not
  read a brief, and the store export would drop it. A brief cites board
  records and belongs with them.
- **Only the latest brief, replaced in place.** It is the smallest store, but
  the strip would need a copied timestamp of the previous brief, a read mark
  could land on a brief the operator never saw, and nothing would remain to
  judge the briefs by.
- **Pruning briefs by age.** It bounds the store, but Mimir deletes no
  record, a pruned brief's id would name nothing, and the audit of a wrong
  claim and any judgment of the briefs would lose their history.
- **Addressing a brief only through its project** (`/p/KEY/brief`, no id).
  It needs no grammar change, but an inbox entry could open a newer brief
  than the one it listed, older briefs have no address, and marking read by
  project races a new brief.
- **An id without a page**, the way a decision is answered in a walkthrough.
  It saves a route, but older briefs would have no place to render, and an
  inbox entry would have no page to open.

## Consequences

- The id grammar gains `KEY-bN`. Project keys are uppercase, so a `b` id
  never collides with `KEY-seq`. The parser's test that `KEY-b1` is unknown
  changes with it.
- The foundation ships first, in store migration `0025_brief_foundation`
  (MMR-862, MMR-863): the `runs` table takes a `brief` kind and an optional
  task, and `project` gains the brief switch. The store export carries the
  switch from transfer document version 16. The Engine gains the project
  field `briefed` and the read `packedPage` (MMR-859). `packedPage` is a flat
  Engine method with no CLI command or MCP tool yet, which
  [ADR 0034](0034-engine-interface-and-trpc-wire.md) did not foresee: the
  CLI's surface test lists such methods by name, so each one is a recorded
  exception.
- With MMR-864, both stores gain a brief table, and `project` gains a brief
  counter. The store export then carries briefs and their read marks, and its
  version increments again. The Engine contract and the wire gain, for every
  client, reads of a brief and the latest brief, mark read, and the console
  view `console.briefInbox`; the host saves a brief run's output through
  `saveBrief`. The store migration is
  `0026_brief_store`, and the transfer document version becomes 17.
  These additions stay inside the version window for older clients
  ([ADR 0038](0038-device-pairing-and-the-version-window.md)), but an Engine
  contract change still ships with a breaking-named changelog fragment in a
  minor release, and the host updates before its CLIs
  ([ADR 0047](0047-below-1-0-a-feature-advances-the-minor.md),
  [CONTRIBUTING](../../CONTRIBUTING.md)).
- The console gains `/p/KEY/bN` and `/inbox`, and `b` followed by digits joins
  the reserved record suffix shapes.
- A project whose switch stays off behaves exactly as before.
- The work lands as tasks of phase MMR-442. The brief's schema, checks, and
  prompt come with MMR-860, the switch with MMR-863, the store and its reads
  with MMR-864, the brief run with MMR-865, the console mocks with MMR-866,
  the strip with MMR-867, the project page and the inbox with MMR-868 and
  MMR-869, actions with MMR-870, the schedule and Refresh with MMR-871, and
  the morning push with MMR-872. Accepted records gain refinements as those
  tasks need them:
  - [ADR 0041](0041-agent-runtime-on-the-host.md), with MMR-862 and MMR-865:
    a run that belongs to no task; the `brief` run kind, whose gate allows
    only its run grant's read-only board tools, with no reads of the clone
    and no subagents; and the `schedule` trigger.
  - [ADR 0040](0040-outbound-integrations-and-host-secrets.md), with
    MMR-870: a launch may carry free text when the operator saw it in an
    editable field and started it.
  - [ADR 0045](0045-operator-notifications.md) and the glossary's
    **Notification event** entry, which defines an event as a needs-you
    entry, with MMR-872: a notification kind for the morning's briefs, which
    each device can mute, that opens the inbox and leaves the badge alone.
  - [ADR 0013](0013-ui-embedded-spa.md) and
    [ADR 0019](0019-meridian-console-design-system.md), with MMR-868 and
    MMR-869: the brief on a project page, the brief's page, and the inbox.
  - ADR 0013's Shipped rule says the daily briefing covers what happened;
    that sentence is refined with MMR-868. A brief is judgment, not an
    account of what happened: the strip counts what changed since the
    previous brief, the packed page gives the writer recent session
    summaries, and nothing in the brief lists releases.

## Refinement (2026-12-04, MMR-871): what the change check reads

The schedule's "only on change" rule compares the project's board activity,
not the project read's `last_activity_at`, with the latest brief's page
time. A project is due when that activity is at or after the page time: a
write stamped in the same millisecond may have missed the page, so it counts,
and the worst case is one redundant run.

- **Sources.** The work tree's nodes, the transition log, annotations,
  seeds, artifacts, and scratchpads; decisions; and delivery events, with a
  delivery's history and its follow-up links.
- **Not sources.** A write to the project row (a settings write, the brief
  switch, a repeated setting) and the brief's own write: its save, which
  moves only the project's brief counter, and its read mark.

`last_activity_at` counts the project row and leaves decisions and
deliveries out, so it would make a project due after a settings write and
miss a decision. The project read's last activity is unchanged. The read is
`BriefStore.due` ([ADR 0041](0041-agent-runtime-on-the-host.md), MMR-871
refinement).
