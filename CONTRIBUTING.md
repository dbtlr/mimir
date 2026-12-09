---
description: Repository structure, runtime setup, checks, and contribution workflow.
---

# Contributing to mimir

Thanks for considering a contribution. `mimir` is the source of truth for work
state — tasks, the work hierarchy, and the artifacts attached to them.
Contributions of all sizes are welcome — bug reports, doc fixes, test additions,
and feature work.

## Getting started

Install [Bun](https://bun.sh) `1.4.4` (pinned in `.tool-versions`; `mise install`
picks it up), then:

```bash
bun install
bun run verify         # format, lint, types, binary tests, and UI tests
bun run test:postgres  # disposable real-Postgres integration lane
bun run test:sandbox   # build, then the installer and MCP-binding lifecycle tests
```

`verify` is `bun run check` (oxfmt + oxlint + type-aware typecheck, zero-warning)
plus binary and UI tests. SQLite-backed suites use in-memory databases (a temporary file
where the file itself is under test) and need nothing installed. Postgres unit tests use PGlite.
The Postgres and sandbox lanes need Docker; CI runs both alongside `verify`.
See the [sandbox guide](docs/guides/development-sandboxes.md)
for the test lanes, the development host against disposable Postgres, the
installer lifecycle, and skill evaluation.

To fix formatting and autofixable lint findings, run `bunx vp check --fix`.
It leaves findings it cannot fix, and the end of its output can hide them, so
run `bun run check` after it, before every push.
Do not run `bun fmt`: it is not this repository's formatter, and it reformats
the whole repository.
To format only the files you changed, run `bunx vp fmt <paths>`. It formats
code with this repository's settings and leaves Markdown alone, so edit
Markdown by hand. Do not run `bunx prettier`: it fetches a stock Prettier
without this repository's settings, and it rewrites quotes and line wrapping.

The CLI, host admin CLI, and sandbox use Loom 0.20. Keep every `@loomcli`
dependency, the `@loomcli/loom` toolchain in `packages/cli` included, pinned to the
same exact version. `vp check` loads Loom's lint
rules, and `bun test` checks that each application assembles with
`assertAssembles`. A `views()` default must name a view supplied in that
same call; re-supply the default view to preserve the existing format order.

Pull requests run the complete ordinary suite once in Linux CI. The Release
matrix runs `bun run test:native` on macOS ARM64, Linux x64, and Linux ARM64.
This subset covers native SQLite files and process races, installation receipts,
filesystem permissions, Git subprocesses, process cleanup, and time-zone formatting.
Tag and manually dispatched release runs keep the complete suite on each platform.
Platform-specific failures outside the native subset can therefore surface at release time.

After compilation, every Release matrix job tests its candidate binary before upload.
The CLI creates isolated SQLite boards, reports its build version and installation
protocol, and serves MCP calls over real subprocess stdio. The same fixture runs
in `test:sandbox` with `dist/mimir`. To test another compiled candidate:

```bash
MIMIR_TEST_BINARY=dist/mimir-linux-x64 MIMIR_SANDBOX_LIFECYCLE_TEST=1 \
  bun test packages/sandbox/src/mcp-binding.integration.test.ts
```

`MIMIR_TEST_BINARY` selects the file to copy into a disposable directory. A missing
candidate fails the enabled fixture. The fixture expects a `MIMIR_TEST_BINARY`
candidate to report the version in `packages/cli/package.json`, which the release
workflow stamps before it builds, and the default `dist/mimir` to report the CLI's
development version.

For host and PWA changes, run the local integration gates:

```bash
bun run test:host      # dev browser and disposable SQLite container checks
bun run test:pwa       # Chromium lane for every packages/host/e2e suite
```

`test:host` also runs in CI. It checks the isolated development server and
needs Docker for the SQLite and Postgres image checks. It uses a temporary volume, an owned Postgres container, and random loopback
ports, then removes its containers, network, volume, and image. `test:pwa` runs every
`packages/host/e2e` suite: the PWA update lifecycle across two host builds, plus
the layout, focus, touch-target, drawer, feed, and list suites. It is a manual
browser lane outside `verify`, and CI does not run it, so run every e2e file a
change could move before the PR. Browser checks need Chromium:
`bun run --cwd packages/host playwright install chromium`.

