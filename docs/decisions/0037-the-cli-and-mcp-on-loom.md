---
title: 'ADR 0037: The CLI and MCP on Loom'
description: The mimir CLI is a Loom application whose commands call only the Engine. Help is generated, failures take Loom's failure shape, Loom generates the MCP contract from the commands, and a parity harness holds each port to the old CLI.
status: accepted
date: 2026-10-18
---

# ADR 0037: The CLI and MCP on Loom

The CLI and the MCP server in `packages/bin` hand-roll their parsing, help,
format selection, error envelopes, and tool registration. ADR 0034 put every
operation behind the Engine, so a transport no longer needs to reach the core.
Loom is a CLI framework that generates help, formats, failures, and an MCP
surface from one set of command declarations. This record settles how Mimir's
CLI and MCP move onto it.

## The decision

### The CLI is a Loom application whose commands call only the Engine

The new CLI is the private package `packages/cli` (`@mimir/cli`), on Loom
0.13. It grows command by command beside `packages/bin` and replaces it at
cutover, when `packages/bin` is deleted.

`src/app.ts` is the composition root. It builds the `LocalEngine` over the
configured store, the project binding over the clone's git config (ADR 0036),
and the Loom Application. It is the only module that imports `@mimir/core`. It
hands each command a set of ports: the Engine, the binding, and the pure input
grammar and wire codecs the CLI shares with the other transports, such as the
`FIELD:VALUE` filter parser and the node wire mapper. A command reads work
state through the Engine alone. An oxlint rule refuses an import of
`@mimir/core` outside `src/app.ts`, and an import of `@mimir/bin` anywhere in
the package, tests included. The test-support modules under `src/testing`
build stores, so the same rule refuses an import of them outside the tests.

### Help is generated

Loom's help plugin renders each page from the declarations: the command and
input descriptions, each option's placeholder, and the examples a command
declares. `-h` prints the compact page, and `--help` the extended page with
examples. This keeps ADR 0009's help tiers and replaces the hand-written
`COMMAND_HELP` descriptors. A page is pinned in a test and re-pinned when it
changes on purpose.

### Formats keep their contract

The formatter plugin adds `-f, --format` to each command that declares a
result. Each command declares its views by name: `table`, `records`, `ids`,
`json`, and `jsonl`. The `json` and `jsonl` views declare their media types,
so Loom writes a failure as JSON under them. A command can declare a different
default view on a terminal and in a pipe; an explicit `-f` overrides it. `get`
and `next` keep one default on both destinations, `records` and `table`.

The `ids`, `json`, and `jsonl` bytes are unchanged, with three exceptions.
DEL and the C1 controls (U+007F to U+009F) print as `\uXXXX` escapes, as
Loom's own JSON views write them, so that no terminal control reaches a
terminal. The escaped text parses to the same value. Two commands gain a
declared `jsonl` view: `status` printed styled text under it, and `overview`
refused it as a composite; both now print one compact JSON document, the compact form of their `json`
document. The harness records these as `new-view` differences. A board read that names one
project (ADR 0034) may refuse, or return less, where the old CLI read wider;
the harness records those as `board-read` differences, and an exit-0 read
must show only ids the old read showed. `table` and `records`
are evolvable layout (ADR 0009).

### Failures take Loom's failure shape

A failure is `{code, exitCode, message, hints}`. A domain refusal (a
`MimirError`) exits 1 with its code in kebab case: `not-found`,
`validation`, `conflict`, or `invariant`; bare `bind` on a clone bound to no
project exits 1 with `unbound`. A usage error Mimir raises, such as
an unknown column or a bad priority, exits 2 with the code `usage` and keeps
its message. A fault Loom's parser finds, such as an unknown option, a missing
value, or a missing argument, exits 2 in Loom's words and with Loom's code. A
flag that belongs to another command, or was retired, keeps the old CLI's
redirect as its hint; the harness records those as `flag-redirect`
differences. A failure's own hint is its first hint, and help's pointer follows
it.

