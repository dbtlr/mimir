---
description: Give a remote agent access to some projects, or let it manage them all, and take it back.
---

# Give a remote agent access to some projects

[Run the Mimir host](host.md) · [All guides](README.md)

An access grant is a named token for a remote MCP client. A `read` or `write`
grant reaches only the projects you name. A `manage` grant is for an agent that
runs the board: it covers every project, and can create, archive, and set up
projects. Use one grant per agent, so
history shows which agent changed the state, parent, or dependencies of a record, and
you can revoke one without stopping the others. Other edits, such as to a title,
a description, tags, or notes, leave no row that names the grant. Every edit to
[guidance](../schema/guidance.md#guidance_history) leaves one, and a check of a task
keeps the grant's name.

A paired device is different: it reaches the whole board, with your inbox and
briefs. [Pair a device](pairing.md) for your own CLI, and grant access to an agent
that needs less.

The client uses the token at the host's `/mcp` endpoint. After you create a
grant, [connect the agent](remote-mcp.md). `/trpc` serves paired devices only
and refuses the token.

**A grant does not limit a client that can open the console.** The console has
no login, so [keep it on a network the agent cannot reach](host.md#keep-the-console-on-a-single-user-tailnet),
and [forward only `/mcp`](remote-mcp.md#reach-the-host-from-outside-a-private-network)
to an agent outside it.

## Manage grants in the console

Open **… → Settings → Access grants** to list the grants, create one, or revoke
one. The page works on the same grants as the commands below.

1. Choose **New grant** and give the agent a name.
2. Choose **Read**, **Write**, or **Manage**, and for Read or Write the projects
   it reaches.
3. Choose when it expires, then **Create grant**.
4. Copy the token before you close the sheet. The console keeps it nowhere, so
   nobody can see it again. Escape does not close this step.
5. Copy the command for Claude Code or Codex, or the URL for another client. It
   uses the address you opened the console at. An agent that reaches the host by
   another address, such as [your proxy's](remote-mcp.md#reach-the-host-from-outside-a-private-network),
   needs that address instead.

**Copy token** needs a console served over HTTPS or opened at `localhost`.
Elsewhere the browser refuses, and the page selects the token for you to copy.

If the page says that the host did not confirm a new grant, look for it in the
list. A grant whose token you never saw is no use: revoke it and create another
with a new name.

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
- `--access` is `read`, `write`, or `manage`. There is no default.
- `--days 30` stops the grant after 30 days. Without it, the grant does not expire.
- The name appears in history as `grant:judge`. A name is never reused, even
  after you revoke the grant.

The client sends the token with each request as `Authorization: Bearer <token>`.

For an agent that sets projects up and retires them, create a `manage` grant. It
takes no `--project`, because it covers every project on the host: active,
archived, and created later. It can list an archived project and restore it, but reads
its records only once it is restored.

```sh
docker compose -f deploy/compose.yaml exec mimir \
  mimir-host grant fleet --access manage
```

To change a grant's projects or level, create a new grant and revoke the old one.

## Know what each level can do

The table is the limit of what a grant allows. A client reaches the board
through the host's [MCP endpoint](remote-mcp.md#what-the-agent-can-do), whose
tools cover everything its level allows.

| Action | `read` | `write` | `manage` |
| --- | --- | --- | --- |
| Projects it covers | The ones you name | The ones you name | Every project, now and later |
| Read those projects: work, seeds, artifacts, deliveries, decisions, guidance, and scratchpads | Yes | Yes | Yes |
| Change records in those projects, including a project's description and direction | No | Yes | Yes |
| Create, archive, or restore a project, or change its name, remote, pin, or brief setting | No | No | Yes |
| Read or change anything in another project, including filing a seed there | No | No | It covers them all |
| Read [task and group agreements](../output/agreements.md) in those projects | Yes | Yes | Yes |
| Record approval, permission to start or who merges | No | No | No |
| Check a guidance change | No | Yes | Yes |
| Approve, send back, or decline a guidance change | No | No | No |
| Read a project's [workflow settings](../output/workflow.md) | Yes | Yes | Yes |
| Change a project's workflow settings | No | No | No |
| [Check a task](../schema/task-checks.md) against the rules | No | Yes | Yes |
| Let a task depart from a rule | No | No | No |
| Use the inbox and its marks, or read briefs | No | No | No |
| Use the console's own views | No | No | No |

### Rulings on guidance

An agent with a `write` or `manage` grant can draft a change to a project's rules,
check another session's change, and answer what a check found. No grant can approve a
change, send it back, or decline it, and neither can an agent that uses `mimir mcp`,
although that server uses the machine's pairing.

You rule on a change from [the CLI of a paired device](../output/guidance.md#rule-on-a-change-from-the-cli).
**The host cannot tell you from an agent that runs that CLI.** On a machine where an
agent can run `mimir`, only its instructions hold it back: the shipped `mimir` skill
says that an agent never approves, sends back, or declines a change unless you ask.
History names the device, not who typed the command. An agent that must not be able to
rule needs a grant on a machine that is not paired.

An exception, which lets one task depart from a rule, is the operator's in the same way.
You grant one from the console or with [`mimir except`](../output/task-checks.md#record-a-check)
on a paired device, and the same skill tells an agent to leave it to you.

A check names the agent session that made it, and a session that edited a change
cannot check it. The session is what the agent says it is. Mimir does not prove it.

Give a reviewer that must not change the board its own `read` grant. The host
refuses its writes whatever the client's tool settings say.

Give `manage` only to an agent you trust with the whole board. It can turn on a
project's daily brief, which makes the host run a paid agent each day, change the
remote that decides which checkouts bind to a project, and hide a project by
archiving it. You can restore an archived project.

A project or record outside a `read` or `write` grant is refused as one that does not exist,
whether or not it does, so the client cannot tell which. A record inside the
grant can still refer to another project, such as a task that waits on one.
That reference reads as `outside this project`, without the other record's id,
title, or text. A refusal that names such a record, such as one for a loop of
dependencies, reads the same way. What the reference means for the granted record stays visible:
a task stops waiting when the work it waited on is finished, and triage says
whether a seed the task was filed against was resolved or rejected.

## List grants

```sh
docker compose -f deploy/compose.yaml exec mimir mimir-host grants
```

The list shows each grant's level, projects (`every project` for a `manage`
grant), last use, creation date, and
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
