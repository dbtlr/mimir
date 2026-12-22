---
description: Start a private Mimir host on SQLite or PostgreSQL and connect your devices.
---

# Run the Mimir host

Run the host for the operator console or to share a board across machines.
The image includes the console, the Engine endpoint (`/trpc`), the MCP endpoints
for remote agents (`/mcp`) and for paired machines (`/device/mcp`), and the `mimir-host` admin command. You need Docker
Compose and a checkout of this repository. Run the examples from the repository root.

## Keep the console on a single-user tailnet

**Anyone who can reach the console can read and change the whole board.**
Pairing protects `/trpc` and `/device/mcp` only, and [access grants](access-grants.md)
protect `/mcp` only. Keep the default loopback mapping.
For other devices, use [Tailscale Serve](#use-tailscale-serve) on a tailnet
only you use. Never publish the console on a LAN or the internet, including
through Tailscale Funnel. To let in an agent from outside the tailnet,
[forward only `/mcp`](remote-mcp.md#reach-the-host-from-outside-a-private-network).

## Choose a store

- [SQLite](#run-it-on-docker-desktop-with-sqlite) keeps the board in a Docker volume.
- [PostgreSQL](#run-it-on-a-server-against-postgres) uses a separate database.
- If your CLI already holds a board, follow [Move to a host](move-to-a-host.md)
  to export it before pairing.

The host migrates its store before serving. The Compose files default to
the `next` prerelease channel. [Pin a version](host-maintenance.md#upgrade-the-host-and-its-paired-clis)
before starting if you want a specific release.

## Run it on Docker Desktop with SQLite

From the repository root, start the host:

```sh
docker compose -f deploy/compose.yaml up -d --wait
```

`--wait` returns when Docker reports the container healthy. Open
`http://localhost:64647/`. Loopback is a secure context, so the console
installs as a PWA and keeps its offline reads.

The store is `store.sqlite` in the `mimir_data` volume, mounted at `/data`.
The first start logs each migration it applies:

```text
host: applied migration 0001_init
…
host: applied migration 0005_project_pinned
```

To use another local port, change the published side of the mapping, such as
`127.0.0.1:8080:64647`. `MIMIR_PORT` changes the port inside the container
instead. If you set it, change the container side of the mapping to match.

<a name="postgres"></a>

## Run it on a server against Postgres

The host needs PostgreSQL 16 or later: the store reads imported timestamps
with `pg_input_is_valid`, which PostgreSQL 16 added. The bundled service runs
PostgreSQL 18.

The host reads the Postgres URL from a mounted file, so the password stays out
of the Compose file and the container's environment. Only an image built from
the repository's `Dockerfile` can open a live Postgres URL. A development host
refuses one.

1. Create `deploy/secrets/` closed to other users, and write the password for
   the bundled Postgres service:

   ```sh
   mkdir -m 700 -p deploy/secrets
   openssl rand -hex 24 > deploy/secrets/postgres-password
   ```

2. Write the connection URL with the same password. The host is the
   `postgres` service:

   ```sh
   printf 'postgres://mimir:%s@postgres:5432/mimir\n' "$(cat deploy/secrets/postgres-password)" > deploy/secrets/database-url
   ```

3. Make both files readable inside the containers:

   ```sh
   chmod 644 deploy/secrets/postgres-password deploy/secrets/database-url
   ```

4. Start both services:

   ```sh
   docker compose -f deploy/compose.yaml -f deploy/compose.postgres.yaml up -d --wait
   ```

Compose mounts each secret file with its permissions from the server. The host
runs as the image's `bun` user, UID 1000, and Postgres reads its password as
its own user, so each file must be readable inside its container. The `700`
directory keeps the readable files private from other accounts on the server.
Git ignores `deploy/secrets/`, and the image build ignores it too.

To use a Postgres server you already run, remove the `postgres` service and
the `depends_on` entry from `compose.postgres.yaml`. Then write that server's
URL to `deploy/secrets/database-url`. The host creates or migrates the schema
on start.

The bundled service also listens on `127.0.0.1:5433` of the server, so
operator tooling on the same machine, such as a `pg_dump` backup job, can reach
the database. Mimir clients do not use it: the host is the only Mimir program
that opens Postgres, and a CLI reaches the board by
[pairing with the host](pairing.md#pair-the-cli-with-a-host). Set `MIMIR_POSTGRES_PORT` in
`deploy/.env` to use another port.

The database must exist and its user must own it. The host creates every
table itself. Keep the database on a private network: Mimir adds no
authentication beyond Postgres's own and no transport encryption of its own.
When the network is not trusted, set `sslmode` in the URL. The host hands the
URL to node-postgres unchanged, which reads it in pg-connection-string's
default mode:

- `verify-full` is the recommendation: the connection is TLS and the
  certificate is fully validated, CA and hostname. Add `sslrootcert=<path>`
  when the server uses a private CA.
- `verify-ca`, `require`, and `prefer` behave the same as `verify-full` in
  this mode, and node-postgres prints a deprecation warning for each of them.
- `no-verify` encrypts the connection but skips certificate validation.
- `disable` turns TLS off entirely.

The libpq distinctions between those modes (`verify-ca` skipping the hostname
check, `require` validating only with `sslrootcert`) apply only with
`uselibpqcompat=true` in the URL, which this guide does not recommend.

If the board already lives in a Postgres database, run the host against that
database. Write its URL to `deploy/secrets/database-url` as above; no export is
needed.

`MIMIR_DATABASE_URL` takes the URL directly, for a platform that injects it
as a variable. Setting both `MIMIR_DATABASE_URL` and
`MIMIR_DATABASE_URL_FILE` refuses startup.

## Reach it from another device

The container listens on every interface inside its network namespace.
The port mapping decides who outside the container can connect.

### Use tailscale serve

`tailscale serve` is the recommended way in. On the machine that runs the
container, proxy your tailnet's HTTPS name to the loopback port:

```sh
tailscale serve --bg 64647
```

The console is then at `https://<machine>.<tailnet>.ts.net/`, for devices on
the tailnet only. The tailnet needs MagicDNS and HTTPS certificates turned on.
Tailscale terminates TLS with a `ts.net` certificate, so the PWA installs and
works offline. Tailscale keeps the browser's `Host` header, so console writes
pass the cross-origin check. `tailscale serve reset` removes the proxy.

### Use a reverse proxy

A proxy that terminates TLS on the same machine forwards to the loopback port.
The proxy itself must listen only on the tailnet address, or it puts the
unauthenticated console on every network the machine is on. In this Caddy
example, `bind` holds the site to the machine's tailnet address:

```caddyfile
mimir.example.local {
	bind 100.64.0.7
	reverse_proxy 127.0.0.1:64647
}
```

A proxy that runs in its own container cannot reach the server's loopback.
Attach it to the host's Compose network, `mimir_default`, and forward to
`mimir:64647`. Publish the proxy container's ports on the tailnet address
only, such as `100.64.0.7:443:443`, not on every interface.

The proxy owns TLS. Authentication at the proxy does not widen the accepted
boundary, which stays the single-user tailnet. The proxy must forward the
browser's `Host` header, which Caddy does by default. A proxy that rewrites
`Host` to the upstream address makes the host refuse console writes.

### Publish on a network address

Publishing the port on a LAN or internet address opens the board to anyone who
can reach it, with no authentication. To listen on one address instead of every
interface, put the address in the mapping, such as the machine's tailnet
address (`100.64.0.7:8080:64647`). Plain HTTP on an address other than loopback
is not a secure context, so the console works as a page but does not install as
a PWA or keep offline reads.

## Check health

```sh
docker compose -f deploy/compose.yaml ps
curl --fail http://localhost:64647/health
```

A healthy response means the host opened and migrated the store at startup.
To check current access, run `mimir projects` from a paired CLI.
[Diagnose startup or connection errors](host-maintenance.md#diagnose-a-host-problem).

## Pair a device

<a name="pair-the-cli-with-a-host"></a>

[Pair the CLI](pairing.md) and approve its code in the console. For the
request and response formats, see the [host protocol](host-protocol.md).

A paired device reaches the whole board. To limit a remote agent to some
projects, [create an access grant](access-grants.md) instead, and
[connect the agent over MCP](remote-mcp.md).

## Configure the host

The host reads environment variables at startup. It ignores the CLI’s
`config.toml`. Invalid core settings prevent startup. Optional integrations
can stay off with a warning.

| Variable                  | Meaning                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `MIMIR_DATABASE_URL_FILE` | Read a Postgres connection URL from this file, such as a mounted secret.                 |
| `MIMIR_DATABASE_URL`      | Use this Postgres connection URL.                                                        |
| `MIMIR_DATA_DIR`          | The host's working directory, for every backend: the SQLite store when neither URL variable is set, SQLite's temporary files, and project clones. The image sets `/data`. |
| `MIMIR_URL`               | The console's public `http` or `https` origin, with no path.                             |
| `MIMIR_HOSTS`             | Turn on the Host allowlist: comma-separated bare hostnames. An empty value is allowed.   |
| `MIMIR_PORT`              | The port inside the container, `64647` by default.                                       |
| `MIMIR_T3_URL`            | Turn on the T3 Code integration: the T3 server's origin. See [Connect T3 Code](host-integrations.md#connect-t3-code). |
| `MIMIR_PUSH_CONTACT`      | Turn on Web Push notifications: a `mailto:` or `https:` contact for the push services. See [Turn on Web Push notifications](host-integrations.md#turn-on-web-push-notifications). |
| `MIMIR_SECRET_KEY_FILE`   | Read the 32-byte key that seals host secrets from this file, such as a mounted secret.   |
| `MIMIR_SECRET_KEY`        | The 32-byte key that seals host secrets, as base64 or base64url text.                    |
| `MIMIR_GIT_CREDENTIALS_FILE` | A git credential-store file for cloning private repositories. See [Clone private repositories](host-agents.md#clone-private-repositories). |
| `MIMIR_AGENT_TOKEN_FILE` | Turn on agent runs: a file that holds a `claude setup-token` token. The other `MIMIR_AGENT_*` settings are in [Set up agent runs](host-agents.md#set-up-agent-runs). |

By default the host answers any `Host` header. Setting `MIMIR_HOSTS` adds
optional protection against DNS rebinding: the host then answers only
`localhost`, `127.0.0.1`, `[::1]`, each listed name, and the host of
`MIMIR_URL`, and refuses every other name with a 403. List every name you
reach the console by, such as the `ts.net` name or the proxy's name. The log
names each refused hostname once. `MIMIR_URL` alone does not turn on the
allowlist.

Binding loopback does not stop DNS rebinding: a web page whose domain resolves
to `127.0.0.1` is same-origin with the host, and it sends its own name as the
`Host` header. Set `MIMIR_HOSTS` when the machine that runs the console's
browser also browses untrusted sites.

The host always refuses a browser write from another origin, with the
`forbidden_origin` error. The CLI and other clients that send no `Origin`
header pass.

Setting both `MIMIR_SECRET_KEY` and `MIMIR_SECRET_KEY_FILE` refuses startup.
A problem with the T3 or Web Push settings does not: the host starts, logs a
warning that names the setting, and that integration stays off until you fix
it. The host reads the key settings only when `MIMIR_T3_URL` or
`MIMIR_PUSH_CONTACT` is set.

The image's root file system is read-only in the Compose file, so SQLite has
no writable temporary directory of its own. The image sets `SQLITE_TMPDIR` to
`MIMIR_DATA_DIR` for the host and for `mimir-host`, unless you set
`SQLITE_TMPDIR` yourself. A large import stages artifact bodies in a temporary
table. Allow room for that table in addition to the restored store.
SQLite deletes its temporary files when it closes them. If you set
`SQLITE_TMPDIR`, name a writable directory on a volume, or a spilling query
fails with `disk I/O error`.

On Postgres, the host writes nothing to `MIMIR_DATA_DIR` at start. It creates
the directory's `clones` and `git` folders the first time it syncs a project's
clone.

## Optional features

- <a name="connect-t3-code"></a>[Connect T3 Code](host-integrations.md#connect-t3-code) to start threads from the console.
- <a name="turn-on-web-push-notifications"></a>[Turn on Web Push notifications](host-integrations.md#turn-on-web-push-notifications) for this browser.
- <a name="clone-private-repositories"></a>[Clone private repositories](host-agents.md#clone-private-repositories) for agent access.
- <a name="set-up-agent-runs"></a>[Set up agent runs](host-agents.md#set-up-agent-runs) to groom tasks.
- <a name="know-what-the-token-budget-counts"></a>[Check token accounting](host-agents.md#know-what-the-token-budget-counts) before changing limits.
- <a name="write-a-projects-daily-brief"></a>[Enable daily briefs](host-agents.md#write-a-projects-daily-brief) for individual projects.

## Maintenance

- <a name="administer-the-host-with-mimir-host"></a>[Administer the host with mimir-host](host-maintenance.md#administer-the-host-with-mimir-host)
- <a name="back-up-the-store"></a>[Back up or restore the store](host-maintenance.md#back-up-the-store)
- <a name="upgrade-the-host-and-its-paired-clis"></a>[Upgrade the host and its paired CLIs](host-maintenance.md#upgrade-the-host-and-its-paired-clis)
