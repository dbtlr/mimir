---
description: Run the Mimir host container on Docker Desktop or a server, reach it safely, check its health, administer it, upgrade it, and back up its store.
---

# Run the Mimir host

The host image, `ghcr.io/dbtlr/mimir-host`, carries the console, the Engine
endpoint at `/trpc`, and the store
([ADR 0035](../decisions/0035-tanstack-start-container-host.md)). It reads its
configuration from environment variables, migrates its store before it serves,
and needs no CLI installation. `deploy/compose.yaml` runs it over SQLite, and
`deploy/compose.postgres.yaml` layers Postgres on top.

## Keep the console on a single-user tailnet

The console requires no authentication. Any client that reaches its port can read and
write the whole board through console server functions. `/trpc` requires a paired
device token. The Host
allowlist and the cross-origin write check guard against hostile web pages,
not against people.

Publish the port on loopback only, as `deploy/compose.yaml` does, and reach it
from other devices through [`tailscale serve`](#use-tailscale-serve) on a
tailnet that only you use. Do not publish the port on a LAN or internet
address. Do not use `tailscale funnel`, which publishes to the internet.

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

## Run it on a server against Postgres

The host needs PostgreSQL 16 or later: the store reads imported timestamps
with `pg_input_is_valid`, which PostgreSQL 16 added. The bundled service runs
PostgreSQL 18.

The host reads the Postgres URL from a mounted file, so the password stays out
of the Compose file and the container's environment. Only an image built from
the repository's `Dockerfile` can open a live Postgres URL. A development host
refuses one
([ADR 0035](../decisions/0035-tanstack-start-container-host.md#the-image-owns-live-store-authority)).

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
   chmod 644 deploy/secrets/*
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
[pairing with the host](#pair-the-cli-with-a-host). Set `MIMIR_POSTGRES_PORT` in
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

## Configure the host

The host reads these variables at start and refuses startup with a message
that names an invalid one. It does not read the CLI's `config.toml`.

| Variable                  | Meaning                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `MIMIR_DATABASE_URL_FILE` | Read a Postgres connection URL from this file, such as a mounted secret.                 |
| `MIMIR_DATABASE_URL`      | Use this Postgres connection URL.                                                        |
| `MIMIR_DATA_DIR`          | The host's working directory, for every backend: the SQLite store when neither URL variable is set, and project clones. The image sets `/data`. |
| `MIMIR_URL`               | The console's public `http` or `https` origin, with no path.                             |
| `MIMIR_HOSTS`             | Turn on the Host allowlist: comma-separated bare hostnames. An empty value is allowed.   |
| `MIMIR_PORT`              | The port inside the container, `64647` by default.                                       |
| `MIMIR_T3_URL`            | Turn on the T3 Code integration: the T3 server's origin. See [Connect T3 Code](#connect-t3-code). |
| `MIMIR_PUSH_CONTACT`      | Turn on Web Push notifications: a `mailto:` or `https:` contact for the push services. See [Turn on Web Push notifications](#turn-on-web-push-notifications). |
| `MIMIR_SECRET_KEY_FILE`   | Read the 32-byte key that seals host secrets from this file, such as a mounted secret.   |
| `MIMIR_SECRET_KEY`        | The 32-byte key that seals host secrets, as base64 or base64url text.                    |
| `MIMIR_GIT_CREDENTIALS_FILE` | A git credential-store file for cloning private repositories. See [Clone private repositories](#clone-private-repositories). |
| `MIMIR_AGENT_TOKEN_FILE` | Turn on agent runs: a file that holds a `claude setup-token` token. The other `MIMIR_AGENT_*` settings are in [Set up agent runs](#set-up-agent-runs). |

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

On Postgres, the host writes nothing to `MIMIR_DATA_DIR` at start. It creates
the directory's `clones` and `git` folders the first time it syncs a project's
clone.

## Check health

`GET /health` returns `status`, `version`, `minClient`, and the supported `schema`
without a token or a store query. The host answers no request until its store has opened
and migrated, so a 200 means the store was usable at boot. It does not prove
that the store is reachable now. The image's Docker health check probes
`/health` over loopback every 10 seconds. `docker compose ps` shows the
result.

A configuration or store failure at boot exits the host process. With
`restart: unless-stopped`, Docker restarts the container repeatedly and
`up --wait` fails. `docker compose logs mimir` names the cause:

```text
host: startup refused: MIMIR_PORT must be an integer from 1 to 65535
```

To prove that the store answers now, read it through the Engine endpoint. This
request lists the active projects. It is a `GET` with a [superjson](https://github.com/flightcontrolhq/superjson)
input, so pass the input as a query parameter. Set `MIMIR_DEVICE_TOKEN` to a paired
device token and `MIMIR_CLIENT_VERSION` to the calling client's build version:

```sh
curl --fail --silent --show-error --get http://127.0.0.1:64647/trpc/projects \
  --header "Authorization: Bearer $MIMIR_DEVICE_TOKEN" \
  --header "x-mimir-version: $MIMIR_CLIENT_VERSION" \
  --data-urlencode 'input={"json":{}}'
```

A healthy host answers `200` with a body that starts `{"result":{"data":{"json":[`,
followed by the project list. A store the host cannot read answers `500`, which
`--fail` turns into a non-zero exit. The console's Record health page shows the
record findings that `mimir-host doctor` reports inside the host container.
The Loom CLI's remote `mimir doctor` checks client setup and connectivity instead.

The retired `/api` answers every method with `410` and a JSON body whose error
code is `gone` and whose hint names `/trpc`, so a stale probe such as
`curl --fail .../api/projects` fails instead of passing on the console's HTML.
Besides that tombstone, the host serves `/health`, `/auth/pairing/requests`, `/auth/pairing/poll`, `/trpc`, the console's
server functions under `/_serverFn`, and the console itself. The host guard
covers every one of them. Any other path under `/auth`, including the removed
`/auth/pairing/redeem`, answers `404` with a JSON body whose error code is
`not_found`.

## Pair a device

A client asks to pair, an operator approves the request on the host, and the
client polls until it collects its device token. Both pairing routes require
neither a bearer token nor a version header. Responses set
`Cache-Control: no-store`, and other methods return `405` with `Allow: POST`.

`POST /auth/pairing/requests` accepts JSON `{"device":"device-name"}`. The host
trims the name. A missing, empty, or non-string name, a name longer than 128
characters, a name with a control character, or a body that is not JSON
returns the same `400` body: `{"error":"invalid pairing request"}`. A valid
request returns:

```json
{
  "user_code": "XXXX-XXXX",
  "poll_secret": "poll-secret",
  "expires_at": "2026-10-20T12:10:00.000Z",
  "interval": 2
}
```

The client displays `user_code` for the operator and keeps `poll_secret` to
itself. A request is valid for ten minutes. A new request for the same device
replaces its pending or denied request. While the device has an approved
request that its client has not collected, a new request returns `409`:

```json
{
  "error": "this device has an approved pairing request awaiting collection",
  "hint": "deny or unpair the device on the host, or wait for the approval to expire"
}
```

Each request logs the device and the time,
never the code or the secret. After ten requests in a rolling ten minutes,
every new request returns `429` with `Retry-After` in seconds. The limit
covers the whole host and resets when the host restarts. Malformed requests,
`409` refusals, and store faults create nothing and do not count toward it.

The operator approves or denies the request on the host by its user code,
in the console (see [Pair devices from the console](#pair-devices-from-the-console))
or with [`mimir-host`](#administer-the-host-with-mimir-host). The code is read
case-insensitively, with the hyphen optional. Denying an approved request that
its client has not collected withdraws the approval, and the next poll answers
`denied`. Unpairing a device discards its requests, so an approval it has not
collected never mints a token. From a shell:

```sh
docker compose -f deploy/compose.yaml exec mimir mimir-host pending
docker compose -f deploy/compose.yaml exec mimir mimir-host approve K7QM-2P9D
```

`POST /auth/pairing/poll` accepts JSON `{"poll_secret":"poll-secret"}`. Poll
every `interval` seconds. Each answer is a `200` with a `status`:

| `status` | Meaning |
| --- | --- |
| `pending` | The operator has not decided. Poll again. |
| `approved` | The body also holds `device` and `token`. The request is consumed. |
| `denied` | The operator denied the request. The request is consumed. |
| `expired` | The request expired, was consumed, or never existed. |

The first approved poll returns the token once. It also revokes the device's
earlier token, so pairing again rotates it. If that answer is lost in transit,
pair the device again: its earlier token was already revoked at mint. A body without a string
`poll_secret` returns `400` with `{"error":"invalid pairing poll"}`. Polls are
not rate limited.

A credential-store fault on either route returns a generic `500` with
`Cache-Control: no-store`. The fault log records the event and time without
driver details, codes, or secrets.

Every `/trpc` procedure, including `console.*`, requires `Authorization: Bearer`
with an active device token. The host guard runs first, then the version window,
then the bearer check. Console server functions use the local Engine and require
neither header. See [ADR 0038](../decisions/0038-device-pairing-and-the-version-window.md)
for the credential lifecycle and compatibility window.

### Pair the CLI with a host

`mimir pair` files the request, shows the code to approve, waits for the
decision, and then saves the result. It needs no config, and it repairs a
broken `[host]` or credentials file:

```sh
mimir pair http://mimir.example.ts.net:64647
```

```text
pairing code K7QM-2P9D
approve with mimir-host approve K7QM-2P9D on the host
or open http://mimir.example.ts.net:64647/pair?code=K7QM-2P9D
the request expires at 2026-10-21 14:32 EDT
Waiting for approval
[ok] paired as laptop with http://mimir.example.ts.net:64647 (host 0.26.0)
```

The code, approval command, console link, and expiry go to stderr. The final
line goes to stdout. With `-f json` or `-f jsonl`, stdout holds one record,
`{"device":"laptop","origin":"http://mimir.example.ts.net:64647","host_version":"0.26.0"}`.
The command never prints the device token.

- **The URL.** Only its origin is used. In a terminal, omit it to be asked.
  Elsewhere, a missing URL is a usage error.
- **`--device <name>`.** The name this machine pairs as, sent as given. Without
  it, the name is the first label of the hostname, lowercased: `Laptop.local`
  pairs as `laptop`.
- **The wait.** The CLI polls at the interval the host states, held between 1
  and 60 seconds. While the host answers, only its own `denied` and `expired`
  end the wait; the CLI's clock plays no part, so a clock that is off does not
  end it early. The expiry the CLI shows is the host's stated time left,
  counted from when the request was filed. A poll that cannot reach the host is
  noted once on stderr, and the wait goes on until that time passes. A denied or
  expired request, a definite error, and Ctrl-C end the run without writing
  anything. Ctrl-C also stops a poll in flight. A poll that returns the
  approval is always saved, even if Ctrl-C landed while it was in flight.
- **A lost approval.** Collecting the token revokes the device's earlier one on
  the host. When polls fail and the next host answer is `expired`, or the
  failures last until the request would have lapsed, with no `pending` answer
  between, the approval may have been collected before the connection failed.
  The CLI then says so and asks you to run `mimir-host unpair <device>` on the
  host and pair again. A host that keeps answering `pending` is given up on a
  minute after the request would have lapsed.
- **A config it cannot edit.** A `config.toml` that is not valid TOML, or that
  holds `host` as an inline table or dotted key, refuses before the request is
  filed, so no approval is wasted. It also refuses a `config.toml`, or a
  config or credentials directory, that this user cannot write, naming the
  path.
- **What it writes.** After approval, `credentials.toml` (mode `0600`) and then
  `[host] url` in `config.toml`. The edit keeps comments and other settings.
- **Pairing again.** The same origin replaces both files and rotates the token,
  with no question. A different origin asks "Replace the pairing with
  `<origin>`?" in a terminal, before it files a request. `--yes`, `--no-input`,
  or a run outside a terminal skip the question and warn on stderr that the
  device stays paired on the old host until `mimir-host unpair <device>` runs
  there. Both name the device the old host knows, from the recorded
  credentials.
- **`--no-input`.** Asks no questions, so a script never blocks. `-y` or
  `--yes` answers the replacement question.
- **A local store.** A `config.toml` with `[store]` makes `mimir pair` refuse and
  write nothing. Pairing would leave that board behind. If `[store]` names
  Postgres, the CLI cannot export it: run the host against that database (see
  [Run it on a server against Postgres](#run-it-on-a-server-against-postgres)),
  remove `[store]` from `config.toml`, and run `mimir pair`. If `[store]` names
  SQLite, export it with `mimir store export board.json`, import it on the host
  as described in [Back up the store](#back-up-the-store) with
  `mimir-host store import - --apply`, remove `[store]`, and run `mimir pair`
  again. The command never removes `[store]` itself. [Move a CLI-only install to a host](move-to-a-host.md)
  walks through each step.
- **`--leave-local-board`.** A default install keeps its board in `store.sqlite`
  in the data directory, with no `[store]`. `mimir pair` refuses while that file
  holds a project, archived projects included, and writes nothing. The steps are
  the same as for `[store]`, ending with
  `mimir pair <origin> --leave-local-board`. The flag does not lift the `[store]`
  refusal, and `--yes` does not imply it. An absent or empty `store.sqlite`
  needs no flag, and an install that already names a host re-pairs without
  the check. The old store is not changed.

The CLI checks `/health` and its version window before it files a request, and
refuses with the remedy (update this CLI, or update the host first) when it is
outside.

### Pair devices from the console

The console approves and unpairs devices without a shell on the host.

1. Open `/pair` in the console. A `?code=` in the URL, as `mimir pair` prints it,
   fills the code in.
2. Check that the code matches the one the device's terminal shows. The page
   then shows the device name, when the request was filed, and when it expires.
   A code that is wrong, already used, or expired gets one message: "No waiting
   request has this code."
3. Select **Approve** or **Deny**. When the device is already paired, the page
   warns that approving replaces its token. After approval, the device finishes
   pairing on its next poll.

`/settings/devices` lists the requests that are waiting and the devices that are paired,
with when each was last used. A request's code is stored hashed, so the list
cannot show it. Decide on `/pair` with the code the device displays. Select
**Unpair** on a paired device and confirm to revoke its token at once. The
device must pair again to regain access.

## Connect T3 Code

The host can connect to one T3 Code
server and reach the T3 systems linked to it. The connection's access token is
stored in the store, encrypted under a secret key that you keep outside it.

1. Generate a secret key and store it where your deployment keeps secrets:

   ```sh
   openssl rand -base64 32
   ```

2. Set these variables on the host, then restart it:
   - `MIMIR_T3_URL`: the T3 server's origin, such as
     `https://asgard.tail1234.ts.net`. Use HTTPS, or HTTP on a loopback name.
     It must be the origin T3 reports as its own address.
   - `MIMIR_SECRET_KEY_FILE`, naming a mounted file that holds the key, or
     `MIMIR_SECRET_KEY` with the key itself. Prefer the file: container
     inspection shows environment values.
   - `MIMIR_HOSTS`, to turn on the Host allowlist. An empty value is allowed.
   - `MIMIR_URL`, as an HTTPS origin, unless you open the console only on
     loopback. T3 returns the browser only to an HTTPS or loopback address.

3. Open **Settings**, then **Connections** (`/settings/connections`), in the console. The **T3 Code** card shows the connection's
   state. When a setting is wrong, the card names it.
4. Select **Connect T3**. On T3's screen, approve the connection and pick full
   access if threads that Mimir launches should run without approval prompts.
   T3 returns you to `/settings/connections`, which reports the outcome.

A connection lasts 30 days. When it expires, or T3 stops accepting it, the
card says so: select **Reconnect T3** and approve again. Changing the secret
key makes the saved connection unreadable, and the card asks you to connect
again.

## Turn on Web Push notifications

The host can send a notification to each browser that subscribed to it when
something needs you. A push carries the record's title and a short text, and
opening it opens the record in the console. The host signs each push with a
key that it stores in the store, encrypted under the secret key.

Set these variables on the host, then restart it:

- `MIMIR_PUSH_CONTACT`: a contact the push services can reach if your host
  misbehaves. Use a `mailto:` URL with one address, such as
  `mailto:you@example.net`, or an `https:` URL whose host is not this
  machine: not `localhost` or a name under it, not an address in
  `127.0.0.0/8`, and not `0.0.0.0` or `[::1]`.
- `MIMIR_URL`, as an HTTPS origin. A notification opens this address. HTTP
  is allowed only on a loopback name, for a development host.
- `MIMIR_HOSTS`, to turn on the Host allowlist. An empty value is allowed.
- `MIMIR_SECRET_KEY_FILE` or `MIMIR_SECRET_KEY`, as for
  [T3 Code](#connect-t3-code). Both integrations use the same key.

Then open the console in each browser and go to Settings › Notifications. Turn
on subscribes that browser; Send test notification checks that it arrives. The
page lists every subscribed browser. Each other browser can be tested or
removed, and one subscribed under an old key can only be removed. On an
iPhone or iPad, open the console from the Home Screen first. Open the console
at the address `MIMIR_URL` names: the host refuses a subscription from any
other.

When a setting is missing or wrong, the host still starts. It logs one
warning for each problem, naming the setting but never its value, and sends
no notification until you fix the setting and restart.

Changing the secret key makes the stored signing key unreadable. The host
then sends nothing until you restore the old secret key. If the old value is
lost, use Reset push key on the Notifications page. A reset replaces the
signing key, so every device stops receiving notifications until its console is
opened again, and each browser then subscribes again by itself. A browser that
does not report its subscription's key, and that turned notifications on
before the console stored that key, can stay Off after its console is
reopened; tap Turn on there.

## Clone private repositories

The image carries git, and the host can keep a clone of each project's
repository in `MIMIR_DATA_DIR`
([ADR 0041](../decisions/0041-agent-runtime-on-the-host.md#the-host-syncs-clones-the-agent-never-runs-git)).
Each clone has two directories:

- `clones/<PROJECT_KEY>` holds the checked-out files that agent runs
  read. It contains no `.git`.
- `git/<PROJECT_KEY>` holds the clone's git directory. It sits beside
  `clones`, outside every checkout, and only the host's own git calls write it.

Each sync empties the checkout, then checks the remote's default branch out
into it, so nothing left in the checkout since the last sync survives. The host syncs a
project's clone before each agent run and creates no clone otherwise. The host fetches the project's remote over HTTPS only, as
`https://<host>/<path>.git`. A remote that needs SSH or a port other than 443
is not supported, and a project without a remote has nothing to clone.

You can set up the credentials setting now: the host checks it at startup and
warns about a problem, as described below.

Public repositories need no setup. For a private repository, give the host a
credential for that repository:

1. Write a file in git's credential-store format, one line for each
   repository. The path must match the remote's path, with `.git` at the end:

   ```text
   https://<user>:<token>@github.com/owner/repo.git
   ```

   Use a token with read access to that repository only. Percent-encode a
   user or token that holds `@`, `:`, or `/`.

2. Mount the file into the container and set `MIMIR_GIT_CREDENTIALS_FILE` to
   its path, such as `/run/secrets/git_credentials`. The host runs as UID
   1000, so the file must be readable by that user.

The host reads the file with `credential.useHttpPath`, so a credential is sent
only to its own repository, and a redirect to another host never carries it.
If a project's remote changes, its credential does
not follow it. The host only reads the file: git never writes to it, and the
credential is never copied into a clone's configuration, its URL, or the log.
The host reads the file again each time it syncs a clone, so replacing it
takes effect without a restart.

When `MIMIR_GIT_CREDENTIALS_FILE` is set but the file is missing or
unreadable, the host starts and logs a warning that names the setting. It then
clones without credentials: public repositories still sync, and a private
repository's sync fails with a message that names the setting.

## Set up agent runs

Agent runs let the host run a Claude agent against one task of its own
board, such as grooming a `todo` task. The host runs the agent itself, on
your own Claude subscription, as personal automation for the operator who
deploys it (ADR 0041). Once it is set up, a `todo` task's page shows a
**Groom with agent** card. When the setup has a problem, such as a missing
setting, a refused token, or Claude Code managed settings on the host, the
card names the problem; it is absent only while `MIMIR_AGENT_TOKEN_FILE` is
unset. The host checks the settings at startup and again before each run.

Use a token from a personal Claude plan. A token from a Team or Enterprise
organization makes Claude Code apply that organization's server-managed
settings to every run, and the host cannot detect or turn them off.

1. On a machine where you are signed in to Claude Code, run
   `claude setup-token` and save the token it prints in a file.
2. Mount the file into the container and set `MIMIR_AGENT_TOKEN_FILE` to its
   path, such as `/run/secrets/agent_token`. The host runs as UID 1000, so the
   file must be readable by that user.
3. Set `MIMIR_HOSTS`. Agent runs stay off without Host filtering.
4. Give `MIMIR_DATA_DIR` a writable directory. Each run keeps its Claude Code
   configuration and temporary files there, under `agent/runs/`. The host
   deletes a run's directory when the run ends, so it keeps no transcripts.

The host reads the token file at each use, so to rotate the token, replace
the file. The console never accepts a token; the Groom with agent card shows
the file's age. A `setup-token` token lasts one year.

When `MIMIR_AGENT_TOKEN_FILE` is set but the file is missing, unreadable, or
empty, or when `MIMIR_HOSTS` is unset or `MIMIR_DATA_DIR` is not writable, the
host starts and logs a warning that names the setting, and agent runs stay off
until it is fixed. When the API refuses the token, agent runs stay
disconnected until you replace the file, and the card shows the refused
file's age.

These settings tune agent runs. Each one is optional. A value that is not
valid logs a warning that names the setting, and the host uses the default.

| Variable | Meaning | Default |
| --- | --- | --- |
| `MIMIR_AGENT_DAILY_TOKENS` | The tokens agent runs may process in one day, counting input, cache reads, cache writes, and output across every model. | `10000000` |
| `MIMIR_AGENT_RUN_TOKENS` | The tokens the host reserves for one run when it starts, and the estimate at which it stops the run. A run's final usage total can still be higher; see [Know what the token budget counts](#know-what-the-token-budget-counts). A value above the daily budget warns, and the host uses the daily budget. | `4000000` |
| `MIMIR_AGENT_MAX_TURNS` | The most turns one run may take. | `50` |
| `MIMIR_AGENT_BUDGET_TIMEZONE` | The IANA time zone whose midnight starts a new budget day, such as `America/New_York`. Case does not matter: `utc` is stored as `UTC`. A UTC offset such as `+05:00` is not valid. | `UTC` |
| `MIMIR_AGENT_MODEL` | The model a grooming run asks for. | `claude-opus-5-5` |
| `MIMIR_AGENT_BRIEF_MODEL` | The model a brief run asks for: the writer of a project's daily brief. | `claude-fable-5-2` |
| `MIMIR_AGENT_BRIEF_HOUR` | The time of day, `HH:MM` in 24-hour time, from which the morning's brief pass runs. | `07:00` |
| `MIMIR_AGENT_BRIEF_TIMEZONE` | The IANA time zone of `MIMIR_AGENT_BRIEF_HOUR`, read as `MIMIR_AGENT_BUDGET_TIMEZONE` is. The brief writer's day follows it too: the date its prompt gives and the packed page it reads. An invalid value falls back to the budget's time zone. | The value of `MIMIR_AGENT_BUDGET_TIMEZONE` |
| `MIMIR_AGENT_CLAUDE_PATH` | The Claude Code executable a run starts. The image sets it to `/usr/local/bin/claude`, the Claude Code release the host's Agent SDK is pinned to. A path that is not an executable file turns agent runs off with a warning. | The SDK's own executable |

A grooming run reads only the project's clone and reaches the board only
through its run grant: reads within the task's project, and notes, a grooming
state, and planning artifacts on the run's own task. It has no shell, write,
or web tools. It may start read-only subagents, but never in the background.
A brief run reads the project's board and nothing else: no clone, no files,
no subagents, and no writes.

### Know what the token budget counts

The host keeps its own count of the tokens agent runs process, because a
`setup-token` token cannot read your plan's limits. A token is any input,
cache read, cache write, or output token, on any model a run uses: the
model you set, its subagents, and Claude Code's own background calls on
other models.

- **The day.** A budget day starts at midnight in
  `MIMIR_AGENT_BUDGET_TIMEZONE` and resets at the next midnight there. A run
  counts against the day it started in.
- **Starting a run.** The host reserves `MIMIR_AGENT_RUN_TOKENS` for the run.
  It refuses the run unless the day's usage plus that reservation fits
  `MIMIR_AGENT_DAILY_TOKENS`. The check and the reservation are one database
  transaction, so two starts at once, even from two hosts sharing a store,
  cannot both fit a budget that only one fits.
- **While a run works.** The host estimates the run's usage from the main
  agent's streamed usage, plus an allowance for each turn's output and a
  400,000-token allowance for each subagent it starts. It refuses a subagent
  whose allowance does not fit the run's reservation, and it stops the run
  when the estimate reaches the reservation. A run also stops after
  `MIMIR_AGENT_MAX_TURNS` turns.
- **When a run ends.** A run that ends with Claude Code's usage total counts
  that total, which can be less or more than its reservation; a total past
  the estimate is named in the run's outcome. A run that ends without a
  total, because the host stopped it, it crashed, or its host stopped, counts
  its reservation or its streamed usage, whichever is larger. A run whose
  clone failed to sync counts nothing.

The host refuses to start a run, and says why, when:

- agent runs are not set up, or the API refused the token;
- Claude Code managed settings are present, such as
  `/etc/claude-code/managed-settings.json`, because they would apply to the
  run (the image carries none);
- the task is not a `todo` task in the project, or the project has no remote;
- another run is running, because the host runs one at a time;
- the day's budget cannot cover the run's reservation. The refusal names the
  time the budget day resets. To run sooner, wait for the reset or raise
  `MIMIR_AGENT_DAILY_TOKENS`.

A clone that fails to sync is not a refusal. The run has already started, so
it ends as a failed run whose outcome names the reason the sync failed.

A host that stops while a run is running leaves the run's record behind.
After two minutes without a heartbeat from its host, the run shows as stale,
and the next host start or run start marks it interrupted. It then counts as
a run that ended without a total.

### Groom a task with an agent

1. Open a `todo` task's page. The **Groom with agent** card sits above the
   description and shows the model, the day's budget with the run's
   reservation, and the token file's age.
2. Select **Groom with agent**. The card, and the work page's Now section,
   show the run and its token use while it works.
3. Read the agent's notes in the task's timeline when the run ends. The agent
   checks the description against the code, cites files and lines, and sets
   the task's grooming: **groomed**, or **needs answers** with each question
   and a recommended answer. It never changes the task's status.

When a run cannot start, the card says why, using the reasons above. Managed
settings on the host show on the card before you select anything, with their
paths. A run that failed shows its outcome on the card, with **Try again**. A
stale run on the task shows that it stopped reporting, with **Try again**,
because a new start marks it interrupted; a stale run on another task does
not block a start. To set the remote a project needs, run
`mimir update <KEY> --remote <url>`.

### Stop a running agent run

1. Select **Stop** in the running card's header, or the stop icon on the
   run's row in the work page's Now section.
2. Select **Stop run** in the confirm. **Keep running** closes it and changes
   nothing.

The agent finishes the step it is on and then stops, usually within seconds.
The card reads **Stopping the agent** until the run closes, and then **You
stopped this run**, with the tokens it used. The run is charged what it
really used. If it has not stopped after 5 minutes, the host aborts it, and
it counts its reservation or its streamed usage, whichever is larger. A run
stopped before it reached the agent, during its clone sync, is charged
nothing. Notes the agent already wrote stay on the task.

Only the host process that started a run can stop it. During a deploy, while
an old container still runs a run, the new one shows no **Stop** for it; that
run finishes, or stops reporting and is interrupted by the next start.

### Write a project's daily brief

A brief run writes one project's daily brief. The writer reads the project's
packed page and may open records on that project's board to check a claim.
It cannot change the board. The host checks the brief it returns and saves it
as the project's latest brief.

The host writes briefs on its own each morning (see
[The morning's briefs](#the-mornings-briefs)). To write one now:

1. Turn the project's brief switch on: `mimir update <KEY> --briefed`.
2. On the project's **Brief** tab, select **Refresh**. Or, inside the host
   container, run `mimir-host brief run <KEY>`. The command
   waits for the run and prints its outcome:

   ```text
   ✓ wrote the brief for MMR: succeeded: saved MMR-b3 with 2 pieces (31 turns; settled 2410000 tokens)
   ```

   Ctrl-C, or SIGTERM to the command, stops the run. The writer finishes the
   step it is on, the run closes as cancelled, saves nothing, and is charged
   what it really used. The command waits for that, up to the 5-minute grace
   period a stopped run has; a second Ctrl-C quits at once and leaves the run
   to be interrupted later.

A brief run takes the one running slot and the daily budget that grooming
runs use, and it reserves `MIMIR_AGENT_RUN_TOKENS` like any other run. It may
take up to 60 turns and 20 minutes; a run past either limit stops. A brief run
is refused for an unknown or archived project and for a project whose switch
is off. A run that fails, runs out of time, or returns a brief that the host's
checks refuse saves nothing. The project's latest brief stays as it was, the
command exits 1, and the run's outcome lists each failed check. While a brief
run holds the slot, the **Groom with agent** card says that an agent is
writing that project's brief.

The **Brief** tab shows a run while it writes, and holds **Refresh** while the
switch is off, the page is offline, or another run holds the slot. When the
project's latest brief run did not finish, a banner over the brief says why
and offers **Try again**, which starts a run as **Refresh** does.

#### The morning's briefs

Once a day, from `MIMIR_AGENT_BRIEF_HOUR` in `MIMIR_AGENT_BRIEF_TIMEZONE`,
the host starts a brief run for each project that is due, one at a time. A
project is due when its switch is on, it is not archived, and it has no brief
yet or has changed since its latest brief's page was read. A change is
anything the brief reads: tasks and the rest of the work tree, their
transitions and notes, seeds, artifacts, scratchpads, decisions, and
deliveries with their events. A change to the project's own settings, its
brief switch included, does not count, and neither does the brief itself.

- **One pass a day.** The host records each day's pass in the store before it
  starts a run, so a restart later that day, or a second host on the same
  store, runs no second pass.
- **A missed hour.** A host that was down at the hour runs the day's pass
  when it starts.
- **The database clock.** The host reads the hour from the database's clock,
  as it judges run liveness, so a host with a skewed clock runs the pass at
  the same time as any other.
- **When runs cannot start.** While agent runs are not set up, or Claude Code
  managed settings are present on the host, the day's pass waits and runs
  once runs can start. While another run holds the slot, the pass
  waits for it. A refused project is skipped; a refusal of the runtime, such
  as a spent daily budget, ends the pass, and each is logged.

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
| `doctor [-s KEY]` | Reports the record-health findings that the console shows. Exits 0 after a scan. |
| `brief run <KEY>` | Writes the project's daily brief now as a brief run, waits for it, and prints what it saved. Exits 1 with the reason when it saves nothing. See [Write a project's daily brief](#write-a-projects-daily-brief). |
| `store export <file\|->` | Writes the transfer document. Refuses to overwrite a file. |
| `store import <file\|-> [--apply] [--resume]` | Reads a transfer document. A preview unless `--apply`. |

Codes are stored hashed, so `pending` cannot show them: read the code from the
device. Listings print a table on a terminal and JSON when piped, and `-f`
picks a format. `docker compose exec` gives the command a terminal, so pass
`-T` or `-f json` when you pipe its output. `mimir-host` has no `store upgrade`.

## Read an error from the Engine endpoint

A refused `/trpc` call carries the Mimir error under
`error.json.data.mimirError`, with its `code`, `message`, and optional `hint`.
An internal failure sets `mimirError` to `null`, so a client checks for it
before reading the code. The code maps to an HTTP status:

| code         | HTTP status |
| ------------ | ----------- |
| `validation` | 400         |
| `not_found`  | 404         |
| `conflict`   | 409         |
| `invariant`  | 500         |
| `internal`   | 500         |

A missing, malformed, unknown, revoked, or rotated bearer token returns `401`,
with `error.json.message` set to `unauthorized`, `error.json.data.code` set to
`UNAUTHORIZED`, and `mimirError: null`.

`invariant` is the broken-store signal: the store raises it when its own
consistency guarantees fail, such as a missing schema or one that does not match
the host. The message says what failed and the remedy line says what to do.
`conflict` is an ordinary state clash, such as a duplicate key or a write
refused because the state already moved. Adjust the request instead of
repairing the store. A `400` is an ordinary refusal of a malformed request.
`internal` carries `mimirError: null`: the response says only `the request did
not complete` and hints `run 'mimir-host doctor' inside the host container`, and the host log carries the detail.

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

1. Set the new `MIMIR_VERSION`, then pull and restart:

   ```sh
   docker compose -f deploy/compose.yaml -f deploy/compose.postgres.yaml pull mimir
   docker compose -f deploy/compose.yaml -f deploy/compose.postgres.yaml up -d --wait
   ```

   The host applies the release's migrations before it serves. Its log lists
   each one.

2. Update every CLI paired with the host with `mimir self-update`.

A CLI outside the host's version window is refused until you update it
([ADR 0038](../decisions/0038-device-pairing-and-the-version-window.md)).
The host migrates its own store at startup. The host never downgrades. An image older than the schema refuses startup and asks you
to update the image.

## Build a staging image for one main commit

A staging deployment can follow main more closely than the release channels.
The `staging-image.yml` workflow builds the host image for one main commit,
including a commit that no prerelease built. Start it with the full SHA:

```sh
gh workflow run staging-image.yml --repo dbtlr/mimir --ref main -f sha=<full sha>
```

The run is named `staging image <full sha>`. It publishes
`ghcr.io/dbtlr/mimir-host:sha-<full sha>` for linux/amd64 and writes the
image's digest to the run summary. Deploy by that digest. The image reports the
commit's development version, such as `0.32.0-next`, and its
`org.opencontainers.image.revision` label is the SHA.

- A SHA that is not 40 lowercase hexadecimal characters, or that main does not
  reach, fails before anything builds.
- A second run for the same SHA reuses the published image when its revision
  label matches and it has linux/amd64. An existing `sha-` tag that fails either
  check fails the run and stays as it is. Runs for one SHA wait for each other.
- A `sha-` tag is a build address, not a release: its version matches no CLI
  release.
- The workflow never moves `latest`, `next`, or a version tag, and publishes no
  GitHub Release or CLI binary.
- The workflow does not check the commit's CI. Choose a commit whose checks
  passed.

## Back up the store

Export the store from the host with `mimir-host`, on either backend. `-T`
keeps the transfer document's bytes off a terminal. The shell creates the
output file before the export runs, so write to a partial file and give it a
new name only when the export succeeds. An earlier backup is never truncated:

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store export - > board.json.partial \
  && mv board.json.partial "board-$(date +%Y%m%d-%H%M%S).json"
```

The export is one backend-neutral document with ids, sequences, and
timestamps intact. It carries no device tokens, so devices pair again with a
new host. To restore it, start a host on an empty store, preview the import,
and then apply it:

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - < board-20261020-120000.json
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --apply < board-20261020-120000.json
```

A SQLite store can also back up as a copy of its volume, which keeps the
device tokens. Stop the host so the database is closed, copy the volume, and
start the host again:

```sh
docker compose -f deploy/compose.yaml stop mimir
docker run --rm -v mimir_data:/data:ro -v "$PWD":/backup alpine tar -czf /backup/mimir-data.tgz -C /data .
docker compose -f deploy/compose.yaml start mimir
```

Do not copy `store.sqlite` while the host runs. To restore, stop the host,
extract the archive into the volume, and start the host:

```sh
docker compose -f deploy/compose.yaml stop mimir
docker run --rm -v mimir_data:/data -v "$PWD":/backup alpine sh -c 'rm -f /data/store.sqlite* && tar -xzf /backup/mimir-data.tgz -C /data && chown -R 1000:1000 /data'
docker compose -f deploy/compose.yaml start mimir
```

## Source

`deploy/compose.yaml` and `deploy/compose.postgres.yaml` (the examples),
`Dockerfile` (the image, its `/data` volume, and its health check),
`packages/host/src/server/config.ts` (the variables),
`packages/host/src/server/host.ts` (store open and migration),
`packages/host/src/server/lifecycle.ts` (the guards and startup refusal),
`packages/host/src/server/guard.ts` (the Host allowlist and the cross-origin write
check), `packages/host/src/server/pairing.ts` (the pairing routes and their limit),
`packages/core/src/tokens.ts` (pairing requests and device tokens),
`packages/host/src/admin/` (`mimir-host`),
`packages/wire/src/server.ts` (the `/trpc` error mapping),
`packages/host/src/start-routes/health.ts` (`/health`).
