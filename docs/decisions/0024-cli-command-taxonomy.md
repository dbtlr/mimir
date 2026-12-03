---
title: 'ADR 0024: CLI command taxonomy — two planes, flat work verbs'
status: accepted
date: 2026-07-16
---

# ADR 0024: CLI command taxonomy

The command surface grew verb-by-verb to roughly forty commands with no
holistic pass on naming or grouping, mixing flat verbs (`start`, `done`,
`list`) with ad-hoc noun groups (`service <op>`, `vault snapshot`,
`skill install`). The v0.16 taxonomy audit (MMR-277) inventoried the full
surface and settled the grammar. This ADR records the rules; they govern every
future command addition and rename.

**Decision — the two-plane rule.** Every command belongs to one of two planes,
and the plane dictates its grammar:

- **Work plane** — anything that reads or mutates work state (the board,
  nodes, seeds, artifacts, structure) is a **flat top-level verb**. This is
  the agent hot path, invoked constantly; it never pays a namespace tax
  (`mimir done KEY-42`, never `mimir task done KEY-42`).
- **Machinery plane** — anything about the installation, host, or store
  rather than the work (supervision, snapshots, skill distribution) is a
  **noun group**: `service <op>`, `vault <op>`, `skill <op>`. These are rare,
  operator-driven, and benefit from a discoverable namespace.

The litmus for placing a new command: _is this about the work, or about the
machine that holds the work?_ Work → flat verb. Machine → noun group.

**The loner rule.** A machinery noun group must earn its nesting: it requires
at least two operations on the same noun, present or clearly imminent. A
single-op machinery command stays a flat verb (`setup`, `serve`, `mcp`,
`version`, `self-update`) until siblings appear; moving a loner into a group
at that point is an acceptable pre-1.0 break.

Two current groups are single-op and are retained under the imminence
clause, explicitly: `vault` (only `snapshot` today) is the designated home
for future store operations, and `skill` (only `install` today) has plainly
plausible siblings (`update`, `uninstall`). The audit's zero-regroup outcome
below rests on this clause; without it the loner rule would flatten both.

One recorded exception: **`doctor` stays top-level** even though it is
machinery with a plausible home under `vault`. `<tool> doctor` is a strong
ecosystem convention (`brew doctor`, `npm doctor`, `flutter doctor`), it is
the most guessable name for "something is wrong, check it", and the recovery
command should not sit one level down from the operator who is already in
trouble. Convention strength beats grouping purity.

**Lifecycle grammar: flat verb + typed id.** Status verbs are generic English
words disambiguated entirely by the id argument's grammar (`KEY`, `KEY-seq`,
`KEY-aN`, `KEY-sN`); a verb rejects id types it cannot act on. The seed
lifecycle (`promote`, `reject`, `resolve`, plus the `triage` sweep) is
deliberately parallel to the task lifecycle (`start`, `submit`, `return`,
`done`, `abandon`, `reopen`, and the holds) — `resolve KEY-s10` follows the
same flat-verb-plus-typed-id grammar as `done KEY-42` (argument arity varies
per verb; the grammar does not). Two rules ride on this:

- The seed verbs' names are **seed-exclusive**: a future feature wanting one
  of these words picks a different verb rather than overloading the name.
- The `seed` (capture) / `seeds` (query) singular–plural pair is a
  **grandfathered one-off idiom**, kept because zero-friction capture is the
  point of seeds. It is not a pattern: no `tasks` — `list` owns node
  queries. (This line originally read "no `tasks`, no `projects`"; the
  `projects` half is superseded by the MMR-406 amendment below.)

**Creation grammar.** `create <project|initiative|phase|task>` is the single
creation verb for tree nodes — four types sharing one shape take one verb
with a type positional, not four top-level verbs. A record type gets its own
creation verb only when its creation ergonomics are the feature: `seed`
(zero-friction capture) and `attach` (the node relation is the command's
essence). No new top-level creation verbs beyond these. (The MMR-677 amendment
below adds `decide` under this test.)

**`overview` is born into the taxonomy** (MMR-278): a flat, id-free,
scope-honoring read verb, sibling to `next`/`list`/`get`/`status`/`tree`,
composing the session-boot orientation surface.

