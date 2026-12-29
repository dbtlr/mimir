---
description: Connect an agent to the host's MCP endpoint with a URL and an access grant's token.
---

# Connect a remote agent over MCP

[Give a remote agent access](access-grants.md) · [All guides](README.md)

An agent can work on a board with a URL and a token. It needs no checkout, no
`mimir` CLI, and no plugin. The host serves MCP over Streamable HTTP at `/mcp`,
and an [access grant](access-grants.md) decides which projects the agent
reaches and whether it can read, write, or manage projects.

The endpoint has 20 tools. They replace the
six tools of the preview: `start` and `annotate` are now actions of `task_status`
and `note`, and answers are text instead of JSON. A client that calls a preview
tool by name must change. On a paired machine, `mimir mcp` serves these same
tools with [the machine's pairing](../user/working-with-agents.md#connect-the-agent),
so an agent there needs no grant. Only the paired client also has `agree` to
record [task and group agreements](../output/agreements.md).

## Before you start

1. [Create an access grant](access-grants.md#create-a-grant) for the agent and
   save its token.
2. Find the address the agent can reach the host by. On the host's own machine
   that is `http://localhost:64647/mcp`. For an agent outside your private
   network, [set up a proxy](#reach-the-host-from-outside-a-private-network)
   first.

The examples below use `https://mimir.example.com/mcp`, and read the token from
an environment variable:

```sh
export MIMIR_GRANT_TOKEN='paste the token here'
```

## Connect Claude Code

```sh
claude mcp add --transport http mimir https://mimir.example.com/mcp \
  --header "Authorization: Bearer $MIMIR_GRANT_TOKEN"
```

Claude Code stores the token in its own configuration. Run `claude mcp list` to
check the connection.

## Connect Codex

```sh
codex mcp add mimir --url https://mimir.example.com/mcp \
  --bearer-token-env-var MIMIR_GRANT_TOKEN
```

Codex stores the variable's name, not the token, so set the variable wherever
you start Codex. The command writes this to `config.toml`:

```toml
[mcp_servers.mimir]
url = "https://mimir.example.com/mcp"
bearer_token_env_var = "MIMIR_GRANT_TOKEN"
```

## Connect another client

Choose the Streamable HTTP transport, which some clients call `http`. Give it the
URL and one header:

```text
Authorization: Bearer <token>
```

Turn off OAuth if the client offers it: the host has no sign-in flow. To check
the URL and the token without a client, list the tools:

```sh
curl --fail-with-body --silent --show-error https://mimir.example.com/mcp \
  --header "Authorization: Bearer $MIMIR_GRANT_TOKEN" \
  --header 'Content-Type: application/json' \
  --header 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## What the agent can do

The host tells the agent how to begin when it connects, so you do not need to
add instructions of your own. For the rules of a tool or an action, the agent
calls `help`.

Every level of grant sees the tools that read:

| Tool | What it does |
| --- | --- |
| `projects` | Lists the projects the grant reaches, or those of one Git remote. |
| `overview` | Shows where one project stands. |
| `next` | Lists a project's ready tasks, in the order to take them. |
| `list` | Lists one `kind` of record: `tasks`, `seeds`, `artifacts`, `deliveries`, `decisions`, `rules`, `changes`, or `scratchpads`. |
| `get` | Reads any record by its ID, a delivery's changes since an instant, only a status, a [task or delivery agreement](../output/agreements.md) with `view` set to `agreement`, or [how a task stands against the rules](../output/task-checks.md#read-how-a-task-stands), or a project's [workflow settings](../output/workflow.md). |
| `tree` | Shows the work under a project, initiative, or phase. |
| `search` | Finds records by words or ID, or with `kind` `rules` or `rule_history`, a project's [rules](../output/guidance.md#search-rules). |
| `help` | Explains a tool or one of its actions, with an example. |

An agent that plans work finds what the project has settled with `search` and
`kind` `rules`, then reads each rule that applies with `get`. Ordinary reads carry
no draft, replaced version, or retired rule. The agent asks for those with
`rule_history`, or with `history` on `get`.

A `write` or `manage` grant also sees the tools that write. Most take an `action`:

| Tool | What it does | Actions |
| --- | --- | --- |
| `create` | Files one record. | by `type`: `initiative`, `phase`, `task` |
| `create_outline` | Files phases, tasks, and their dependencies in one call, or previews them. | |
| `edit` | Changes the fields of a task, phase, or initiative, or a project's description and direction. | |
| `task_status` | Moves a task through its life. | `queue`, `unqueue`, `start`, `submit`, `stage`, `return`, `done`, `abandon`, `reopen`, `block`, `unblock`, `park`, `unpark` |
| `arrange` | Changes a record's parent, rank, or dependencies. | `move`, `reorder`, `depend`, `undepend` |
| `note` | Adds notes, checklist items, and tags, and sets the grooming state. | `annotate`, `item_add`, `item_check`, `item_drop`, `tag`, `untag`, `groom` |
| `seed` | Files and settles seeds. | `create`, `update`, `park`, `unpark`, `promote`, `reject`, `resolve`, `triage` |
| `decision` | Records an answer and its outcome. | `decide`, `update`, `confirm`, `overturn` |
| `guidance` | Drafts and checks changes to the project's rules, and checks a task against them. | `open`, `draft`, `remove`, `edit_rule`, `edit_change`, `follow_ups`, `withdraw`, `start_check`, `finish_check`, `answer`, `check_task` |
| `delivery` | Runs an attempt to deliver a phase. | `create`, `update`, `start`, `submit`, `land`, `return`, `block`, `unblock`, `park`, `unpark`, `abandon`, `limitation`, `decline` |
| `artifact` | Keeps a document with the work. | `attach`, `update` |
| `scratchpad` | Keeps working notes across sessions. | `create`, `update`, `checkpoint`, `agenda_add`, `agenda_complete`, `agenda_supersede`, `freeze`, `discard` |

A `manage` grant sees the same tools with more in three of them, which manage
projects:

| Tool | What a `manage` grant can also do |
| --- | --- |
| `create` | Creates a project, with the `type` `project`. |
| `edit` | Changes a project's `name`, `remote`, `pinned`, and `briefed`. |
| `task_status` | Archives a project with `archive`, and restores it with `unarchive`. |

The tool list leaves out the tools, actions, and fields its grant's level cannot
use. If the agent calls one anyway, the host refuses, and the refusal names the
level it needs. No tool deletes a record. What
[stays with the operator](access-grants.md#know-what-each-level-can-do), such as
reading the inbox or a brief, ruling on a guidance change, letting a task depart from a
rule, or changing a project's workflow settings, has no tool.

Answers are the text the CLI prints, with every ID in full. Times are in UTC and
say so. A read that prints or filters by time takes a `timeZone`, such as
`Europe/Oslo`. Without one, a filter refuses a date with no time, because the
host cannot know which day the agent means.

The host does not know which session called it. For someone to resume the work
later, the agent must send its own `harness`, `session`, and `host` when it
starts the task.

History names the grant on each change of state the agent makes, such as
starting a task, as `grant:<name>`. A note has no history row, so it names no
caller. A refused call says what is wrong, with the same message a paired CLI
gets. The agent can correct the call and carry on.

## Reach the host from outside a private network

**The port that serves `/mcp` also serves the console, which has no sign-in.**
Anyone who can reach that port can read and change the whole board, whatever
grants you create. [Keep the port private](host.md#keep-the-console-on-a-single-user-tailnet).
For an agent outside your private network, put a proxy in front that forwards
`/mcp` and nothing else.

This Caddy example sends the host nothing but `/mcp`. A path Caddy reads as
`/mcp` reaches the host as `/mcp`, and every other path gets a 404:

```caddyfile
mimir.example.com {
	handle /mcp {
		rewrite * /mcp
		reverse_proxy 127.0.0.1:64647
	}
	handle {
		respond 404
	}
}
```

- Match the exact path. A rule that forwards everything that starts with `/mcp`
  can let `/mcp/../` through to the console.
- Keep the `rewrite`. Caddy matches a path after it cleans it, and forwards the
  path as the client sent it. Without the `rewrite`, a path that cleans to
  `/mcp`, such as `/x%2F..%2Fmcp`, reaches the host as sent and returns the
  console's empty page. With it, the host only ever receives `/mcp`.
- Serve it over HTTPS. The token travels in a header on every request.
- If you set [`MIMIR_HOSTS`](host.md#configure-the-host), add the proxy's name.
- Forward no other path. `/mcp` admits access grants alone, so a proxy set up this way
  does not admit a paired device's token. Those open `/device/mcp`, which `mimir mcp`
  uses, and `/trpc`. Both belong on the private network.
- From outside the network, open `https://mimir.example.com/` and check that it
  answers `404`, not the console.

## Fix a connection

| Answer | Cause |
| --- | --- |
| `401` | The host found no live grant for the token: it is missing, mistyped, revoked, or expired, or it is a paired device's token. The answer is the same for each. Run [`mimir-host grants`](access-grants.md#list-grants) to check the grant. |
| `403` with `forbidden_host` | `MIMIR_HOSTS` is set and does not list the name in the URL. |
| `403` with `forbidden_origin` | A web page on another origin sent the request. Connect from a client outside the browser. |
| `405` | The client sent something other than `POST`. The host opens no event stream, and clients go on without one. |
| `406` or `415` | The request lacks the `Accept` or `Content-Type` header shown above. |
| `413` | The request is larger than 1 MiB. Send a shorter note or document. |

For a `401`, Codex says that the server is not logged in and suggests
`codex mcp login`. The host has no sign-in, so that command fails. Correct the
token in `MIMIR_GRANT_TOKEN` and start Codex again. Claude Code says that the server
rejected the `Authorization` header.

A project or record outside the grant answers as one that does not exist. If the
agent cannot find a project you expect, check the grant's projects. A `manage`
grant covers every project, so there the project does not exist or is archived.
The agent can list the archived ones with `projects` and restore one with
`task_status`.

For the requests and responses, see [the host protocol](host-protocol.md#serve-remote-agents-over-mcp).
