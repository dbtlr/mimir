# Work with agents

Start the agent in a [bound Git clone](getting-started.md). Run `mimir bind`
there to check which project the agent will use.

## Connect the agent

Install the workflow instructions with `mimir skills install`. By default,
this installs the skill in your home directory for all supported agents.
Use `--project` to keep it in this repository or `--agent claude` or
`--agent agents` to choose a destination.

The installer also registers the MCP server with Claude Code and Codex
when it finds them. If you skipped that step or added a client later,
run `mimir mcp install`. To target one client, pass `--agent claude` or
`--agent codex`. For another client, run `mimir mcp config`.

The skill explains the workflow. The MCP server gives the agent the host's
[board tools](../guides/remote-mcp.md#what-the-agent-can-do), such as `next`, `task_status`, and
`note`. It uses [this machine's pairing](../guides/pairing.md), and its
changes appear in history under the device's name. When it starts, it tells the agent
which project the clone is bound to. The agent can still name any other project.

A paired agent can record your [task or group agreement](../output/agreements.md)
with `agree`. The host records which device reported your answer and when.
It cannot verify who spoke. A remote grant can read the answer in its own
projects but cannot record one.

The inbox and briefs stay with you: they have no tool, and are in the CLI and the
console. So does the ruling on a change to a project's
[guidance](../output/guidance.md#rule-on-a-change-from-the-cli): an agent drafts and checks one,
and you approve it, send it back, or decline it from the CLI. Letting one task depart from a
rule is yours too, in the console or with `mimir except`. An agent that can run
[your paired CLI](../guides/access-grants.md#rulings-on-guidance) could rule too, and only its
instructions tell it not to.

### What reaches you as a rule change

Most of what an agent learns stays on the task. It notes the choices it made and what it
noticed. The task's review, or the agent that finishes a task without one, decides whether any
of it should change how other work is planned. When it should not, the reason goes on the task,
and nothing is asked of you.

When it should, the reviewer opens a [guidance change](using-the-console.md#review-what-needs-you)
that names the tasks it came from, and another session tries the wording on real cases. The
change waits on you only after that check, with every finding answered. A task whose premise
turns out to be wrong does not wait for a review: the agent blocks it at once.

### Fix the connection

The agent sees a single tool, `help`, when the server cannot reach the board. The
tool's description gives the cause. `mimir doctor` checks the pairing, the host, and the
token, but not the address that serves the tools, `/device/mcp`.

| Cause | Remedy |
| --- | --- |
| The machine is not paired | Run `mimir pair <url>`. |
| The host cannot be reached | Start the host, or check this machine's network. |
| The host refused the device's token | Pair again. Someone unpaired the device, or a newer pairing replaced its token. |
| The host does not serve this machine's MCP server | [Update the host](../guides/host-maintenance.md#update-the-host-before-each-machines-agents). If it is up to date, make the proxy in front of it forward `/device/mcp`. |

A server that was already running uses the new pairing at once. Claude Code
loads the tools when the agent calls `help` again. For Codex, start a new session.

If `mimir mcp install` says that the client already has a `mimir` server, someone added
it by hand. Run `mimir mcp install --force` to replace it.

## Find work in progress

```sh
mimir overview -f records
mimir triage --dry-run -f records
```

The overview shows direction, current work, ready tasks, dependencies,
recent sessions, and active Scratchpads. Triage finds Seeds to review and
upstream requests that have settled. Remove `--dry-run` to annotate affected
tasks. Both commands default to JSON in a pipe. Use `-f records` for a
shorter view an agent can read directly.

## Start a task

```sh
mimir start AUR-8 --host workstation --harness codex \
  --session recovery-fix --branch fix/aur-8-recovery
```

The optional fields tell the next session where to resume. If the task
is already in progress, read it with `mimir get AUR-8 --col annotations`
before continuing. [Record a question or decision](decisions.md) when the
plan needs input.

## Leave a handoff

Record the smallest fact that changes what the next session does.

```sh
mimir annotate AUR-8 "Only expired links reproduce the redirect. Test with a link older than 30 minutes."
mimir submit AUR-8
```

Submit when the work is ready for review. If there’s more to investigate,
leave the task in progress and save the open steps in a
[Scratchpad](capturing-temporary-work.md). For a finished investigation,
attach a [session summary](preserving-work-products.md#close-a-work-session)
with the result and the checks you ran.

## Hand a whole task to another session

If a separate worker will manage a task through completion, reserve the
task in the main session first. This example starts with a different
`todo` task.

```sh
mimir queue AUR-9 --harness codex --session workflow-session
mimir start AUR-9 --worker-harness claude --worker-session task-session
```

The main session remains the return point. Starting preserves a preassigned
worker. Supply the worker session explicitly and include its harness when
known. Leave helpers off the task.

Reassignment keeps the previous identities in history. Parking, blocking,
cancelling a reservation, or settling the task clears both identities.
After releasing a hold, set the new session explicitly when resuming.
