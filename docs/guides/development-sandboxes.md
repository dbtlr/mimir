---
description: Run the development host and the real-Postgres tests against disposable Postgres, exercise the installer in a sandbox home, and evaluate the agent skill with real agents.
---

# Development sandboxes

Use the checkout’s CLI or a disposable copy of a build to test changes.
The installed CLI still opens its registered board even if you change
`HOME`, `XDG_*`, or `MIMIR_DATA_DIR`.

- [Smoke-test a CLI build](#smoke-test-a-cli-build)
- [Run the development host against Postgres](development-host.md) or [test from a device](development-host.md#run-a-device-check-host-from-main)
- [Print the daily brief prompt](development-fixtures.md) or [check transfer memory on a large board](development-fixtures.md#check-transfer-memory-on-a-large-board)
- [Evaluate the skill](development-agents.md) or [test the installer transition](development-agents.md#live-installation-transition)

## Prerequisites

Use Bun 1.4.5 from `.tool-versions`. The Postgres workflows also need a
running Docker-compatible engine.
Run `bun install --frozen-lockfile`. The sandbox CLI uses the pinned published Loom
packages. It invokes Postgres tools inside the pinned Postgres container; a host `psql`
installation is unnecessary.

The repository-local command is `bun run sandbox`. `--help` describes its commands.
No sandbox command accepts a database URL. The former `MIMIR_TEST_POSTGRES_URL`
override is rejected with instructions to use the disposable test lane.

## Tests

```sh
bun run test
bun run test:postgres
bun run test:sandbox
```

To run these with a `TMPDIR` override, point it at a directory outside any Git
checkout with mode 0700, as [Temporary directories](../contributing/checks.md#temporary-directories)
explains.

The ordinary suite includes PGlite tests without a server. `test:postgres` provisions
an owned server and runs the real-Postgres conformance and concurrency cases.
`test:sandbox` builds the candidate and exercises installation, self-update,
MCP binding, and skill grading without an agent login. Each board lives in a
disposable host on an ephemeral `127.0.0.1` port. The host owns an in-memory
SQLite store and approves one pairing for the candidate. The CLI and its stdio
MCP server use the authenticated Engine API. These checks need no Docker,
live installation, or database credentials.

Postgres state lives under `.dev/sandboxes/<sandbox-id>`. Each Postgres sandbox has its own
authority file, directories, and run records. Treat these files as generated state.

`test:postgres` prints only the sandbox it provisions, and its exit code is the
result. On a pass it writes the run record and its events to
`.dev/sandbox-results/<sandbox-id>.json`, then destroys the sandbox and its
directory. On a failure it exits non-zero with the end of the test output,
keeps the sandbox with a `failure.json` in its directory, and prints the
`bun run sandbox destroy <sandbox-id>` command that removes it.

## Smoke-test a CLI build

For an automated check without a running host or an agent login, run:

```sh
bun run build
MIMIR_SANDBOX_LIFECYCLE_TEST=1 bun test packages/sandbox/src/mcp-binding.integration.test.ts
```

The fixture starts a host, pairs the copied CLI, and binds a temporary clone
to `DEMO`. It verifies that an MCP annotation reaches the host and the CLI
can read it back. It stops the host and removes the copy when the check ends.
For a release build, see [Test a compiled candidate](../contributing/checks.md#release-binaries-and-native-tests).

### Choose an isolated installation

A build takes its runtime paths from the first of these that applies:

1. the installation receipt beside the binary (`<binary>.installation.json`);
2. a sandbox authority, named by a sandbox receipt or by
   `MIMIR_SANDBOX_AUTHORITY`;
3. a `.dev` directory: the repository's for `bun run mimir`, and one beside the
   binary for a compiled build, such as `dist/.dev` for `dist/mimir`.

Only the host and its admin CLI read `MIMIR_DATA_DIR`. To change a CLI
test store, use a source run, a copied build, or a script that calls
`@mimir/core` as `packages/cli/scripts/generate-docs-fixture.ts` does.

A source run (`bun run mimir`) with no sandbox authority uses the checkout's
`.dev/store.sqlite`, and each worktree has its own. Setting `HOME` or `XDG_*`
does not move it. Its configuration file is `.dev/config/mimir/config.toml`.
When pairing has written a `[host]` section there, the run goes to that host and
opens no local store. For a restore check, use two fresh directories with a
copy of the built binary in each. Export from the first copy and preview
the import with the second. Add `--apply` after checking the preview.
Each copy uses its own `.dev` directory.

A view that depends on age, such as a stale task or a project going cold, needs
old timestamps that no command writes. Export a smoke store, edit `updated_at`
and the transition timestamps in the document, and import the
document into a fresh store.

The console reads the development host's store instead, and the host admin CLI
imports into it. That CLI opens only a store the host has already created, and
an import refuses a project the store already holds. To start from an empty
store, stop the host, delete `packages/host/.dev/host/store.sqlite*`, and start
`bun run dev:ui` once so the host creates the store again. Then import from
`packages/host`:

```sh
bun src/admin/main.ts store import /absolute/path/to/backup.json --apply
```

Run from `packages/host`, the admin CLI opens the store under `.dev/host`, which
is the development host's store, unless `MIMIR_DATA_DIR` or a database URL is
set. If the development host ran with one of them, set the same value. A
relative file path resolves against `packages/host`.

A run inside a bound clone takes this repository's project as its default
scope, and a seed filed on another project records this one as its requester.
A smoke store does not hold this project. Run from a directory outside a bound
clone, or name the smoke project where a command would otherwise take the
binding: `-s <KEY>` on reads, `-s <KEY>` beside `seed`'s `-p <KEY>` (with
`-p` alone the bound project becomes the requester), and `--project <KEY>` on
an `attach` with no node. Commands that take a node id, `create` included
through its `--parent`, already name the project through the id.

### Try commands against a disposable host

For an interactive check, [start a development host](development-host.md#run-the-development-host-against-postgres)
in a fresh sandbox. In another terminal, copy the build into a new directory.
Use the port of the host you just started:

```sh
bun run build
mkdir -p .scratch
smoke=$(mktemp -d .scratch/cli.XXXXXXXX)
cp dist/mimir "$smoke/mimir"
"$smoke/mimir" pair http://127.0.0.1:64747 --device smoke-cli
```

Approve the displayed code in the sandbox host's console. Bind a temporary
Git repository, not the checkout:

```sh
git init -q "$smoke/work"
"$smoke/mimir" create project "Smoke" --key SMK -y
(cd "$smoke/work" && ../mimir bind SMK && ../mimir overview)
```

Stop the development host and run `bun run sandbox destroy <sandbox-id>`
when finished. Remove the disposable copy and its pairing files.

To refresh the copy, remove the old binary before copying the new one. macOS
kills a signed binary that was overwritten in place, and the next run exits
with status 137.
