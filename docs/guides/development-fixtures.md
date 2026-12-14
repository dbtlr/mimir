# Check daily briefs and large transfers

[Development sandboxes](development-sandboxes.md) · [All guides](README.md)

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
