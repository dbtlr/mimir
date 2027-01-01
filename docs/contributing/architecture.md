# How the packages fit together

[Contributing](../../CONTRIBUTING.md) · [Documentation](../README.md)

The CLI, MCP server, and operator console use the same Engine.
The CLI calls the host over tRPC, its MCP server passes requests to the host's `/device/mcp`,
and neither opens a store.
The host owns its store and serves the console.

## Contract and core

`packages/contract` defines the shared types, Zod schemas, and `MimirError`.
`packages/core` implements ranking, status, and mutations, plus installation,
configuration, and diagnostics. Its SQL queries live in `src/store-sql`.
`src/store-sqlite` and `src/store-postgres` provide the connection, DDL,
and column encodings. Import core through `@mimir/core` and test fixtures
through `@mimir/core/testing`.

## Shared text

`packages/render` (`@mimir/render`) writes the text of every record, list,
report, and write receipt the CLI prints in `records` and `table`. It takes data,
a presentation (plain or styled, terminal or not, time zone), and, where columns
hold free text, a function that measures width. Relative ages
read the system clock; it reads no environment, terminal, or system time zone.
It depends on `contract` and `helpers` only. Its exported renderers apply the
visible-control escape, so callers pass stored data as it is. `@mimir/render/exact`
has the same renderers without the escape, for the host's MCP answers. The glyphs and line
shapes for text a caller words itself are in `@mimir/render/marks`, which escapes nothing.
A presentation with `commands: false` leaves out pointers to `mimir` commands, for a
reader who has none. The CLI
keeps the Loom views, the `ids`, `json`, and `jsonl` projections, and the text of
commands about this machine alone.

## CLI and MCP

The CLI, host admin CLI, and sandbox use Loom. Pin every `@loomcli` library to
the same exact version. The `@loomcli/loom` toolchain in `packages/cli` is
released on its own, so its exact pin can differ from the libraries'. `vp check` loads Loom's lint
rules, and `bun test` checks that each application assembles with
`assertAssembles`. A `views()` default must name a view supplied in that
same call; re-supply the default view to preserve the existing format order.

`packages/cli` (`@mimir/cli`) is the `mimir` binary: the CLI, on Loom, and the
stdio bridge that `mimir mcp` runs. Its commands are Loom declarations that call
only the Engine, and the bridge sends its requests to the host's `/device/mcp`.
`src/app.ts` is the composition root and the only module that
imports `@mimir/core`, which the lint rule enforces, and `src/main.ts` is the
entry. The layering `contract ← core ← cli` is enforced by an oxlint rule:
`@mimir/core` may not import `@mimir/cli`, and the CLI reaches core only through
its composition root. `scripts/` holds the release and developer tooling
(changelog compiler, release publisher, docs fixture). `bun run
build` compiles the binary into `dist/mimir` with `loom build`; the skill's
`mimir …` invocations are checked against the command graph by the drift guard
in `src/testing/skill-invocations.test.ts`. The root `install.sh`, which the install URL serves, is
the installer `loom init --only install` renders from `packages/cli`:
`loom.config.json` places it at the root and holds its post-install step, and
`src/installer.test.ts` fails when the script drifts. The skill installs from
the repository's `skills/mimir` link. Loom follows it into the plugin and
bundles just the board reference.

`plugins/mimir/` is the installable directory. Claude Code and Codex use
the catalogs at the repository root and share `session.json`. Antigravity
uses `hooks.json`. All three manifests use the same skills and
`mcp_config.json`. Bump the three plugin versions together when changing
the package so cached clients can update. The hidden `plugin-start` command
reads the hook event's workspace and local Git configuration. Antigravity
starts the command in the plugin directory. Its event also needs a different
response shape. The plugin points Codex to the requested file at startup,
keeping implicit skill selection off until the hook has run.

## Host and console

