---
description: Give a remote agent access to some projects, read-only or with writes, and take it back.
---

# Give a remote agent access to some projects

[Run the Mimir host](host.md) · [All guides](README.md)

An access grant is a named token for a remote MCP client. It reaches only the
projects you name, at one level: `read` or `write`. Use one grant per agent, so
history shows which agent changed the state, parent, or dependencies of a record, and
you can revoke one without stopping the others. Other edits, such as to a title,
a description, tags, or notes, leave no row that names the grant.

A paired device is different: it reaches the whole board. [Pair a device](pairing.md)
for your own CLI, and grant access to an agent that needs less.

The client uses the token at the host's `/mcp` endpoint. After you create a
grant, [connect the agent](remote-mcp.md). `/trpc` serves paired devices only
and refuses the token.

**A grant does not limit a client that can open the console.** The console has
no login, so [keep it on a network the agent cannot reach](host.md#keep-the-console-on-a-single-user-tailnet),
and [forward only `/mcp`](remote-mcp.md#reach-the-host-from-outside-a-private-network)
to an agent outside it.

## Create a grant

Run `mimir-host` [inside the host container](host-maintenance.md#administer-the-host-with-mimir-host):

```sh
docker compose -f deploy/compose.yaml exec mimir \
  mimir-host grant judge --project MMR --access read
```

The command prints the token once. The host stores only a hash of it, so save
the token in the client's configuration before you close the terminal. If you
lose it, revoke the grant and create another.

- Repeat `--project` to grant several projects. Each must exist and not be archived.
- `--access` is `read` or `write`. There is no default.
- `--days 30` stops the grant after 30 days. Without it, the grant does not expire.
- The name appears in history as `grant:judge`. A name is never reused, even
  after you revoke the grant.

The client sends the token with each request as `Authorization: Bearer <token>`.

To change a grant's projects or level, create a new grant and revoke the old one.

## Know what each level can do

The table is the limit of what a grant allows. A client reaches the board
through the host's [MCP endpoint](remote-mcp.md#what-the-agent-can-do), whose
tools cover everything its level allows.

| Action | `read` | `write` |
| --- | --- | --- |
| Read the granted projects: work, seeds, artifacts, deliveries, decisions, and scratchpads | Yes | Yes |
| Change records in the granted projects, including a project's description and direction | No | Yes |
| Create, archive, or restore a project, or change its name, remote, pin, or brief setting | No | No |
| Read or change anything in another project, including filing a seed there | No | No |
| Use the inbox and its marks, or read briefs | No | No |
| Use the console's own views | No | No |

Give a reviewer that must not change the board its own `read` grant. The host
refuses its writes whatever the client's tool settings say.

A project or record outside the grant is refused as one that does not exist,
whether or not it does, so the client cannot tell which. A record inside the
grant can still refer to another project, such as a task that waits on one.
That reference reads as `outside this project`, without the other record's id,
title, or text. What the reference means for the granted record stays visible:
a task stops waiting when the work it waited on is finished, and triage says
whether a seed the task was filed against was resolved or rejected.

## List grants

```sh
docker compose -f deploy/compose.yaml exec mimir mimir-host grants
```

The list shows each grant's level, projects, last use, creation date, and
expiry. An expired grant stays in the list, marked `expired`, until you revoke
it. `--all` adds the revoked grants. The host records a use at most once every
five minutes.

## Revoke a grant

```sh
docker compose -f deploy/compose.yaml exec mimir mimir-host revoke judge
```

The host checks the token on every call, so the client is refused on its next
call, even in the middle of a session. The changes of state, parent, and
dependencies it made stay in history under its name.