**Amendment (MMR-322): `artifacts` joins as a flat read verb.** The
cross-project artifact feed — filters, paging, newest-first — becomes
`mimir artifacts`, sibling to the read verbs above. This does **not** reopen the
plural-noun pattern the seed rule disclaims ("no `tasks`, no `projects` — `list`
owns node queries"), because that rule scopes to **nodes**, and the reason it
holds is that `list` already reaches them. Neither clause applies here: an
artifact is not a tree node (ADR 0004 — project-anchored, its own `KEY-aN`
grammar, deliberately outside the hierarchy), and `list` cannot select it under
any flag. The query existed and was reachable only over HTTP; the choice was a
verb or a permanent CLI/MCP gap, not a verb or `list`. `seeds` is the standing
precedent — the same shape for the same reason, a non-node record type with its
own id grammar and its own query surface.

The plural spelling is not a new idiom either: `seed`/`seeds` is grandfathered as
a singular–plural **pair**, and the objection there was to the pair, not the
plural. `artifacts` has no singular twin — creation is `attach`, whose relation
is the command's essence (see the creation grammar above) — so it is a plain
plural noun naming the set it returns.

**Amendment (MMR-406): `projects` joins as a flat read verb.** The project
listing becomes `mimir projects`, sibling to the read verbs above, and
supersedes the "no `projects`" half of the seed rule. The node rule it carved
out of still holds — `list` owns node queries — but a project is not a row
among nodes:

- A project is the root of the hierarchy and the scope dimension itself. Every
  other read is scoped _by_ a project; listing projects is choosing among
  scopes.
- Listing projects therefore ignores the `.mimir.toml` binding scope. `list`
  cannot express that without a hidden special case inside a filter, where one
  `--status` value would silently change both the record type returned and
  whether the binding applies.
- The listing already has its own HTTP resource (`GET /api/projects`, ADR
  0012). The CLI and MCP surfaces gain the same read rather than a special
  case of a node query.
- Agents reached for `mimir projects` and `mimir project --help` in skill
  evals (MMR-404/MMR-406). The verb now exists under the name they guessed,
  and the unknown-command suggestion carries `project` to it.

The verb takes `--status active|archived|all` (default `active`) and the
standard set formats. It moves ADR 0015's archived opt-in: the former
`list --status archived` door is now `projects --status archived`, a pre-1.0
hard break under the rename policy below. `list --status archived` is an
invalid status whose error points at the new verb. MCP gains a matching
`projects` tool, and the `list` tool loses its archived branch.

**Exception (ADR 0028): Scratchpads use a work-plane noun group.** Scratchpads
use UUID handles outside the sequenced work-id grammar and expose a complete
temporary-state lifecycle, so `mimir scratch <operation>` keeps their generic
operations from overloading the established work verbs. This exception does not
generalize to tasks, Seeds, Artifacts, or future work types. (Checklist items
are a second, narrowly bounded exception: see the MMR-678 amendment.)

**Rename policy (pre-1.0): hard breaks, no aliases.** A rename removes the
old verb outright — no alias or shim table, which would let two names mean
one thing and reintroduce exactly the drift this taxonomy exists to prevent.
The existing unknown-command suggestion surface may carry a tombstone for a
renamed verb ("renamed to X"; still exits 2). A rename is not complete until
the CLI help registry, the reference docs, and the distributed skill
references are updated in the same change. The post-1.0 policy is
deliberately deferred: no external consumers exist to design for.

## Audit outcome

Applying these rules to the full inventory produced **zero renames and zero
regroups** — the surface as grown already conforms; the audit's yield is the
explicit ruleset. The only conformance gaps are in the help surface, not the
grammar: the top-level help grouping does not reflect the two planes, and
`skill`, `service`, and `self-update` lack `COMMAND_HELP` descriptors (they
fall back to top-level help on `-h`/`--help`). Tracked as MMR-286 (help
regrouping + descriptors) and MMR-287 (skill-reference alignment).

## Considered and rejected

- **Noun-scoping the work-plane families** (`task done`, `seed resolve`).
  Taxes the hot path for symmetry's sake, and breaks the one grammar the task
  and seed lifecycles already share; the typed id disambiguates without a
  namespace.
- **`vault doctor`.** Grouping-pure but buries the recovery command below the
  ecosystem-conventional top-level name; rejected per the `doctor` exception
  above.
- **Overloading `status` (bare = board overview) or bare `mimir` for
  orientation.** The former forks one verb's contract on arity (`status` is
  id-required and JSON by default on every destination); the latter makes a bare or typo'd
  invocation open the store — bare invocation stays help.