`packages/host` (`@mimir/host`) contains the operator console and the TanStack
Start host. Start runs in SPA mode on Nitro's Bun preset. The client routes
remain code-based in `src/router.tsx`, behind `src/start-router.tsx`.
`src/start-routes` supplies Start's generated route tree, including the `/health`,
`/trpc/$`, `/mcp`, `/device/mcp`, and `/.well-known/$` server routes. The host imports `@mimir/wire/server`,
never `@mimir/cli`. One host runtime shares a store across the server bundles
and builds one `LocalEngine` for each caller over it; `hostRuntime()` exposes
the operator's view of the Engine for console server functions. Each host
consumer that writes takes a named view from `createEngineViews`
(`src/server/engine-view.ts`), never the raw Engine, because the view fixes the
caller its history rows store and marks each mutation with its actor for the
notifier. The
mutations the contract flags `writes: 'attention'` pass through unmarked: they
write only the inbox's attention marks, so they are no cause of a change. An
outline preview and a triage dry run write nothing, so they pass through too. The
notifier is the one exception to the named view: its own `inbox` read goes to the
Engine directly, so its check never signals itself.

`bun run build:ui` builds the host and prerenders a data-free `_shell.html`.
Prerendering ignores deployment configuration and uses a loopback-only request
guard. Serving launchers still validate the complete runtime configuration.
The final client assets and PWA output live in `packages/host/.output/public`.
The service worker precaches that shell and excludes `/api`, `/auth`, `/mcp`, `/device/mcp`,
`/trpc`, `/_serverFn`, `/health`, and `/.well-known` from navigation fallback.
A new server route joins that list in `vite.config.ts` and the check in
`scripts/assert-precache.ts`. The compiled `mimir`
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

The root `Dockerfile` builds a separate host runtime from `oven/bun:1.4.5`.
It runs as the `bun` user and reads validated environment configuration at boot,
without reading the CLI's `config.toml`. SQLite defaults to `/data` in the image;
`MIMIR_DATABASE_URL` or `MIMIR_DATABASE_URL_FILE` selects Postgres. Setting both
refuses startup. `MIMIR_PORT` defaults to `64647`.

