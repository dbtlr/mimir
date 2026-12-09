---
description: Run the development host and the real-Postgres tests against disposable Postgres, exercise the installer in a sandbox home, and evaluate the agent skill with real agents.
---

# Development sandboxes

Development uses disposable Postgres containers for the host and the real-Postgres
tests. The CLI opens no Postgres: a `mimir` whose `[store]` names Postgres refuses,
and the host is the only Mimir program that opens it. Production configuration
belongs to a registered live installation; building a binary does not grant that
authority. See [ADR 0031](../decisions/0031-installation-authority-and-disposable-development.md).

## Prerequisites

Use Bun 1.4.5 from `.tool-versions` and a running Docker-compatible engine.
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

The ordinary suite includes PGlite tests without a server. `test:postgres` provisions
an owned server and runs the real-Postgres conformance and concurrency cases.
`test:sandbox` builds the candidate and exercises the installer, self-update, and
MCP binding against it. Tests do not use the live installation or its database.

State lives under `.dev/sandboxes/<sandbox-id>`. Each Postgres sandbox has its own
authority file, directories, and run records. Treat these files as generated state.

`test:postgres` prints only the sandbox it provisions, and its exit code is the
result. On a pass it writes the run record and its events to
`.dev/sandbox-results/<sandbox-id>.json`, then destroys the sandbox and its
directory. On a failure it exits non-zero with the end of the test output,
keeps the sandbox with a `failure.json` in its directory, and prints the
`bun run sandbox destroy <sandbox-id>` command that removes it.

## Print a project's packed page

Run `bun run fixtures:docs` and then `bun run packed-page AUR` to print the Aurora
board as Markdown from the docs fixture. Pass the path of another existing SQLite
store as the second argument, such as the checkout's own `.dev/store.sqlite`, to
read a different board. The command uses the system time zone and leaves the
store data and schema as they are.

## Print and check the daily brief prompt

Run `bun run brief-prompt AUR` to print the daily brief writer's prompt for the
fixture project, with its packed page and today's date filled in. Run
`bun run brief-check brief.json AUR` to check a brief file against the same
store: it exits 0 with one line when every check passes, 1 with one line per
failure when one does not, and 2 when the file or the project is missing. Both
take an optional store path last, default to the docs fixture store, and write
nothing.

## Check transfer memory on a large board

`bun run fixtures:large` writes a transfer document many times the size of a
real board, for checking that `store export` and `store import` stay inside the
host container's memory limit. It builds one template project through the core
verbs and clones it under fresh project keys, streaming the result to
`.dev/fixtures/large/board.json`. The defaults write about 360 MiB: 40 projects
of 150 tasks, 40 artifacts of 200 KiB, and 10 seeds each. Pass a target path,
`--projects N`, and `--artifact-kb N` to change it. The target must not exist.

Run the check against a host image built from the checkout, on a Postgres
container and Docker network of the check's own. The host creates its schema
when it starts, so start it once before the import:

```sh
docker build --tag mimir-host-check .
docker network create mimir-check
docker run --detach --name mimir-check-pg --network mimir-check \
  --env POSTGRES_PASSWORD=check --env POSTGRES_USER=mimir --env POSTGRES_DB=mimir \
  postgres:18.7-alpine
mkdir -p .dev/fixtures/large
printf 'postgres://mimir:check@mimir-check-pg:5432/mimir\n' > .dev/fixtures/large/database-url
```

Pass the URL file to each `docker run` as
`--env MIMIR_DATABASE_URL_FILE=/run/secrets/database-url` with a read-only bind
mount of it at that path, and `--network mimir-check`. Start the host detached
until its log shows the last migration, then remove it.

Run each import under the production limit, with the board on standard input,
and read the container's peak memory from its cgroup. Run them in this order,
because each one starts from the state the one before it leaves:

1. A preview, which writes nothing: `mimir-host store import -`.
2. The apply, into the empty store: `mimir-host store import - --apply`.
3. A resume over the applied board, which skips every record:
   `mimir-host store import - --apply --resume`.

