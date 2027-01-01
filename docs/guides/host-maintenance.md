# Maintain a Mimir host

[Run the Mimir host](host.md) · [All guides](README.md)

Run the Compose commands from the repository root. For PostgreSQL, include
`-f deploy/compose.postgres.yaml` after `-f deploy/compose.yaml`.
For SQLite, use only `-f deploy/compose.yaml`, including during upgrades.

## Diagnose a host problem

`GET /health` returns `status`, `version`, `minClient`, and the supported `schema`
without a token or a store query. The host answers no request until its store has opened
and migrated, so a 200 means the store was usable at boot. It does not prove
that the store is reachable now. The image's Docker health check probes
`/health` over loopback every 10 seconds. `docker compose -f deploy/compose.yaml ps` shows the
result.

A configuration or store failure at boot exits the host process. With
`restart: unless-stopped`, Docker restarts the container repeatedly and
`up --wait` fails. `docker compose -f deploy/compose.yaml logs mimir` names the cause:

```text
host: startup refused: MIMIR_PORT must be an integer from 1 to 65535
```

| Check | What it tells you |
| --- | --- |
| `mimir doctor` on a paired client | Whether the client configuration, credentials, host version, and connection work |
| `mimir projects` on that client | Whether the host can read the board now |
| `mimir-host doctor` inside the container | Whether stored records have problems |

