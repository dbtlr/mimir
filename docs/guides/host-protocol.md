# Host HTTP endpoints

[Run the Mimir host](host.md) · [All guides](README.md)

For normal setup, [pair a CLI from the console](pairing.md).
These examples describe the requests a client sends to the host.

## Health and store access

`GET /health` returns `status`, `version`, `minClient`, and the supported `schema`
without a token or a store query. The host answers no request until its store has opened
and migrated, so a 200 means the store was usable at boot. It does not prove
that the store is reachable now. The image's Docker health check probes
`/health` over loopback every 10 seconds. From the repository root, run
`docker compose -f deploy/compose.yaml ps` to see the result.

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

A write through `/trpc` stores the verified device as the
[caller](../schema/history.md#callers) on each history row it creates. A request
cannot name its own caller.

The host guard covers the console, its server functions under `/_serverFn`,
`/health`, `/trpc`, `/mcp`, `/device/mcp`, and the authentication routes.

- `POST /auth/pairing/requests` and `POST /auth/pairing/poll` handle device pairing.
- `GET /auth/t3/callback` receives the browser redirect when you
  [connect T3 Code](host-integrations.md#connect-t3-code). Other methods,
  including `HEAD`, return `405` with `Allow: GET`.
- Other paths under `/auth`, including the retired `/auth/pairing/redeem`,
  return `404` with the JSON error code `not_found`.
- Every path under `/.well-known/` returns the same `404` and code. The host has no
  sign-in for an MCP client to discover.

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
in the console (see [Pair devices from the console](pairing.md#pair-devices-from-the-console))
or with [`mimir-host`](host-maintenance.md#administer-the-host-with-mimir-host). The code is read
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
neither header. The client must be at least as new as the host’s
`minClient`. Its major and minor version pair cannot exceed the host’s.
A newer patch on the same minor is allowed.

## Serve remote agents over MCP

`/mcp` speaks MCP over Streamable HTTP to clients that hold an
[access grant](access-grants.md). To connect one, follow
[Connect a remote agent over MCP](remote-mcp.md). `/device/mcp` is the same endpoint for
paired devices: `mimir mcp` is a stdio server that sends each request there once. A
device's token has the authority of a `manage` grant and can also record
[task and group agreements](../output/agreements.md). Its writes carry
`device:<name>`, from the token the host verified.

Each path refuses the other's kind of token. The rest of this section holds for both.

The host guard runs first, then the token check, before the host reads the body.
A request without a live token of the path's kind returns `401` with `WWW-Authenticate: Bearer` and
one body, whatever is wrong with the credential and whatever the method:

```json
{
  "error": {
    "code": "unauthorized",
    "hint": "send the token of a live access grant as Authorization: Bearer <token>; the operator creates one on the host",
    "message": "unauthorized"
  }
}
```

At `/device/mcp`, the `hint` asks for a paired device's token instead.

The endpoint keeps no session. It sends no `Mcp-Session-Id`, ignores one it
receives, and checks the token again on each request, so the next request after a grant is
revoked or a device is unpaired returns `401`. It answers each `POST` that holds a request with one JSON
body, and a `POST` that holds only notifications with `202` and no body. It
opens no event stream. With a token the path admits, any other method returns `405` with `Allow: POST`. A
body over 1 MiB returns `413`. Responses set `Cache-Control: no-store`.

`tools/list` returns the [tools](remote-mcp.md#what-the-agent-can-do) the grant's
level can use: 8 for `read`, 20 for `write` and `manage`. For `manage`, three of them
list more fields and actions. Paired clients get a 21st tool, `agree`. A tool that covers several operations
takes the operation's name in `action`, or in `kind` for `list` and `type` for
`create`. `get`, `projects`, and `edit` choose the operation from the other
fields, such as the kind of ID. The listed schema is one flat object with every
field any of the operations takes. For a tool with `action`, `kind`, or `type`, each
description names the operations that take the field. The Engine parses the rest of the arguments under the chosen
operation's own schema, so a field it does not take is refused. An instant, such
as `since` or `expectedUpdatedAt`, is a string with a zone.

`get` shows stored text exactly as it is stored, control characters included, so
an agent can send back what it read. The rows of `list`, `next`, `search`, `tree`, and
`overview` are for reading: they put a title on one line, collapse its spaces, and quote a
tag that holds a space. A client that prints answers to a terminal must
escape them.

An answer is text in `content`, with no `structuredContent`:

```json
{
  "content": [{ "type": "text", "text": "[ok] started ENG-2\nENG-2\n  type       task\n…" }]
}
```

A scratchpad's `updated at` is the exact value its next write sends as
`expectedUpdatedAt`, in UTC whatever the `timeZone`.

A refused call is a tool result with `isError: true`. Its text is the message and
the hint, and its `structuredContent` holds them with the code:

```json
{
  "failure": {
    "code": "validation",
    "hints": ["ask the operator for a grant with write access"],
    "message": "this access grant is read-only; nothing was written"
  }
}
```

The codes and messages are the ones [`/trpc` gives](#read-an-error-from-the-engine-endpoint),
`internal` included. A tool words four refusals itself, as `validation`: an action
it does not have, a field its answer could not honor, an instant it cannot read, and
a time zone it does not know. `help`
answers `not_found` for a tool or an action that does not exist. A name that is not a
tool is a JSON-RPC error, `-32602`.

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

A missing, malformed, unknown, revoked, or rotated bearer token, or an
[access grant](access-grants.md)'s token, returns `401`,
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
`packages/host/src/server/mcp.ts`, `mcp-tools.ts`, and `mcp-listing.ts` (`/mcp` and `/device/mcp`),
`packages/host/src/start-routes/health.ts` (`/health`).
