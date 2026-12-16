# Write and maintain tests

[Contributing](../../CONTRIBUTING.md) · [Documentation](../README.md)

[Choose a test](#which-tests-to-write) · [Investigate a timeout](#tests-that-run-slow-or-time-out)
· [Check test timings](#measure-test-times)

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

The default Bun lane runs files across three worker processes (`--parallel=3`),
which caps contention on the three-core macOS release runner. The four-vCPU
Linux CI gate overrides this to `--parallel=4`. Each file gets a fresh global
and module registry.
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

The host Vitest lane, `bun run test:ui`, splits tests into two Vitest projects
(`packages/host/vite.config.ts`), with CI passing `--maxWorkers=4` to use all
four vCPUs on the Linux gate:

- **`unit`** runs pure Node `src/test/*.test.ts` files (those not listed in
  `VITEST_DOM_TS_TESTS`) in Vitest's `threads` pool with `isolate: false` and
  `src/test/node-setup.ts`. Files in this project share a module registry and do
  not load jsdom or `src/test/setup.ts`.
- **`dom`** runs `src/test/**/*.test.tsx` and the DOM-dependent `.test.ts` files
  in `vmThreads`. A worker loads jsdom and external modules once, and each file
  still gets a fresh jsdom window in its own VM context. The setup file
  `src/test/vm-globals.ts` fills the web-stream globals the VM context lacks,
  and `src/test/setup.ts` holds the shared mocks and matchers.

The suite's time zone is pinned in `src/test/global-setup.ts`, in the main
process before any worker starts, so a test cannot change it by assigning
`process.env.TZ`.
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

### Measure test times

[`test-timings.json`](../../test-timings.json) records per-file durations in milliseconds.
Bun uses it only to start slower files first, not to select tests or enforce the
budget. Missing files or entries and entries for removed tests do not fail a run,
but the bun lane's budget check warns about a file that ran over 2 s and is
missing from the file or recorded there at under half its time.
After a substantial change to test costs, refresh and commit it:

```sh
bun run test --update-timings
```

The refresh merges new times into the file and keeps entries for removed files.
Delete `test-timings.json` before refreshing to prune those entries.

CI's gate checks the timings of both default lanes, `bun run test` and
`bun run test:ui`, with `bun run test:budget`
(`packages/cli/scripts/test-budget.ts`). A test over 3 s or a file over 15 s
fails the gate, and a test over 1 s or a file over 10 s is reported in the log. Bun counts
`beforeEach` and `afterEach` in a test's time but `beforeAll` and `afterAll`
only in its file's, so a slow shared setup shows as a slow file. A test file that opens a PGlite store runs `beforeAll(bootPglite)` first
(`bootEmptyPglite` when it opens only unmigrated databases), so any cold-cache
snapshot build counts in that file's time and in no test's. `bootPglite` also
readies the empty snapshot, from the same `initdb`, so a file that opens both
kinds calls it alone. Snapshots are cached
on disk under `$TMPDIR/mimir-pglite-cache`, keyed by PGlite version and
migration source hash. To measure a cold cache, point `TMPDIR` at a fresh
directory outside any Git checkout with mode 0700
([Temporary directories](checks.md#temporary-directories)).
CI warms that cache with `bun run fixtures:pglite` before the parallel lane,
so no file builds a snapshot while the lane loads the runner, and `createPgliteTestStore()` pools migrated instances
per file by resetting session state and truncating data tables (keeping
`schema_version`) between checkouts. A test that alters DDL or `schema_version`
must pass `{ fresh: true }` so it boots an unpooled instance. A file that
forgets the boot hook fails both alone and in the default lane, because each
file gets a fresh module registry. Vitest times a file by its tests
and hooks, without its imports, setup files, or jsdom window, so a host file's
time reads lower than its share of the run. A test or a file over its limit may
be exempted only against the task that will make it fast; remove the exemption
in that task. An exemption goes in its lane's list, `bun` or `ui`, and names its
file as the report does: from the repository root for the bun lane, and from
`packages/host` for the Vitest lane. A test exemption also names the test; a
file exemption leaves the name out and covers the file's time, not its tests.
Each check reads only its own lane's list. An exemption that names a test or a
file the run did not include, as after a rename, fails the gate. To check a local run, write a report and pass it with its lane:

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
   A lint rule holds this line: a test file outside `pgliteAllowlist` in
   `vite.config.ts` fails `bun run check` when it statically imports PGlite
   or a helper that opens it, so a new dialect suite joins that list with a
   comment naming its SQL rule. The rule reads static imports only; a dynamic
   `import()` or `require()` of a helper module gets past it.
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