```sh
docker run --rm --interactive --memory=1g --memory-swap=1g <network and URL options> \
  --entrypoint sh mimir-host-check -c \
  'mimir-host store import - --apply; code=$?; echo "peak $(cat /sys/fs/cgroup/memory.peak)" >&2; exit $code' \
  < .dev/fixtures/large/board.json
```

The import keeps the board in memory without its artifact bodies, which it
stages in a temporary table. So its peak follows the board's records, not its
total artifact bytes: a board written with `--artifact-kb 800` peaks near the
default board's. Each body is held whole until it is staged, so a single body
far larger than the fixture's adds its own size to the peak.

Run the export under the same limit:

```sh
docker run --rm --memory=1g --memory-swap=1g <network and URL options> \
  --entrypoint sh mimir-host-check -c \
  'mimir-host store export -; code=$?; echo "peak $(cat /sys/fs/cgroup/memory.peak)" >&2; exit $code' \
  > export.json
```

An exit status of 137 means the container ran out of memory. A file export's
peak includes the written file's page cache, which the kernel reclaims under the
limit. Remove the containers, the network, and the fixture files when done.

## Smoke-test a CLI build

The installed `mimir` is the live installation, and it reaches the live board
through the host. Do not run its write verbs outside an authorized operation.
Smoke a build instead.

A build takes its runtime paths from the first of these that applies:

1. the installation receipt beside the binary (`<binary>.installation.json`);
2. a sandbox authority, named by a sandbox receipt or by
   `MIMIR_SANDBOX_AUTHORITY`;
3. a `.dev` directory: the repository's for `bun run mimir`, and one beside the
   binary for a compiled build, such as `dist/.dev` for `dist/mimir`.

XDG variables choose a live installation's directories only when it is first
adopted, and the receipt keeps them after that. Setting them does not isolate a
run of the installed binary from its registered paths.

The CLI does not read `MIMIR_DATA_DIR`: only the host and its admin CLI do.
The installed `mimir` always reaches its own installation's board, so a run
that sets the variable to a scratch directory still reads and writes the live
board.
Change a scratch store through this repository's commands instead: a source run
or a copied build for a CLI store, as below; the host admin CLI for a host's
store; or a script that calls `@mimir/core`'s verbs, as
`packages/cli/scripts/generate-docs-fixture.ts` does.

A source run (`bun run mimir`) with no sandbox authority uses the checkout's
`.dev/store.sqlite`, and each worktree has its own. Setting `HOME` or `XDG_*`
does not move it. Its configuration file is `.dev/config/mimir/config.toml`.
When pairing has written a `[host]` section there, the run goes to that host and
opens no local store. Reset the store by deleting its files:

```sh
rm -f .dev/store.sqlite*
```

One checkout holds one source-run store. A smoke that needs two stores, such as
an export imported into a fresh store, can run `mimir store export <file>`,
reset, and then run `mimir store import <file> --apply`; without `--apply`,
import only previews. It can also use a copied build, which has a `.dev` of its
own.

A view that depends on age, such as a stale task or a project going cold, needs
old timestamps that no command writes. Export a smoke store, edit `updated_at`
and the transition timestamps in the document, reset the store, and import the
document.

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

Copy the build into a fresh directory and run the copy there, so its `.dev` is
disposable:

```sh
bun run build
smoke=$(mktemp -d)
cp dist/mimir "$smoke/mimir"
"$smoke/mimir" create project "Smoke" --key SMK -y
```

To refresh the copy, remove the old binary before copying the new one. macOS
kills a signed binary that was overwritten in place, and the next run exits
with status 137.

## Evaluate the agent skill

```sh
bun run sandbox skill-eval
bun run sandbox skill-eval --skill path/to/candidate-skill --repeat 3
bun run sandbox skill-eval --harness codex --scenario cross-board,reopen
```