- **An alias/deprecation shim table.** Compatibility machinery for an
  audience (external consumers, muscle-memory fleets) that does not exist
  pre-1.0; the tombstone suggestion covers the miss honestly.
- **Folding `seed` and `attach` into `create`.** `create seed` taxes capture,
  `create artifact --on KEY-42` buries the relation that is the command's
  point.

## Consequences

- Placement of any future command is derivable, not debatable: apply the
  plane litmus, then the loner rule. Review should treat a command that
  violates them as a defect.
- The `COMMAND_HELP` registry becomes taxonomy-complete — every dispatched
  verb carries a descriptor, and top-level help groups by plane (MMR-286).
- The distributed skill teaches the same grammar the binary implements
  (MMR-287); rename PRs must keep it that way (same-change rule).
- Per-command help (the MMR-118 thread) bakes in this hierarchy — which is
  now the intent, not a risk.
- `mimir overview` lands under its audited name and placement (MMR-278).
- `mimir artifacts` lands as a flat read verb under the amendment above
  (MMR-322). The plural-noun disclaimer stands unchanged for node queries.
- `mimir projects` lands as a flat read verb under the MMR-406 amendment. It is
  the only project listing on the CLI and MCP; `list` selects nodes only, and
  ADR 0015's archived opt-in moves from `list --status archived` to
  `projects --status archived`.
- `mimir search <query>` lands as a flat read verb (MMR-447). Search spans every
  record type and finds one by ID, title, or description, so no node, seed, or
  artifact verb can host it; like `artifacts` it honors the binding and takes
  `-s all`.
- Scratchpads use the narrow `mimir scratch <operation>` exception recorded in
  ADR 0028; the ordinary work lifecycle remains flat.

## Refinement (2026-09-16, MMR-379): `store` is the backend-neutral machinery noun

The imminence clause above named `vault` as "the designated home for future
store operations". That was written when the vault was the only store. With
[ADR 0030](0030-postgres-store-backend-shared-store-bridge.md) an install may
run on Postgres and have no vault at all, so an operation on the store as such
cannot live under `vault` without reading wrongly on half the installs.

A new machinery noun group, `store`, holds the operations that address the
configured backend whichever it is. Its first verb is `store upgrade`, the
explicit schema upgrade the Postgres backend requires (ADR 0030 Decision 5);
`store export` and `store import` (MMR-380) are its clearly imminent siblings,
which is what satisfies the loner rule. `vault` keeps the operations that are
about the markdown vault specifically (`snapshot`); it is the Norn backend's
noun, not the store's. `doctor` stays top-level under its existing exception
and asks the configured backend for its diagnosis.

## Refinement (2026-10-29, MMR-582): `store upgrade` is removed

The CLI opens only a SQLite store, which migrates when it opens, and the host
migrates its own store at startup ([ADR 0030](0030-postgres-store-backend-shared-store-bridge.md)'s
2026-10-29 addendum). `store` keeps `export` and `import`, which satisfy the
loner rule on their own.

## Amendment (2026-11-14, MMR-676): `create` also creates a delivery

`create delivery <title> --phase <phase>` creates the project-anchored record
in [ADR 0042](0042-the-delivery-record.md). The phase is fixed for the attempt's
life. It is not the delivery's parent, so creation takes `--phase` rather than
`--parent`. The delivery stays beside the work tree.

## Amendment (2026-11-14, MMR-676): `deliveries` is a flat read verb

`deliveries` reads one project's delivery records, as `seeds` reads its grooming
queue and `artifacts` reads its frozen records. It honors the clone binding and
takes `--project KEY`. An archived project's deliveries are hidden. `get` and
`update` dispatch `KEY-dN` identities to delivery methods.

