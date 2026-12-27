# Choose checks for a change

[Contributing](../../CONTRIBUTING.md) · [Documentation](../README.md)

Start with `bun run verify`. Add the integration checks that exercise your
change. [Development sandboxes](../guides/development-sandboxes.md)
explains how the test stores stay isolated.

## Release binaries and native tests

Pull requests run the complete ordinary suite once in Linux CI. The Release
matrix runs `bun run test:native` on Linux x64 and Linux ARM64. Hugi runs the
same steps, except the upload, on macOS ARM64 in its own virtual machine, from
`.github/hugi/macos.yml`, and posts the result as a commit status that merging
does not require. It runs no pull request opened by a bot, so a Dependabot change
is first tested on macOS by a prerelease.
This subset covers native SQLite files and process races, installation receipts,
filesystem permissions, Git subprocesses, process cleanup, and time-zone formatting.
Tag and manually dispatched release runs keep the complete suite on each platform.
Platform-specific failures outside the native subset can therefore surface at release time.

After compilation, every Release matrix job tests its candidate binary before upload.
The CLI reports its build version and installation protocol, pairs to a disposable
loopback host, and binds a Git clone with `mimir bind DEMO`. The check calls
`mimir mcp` over subprocess stdio and reads its write back through both the host
and CLI. The same fixture runs in `test:sandbox` with `dist/mimir`. To test
another compiled candidate:

```bash
MIMIR_TEST_BINARY=dist/mimir-linux-x64 MIMIR_SANDBOX_LIFECYCLE_TEST=1 \
  bun test packages/sandbox/src/mcp-binding.integration.test.ts
```

`MIMIR_TEST_BINARY` selects the file to copy into a disposable directory. A missing
candidate fails the enabled fixture. The fixture expects a `MIMIR_TEST_BINARY`
candidate to report the version in `packages/cli/package.json`, which the release
workflow stamps before it builds, and the default `dist/mimir` to report the CLI's
development version.

## Host and browser changes

For host and PWA changes, run the local integration gates:

```bash
bun run test:host      # dev browser and disposable SQLite container checks
bun run test:pwa       # Chromium lane for every packages/host/e2e suite
```

CI runs `test:host`. It checks the development server and builds one shared
host image (or reuses a local image named by `MIMIR_TEST_IMAGE`) for both
SQLite and PostgreSQL container checks. It removes the temporary volume,
containers, network, and any image it built itself when it finishes.

Run `bun run --cwd packages/host playwright install chromium` before your
first browser check. `test:pwa` exercises updates, push notifications,
server-function refusals, and desktop and phone layouts and workflows
against a real host, and pattern options on `/kit` against a development
host. Stop a running `bun run dev:ui` in the same checkout first. `verify`
skips this suite. Before opening a PR, run `bun run test:pwa <file name>` for
each affected file.

CI runs the whole suite on every push to `main`, and on a pull request that
changes `packages/`, `package.json`, `bun.lock`, `.tool-versions`, or `ci.yml`.
Changes to the sandbox package, changelog fragments, and Markdown files do not
count. It splits the suite across runners, and
`bun run test:pwa --shard=2/6` runs the second runner's part locally. The
`gate` check does not need these jobs yet, so a failure shows on the pull
request without blocking it. A failed test is not retried.

A failed runner uploads a `pwa-traces` artifact with a trace of each failed
test, except those in `access-grants.test.ts`, which records none. Open one
with `bun run --cwd packages/host playwright show-trace <trace.zip>`, where the
path is absolute or relative to `packages/host`. Download it before you re-run
the job, because GitHub then removes the earlier attempt's artifacts. A full
local run uses one worker and takes 15 to 20 minutes.

Chromium in the push suite cannot start if the path to its profile socket is
too long, so a `TMPDIR` override for `test:pwa` must be short, besides meeting
[Temporary directories](#temporary-directories).

## Temporary directories

If you override `TMPDIR` for any lane (`bun run test`, `test:ui`, `verify`,
`test:native`, `test:postgres`, `test:sandbox`, or `test:pwa`), point it at a
directory outside any Git checkout with mode 0700. Every directory above it
must be owned by you or root, and none may be writable by group or others
unless it has the sticky bit, as `/tmp` does. Some tests read what surrounds
their temporary directory: inside a checkout, the git-port tests that run
"outside a git clone" find the enclosing repository.

## Store migrations

A new store migration also changes the host image checks, and `bun run verify`
does not run them. `packages/host/scripts/container.integration.test.ts`
asserts the latest migration's name, read from the migrations registry, in the
SQLite and Postgres container logs. Run `bun run test:host` before pushing.

The real-Postgres lane also pins every migration:
`packages/core/src/store-postgres/postgres.integration.test.ts` expects the
full list of applied migration names in order, so add each new migration to
that list. The list stays when a migration closes: it is how the lane proves
that every migration applied in order on real Postgres, so [rule 6 of Which tests to write](testing.md#which-tests-to-write) does not retire it. `bun run verify` does not run this lane either; run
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
every step applies in order, not what each constraint refuses. No test upgrades a Postgres store that holds rows from before the newest
step.