A new store migration also changes the host image checks, and `bun run verify`
does not run them. `packages/host/scripts/container.integration.test.ts`
asserts the latest migration's name, read from the migrations registry, in the
SQLite and Postgres container logs. It also rolls a Postgres store back to
schema 4 by dropping every table, column, and constraint a later migration
creates, so the host can apply them again. A constraint that a migration
replaces stays, because the migration drops it first. Update the rollback with
each migration, and run `bun run test:host` before pushing.

The real-Postgres lane also pins every migration:
`packages/core/src/store-postgres/postgres.integration.test.ts` expects the
full list of applied migration names in order, so add each new migration to
that list. The list stays when a migration closes: it is how the lane proves
that every migration applied in order on real Postgres, so rule 6 of "Which
tests to write" does not retire it. `bun run verify` does not run this lane either; run
`bun run test:postgres` (needs Docker) before pushing, or CI's gate fails.
A Postgres migration adds or replaces a CHECK constraint in one step, without
the `NOT VALID` / `VALIDATE CONSTRAINT` split: the host migrates before it
serves, so no request waits on the validating scan.

A Postgres step-migration test in
`packages/core/src/store-postgres/migrator.test.ts` is deleted once the release
that carries its step has been applied to every Postgres store. Postgres runs
only behind a host, so after that the step runs again only on an empty store,
unless a store is restored from a backup older than the step. The from-empty
upgrade test and the newest step's test always stay. SQLite step tests in
`packages/core/src/store-sqlite/sqlite.test.ts` stay: SQLite is the default
backend of every CLI install, and its table rebuilds can lose rows or ids.
Retiring a Postgres step test gives up two proofs: that the step keeps and
backfills the rows of an existing Postgres store, and that a constraint the
step adds refuses a bad value on Postgres. The from-empty test proves that
every step applies in order, not what each constraint refuses. The container
rollback above still upgrades an empty Postgres store from schema 4, step by
step. No test upgrades a Postgres store that holds rows from before the newest
step.

## Tests that run slow or time out

Tests in the default lanes, `bun run test` and `bun run test:ui`, run under
Bun's and Vitest's default timeouts. When a test runs slow or times out, find
and fix what makes it slow. Do not raise a per-test timeout, a file's
`setDefaultTimeout`, Testing Library's `asyncUtilTimeout`, a per-call timeout,
or the Vitest test timeout, even as a backstop. A longer timeout hides the cost
until the next load spike, or a slower platform, fails the test again: the
v0.28.0 macOS release failed on a git-driven test that took half a second on
Linux and over 5 s on macOS.

The usual causes, and their fixes:

- **Real processes for logic that needs none.** A test that starts git, a CLI,
  or a server to check a path rule or a parser costs a process start per case,
  and process starts cost several times more on macOS. Unit-test the function
  directly, and keep one end-to-end case for the path that does need the
  process.
- **Setup rebuilt identically for every case.** Build a read-only fixture once
  in `beforeAll`, or copy a seeded template per case instead of reseeding it.
  A conformance suite shares one seeded store per backend among the cases
  that only read it through `sharedSeededStore`
  (`packages/core/src/testing/conformance.ts`), which fails the file if a case
  writes that store; a case that writes opens its own.
  Keep what each test proves; change only how it is set up. This list governs
  how to speed a test up; "Which tests to write" below governs whether the test
  should exist.
- **Real waits.** Inject the delay or the clock instead of sleeping it out.
- **Queries over a large DOM.** Time the queries and the render separately. A
  role query with a name walks the accessibility tree, so over a large DOM use a
  text query or mount a narrower fixture (MMR-500 traced one timeout to a
  named-role query over more than 100 links).

Confirm a fix with a stress run under the default timeouts.