On the terminal a failure prints its sentence and then each hint on its own
line. Under a `json` or `jsonl` view it prints one line on stderr,
`{"error":{"code":…,"exitCode":…,"message":…,"hints":[…]}}`. This replaces
the old envelope `{"error":{"code","message","hint"}}`.

### A board read names one project

A board read takes its project from `-s KEY` or from the clone binding. The
Engine reads one board at a time (ADR 0034), so `-s all` is retired. An
unbound clone with no `-s` is refused with a usage error that names both
ways to supply the project. A project name not shaped like a key is refused as a
missing project, `not-found` with the create hint, as the old CLI refused it.

### A parity harness holds each port to the old CLI

Each ported command passes a parity harness. A case runs through the old
CLI's `runCli` and the new CLI over one store. Most cases run the new CLI by
name through `app.invoke`, piped; argv cases run a literal argv through
Loom's parser, piped or on a color terminal. The two must agree:

- `json`, `jsonl`, and `ids` output and exit codes are byte-identical;
- `table` and `records` output may differ only by the lines an entry in a
  checked-in difference list names, with the reason for each;
- a failure compares by exit code, code, message, and hints, except a fault
  Loom's parser raises, which a difference entry names and which compares by
  exit code alone;
- an argv the old CLI accepted and Loom's parser refuses, such as a repeated
  single-value option, a stray positional, or `-s` before the verb, is a
  difference entry of its own, which requires exit 2 and a code of Loom's;
- an option the old CLI refused as a Mimir validation failure (exit 1) because
  the command does not take it, such as `--remote` on `create initiative`, is
  scoped to the command that declares it in Loom, so it is an unknown option
  at exit 2; a difference entry of its own requires exit 1 from the old CLI
  and exit 2 with a code of Loom's from the new;
- input the old CLI accepted and the Engine refuses, such as blank annotation
  text, is a difference entry of its own, which requires the old exit 0 and a
  Mimir refusal (exit 1) from the new CLI that writes nothing;
- help is pinned, never compared.

Two differences every case carries are normalized rather than listed: through
argv, help's plugin appends a `Run "mimir <cmd> --help"` pointer as the last
hint of every usage failure, and on a terminal Loom closes each style with its
own reset (`\e[22m` after bold, `\e[39m` after a color) where the old CLI
wrote `\e[0m`. A Loom entry whose new failure carries a Mimir code, or whose
failures match, fails its case, and an entry that matches no case fails its
command's parity test, so the list does not go stale.

> 2026-10-27: The cases now run as snapshots of the Loom CLI, and the old CLI is
> no longer the oracle. Before the old CLI left the package, every case's output
> was recorded while the parity suite still passed against it, so each recorded
> snapshot equals what the old CLI printed, modulo the reviewed differences
> above. The snapshots live beside each test file in `parity-pins/` as plain
> text (the exit code, stdout, a failure's code, message, and hints, and for a
> write the records it changed, keyed by record and field path), and
> `bun run pins:update` re-records files after a deliberate change, writing
> nothing unless the whole run passes. The difference list is retired with the
> oracle: the rules above describe how the snapshots were first proven, and a
> change to a snapshot is now a reviewed diff. The `new-view` rule lives on as a
> test that `jsonl` equals the compact form of `json` for status and overview;
> the `board-read` rule compared against the old CLI's wider read, so it has no
> live counterpart and is retired. The MCP structured-content cases are
> pinned the same way, and the old server's tool list and input schemas are
> frozen in `src/parity/retired-mcp-tools.ts` so the capability map is still
> diffed against the retired contract. (Both were retired on 2026-11-10; see
> the MMR-665 note below.)

