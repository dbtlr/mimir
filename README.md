# ![Mimir](docs/assets/mimir-banner.svg)

Mimir is a project board for you and your coding agents. Plan a change with
Claude Code, pick it up in Codex, and review the decisions from your phone.
When the chat ends, the next session can look up what you tried and why.

[Documentation](docs/README.md) · [First project](docs/user/getting-started.md) · [Run a host](docs/guides/host.md)

## Why agents love using Mimir

Codex was working on a way to filter documents in Norn by typing
`--type note`. It needed a change in Loom, the toolkit behind Norn’s
command line. Codex [filed a request on Loom’s board](docs/user/grooming-new-work.md#handle-cross-project-blockers)
and linked the Norn task that had to wait. The next day, Claude Code
read the blocked task in Norn and the request in Loom.

When Loom shipped the change, Codex ran `mimir triage --dry-run` in Norn.
The answer came back with the revision to use and an example of the new
API. Codex unblocked the task. By the time Claude Code opened it again,
the work was under review.

Nobody had to copy the answer from one project’s chat to the other.

Corrections travel between sessions too. On a Loom cleanup task, Codex cited
the wrong file in a checklist item. It [dropped the item](docs/user/planning-and-running-work.md#track-steps-within-a-task)
and pointed to the corrected one. Two days later, Claude Code picked up
the six-item list and could see exactly which five still needed work.

## How a handoff works

Imagine you’re working on Aurora, the iOS app in the
[Mimir demo](https://dbtlr.com/projects/mimir/). Claude Code has reproduced
a crash on launch. You open a fresh Codex session to write the fix.

```sh
mimir overview -f records
mimir get AUR-25 --col annotations
```

The overview lists the crash under work in progress. One note on the task
gives Codex the missing detail.

> Reproduced locally by filling the simulator's disk to &lt;200MB free — matches the crash signature from Crashlytics.

The task says to fall back to an in-memory cache if iOS can’t create the
cache directory. Codex has a test case and the expected behavior without
reading the previous conversation.

### A decision you can revisit

Suppose Codex proposes waiting until the next launch to retry the disk
cache. That keeps the fix simple, but someone who frees up space would
have to restart the app.

If the choice can wait for review, Codex can [record the options](docs/user/decisions.md), explain
its pick, and link the decision to two tasks, one for the fix and one for
the tests. Work continues. If you overturn the decision and explain when
to retry, **Mimir adds your answer to both tasks**. The next agent to open
either one sees why the plan changed.

When the answer has to come first, the agent can block the task and ask you.

## From an idea to a pull request

- **Plan the work.** Save an idea as a [Seed](docs/user/grooming-new-work.md).
  Organize a project into initiatives, phases, and tasks. Set the order and
  dependencies. `mimir next` shows what’s ready.
- **Leave a trail.** Agents can record the branch and session on a task, add
  notes as they go, and keep a working plan in a
  [Scratchpad](docs/user/capturing-temporary-work.md). Freeze it as an
  [Artifact](docs/user/preserving-work-products.md) to preserve that version.
- **Ship several tasks together.** A [delivery](docs/user/deliveries.md) groups tasks from one phase
  for a single pull request. Accepted work stays staged on the branch.
  After the merge, `mimir land` marks all the staged tasks done together.

## See what needs you

<img src="docs/assets/console-handoff.png" width="358" alt="Mimir Home shows one Aurora decision across two tasks under Inbox and the crash fix in progress under Now.">

In the [operator console](docs/user/using-the-console.md), **Needs you**
collects questions, provisional decisions, and work waiting on you across
projects. Install the console on your phone to get
[notifications](docs/guides/host-integrations.md#turn-on-web-push-notifications)
and answer questions away from your desk.

With [Claude configured on the host](docs/guides/host-agents.md#set-up-agent-runs),
an agent can check a task against the code and flag missing details. Turn on
the [daily brief](docs/guides/host-agents.md#write-a-projects-daily-brief) for
a project and you might learn that two features waiting in the backlog
could share the same offline cache. Each observation cites its sources.
With [T3 Code connected](docs/guides/host-integrations.md#connect-t3-code), you can
edit a suggested prompt and start a thread from the brief.

## Try a handoff

A host keeps the board, and the CLI and MCP server connect to it. Start one
from a checkout of this repository with Docker Compose. It can run on the same
machine as the CLI.

```sh
docker compose -f deploy/compose.yaml up -d --wait
```

The [installer](docs/guides/install-location.md) installs the CLI and prints
the plugin commands for each client. Pairing prints a code to approve in
the console.

```sh
curl --proto '=https' --tlsv1.2 -fsSL \
  https://raw.githubusercontent.com/dbtlr/mimir/main/install.sh | sh
mimir pair http://localhost:64647
```

[Connect your agent](docs/user/working-with-agents.md) with the Mimir plugin
for Claude Code, Codex or Antigravity CLI.

In a fresh Git repository, create a small version of Aurora. This example
assumes the project key `AUR` is available. It uses the IDs your board
assigns.

```sh
mimir create project "Aurora" \
  --key AUR --yes
mimir bind AUR
bugs=$(mimir create initiative \
  "Bug fixes" --parent AUR -f ids)
task=$(mimir create task \
  "Fix crash on cold start" \
  --parent "$bugs" -f ids)
mimir start "$task"
mimir annotate "$task" \
  "iOS 17, less than 200 MB free."
```

Start a fresh agent session in that repository and give it this prompt.

```text
Use Mimir to find the bug in progress.
How would you reproduce it?
Cite the note that helped you.
Leave the code unchanged.
```

Each client can use the same board through the CLI or MCP. The plugin
loads the way of working for bound repositories.
[Set up a repository](docs/user/getting-started.md) or
[follow a task through review](docs/user/working-with-agents.md).

## Share a board across machines

The [Mimir host](docs/guides/host.md) serves the console and keeps the board in
SQLite or PostgreSQL. Connect each machine’s CLI with `mimir pair`. If an
earlier version kept a board on your machine,
[move it to the host](docs/guides/move-to-a-host.md).

Mimir is in 0.x and built for one person. **The console has no sign-in.**
Keep it on localhost or a single-user tailnet. The installed console can
show cached pages offline. Writes need a connection.

## Develop

With Bun 1.4.5 installed, run the checks from the repository root.

```sh
bun install
bun run verify
```

[Contributing](CONTRIBUTING.md) · [Development sandboxes](docs/guides/development-sandboxes.md) ·
[User guide](docs/user/README.md) · [Operations](docs/guides/README.md) ·
[Mimir’s principles](docs/principles.md) · [MIT license](LICENSE)