A test that pins an order must not depend on a tie. Under a frozen clock, rows
written in one test share a timestamp, and a tie that a random UUID breaks
changes order between runs. Give each row a distinct time or sort by a stable
key, and run a new pin or parity test with `bun test <file> --rerun-each 10`
before pushing.

The default Bun lane runs files across three worker processes. Each file gets
a fresh global and module registry. The worker limit caps contention on the
three-core macOS release runner and leaves capacity on the four-vCPU Linux gate.
Tests must use unique temporary directories and ephemeral ports (`port: 0`); a
child process must receive its fixture's paths instead of opening the checkout's
shared `.dev` store.

A Bun-lane test can import host client code from `packages/host/src/lib` and
`packages/host/src/api`. Such a module can reach `src/lib/build-version.ts`,
which reads the Vite-defined `MIMIR_BUILD_VERSION` when it loads, and Bun
defines no such constant. Set `globalThis.MIMIR_BUILD_VERSION` first, then load
the module with a dynamic `import()`, because a static import runs before the
test file's own code. `tasksListCode` in
`packages/host/src/server/console-views.test.ts` is the example. Test the real
module this way instead of copying its logic into the test.

The host Vitest lane, `bun run test:ui`, runs in Vitest's `vmThreads` pool
(`packages/host/vite.config.ts`). A worker loads jsdom and external modules
once, and each file still gets a fresh jsdom window in its own VM context. The
setup file `src/test/vm-globals.ts` fills the web-stream globals the VM context
lacks, and `src/test/setup.ts` holds the shared mocks and matchers. The suite's
time zone is pinned in `src/test/global-setup.ts`, in the main process before
any worker starts, so a test cannot change it by assigning `process.env.TZ`.
`process.env` and the Node stream classes belong to the worker, not the file:
setup restores `process.env` after each file, and a test that patches a stream
class restores it. Objects Node creates, such as a real `fetch` failure or a
`structuredClone` copy, come from Node's realm, so `instanceof Error` is false
for them inside a test. A test that renders the whole console uses
`renderShell` (`src/test/router.tsx`), which loads the router before the first
render. A module-level value that outlives a test, such as a pending focus
request, gets a reset that `src/test/setup.ts` calls in `afterEach`
(`forgetOpenerFocusRequest` is the example). A change to shared module state
runs the full host suite, not only the touched files.

[`test-timings.json`](test-timings.json) records per-file durations in milliseconds.
Bun uses it only to start slower files first, not to select tests or enforce the
budget. Missing files or entries and entries for removed tests do not fail a run.
After a substantial change to test costs, refresh and commit it:

```sh
bun run test --update-timings
```

The refresh merges new times into the file and keeps entries for removed files.
Delete `test-timings.json` before refreshing to prune those entries.

CI's gate checks the timings of both default lanes, `bun run test` and
`bun run test:ui`, with `bun run test:budget`
(`packages/cli/scripts/test-budget.ts`). A test over 3 s fails the gate, and a
test over 1 s or a file over 15 s is reported in the log. Bun counts
`beforeEach` and `afterEach` in a test's time but `beforeAll` and `afterAll`
only in its file's, so a slow shared setup shows as a slow file. A test file
that opens a PGlite store runs `beforeAll(bootPglite)` first
(`bootEmptyPglite` when it opens only unmigrated databases), so each file's
snapshot build, about 1.8 s on the gate, counts in that file's time and in no
test's. A file that forgets the hook fails both alone and in the default lane,
because each file gets a fresh module registry. Vitest times a file by its tests
and hooks, without its imports, setup files, or jsdom window, so a host file's
time reads lower than its share of the run. A test over the limit may be exempted
only against the task that will make it fast; remove the exemption in that
task. An exemption goes in its lane's list, `bun` or `ui`, and names its file as
the report does: from the repository root for the bun lane, and from
`packages/host` for the Vitest lane. Each check reads only its own lane's list.
An exemption that names a test the run did not include, as after a rename,
fails the gate. To check a local run, write a report and pass it with its lane:

```sh
bun run test --reporter=junit --reporter-outfile=.scratch/bun-junit.xml
bun run test:budget bun .scratch/bun-junit.xml
bun run test:ui --reporter=default --reporter=junit --outputFile.junit="$PWD/.scratch/ui-junit.xml"
bun run test:budget ui .scratch/ui-junit.xml
```

The integration lanes outside `bun run verify` (`test:host`, `test:sandbox`,
and `test:postgres`) build images, install releases, or start real hosts. Tests
that only those lanes run may set explicit timeouts, each with a comment naming
what the time is spent on. The exception follows the lane, not the file name:
a test that only a lane switches on, such as the sandbox lifecycle tests behind
`MIMIR_SANDBOX_LIFECYCLE_TEST`, belongs to that lane, while an
`*.integration.test.ts` file that runs under `bun run test` is a default-lane
test.

To time a test-lane change on the macOS release runner, dispatch the release
workflow at the branch: `gh workflow run release.yml --ref <branch>`. A
dispatch at a branch runs the full `bun run test` on every target and
publishes nothing, because the publish job and the image push require a `v*`
tag. Never dispatch it at a tag to time tests.

## Which tests to write

A test earns its place when it proves behavior that a user or another program
could observe, at the layer that owns the behavior. Tables that sweep one rule
per caller, per layer, or per backend grow back unless each rule is proved once.
Apply these rules when you add a test and when you review one.

1. **Sweep a shared function once, at the function.** Each caller keeps one case
   that proves the wiring. This covers renderers, parsers, validators, and path
   tables. The lifecycle verbs share one renderer (`echoViews`) and one subject
   check (`refuseWrongSubject`), so sweep the output-format matrix and the
   wrong-subject inputs at those functions. Each verb needs one case that shows
   it calls them. In the console, `projectSwitchTarget` is a pure function: test
   its path table there, not through full route renders.
2. **A transport proves its own mapping.** Write one case per error code and one
   round trip per method. Core owns the domain refusals, and one middleware maps
   them for the wire, so the wire does not re-run each refusal rule with a local
   fixture and a remote one. A CLI write pins the record it changed, not core's
   rollups: the parent and sibling state that `derive.test.ts` and
   `leaf-distribution.test.ts` already prove.
3. **Run a case on both backends only when its rule depends on SQL.** That means
   a constraint, a codec, collation, isolation, or SQLSTATE mapping. A rule that
   JavaScript decides runs on SQLite. A validator that runs before the store, such
   as the check that rejects a malformed transfer document before
   `importSqlStore` writes a record, is a pure table: test it without a store.
4. **Unit-test a step that neutralizes many inputs.** Keep two end-to-end
   representatives. `emptyWorkTree` in `packages/host/src/server/clones.ts` clears
   the work tree before git runs, so test it directly instead of driving real git
   through every kind of hostile work tree. Test a race and a fault separately:
   do not cross cancel timing with every close and fault path in the agent runner.
5. **Two or three points prove a boundary.** An input the product cannot receive
   is not a test case, such as a host clock in the year 275760 or a timestamp
   spelling that only an injected test clock produces. An input a caller can
   send and the product must refuse is different: its refusal keeps a test, at
   the boundary. Two exceptions stay: a cheap case on a security boundary, and
   a cheap case that covers a distinct state.
6. **Delete a migration guard when the migration closes.** Do not test a test
   helper, a constant, a class name, or a removed feature. A ledger kept to
   prove parity with a retired implementation, a list of migration names kept
   in sync by hand, and an assertion that a feature is absent all belong to
   this group. Pins that an ADR commits to stay, such as the CLI's reviewed
   output snapshots and the help pages (ADR 0037).
7. **A fake keeps production's behavior.** When the real side deletes,
   replaces, or refuses, the fake does too; otherwise the cases it hides go
   untested.

Before deleting a test because another test covers it, check by mutation:
break the rule the test proves and confirm that a test that stays fails. Check
the premise of every accepted drop the same way. In the 2026-11 test-value
audit, claims that another test covered a case were wrong in most tasks.

## Project shape