> 2026-11-10: A shared renderer, parser, or validator is pinned once, and each
> command keeps one case per distinct input. The full format, `--ascii`, and
> terminal matrix runs once for each set of views a write echoes through: once
> per shape of the lifecycle echo, and once per other write file. A command
> builder that reads the terminal and `--ascii` itself, where they change its
> output, keeps one terminal case. Loom's parser faults are pinned once per
> failure code: `scratch.parity.test.ts` holds most codes, `store.parity.test.ts`
> the missing and unknown subcommand, and `lifecycle.parity.test.ts` the missing
> option value. A write command may keep a missing-argument case that proves an
> input it requires. A unit test checks each entry of the flag owner table: its
> redirect, and that each owner declares the flag. One argv case per redirect
> group stays. The wrong-subject sweep runs once per branch of the lifecycle
> subject check, and once for each other id rule, such as the Engine's tag
> targets. A command that shares one of these keeps one case that proves it is
> wired in, and each write verb keeps one refusal that reaches the Engine, which
> pins its exit, core's words, and an unchanged board. Core owns which states a
> verb may leave, so the pins do not sweep them (MMR-663).

> 2026-11-10: The records a write pin holds are the ones the store keeps. Each
> record of the board still reads back through the Engine, so a write that
> changes a record other than its subject shows. The records of an archived
> project read back too: archiving hides them from reads but does not change
> them, so an archive pin holds the project's `archivedAt` and nothing else
> unless the write changed more. A node or project reads without what core
> derives from the records: a status word, a rollup or leaf count, a list row,
> a project's latest activity, a child list, a reverse edge, or a
> prerequisite's title and status. A prerequisite reads by its id alone. A
> task's rank is stored but no record carries it, so the pin keeps each
> project's tasks in board order. Core's own tests prove the derived values,
> and a change to one re-records no write pin. Seeds are the exception: a seed
> reads as its queue row, which carries `readyToResolve`, the description's
> `lede`, its `spawned` work pruned to what still resolves, and an unknown
> `requester` read as null, so a change to how core works those out still
> re-records the seed pins. `doctor` only reads, so its cases run on one shared
> board as read cases (MMR-650).

> 2026-11-10: The MCP structured-content pins and the retired-tool ledger are
> retired. A tool's structured content is its command's `application/json`
> view, so each command's `-f json` CLI pin owns that content. The old server's
> frozen tool list (`src/parity/retired-mcp-tools.ts`) and the capability map
> diffed against it (`src/parity/mcp-capabilities.ts`) are removed with the
> tests that read them. `mcp-parity.test.ts` keeps cases for the argument
> spellings a tool call takes: the kebab-case filters as lists on `list` and
> `next`, each with a bound that admits rows and one that excludes them, and
> a `tz` on `list`; ids as one comma-separated string on `tag`; `top` and
> `before` on `reorder`; `pinned: false` on `update`; words on
> `scratch_agenda` and `scratch_checkpoint`; and an inline body on `attach`.
> Each asserts a successful call and the fields that show its arguments
> arrived, and the board's final state stays pinned. Each view that no
> `-f json` CLI pin owns is still pinned whole by at least one case: `done`,
> `create_phase`, `reorder`, `update` unpinning a project, `scratch_agenda`,
> and `scratch_checkpoint`. One pin holds every tool's input names and types
> from `tools/list`, because no CLI pin sees an input that only MCP names or
> drops, such as a positional's declared name or an option under
> `mcpInput({ exclude: true })`. `engine-surface.test.ts` proves every Engine
> method is reachable as a tool or a command, and `mcp-capabilities.test.ts`
> keeps the machine-local and installer commands off MCP (MMR-665).

### Loom generates the MCP contract

A command opts in to MCP with Loom's `mcpCommand` declaration as it is ported.
At cutover `mimir mcp` is Loom's MCP plugin, and its generated surface is the
MCP contract: the tool and argument names, the descriptions, and the validation
voice come from the command declarations. A tool's structured content is the
output of the command's first `application/json` view. MCP parity means equal
capability and equal structured content, not identical schemas. The old MCP
server runs until cutover.

> 2026-12-16: A tool now answers its command's piped view as text, and a
> successful call carries no structured content. See the MMR-1026 refinement
> below.

This supersedes ADR 0025 Decision 4 for the CLI and MCP: help text and tool
descriptions are each command's own declaration, not per-transport templates
over registry facts. The operation facts remain the source of each uniform
verb's grammar.