The image build defines Postgres authority; runtime environment variables cannot
grant it to development hosts. The host migrates before serving, logs applied
migrations, and refuses a newer schema with an instruction to update the image.
Development defaults to `.dev/host` beneath `packages/host` and port `64747`,
separate from the live console origin. Use the
[sandbox host launcher](../guides/development-sandboxes.md) for owned Postgres.
The shared network guards cover every host route, including static assets.
`MIMIR_HOSTS` enables optional Host filtering; `MIMIR_URL` adds its hostname only
when filtering is enabled. Cross-origin writes are always refused. `/health`
reports the build, minimum client, and supported schema without querying the
store. Docker probes its JSON response with Bun. The console's `doctor` server function keeps the
store's diagnostic facet without CLI configuration findings.
`/trpc` serves the Engine through the same host guards. Every tRPC call requires
`x-mimir-version` inside the host's version window:
no older than `MIN_CLIENT` and no newer than the host when comparing
major and minor versions.
`RemoteEngine` takes the client build version and an optional headers hook.
Version refusals carry a `MimirError` and the CLI or host update remedy.
After the version check, every tRPC procedure requires `Authorization: Bearer`
with an active device token. Missing or invalid tokens receive a uniform
`UNAUTHORIZED` transport error. The verified device becomes the caller: the
handler serves the request with the Engine whose writes store
`device:<name>` on their [history rows](../schema/history.md#callers). An
[access grant](../guides/access-grants.md)'s token is refused there. The host's
`authorizeGrant` admits it instead, and returns the grant's level with an Engine
that checks the token again on every method call. Each method's rule is in
`packages/host/src/server/access-grant-rules.ts`, including which part of it only a
`manage` grant may use. The `/mcp` tool lists read that part from the same rule. Outside the version and bearer checks,
`POST /auth/pairing/requests` files a pairing request and `POST /auth/pairing/poll`
collects `{device, token}` once the operator approves its code on the host. The
host-wide creation limit refuses new requests after ten in a rolling ten minutes.
Unexpected tRPC and server-function faults log structured diagnostics on stderr. tRPC replies
omit stacks and replace internal library messages with a generic failure and doctor hint;
domain errors retain their codes, messages, and hints.

`/mcp` serves [remote agents](../guides/remote-mcp.md), and `/device/mcp` the `mimir mcp` of
paired devices. One handler (`src/server/mcp.ts`) and one authority function
(`src/server/access-grant.ts`) serve both, and the path says which kind of token they admit. A
device's token has a `manage` grant's authority, with writes that store `device:<name>`.
The handler builds an MCP server for each request and keeps no session.
`src/server/mcp-tools.ts` is the catalog: each tool groups operations, and each
operation names one Engine method and the text its answer prints
(`src/server/mcp-answers.ts`, over `@mimir/render`). An operation's fields come
from the method's contract schema. The listed schemas and `help`
(`src/server/mcp-listing.ts`) are generated from the same table. The Engine parses
the input, so a refusal has the same code and message as at `/trpc`. `src/server/mcp-listing.test.ts` checks each level: an Engine method the level may
use fails it until an operation names it, and so does an operation the level may not use.

`mimir mcp` (`packages/cli/src/mcp-bridge.ts`) is a stdio server with no tools of its own. It
sends each request to `/device/mcp` once, with the pairing the install holds at that moment, and
adds the clone's binding to the instructions for standalone clients.
Plugin servers use the same bridge through `mimir plugin-mcp` and leave
binding to the startup hook. Older binaries refuse the unknown command.
This avoids an origin lookup or Git write when opening a workspace.
When the host cannot answer, the bridge answers in the
host's place with the remedy: a failed `tools/list` lists only a stand-in for `help`, because
a client shows its agent nothing of a server without tools. Loom's `mcp()` plugin declares the command and
its `install`, `uninstall`, and `config`; the bridge's middleware takes the serving over.

The console remains unauthenticated: every reachable client can read and mutate
the store through server functions. Publish local test ports on loopback
(`-p 127.0.0.1:64647:64647`). Hosted port publishing must restrict access to
the single-user tailnet.

## Engine and wire

`LocalEngine` owns a `Store` and delegates to the existing domain functions;
`@mimir/wire/server` adapts an Engine to tRPC, and `@mimir/wire/client` provides
the store-free `RemoteEngine`. The two wire entries share only types across
the client/server boundary. Engine inputs and outputs come from contract
schemas, and the procedure table is checked against the Engine's methods.
Each decoded output schema is checked against the core projection it
replaces, and the wire tests compare every read locally and remotely.
The `console` namespace crosses `/trpc` too, so a method there is open to every paired
device. A write that belongs to the console alone, such as `console.reservePickup`, checks
that the Store's caller is `console`.
Superjson preserves `Date` values and explicit `undefined` across the wire.
Engine timestamps, including nested facet timestamps, are `Date` values;
the existing intent DTOs and CLI and MCP renderings keep strings.

## Engine contract changes

`bun run verify` compares the Engine and console schemas with the checked-in
input and output JSON Schema snapshot at `packages/contract/engine-schemas.json`.
After changing a schema, run `bun run contract:snapshot` and include its diff.
Review the diff for compatibility and raise `MIN_CLIENT` in `@mimir/contract`
when the change breaks older clients. Contract changes belong in minor releases;
patch releases leave the schemas unchanged.
Check new values in an existing output enum too. An older client that
handles every status it knows can still fail on a new status. The snapshot
shows what changed, but only a compatibility review can tell whether those
clients need an upgrade.

The generator labels Superjson Dates explicitly and admits only supported
schema types, checks, and options. New behavior needs an explicit snapshot
representation before the Engine can use it. Checks are admitted only on the
schema types whose JSON conversion represents them. Conversion ignores Zod
metadata so annotations cannot override validation constraints. Unsupported
constraints or transforms stop generation instead of disappearing from
compatibility review.

See [pull request requirements](../../CONTRIBUTING.md#pull-requests)
for the changelog fragment that accompanies a contract change.