One core, thin transports, in a Bun workspace. `packages/contract`
(`@mimir/contract`) is the transport-free leaf — DTOs, enums, zod Engine schemas,
and the shared `MimirError` class. `packages/core` (`@mimir/core`) is the domain logic
(derivation, rank, mutation verbs, intent layer) over the `Store` seam, plus
the store backends, the doctor, the installation record, and the runtime
config; `src/store-sql` is the one SQL store, written once, with
`src/store-sqlite` (the default local file) and `src/store-postgres` (the
shared database) supplying each dialect's connection, DDL, and column
encodings. Its public surface is the entry `src/index.ts`; test fixtures sit
behind `@mimir/core/testing`.

`packages/cli` (`@mimir/cli`) is the `mimir` binary: the CLI and the MCP
server, both on Loom (ADR 0037). Its commands are Loom declarations that call
only the Engine; `src/app.ts` is the composition root and the only module that
imports `@mimir/core`, which the lint rule enforces, and `src/main.ts` is the
entry. The layering `contract ← core ← cli` is enforced by an oxlint rule:
`@mimir/core` may not import `@mimir/cli`, and the CLI reaches core only through
its two entries. The parity cases pin each command's output as snapshots in
`src/parity-pins`; re-record them with `bun run pins:update`. Help pages are
pinned in `src/help-pages`. `scripts/` holds the release and developer tooling
(changelog compiler, release publisher, docs fixture). `bun run
build` compiles the binary into `dist/mimir` with `loom build`; the skill's
`mimir …` invocations are checked against the command graph by the drift guard
in `src/testing/skill-invocations.test.ts`. The root `install.sh`, which the install URL serves, is
the installer `loom init --only install` renders from `packages/cli`:
`loom.config.json` places it at the root and holds its post-install step, and
`src/installer.test.ts` fails when the script drifts. The skill installs from
the repository's `skills/` folder, which `loom build` carries into the binary.

`packages/host` (`@mimir/host`) contains the operator console and the TanStack
Start host. Start runs in SPA mode on Nitro's Bun preset. The client routes
remain code-based in `src/router.tsx`, behind `src/start-router.tsx`.
`src/start-routes` supplies Start's generated route tree, including the `/health`
and `/trpc/$` server routes. The host imports `@mimir/wire/server`,
never `@mimir/cli`. One host runtime shares a store and `LocalEngine` across the
server bundles; `hostRuntime()` exposes the operator's view of the Engine for
console server functions. Each host consumer that writes takes a named view
from `createEngineViews` (`src/server/engine-view.ts`), never the raw Engine,
because the view marks each mutation with its actor for the notifier
(ADR 0045).

`bun run build:ui` builds the host and prerenders a data-free `_shell.html`.
Prerendering ignores deployment configuration and uses a loopback-only request
guard. Serving launchers still validate the complete runtime configuration.
The final client assets and PWA output live in `packages/host/.output/public`.
The service worker precaches that shell and excludes `/auth`, `/trpc`,
`/_serverFn`, and `/health` from navigation fallback. The compiled `mimir`
binary does not embed them: the console ships only in the host image.

To serve a built host outside Docker, run `bun run --cwd packages/host start`
(`scripts/start.ts`). It validates the configuration and binds `MIMIR_PORT` on
every interface (`0.0.0.0`), as the container does. Importing
`.output/server/index.mjs` directly skips that validation and binds Nitro's
default port 3000 instead.

The console's query persister may restore an older read after mount, so
`isFetchedAfterMount` does not show that a read is fresh. Judge freshness by
comparing `dataUpdatedAt` with a mount time, as `attention-alert.tsx` and
`routes/node.tsx` do.

The root `Dockerfile` builds a separate host runtime from `oven/bun:1.4.4`.
It runs as the `bun` user and reads validated environment configuration at boot,
without reading the CLI's `config.toml`. SQLite defaults to `/data` in the image;
`MIMIR_DATABASE_URL` or `MIMIR_DATABASE_URL_FILE` selects Postgres. Setting both
refuses startup. `MIMIR_PORT` defaults to `64647`.