`skill-eval` gives real Claude Code and Codex agents one request each and grades
what they did. Each scenario seeds a board, makes a request such as "fix the
typo tracked as QEV-2" or "record that QEV-2 waits on another team's parser",
and checks the result. The checks read the store, the working copy, and the
`mimir` commands the agent ran. They never use the agent's own account of its
work. Every scenario also fails a run that guesses a verb the CLI does not have.
`--skill` takes the skill directory under test, so a revision can be measured
before it is embedded in a binary.

Each run is a sandbox with no database in a temporary directory outside the checkout, so
no git clone above it binds the unbound scenarios. It has its own
registered installation of the candidate (built from the checkout, or
`--binary <path>`), a git working copy seeded with the scenario's files, and
the skill installed as a project skill. The agent's `PATH` starts with that
installation and drops every directory that holds another `mimir`. Before the
agent starts, the command checks that `mimir` resolves to the sandbox: on the
agent's `PATH` without startup files for Claude, and in the login zsh that
Codex uses. It also refuses a `mimir` alias or function in your interactive
zsh. Before any Claude scenario, one short Claude session records
`type mimir` from its real tool shell, and the evaluation refuses unless that
names the sandbox binary. If that check fails, the report records why and no
scenario runs. The
evaluation stops, and the agents in flight are killed with every command they
started, if a run fails that check or its transcript could have reached any
other `mimir`: a named executable, one in a directory a `PATH=` assignment
adds, or any call through a relative path.

Claude runs with `--setting-sources project`, so user-level skills, `CLAUDE.md`,
and hooks stay out of the run. It keeps your home directory, which it needs for
its login. Codex runs with its home directory and `CODEX_HOME` inside the
sandbox, so user skills and the global `AGENTS.md` stay out. Only `auth.json`
is linked in. If Codex refreshes its login during a run, the new file moves
back to `~/.codex`, and no run keeps a copy.

Agents vary from run to run. Compare two skill revisions with the same
scenarios, models (`--claude-model`, `--codex-model`), and `--repeat`, never
with single runs. The summary prints passes per scenario and harness. The
report at `.dev/skill-evals/<eval-id>/report.json` records the skill and binary
digests, each check's outcome, the `mimir` calls, the skills the agent loaded,
and the final reply. "Writes nothing" checks compare `mimir store export`
before and after the run. Passing runs are deleted unless `--keep` is given.
Failed runs keep their sandbox, including `transcript.jsonl`, and the summary
prints where.

## Run the development host against Postgres

The host exposes `GET /health` with its build version and supported schema version,
without querying the store. The container's Docker health check probes this route
with Bun and honors `MIMIR_PORT`. Record diagnostics reach the console through its `doctor` server function,
scoped to one project; they exclude CLI configuration permission findings.

```sh
bun run sandbox create
bun run sandbox host <sandbox-id>
bun run sandbox host <sandbox-id> --port 6543
```

`create` starts a container with random credentials and a loopback port, waits for
it to accept connections, and prints the sandbox identity. The database is empty;
the host migrates it when it starts.

`host` checks the existing sandbox's authority, Docker daemon identity, and
container ownership before starting `packages/host` in development mode. It
supplies only that sandbox's generated Postgres endpoint. Ambient `MIMIR_*`
and `PG*` variables are cleared, including database secret files and host
configuration. The development host still checks the supplied endpoint against
the authority file before opening a connection.

The server binds to `127.0.0.1`, defaults to port `64747`, and refuses an occupied
port. Logs stream to the terminal. Press Ctrl+C to stop the server and its child
processes; the sandbox remains available. A session stops after twelve hours.
Use `sandbox destroy <sandbox-id>` when the sandbox is no longer needed.

Successful automatic runs remove their containers. Interactive sandboxes remain
until `destroy`. On failure, the CLI reports the retained identity and cleanup
command. Never substitute a raw `docker rm` or directory deletion for that command:
the script checks ownership and handles partial cleanup.

