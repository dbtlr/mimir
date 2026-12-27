# Check guidance, daily briefs, and large transfers

[Development sandboxes](development-sandboxes.md) · [All guides](README.md)

## Look at guidance in every state

Run `bun run fixtures:guidance` to write a scratch store at
`.dev/fixtures/guidance/store.sqlite`. Its first project, `GDF`, holds Mimir's own
rules, and one change in each state the console draws. A second project, `AUR`, holds
one task in each way a task can
[stand against the rules](../schema/task-checks.md#how-a-task-stands).
Mimir's live board uses neither key, so an ID copied from this store opens
nothing there. The command prints which ID is in which
state, and how to serve the store with the development host:

```sh
MIMIR_DATA_DIR="$PWD/.dev/fixtures/guidance" bun run dev:ui
```

Pass a path to write the store somewhere else; keep the name `store.sqlite`,
which is what the host opens. The command never replaces a store, so remove the
last one first. The browser suites file the same board on their own host with
`pwaFixture.guidance(key, name)`, and take what waits on the operator off the
Needs you list with `pwaFixture.settleGuidance(key)` when they are done.

## Print a project's packed page

Run `bun run fixtures:docs` and then `bun run packed-page AUR` to print the Aurora
board as Markdown from the docs fixture. Pass the path of another existing SQLite
store as the second argument, such as the development
host's `packages/host/.dev/host/store.sqlite`, to read a different board. The command uses the system time zone and leaves the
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
real board. Use it to measure SQLite import memory and check that Postgres
imports and exports fit within the host container's memory limit. The generator
builds one template project through the core verbs and clones it under fresh
project keys, streaming the result to `.dev/fixtures/large/board.json`. The
defaults write about 360 MiB with 40 projects of 150 tasks, 40 artifacts of
200 KiB, and 10 seeds each. Pass a target path, `--projects N`, and
`--artifact-kb N` to change it. The target must not exist.

### Measure SQLite import peak RSS

From the repository root on Linux, use GNU `time` to measure the host's
admin CLI from source.
If you installed it elsewhere, replace `/usr/bin/time` with its path.
Generate the default board and a second board with `--artifact-kb 800`. Apply
each board to its own empty SQLite store. Each run has its own data directory
under the scratch directory.

```sh
(
  set -eu
  mkdir -p .scratch
  scratch=$(mktemp -d .scratch/transfer-sqlite.XXXXXXXX)
  scratch=$(cd "$scratch" && pwd -P)
  bun_path=$(bun -p 'process.execPath')
  # Keep the fixture script on the same Bun when HOME changes.
  export PATH="${bun_path%/*}:$PATH"
  mkdir "$scratch/home"
  printf 'SQLite check directory %s\n' "$scratch"

  env HOME="$scratch/home" "$bun_path" run fixtures:large "$scratch/default.json"
  env HOME="$scratch/home" "$bun_path" run fixtures:large "$scratch/artifact-800.json" --artifact-kb 800

  for fixture in default artifact-800; do
    data="$scratch/$fixture"
    mkdir "$data"
    # The admin CLI opens only a store that exists, so create an empty one.
    env HOME="$scratch/home" "$bun_path" -e '
      import { buildSqliteStore } from "./packages/core/src/index.ts";
      await (await buildSqliteStore(process.argv[1])).close();
    ' "$data/store.sqlite"

    timeout --kill-after=10s 10m env HOME="$scratch/home" \
      MIMIR_DATA_DIR="$data" SQLITE_TMPDIR="$data" \
      /usr/bin/time -f "$fixture peak RSS %M KiB" \
      "$bun_path" packages/host/src/admin/main.ts store import - --apply < "$scratch/$fixture.json"
  done
)
```

Confirm both imports exit successfully and report `"applied":true` before
comparing the two peaks. GNU `time` reports the admin CLI process's maximum resident
set size (RSS) in KiB at exit. This is the high-water mark that Linux reports as
`VmHWM` while the process runs.

The container's cgroup `memory.peak` covers all processes in the container
and file cache charged to the cgroup. For example, writing a file inside
the container can raise that peak. The export command below redirects
standard output on the host, so the cache for `export.json` falls outside
the container's peak. The kernel can reclaim cached pages under memory
pressure. Compare the two SQLite RSS values with each other and use the
cgroup peak to check the host's container limit. Remove the printed scratch
directory when done.

### Measure Postgres container memory

If `.dev/fixtures/large/board.json` is missing, create it with
`bun run fixtures:large`.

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

An exit status of 137 means the container ran out of memory. Remove the
containers, the network, and the fixture files when done.
