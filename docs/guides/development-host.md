# Test the host on PostgreSQL or another device

[Development sandboxes](development-sandboxes.md) · [All guides](README.md)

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
secret key ([Turn on Web Push notifications](host-integrations.md#turn-on-web-push-notifications)):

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
[Smoke-test a CLI build](development-sandboxes.md#smoke-test-a-cli-build)) and approve it in the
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