The image build defines Postgres authority; runtime environment variables cannot
grant it to development hosts. The host migrates before serving, logs applied
migrations, and refuses a newer schema with an instruction to update the image.
Development defaults to `.dev/host` beneath `packages/host` and port `64747`,
separate from the live console origin. Use the
[sandbox host launcher](docs/guides/development-sandboxes.md) for owned Postgres.
The shared network guards cover every host route, including static assets.
`MIMIR_HOSTS` enables optional Host filtering; `MIMIR_URL` adds its hostname only
when filtering is enabled. Cross-origin writes are always refused. `/health`
reports the build, minimum client, and supported schema without querying the
store. Docker probes its JSON response with Bun. The console's `doctor` server function keeps the
store's diagnostic facet without CLI configuration findings.
`/trpc` serves the Engine through the same host guards. Every tRPC call requires
`x-mimir-version` inside the host's version window:
no older than `MIN_CLIENT` and no newer than the host by minor version.
`RemoteEngine` takes the client build version and an optional headers hook.
Version refusals carry a `MimirError` and the CLI or host update remedy.
After the version check, every tRPC procedure requires `Authorization: Bearer`
with an active device token. Missing or invalid tokens receive a uniform
`UNAUTHORIZED` transport error. Outside the version and bearer checks,
`POST /auth/pairing/requests` files a pairing request and `POST /auth/pairing/poll`
collects `{device, token}` once the operator approves its code on the host. The
host-wide creation limit refuses new requests after ten in a rolling ten minutes.
Unexpected tRPC and server-function faults log structured diagnostics on stderr. tRPC replies
omit stacks and replace internal library messages with a generic failure and doctor hint;
domain errors retain their codes, messages, and hints.

The console remains unauthenticated: every reachable client can read and mutate
the store through server functions. Publish local test ports on loopback
(`-p 127.0.0.1:64647:64647`). Hosted port publishing must restrict access to
the single-user tailnet, as ADR 0035 requires.

The Engine carries every CLI and MCP read (`next`, `list`, `projects`,
`getNode`, `getArtifact`, `getSeed`, `status`, `tree`, `overview`,
`artifacts`, `search`, `seeds`, `scratchList`, `scratchGet`) and every node
write (`create`, `update`, `updateProject`, `updateArtifact`, `annotate`,
`attach`, `depend`, `undepend`, `move`, `reorder`, `groom`, `tag`, `untag`, and
the fourteen uniform verbs, which are derived from the operation facts), plus every seed write
(`seedCreate`, `seedPromote`, `seedResolve`, `seedReject`, `seedPark`,
`seedUnpark`, `seedUpdate`, `triage`) and Scratchpad write (`scratchCreate`,
`scratchUpdate`, `scratchCheckpoint`, `scratchAgendaAdd`,
`scratchAgendaComplete`, `scratchAgendaSupersede`, `scratchFreeze`,
`scratchDiscard`). Board reads name their project; only `projects` spans projects.
`LocalEngine` owns a `Store` and delegates to the existing domain functions;
`@mimir/wire/server` adapts an Engine to tRPC, and `@mimir/wire/client` provides
the store-free `RemoteEngine`. The two wire entries share only types across
the client/server boundary. Engine inputs and outputs come from contract
schemas, and the procedure table is checked against the Engine's methods.
Each decoded output schema is checked against the core projection it
replaces, and the wire tests compare every read locally and remotely.
Superjson preserves `Date` values and explicit `undefined` across the wire.
Engine timestamps, including nested facet timestamps, are `Date` values;
the existing intent DTOs and CLI and MCP renderings keep strings.
Existing transports keep their direct-call paths until their migration phase.

## Engine contract changes