## Why

- **One declaration feeds every surface.** Help, the format option, failures,
  and MCP tools derive from one command, so they cannot drift apart.
- **The Engine boundary is enforced, not hoped for.** A command that cannot
  import core cannot reach a store around the Engine, which keeps the remote
  path of phase 4 a change to the composition root alone.
- **Scripts keep their contract.** The structured formats and exit codes are
  what scripts depend on, so the harness holds them byte for byte. Layout and
  help prose are for people and may improve.
- **Loom's failure shape is a machine contract the old envelope was not.** It
  carries the exit code and a list of hints, and Loom writes it the same way
  for every failure, a parser fault included.

## Considered and rejected

- **Wrapping the old `runCli` in a Loom command.** It keeps the hand-rolled
  parser and help, which is what the move retires.
- **Comparing help and parser errors with the old CLI.** Loom owns their
  layout and voice; matching them byte for byte would mean overriding Loom
  everywhere for no reader's benefit.
- **Keeping per-transport description templates.** Each command already
  declares its description for help, and MCP reads the same declaration.
- **Moving the grammar and wire codecs out of core.** They depend on core's
  field spec and date rules. The composition root supplies them instead, so
  commands stay core-free without a second copy.

## Consequences

- `packages/cli` ports the styled renderers from `packages/bin`. Until
  cutover the two copies exist side by side; the old one is deleted with
  `packages/bin`.
- The output-contract reference documents the old CLI until cutover, when its
  error envelope and help sections move to this record's shapes.
- ADR 0009's help tiers hold, rendered by Loom. ADR 0025 Decision 4 no longer
  governs CLI help or MCP tool descriptions.
- The remaining ports (MMR-549 to MMR-554) extend the harness case lists and
  the difference list. The cutover (MMR-555) waits for Loom 0.15.

## 2026-10-20 refinement: the composition root picks the Engine (MMR-578)

> The remote `doctor` refusal below is superseded by the 2026-10-21 refinement.

The composition root builds a `RemoteEngine` instead of the `LocalEngine`
when `config.toml` has a `[host]` section (ADR 0038). It reads the device
credentials, sends the bearer token and the CLI's version on every call, and
opens no store. `src/app.ts` is also the only module that imports
`@mimir/wire`; the same oxlint rule refuses that import elsewhere, so a
command cannot tell a local Engine from a remote one. In remote mode the
machine-local `store` commands refuse, because the host owns the store: export
and import point to `mimir-host`, and `store upgrade` points to updating the
host, which migrates on boot. Remote `doctor` refuses and points to
`mimir-host doctor` until the client-side checks ADR 0038 specifies land
with `mimir pair` (MMR-579).

## 2026-10-21 refinement: remote doctor diagnoses the client (MMR-588)

The Loom CLI's remote `doctor` replaces the interim refusal with ADR 0038's
ordered client checks. It reads configuration and credentials directly, then
checks health and the shared version window before building a `RemoteEngine`
for one token-acceptance `projects` call. These checks are install-wide and
skip clone binding. Findings carry remedies and preserve ADR 0017's exit-0
contract. Passed checks and host guidance appear in human output; JSON and
JSONL retain their findings-only shapes. Record health remains the host's
responsibility, through `mimir-host doctor` and the console.

## Refinement (2026-10-29, MMR-582): `store upgrade` is gone in every mode

The CLI no longer opens Postgres, and a SQLite store migrates whenever the CLI
opens it, so `store upgrade` has nothing left to do and is removed in local and
remote mode alike. The 2026-10-20 text above, where remote `store upgrade`
points to updating the host, no longer applies: in remote mode the machine-local
`store` commands refuse export and import only, pointing to `mimir-host`, and
`store upgrade` is an unknown command. The host migrates its own store when it
starts.

## Refinement (2026-12-16, MMR-1026, MMR-826): a tool answers its command's piped view

From Loom 0.21, an MCP tool call renders the view its command prints when
stdout is not a terminal, its piped view, and carries `structuredContent` only
when that view is JSON. This replaces the rule above that a tool's structured
content is its command's first `application/json` view.