## Amendment (2026-11-15, MMR-677): `decide` creates a decision

`decide <question>` creates the project-anchored record in
[ADR 0043](0043-the-decision-record.md). It joins `seed` and `attach` under the
creation grammar's test, because its creation ergonomics are the feature: an
agent records a decision mid-task, many times a delivery, and the verb is the
claim it makes. `create decision` was rejected for that reason. `confirm` and
`overturn` are flat work-state verbs on a `KEY-qN` id. `get` and `update`
dispatch `KEY-qN` identities to decision methods.

## Amendment (2026-11-15, MMR-690): `decisions` is a flat read verb

`decisions` reads one project's decision records
([ADR 0043](0043-the-decision-record.md)), as `deliveries` reads its attempts.
It honors the clone binding and takes `--project KEY` (`-p`). It lists
provisional decisions by default, oldest first. `--status
provisional|confirmed|overturned|all` names the lifecycle, as `seeds --status`
does. `--class` repeats, and the classes it names are alternatives.
`--delivery KEY-dN` keeps the decisions linked to that delivery, including a
terminal delivery. A missing delivery or one in another project refuses. `--linked`
keeps the decisions with work built on them: at least one linked task that is
not `abandoned`. The filters combine, so the cap query is
`decisions --class product --class architecture --linked`, narrowed with
`--delivery` when the cap is per delivery. No verb is dedicated to the cap. An
archived project's `decisions` refuses as not found, as `deliveries` does.

The Engine read is `decisions`, matching `deliveries`; the MCP tool and tRPC
route use the same name. Engine `linked` accepts only `true` or omission.

## Amendment (2026-11-16, MMR-678): `item` is a work-plane noun group

`item add`, `item check`, and `item drop` keep the checklist items of
[ADR 0044](0044-checklist-items.md) on a task. They are a second exception to
the flat work-plane rule, beside Scratchpads. An item is a numbered sub-record
inside a task, and its operations are generic words: flat, `check` and `drop`
would sit beside `done` and `abandon`, where `mimir drop MMR-12 3` reads as
deleting the task. The group scopes those words to a checklist. Each
subcommand is its own MCP tool (`item_add`, `item_check`, `item_drop`).

The placement test for this exception has two parts, and a command takes a noun
group only when both hold:

1. Its operations address a sub-record by its parent's id plus a number, after
   the sub-record was created (`item check MMR-12 2`).
2. Those operations are generic words that would collide with or read as
   existing top-level verbs (`check`, `drop`).

A new record type fails the first part and takes flat verbs. An append-only
list whose only operation is a specific add verb fails both: a delivery's known
limitations and declined findings take the flat verbs `limitation` and
`decline` when their ADR lands.

## Amendment (2026-11-16, MMR-691): `limitation` and `decline` are flat verbs

`limitation KEY-dN <text>` and `decline KEY-dN <finding> <reason>` append to a
delivery's known limitations and declined findings
([ADR 0042](0042-the-delivery-record.md), MMR-691 refinement). They are flat
work-plane verbs under the MMR-678 placement test: an entry is never addressed
after it is written, and both words are specific to the claim.

## Amendment (2026-11-16, MMR-692): `get KEY-dN --since`

`get` takes `--since <instant>` on a delivery id, and only there, for the since
read of [ADR 0042](0042-the-delivery-record.md) (MMR-692 refinement). The
retired `--since` stays retired everywhere else, and its refusal there still
names `--at-or-after`, because a since read is a change feed over one delivery,
not a window over a list. On a `get` of any other id, `--since` is a usage
error that says so and names the list reads that take `--at-or-after`.

## Amendment (2026-12-04, MMR-864): `get` dispatches a brief id

`get KEY-bN` reads one daily brief ([ADR 0048](0048-the-daily-brief.md)), as
`get` dispatches `KEY-dN` and `KEY-qN`. No other verb acts on a brief: each
refuses a `KEY-bN` id as a behavioral error, not a parse error. A brief has no
read verb of its own and no list verb yet. `get` does not set a brief's read
mark, which records that the console showed the operator its pieces.
