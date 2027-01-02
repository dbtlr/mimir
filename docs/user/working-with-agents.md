# Work with agents

The Mimir plugin connects Claude Code, Codex or Antigravity CLI to your
[paired CLI](../guides/pairing.md). It includes the board reference, six
skills and a short table for choosing a skill. You can use a different
process in each project.

## Connect the agent

Check `mimir version` first. Use 0.37.0 or later for the plugin. On older
builds, use a [standalone connection](#standalone-connections) instead.
Make sure the client can find `mimir` and Git on its PATH. The [installer](../guides/install-location.md)
prints setup commands and leaves client settings alone. If you already
have Mimir tools or skills, [check them first](#migrate-an-existing-client).

Choose the commands for your client.

**Claude Code**

```sh
claude plugin marketplace add dbtlr/mimir
claude plugin install mimir@mimir
claude plugin details mimir@mimir
```

**Codex**

```sh
codex plugin marketplace add dbtlr/mimir
codex plugin add mimir@mimir
codex plugin list
```

**Antigravity CLI**

```sh
agy plugin install https://github.com/dbtlr/mimir/tree/main/plugins/mimir
agy plugin list
```

Review the plugin and its SessionStart command before trusting it.
In Codex open the interactive client and use `/hooks` to review the
Mimir SessionStart hook. Do this again when the client reports a change.
An unattended session can skip an untrusted hook without telling you.

[Bind the clone](getting-started.md#create-a-project-and-bind-the-repository)
with `mimir bind KEY`, then open a fresh session there. Ask “What should I
pick up next?” The agent should read the right board through the plugin's
MCP server and recommend work without starting anything. Check for seven
skills and one Mimir server. Names can include the plugin prefix.

### Choose when to use Mimir

Opening a session checks only the clone's local `mimir.project` Git setting.
A matching remote alone leaves automatic routing off. Running `mimir bind`
yourself can find a unique match and save it for future sessions. Linked
worktrees share that setting. Start a new session after changing it.

In a bound project, a normal edit stays local. Ask for status to use
`work-board`, discuss an idea with `shape`, review seeds with `triage` or
try a change with `work-together`. Ask to define a task for later with `groom`.
Starting or resuming work uses `deliver`. The separate `mimir` skill
explains the records and commands.

To change a default, put the exception in the project's `AGENTS.md`.
For example, “For next work, read QUEUE.md instead of using work-board.”
To opt out, write “Disable automatic Mimir routing in this project.”
You can still ask explicitly, even in an unbound clone. Name the project
and skill, for example “Use the Mimir work-board skill for SHF.” In
Codex you can select `$mimir:work-board` explicitly.

If the hook is missing or disabled, check the plugin listing, trust,
CLI version and PATH. Ordinary edits can continue. Open a new session
after repairs. The routing instructions guide the agent. They do not
restrict which projects the paired device can reach.

### Start one task

“Groom AUR-8 for later” settles what should change, what counts as done
and how to check it. You can leave it there without choosing a branch or
a merge plan.

“Start AUR-8” works whether or not you groomed it earlier. The agent
settles any remaining questions and proposes a build agreement with the
current approach, checks, review and stopping point. Choose once and the
agent proceeds in the same conversation. You can say “verify locally”,
“leave a ready PR for me” or “squash into main after review and green
checks”. You do not need a separate command to ship agreed work.

### Suggest a stopping point in your clone

For example, if you usually merge your own PRs, run this in a bound clone.

```sh
git config --local mimir.delivery pr
```

| Value | The agent proposes |
| --- | --- |
| `local` | Verify the change locally. No push, PR or merge. |
| `pr` | Prepare a ready PR for you. Choose the target now and the merge method whenever you like. |
| `merge` | Agree on the target, method and conditions for the agent to merge. |

The plugin reads this preference when proposing a new build. It never
sets it for you. Linked worktrees share it. A separate clone, including
a coworker's, does not inherit it. No tracked instructions are needed.
To remove it, run `git config --local --unset-all mimir.delivery`.

Without a preference the agent offers the choices. An invalid value or
multiple values produce a warning and the same choices. Override the
suggestion for any task in conversation. The setting grants no permission
to publish or merge and does not override project restrictions.

If you defer shipping, work stops locally. Later you can say “Open a PR
for AUR-8 against main.” The agent records the new decision and keeps the
earlier answer. On resumption, the [recorded agreement](../output/agreements.md)
and later decisions still apply even if the preference changed.
A change of scope calls for a new answer. Taking back the merge still
allows work you already authorized.

### Migrate an existing client

Updating the CLI preserves your setup. Migrate one client at a time.
Keep the current command and settings so you can restore them if needed.

1. Check `claude mcp get mimir`, `codex mcp get mimir` or `agy mcp list`.
   If the entry points to a different command or a remote server, decide
   which connection to keep before installing. Keep custom settings safe.
2. For a CLI-managed registration that still runs this installation's
   `mimir mcp`, run `mimir mcp uninstall --agent claude` or
   `mimir mcp uninstall --agent codex`. For a manually configured
   Antigravity entry, use `agy mcp remove mimir` only if that is the
   entry you chose to replace.
3. Check `mimir skills status` and `mimir skills status --project`.
   Inspect any other copies in the client's skill directories. For an
   unchanged global reference used only by the migrating client, run
   `mimir skills uninstall --agent claude` or
   `mimir skills uninstall --agent agents`. The latter directory may be
   shared by Codex and Antigravity. Keep shared, customized and project
   copies until you have coordinated their migration. Resolve name
   conflicts before enabling another copy.
4. Install the plugin and check a fresh session. If setup fails, remove
   the partial plugin and restore the saved setup. For a CLI-managed
   server, rerun `mimir mcp install --agent claude` or
   `mimir mcp install --agent codex`. Use `mimir skills install` with the
   original `--agent` to restore a standalone reference.

### Update or remove the plugin

| Client | Update | Remove |
| --- | --- | --- |
| Claude Code | `claude plugin marketplace update mimir` then `claude plugin update mimir@mimir` | `claude plugin uninstall mimir@mimir` |
| Codex | `codex plugin marketplace upgrade mimir` then `codex plugin add mimir@mimir` | `codex plugin remove mimir@mimir` |
| Antigravity CLI | Repeat the install command | `agy plugin uninstall mimir` |

Restart the client and check its plugin list. Removing the plugin leaves
the CLI, pairing and clone binding intact. A client can keep a cached
download or catalog after removal.

### Standalone connections

To use MCP alone, run `mimir mcp install --agent claude` or
`mimir mcp install --agent codex`. For another client, use
`mimir mcp config`. The standalone server resolves its own working
directory and can auto-bind from the remote. For the reference alone,
use `mimir skills install`. It installs only `mimir`. Invoke it explicitly
in Codex. For clients without the CLI, see [remote MCP](../guides/remote-mcp.md).

### Board access

The plugin uses the host's [board tools](../guides/remote-mcp.md#what-the-agent-can-do)
with this machine's pairing. Changes appear in history under the device name.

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