## Run a device-check host from main

A check on a real device, such as a Web Push check on a phone, needs a host
built from main, reached over HTTPS, and served on an origin that no earlier
test host used. A browser keeps each origin's service worker, push
subscription, and console state, so a reused origin carries the earlier host's
state into the check. Use a new hostname for each check host, or clear the
site's data on every device before the check.

Build the image from a checkout of main, and leave the `MIMIR_BUILD_VERSION`
build argument unset:

```sh
docker build --tag mimir-host-check .
```

Without the argument, the host reports the development version that a CLI built
from the same commit reports. A lower override, such as `0.0.0-check`, makes
the host older than that CLI, and `mimir pair` refuses a CLI that is newer than
the host by a minor version.

Run the host on a volume of its own, published on a free loopback port. Web
Push needs `MIMIR_PUSH_CONTACT`, an HTTPS `MIMIR_URL`, `MIMIR_HOSTS`, and a
secret key ([Turn on Web Push notifications](host.md#turn-on-web-push-notifications)):

```sh
docker run --detach --name mimir-check --volume mimir-check-data:/data \
  --publish 127.0.0.1:64648:64647 \
  --env MIMIR_URL=https://<check-hostname> --env MIMIR_HOSTS=<check-hostname> \
  --env MIMIR_PUSH_CONTACT=mailto:<address> \
  --env MIMIR_SECRET_KEY="$(openssl rand -base64 32)" \
  mimir-host-check
```

The devices reach the host through an HTTPS front on that port, under the
hostname `MIMIR_URL` names. This repository does not provide the front or the
hostname. A tailnet name with `tailscale serve`, or a reverse proxy, works as
the host guide describes in
[Reach it from another device](host.md#reach-it-from-another-device).

To put work on the board, pair a copied build of the same commit (see
[Smoke-test a CLI build](#smoke-test-a-cli-build)) and approve it in the
container. Pair a fresh copy before it creates anything: `pair` refuses while
the copy's local board holds work, such as the smoke project. `pair` prints a
code and waits for the approval, so run the second command in another shell
while it waits:

```sh
"$smoke/mimir" pair https://<check-hostname>
docker exec mimir-check mimir-host approve <code>
```

A copy that already holds a project pairs with `--leave-local-board`, which
leaves that local work behind in the copy's `.dev`.

After the check, remove the container with `docker rm --force mimir-check`,
the volume with `docker volume rm mimir-check-data`, and the copied build's
directory.

## Live installation transition

The [installation guide](install-location.md#upgrade-an-earlier-installation)
describes the operator procedure. The release installer records the binary in
Loom's installation record, and the binary's first run registers the receipt and
resolves Mimir's XDG directories. Updates to a registered installation preserve
those bindings.

`packages/sandbox/src/cli-installer.integration.test.ts` runs the installer
against a fake GitHub release feed in a sandbox home: a fresh install, the first
run's adoption, self-update across two builds, the `next` channel, and an
installation an earlier installer registered. The post-install registration
runs against a stand-in `claude` on `PATH`.

The test runs the repository's shell installer against the compiled candidate.
Only the download transport uses a local `curl` substitute. The test verifies the
new receipt, configuration and cache preservation, and unchanged board contents.
A second installation verifies that existing bindings survive different ambient
XDG values. This is a modeled layout transition, not a run of an old release.

The Loom installer stages the download as `.mimir.XXXXXX` beside the binary and
the record as `.install.json.XXXXXX` in Loom's installation directory, then
renames each into place. The binary's first run writes Mimir's receipt through
`<binary>.installation.json.<uuid>.tmp`. Handled errors remove temporary files.
Abrupt termination can leave them behind; after an interrupted install, look for
those three names. The renames are separate operations, so interruption can leave
a binary without a record, which `self-update` refuses until the installer runs
again.

This workflow never updates an existing live installation during development
or testing. Live-mode records and receipts exist only inside the disposable
test layout.