`bun run verify` compares the Engine and console schemas with the checked-in
input and output JSON Schema snapshot at `packages/contract/engine-schemas.json`.
After changing a schema, run `bun run contract:snapshot` and include its diff.
Review the diff for compatibility and raise `MIN_CLIENT` in `@mimir/contract`
when the change breaks older clients. Contract changes belong in minor releases;
patch releases leave the schemas unchanged (ADR 0038).
The generator labels Superjson Dates explicitly and admits only supported
schema types, checks, and options. New behavior needs an explicit snapshot
representation before the Engine can use it. Checks are admitted only on the
schema types whose JSON conversion represents them. Conversion ignores Zod
metadata so annotations cannot override validation constraints. Unsupported
constraints or transforms stop generation instead of disappearing from
compatibility review.

## Pull requests

`main` is protected: changes land via PR with a green CI check.

- Keep PRs small and focused — one logical change per PR.
- Run `bun run verify` locally before pushing. CI runs the same gate.
- If the change affects CLI/MCP behavior, output format, the schema, or
  configuration, add a changelog fragment to `packages/cli/.changes/`, in
  Loom's grammar ([the fragment guide](packages/cli/.changes/README.md),
  [ADR 0039](docs/decisions/0039-changelog-and-versioning-on-loom.md)). The
  file name sets the kind: `breaking.<slug>.md` for a change a user must adapt
  to (it ends with a `### Migration` section), `feature.<slug>.md` for a
  feature, and `<slug>.md` for a fix; the task id is the conventional slug.
  The kinds decide the next version: below 1.0 a breaking or feature fragment
  bumps the minor and a fix the patch
  ([ADR 0047](docs/decisions/0047-below-1-0-a-feature-advances-the-minor.md)).
  A cycle that changes the Engine
  contract, additively included, carries a breaking fragment; the guard
  refuses an Engine schema snapshot or `MIN_CLIENT` change without one. `packages/cli/CHANGELOG.md` itself is written only at the
  release cut, so parallel PRs never conflict on it. Run
  `bun run --cwd packages/cli loom changelog check` to validate fragments. The
  `changelog-guard` check enforces this: a PR touching build-affecting paths
  (`packages/**`, `skills/**`, `package.json`, `bun.lock`, `Dockerfile`,
  `.dockerignore`, `install.sh`, the release workflows and their shared
  host-image action) fails CI unless it
  touches a fragment.
  For a genuinely behavior-preserving change (internal refactor, test- or
  build-meta only), apply the `skip-changelog` label with a one-line reason
  instead.

## Landing PRs

`main`'s branch protection requires status checks to be **strict** — a PR
must be up to date with `main` before its checks count toward merge. With
more than one PR open at once, this forces a serial rebase train: only one PR
can be up to date and mergeable at a time, and merging it makes every other
open PR behind again, needing its own rebase and a fresh CI cycle. Budget for
one full CI cycle per PR in the train, not one for the whole batch. Land PRs
in dependency order, and have whichever PR first touches shared plumbing
(config, shared types, a common seam) own that change — don't let two PRs in
the same train edit the same shared surface independently.

A few sharp edges in the tooling around this:

- **A `gh pr merge` on a behind branch can defer silently.** If the target
  branch isn't up to date with `main`, `gh pr merge` may queue or defer the
  merge rather than merging immediately or failing loudly — and still exit
  `0`. Don't treat a zero exit as "merged." Check `mergeStateStatus` (or the
  PR's merged state) after the command returns to confirm the merge actually
  landed, not just that the command didn't error.
- **`gh pr checks` can report the prior commit's results right after a
  push.** There's a gap between a push registering and CI re-running checks
  against the new head SHA; `gh pr checks` polled in that gap can show the
  previous SHA's (possibly green) results, which reads as "already passing"
  when the new commit hasn't been checked yet. Poll check-runs against the
  head SHA explicitly rather than trusting the first `gh pr checks` result
  after a push.
- **Re-settle after every merge.** Before handing a branch off (or moving to
  the next PR in the train), rebase it onto the latest `origin/main` and
  re-verify — don't leave a branch behind for someone else to discover at
  merge time. After each PR in the train lands, re-settle the next one before
  attempting its merge.

## Commit messages

