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

The skill explains the workflow. MCP lets the agent run commands as tools
such as `create_task` and `scratch_checkpoint`. The server uses the clone
where it started. For a different project, specify the scope on the read.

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