- **A tool answers text.** A command's piped view is its declared default
  unless it names another, so most tools answer the view a terminal shows,
  rendered off a terminal: without color, and without the terminal-only lines
  (the empty-set message and a container's onward hint). That is `records` for
  one record or a write's echo, and `table` for most sets. A table prints every
  column whole, with no cut to a terminal width.
- **A tool's one view carries every value its inputs offer.** A tool has no
  `-f`, so a column a caller can name in `col` must reach it. `list` and `next`
  answer `records`, because their tables cannot show the records-only columns.
  A node's records expand `annotations`, `items`, and `artifacts` from a count
  into one line per entry when `col` names them, so `get` with `col: artifacts`
  gives each linked artifact's id. A since read's records print each event's
  id, so a heartbeat can drop the settle window's repeats.
- **A command whose pipe gets JSON names a text view for its tool.** `overview`,
  `triage`, and `status` print JSON in a pipe for scripts, and their tools
  answer `records`, as `list` and `next` do, through
  `mcpCommand({ view: 'records' })`. No tool answers a JSON view, so a
  successful call carries no `structuredContent`. A failed call still carries
  `structuredContent.failure`, as [the diagnostics contract](../output/diagnostics.md)
  says.
- **Why.** Claude Code shows the model a result's `structuredContent` in place
  of its text, so a JSON view reached an agent as one compact line with every
  null field. Records and tables are the views written for reading. The values
  a next call takes stay printed whole: record ids, event ids, a since read's
  `since` and `as_of`, and a Scratchpad's `updated_at`. Other dates print in the
  caller's zone to the minute (ADR 0009 and ADR 0029 carry dated notes).
- **The destination default is Loom's.** A command that prints its terminal
  view on a terminal and JSON in a pipe declares
  `.views(…, { default, piped: 'json' })`. In the CLI these are `overview`,
  `triage`, `doctor`, `store export`, and `store import`, each with
  `default: 'records'`. In the host's admin CLI they are `doctor`, `brief run`,
  `approve`, `deny`, `unpair`, and the shared `store export` and `store
  import` with `default: 'records'`, and `pending` and `tokens` with
  `default: 'table'`. Mimir's own `defaultFormat` extension is
  removed, and Loom's `--format` help names both defaults (MMR-826). A failure
  keeps the declared default's form, so a piped run of these commands that
  fails without `-f` writes its sentence and hints to stderr, where the
  extension wrote the JSON envelope. A script that reads failures passes
  `-f json` or `-f jsonl`.
- **Tests.** The MMR-665 note's rule that each command's `-f json` CLI pin owns
  a tool's content no longer holds; the parity pins it names were retired with
  the parity suites. `mcp-parity.test.ts` and `mcp-inputs.test.ts` call tools
  and read the text, or read the board through the Engine to see what arrived.
  One test holds every MCP tool to a text view, so a new command whose piped
  view is JSON fails until its tool names a text view.

## Changelog

- 2026-10-21: Added the remote-doctor refinement. MMR-588 implements the client checks separately from MMR-579's pairing command.
- 2026-10-27: Noted that the parity cases run as snapshots of the Loom CLI and the old CLI is no longer the oracle (MMR-600).
- 2026-10-29: `store upgrade` is removed in every mode; in remote mode `store` refuses export and import only (MMR-582).
- 2026-11-10: Noted that a shared renderer, parser, or validator is pinned once, and each command keeps one case per distinct input (MMR-663).
- 2026-11-10: Noted that a write pin holds only the records the store keeps, and that `doctor` runs as read cases (MMR-650).
- 2026-11-10: Noted that the MCP structured-content pins and the retired-tool ledger are retired, and that the CLI's `-f json` pins own a tool's content (MMR-665).
- 2026-12-16: A tool answers its command's piped view as text, and its one view carries every value its inputs offer; the destination default moves onto Loom's piped view, and a piped failure without `-f` prints text; a test holds every tool to a text view (MMR-1026, MMR-826).