Conventional, plain-English commit messages. The first line is a short
imperative summary (under ~72 chars); body paragraphs explain the _why_, not the
_what_. `git log` is the best style reference.

## Documentation

Read the [documentation writing guide](docs/writing-style.md) before changing
the README or user guides. Public documentation should be concise, concrete,
and verified against the current product surfaces. Do not copy command help
into narrative guides.

## Releases

Releases are tag-driven, and the binary reports the exact tag it was built from.
The release workflow stamps the tag's version into `packages/cli/package.json`
and compiles with `loom build --release`, which bakes that version into the
binary's release facts; `mimir version` and self-update read them. Between cuts
`packages/cli/package.json` holds the last release, and a source or local build
reports the next minor's development version (`0.25.0` reports `0.26.0-next`).

**Continuous prereleases.** Every build-affecting merge to `main` auto-publishes
a `vX.Y.Z-next.N` prerelease, where `X.Y.Z` is the version the pending
fragments decide (`loom changelog write --dry-run`) and `N` counts up per
version. Docs-only merges, and merges while no fragment is pending, produce
nothing. Install one with `./install.sh 0.26.0-next.5` (a version
argument), update to the newest with `mimir self-update --channel next`, or pin
a build with `mimir self-update 0.26.0-next.5`.

**Cutting an official release** is one commit and a tag. The cut commit runs
`loom changelog write` in `packages/cli`, which prepends the
`## vX.Y.Z - YYYY-MM-DD` section to `packages/cli/CHANGELOG.md`, sets
`packages/cli/package.json` to `X.Y.Z`, and deletes the consumed fragments;
`bun install` then refreshes `bun.lock`. After it merges, the `vX.Y.Z` tag
starts the release workflow, which builds the per-platform binaries and
publishes a non-prerelease GitHub Release with notes pulled from the changelog.
There is no next-cycle commit: the next fragment to merge starts the next
prerelease stream. An official cut also prunes old prereleases lag-by-one,
keeping the previous official's cycle trail one release longer.

The full operational runbook — exact commands and the post-publish verify gate —
lives in the `release-cut` skill (`.claude/skills/release-cut/`).

## The live deployment

This section is for maintainers and their agents. Mimir has one live
deployment: the maintainers' installed CLI and the host container that owns its
store. The maintainers' infrastructure repository, Fleet, deploys the host and
its proxy route, and Fleet's own sessions make those changes.

- **Deployment changes go to Fleet.** When a Mimir change needs the host
  deployed differently (its service, proxy route, or container settings), file
  a seed on Fleet's board (`FLT`) that states the facts the deployment must
  meet, even when the Mimir task spells out the steps. Do not edit the
  infrastructure repository or run its commands from a Mimir session. Set the
  Mimir task's upstream to the seed, block the task, and check the live host
  when Fleet resolves the seed.
- **Leave the live install alone.** Do not upgrade the live CLI or move the host
  to a prerelease because a task's done criteria say the live install runs the
  new build. The host updates before its clients (ADR 0038), and Fleet deploys
  it. Split the live upgrade into its own parked task tied to the next stable
  release, close the code task when its code merges, and ask before running
  anything against the live install.
- **Prefer the clean change.** Mimir has no known users outside the live
  deployment. A breaking change still carries its fragment and migration
  section, but it needs no deprecation aliases or compatibility shims for a
  release nobody installed, and its migration section need not describe what
  installs of such a release lose. Keep the live install's own upgrade path
  working, and revisit this when Mimir gains outside users.
- **Check main on staging.** Fleet runs a private staging host for checking
  main against production data without touching production. Each night it
  restores production data and deploys main's head. During the day it deploys
  on request. To ask for a deploy of main to staging, or for a read-only SQL
  query against the staging store, send Fleet a request whose first line
  starts with `Fleet request from dbtlr/mimir`, followed by what you need.
  Staging data is disposable, and every night's restore resets it.

## Code of conduct

Be respectful. Assume good faith. Disagreements about design are normal;
personal attacks are not.

## Security

Security issues should not be filed as public issues. See [`SECURITY.md`](SECURITY.md).