Read the findings even if doctor exits successfully. For HTTP failures,
see [Engine errors](host-protocol.md#read-an-error-from-the-engine-endpoint).

## Administer the host with mimir-host

The image carries `mimir-host`, the operator CLI. Run it inside the
container:

```sh
docker compose -f deploy/compose.yaml exec mimir mimir-host <command>
```

It reads the host's configuration and opens the host's store. It never
creates or migrates the store, because the host migrates it on boot. A missing
store, or a schema other than the image's, is refused and left unchanged.

| Command | Effect |
| --- | --- |
| `pending` | Lists the live pairing requests: device, age, and expiry. |
| `approve <code>` | Approves the request whose device shows `<code>`. Notes when the device's current token will be replaced. |
| `deny <code>` | Denies the request, or withdraws an approval the device has not collected. |
| `unpair <device>` | Revokes the device's token, keeps its row, and discards its requests. |
| `tokens [--all]` | Lists user, device, created, last used, and revoked. `--all` adds revoked tokens. |
| `grant <name> --project <KEY> --access <read\|write> [--days <n>]` | Gives a remote client access to the named projects and prints its token once. `--access manage`, without `--project`, covers every project and can manage them. See [Give a remote agent access to some projects](access-grants.md). |
| `grants [--all]` | Lists access grants: level, projects, last used, created, and expiry. `--all` adds revoked grants. |
| `revoke <name>` | Revokes an access grant from its client's next call. |
| `doctor [-s KEY]` | Reports the record-health findings that the console shows. Exits 0 after a scan. |
| `brief run <KEY>` | Writes the project's daily brief now as a brief run, waits for it, and prints what it saved. Exits 1 with the reason when it saves nothing. See [Write a project's daily brief](host-agents.md#write-a-projects-daily-brief). |
| `kinds list`, `kinds set <kind> <badge\|push> <on\|off>`, `kinds reset <kind>` | Shows and changes the badge and push setting of each inbox kind. See [Set badge and push for each inbox kind](host-integrations.md#set-badge-and-push-for-each-inbox-kind). |
| `store export <file\|->` | Writes the transfer document. Refuses to overwrite a file. |
| `store import <file\|-> [--apply] [--resume]` | Reads a transfer document. A preview unless `--apply`. |

Codes are stored hashed, so `pending` cannot show them: read the code from the
device. Listings print a table on a terminal and JSON when piped, and `-f`
picks a format. `docker compose exec` gives the command a terminal, so pass
`-T` or `-f json` when you pipe its output. `mimir-host` has no `store upgrade`.

## Back up the store

Export the store from the host with `mimir-host`, on either backend. `-T`
keeps the transfer document's bytes off a terminal. The shell creates the
output file before the export runs, so write to a partial file and give it a
new name only when the export succeeds. Choose an unused filename for each backup.

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store export - > board.json.partial \
  && mv board.json.partial "board-$(date +%Y%m%d-%H%M%S).json"
```

The export is one backend-neutral document with ids, sequences, and
timestamps intact. It excludes [host-only data](../schema/transfer.md), so pair devices again with a
new host. To restore it, start a host on an empty store, preview the import,
and then apply it. For SQLite, allow space for both the restored store and
the temporary copy of the artifact bodies. The image uses the data volume
for both unless you set `SQLITE_TMPDIR`.

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - < board-20261020-120000.json
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --apply < board-20261020-120000.json
```

### Back up a SQLite volume

A volume archive includes hashes of device and access-grant tokens and other host data. Protect it
accordingly. Stop the host before copying the database. Use a fresh
archive name. These commands assume the default `mimir_data` volume.

```sh
docker compose -f deploy/compose.yaml stop mimir
docker run --rm -v mimir_data:/data:ro -v "$PWD":/backup alpine tar -czf /backup/mimir-data.tgz -C /data .
docker compose -f deploy/compose.yaml start mimir
```

To restore, use a new, empty volume. The example refuses to extract over
existing files. Keep the previous volume until you verify the restored board.

```sh
docker volume create mimir_restore
docker run --rm -v mimir_restore:/data -v "$PWD":/backup:ro alpine \
  sh -c 'test -z "$(ls -A /data)" && tar -xzf /backup/mimir-data.tgz -C /data && chown -R 1000:1000 /data'
```

After extraction succeeds, stop the old SQLite host. In the top-level
`volumes` section of your Compose file, point `data` to the restored volume.

```yaml
volumes:
  data:
    external: true
    name: mimir_restore
```

Run `docker compose -f deploy/compose.yaml up -d --wait`. Check a known
task and its history. To roll back, stop the host, restore the previous
volume definition, and run the same Compose command.

### Retiring workflow management

Before upgrading a v0.36 host, stop writes. Migration 0050 permanently
drops `workflow_revision`, `workflow_activation` and `workflow_progress` on
startup. It leaves agreements, delivery history and T3 launch receipts
intact. The old JSON export omits activation. Keep a private, verified
copy of the database outside the store before starting the new image.

1. Stop the old Mimir host. Leave PostgreSQL running if you use it.
   Check the old database for settings, activation and unfinished attempts.
   Record the counts together with the backup.

   ```sql
   SELECT (SELECT count(*) FROM workflow_revision) AS revisions,
          (SELECT count(*) FROM workflow_activation) AS activation_rows,
          (SELECT count(*) FROM workflow_progress) AS progress_rows,
          (SELECT count(*) FROM agreement) AS answers,
          (SELECT count(*) FROM agreement_member) AS members;
   ```

2. For SQLite, [archive the stopped volume](#back-up-a-sqlite-volume)
   and extract it to an empty volume. Keep the host stopped during this
   check. For PostgreSQL, use `pg_dump -Fc` and restore with
   `pg_restore --exit-on-error` into a separate empty database.
3. On the restored copy, repeat the query, check a known agreement and
   compare any workflow rows with the originals. Stop if verification
   fails. Protect the backup as you would the database. To recover these
   records later, open a copy with the old version in isolation.

After the upgrade, refresh every open console tab and update paired CLIs
and installed skills. Check a known answer with `mimir agreement AUR-8 --history`, substituting your task ID. New exports omit workflow data.
Keep original transfer documents when importing older boards.

## Upgrade the host and its paired CLIs

Each version tag matches a CLI release. `next` follows the newest
prerelease, and `latest` follows the newest official release. For a
deployment, pin a version in `deploy/.env`, which Compose reads and Git
ignores:

```sh
MIMIR_VERSION=0.26.0
```

To pin the exact build, append its digest:
`MIMIR_VERSION=0.26.0@sha256:<digest>`.

Paired CLIs reach the board through the host, so the host and its CLIs need an
order. To upgrade, update the host first:

1. [Back up the board](#back-up-the-store). For a v0.36 store, [verify the database backup](#retiring-workflow-management) before proceeding. Set the new `MIMIR_VERSION`, then pull and restart. This example uses PostgreSQL. For SQLite omit the second `-f` argument.

   ```sh
   docker compose -f deploy/compose.yaml -f deploy/compose.postgres.yaml pull mimir
   docker compose -f deploy/compose.yaml -f deploy/compose.postgres.yaml up -d --wait
   ```

   The host applies the release's migrations before it serves. Its log lists
   each one.

2. Update every CLI paired with the host with `mimir self-update`.

A CLI outside the host's version window is refused until you update it.
The host migrates its own store at startup. The host never downgrades. An image older than the schema refuses startup and asks you
to update the image.

### Update the host before each machine's agents

After 0.34.0, `mimir mcp` passes an agent's requests to the host in place of tools of its
own. A 0.34.0 host refuses them, so update in this order:

1. Update the host, and check that `/health` reports the new version.
2. Update the CLI on each paired machine with `mimir self-update`. The registration with
   Claude Code and Codex stays as it is.
3. [Update your plugin](../user/working-with-agents.md#update-or-remove-the-plugin)
   or run `mimir skills update` for an existing standalone reference.
   Start new agent sessions.
4. Ask a paired agent for its `mimir` tools and check that the 21 include `agree`.

A machine you have not updated keeps its old tools and works with the new host.

Before rolling back to a CLI without plugin support, remove the plugin in
that client. Install the earlier CLI over the new one and install its skill.
The host can stay on the new version. Use `mimir mcp install` if the machine
has no standalone registration.

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/dbtlr/mimir/main/install.sh | sh -s -- --skip-post-install 0.34.0
mimir skills install
```

If the CLI is not in `~/.local/bin`, add `--dir <dir>` before the version. `<dir>` is the
directory that holds `mimir`: `dirname "$(command -v mimir)"`.
