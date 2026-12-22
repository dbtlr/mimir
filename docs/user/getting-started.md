# Set up your first project

Create a project, bind it to a Git clone, and leave a task another session
can pick up. Use a fresh clone and a free project key for this example.
If you already created Aurora in the [README](../../README.md), skip to
[working with agents](working-with-agents.md).

## Install

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/dbtlr/mimir/main/install.sh | sh
mimir version
```

You do not need Bun. See [installation options](../guides/install-location.md)
to choose a directory or version.

## Connect to a host

A [host](../guides/host.md) keeps the board. If you do not have one, start it
from a checkout of the Mimir repository. It can run on this machine:

```sh
docker compose -f deploy/compose.yaml up -d --wait
```

Pair the CLI with it, then open the link and approve the code:

```sh
mimir pair http://localhost:64647
mimir doctor
```

If an earlier version kept a board on this machine, follow
[Move to a host](../guides/move-to-a-host.md) before creating any projects.

## Create a project and bind the repository

Run these commands inside the Git clone. Check `mimir projects` first.
A project key is permanent. If `AUR` is taken, use a different key throughout.

```sh
mimir create project "Aurora" --key AUR --yes
mimir bind AUR
mimir bind
```

The last command prints `AUR`. Commands in this clone and its linked
worktrees now use Aurora by default. The binding lives in the clone’s Git
configuration (`mimir.project`) and stays out of commits.

If the project has no remote, binding records the clone’s `origin` on the
project. A fresh clone with a matching origin can bind automatically on its
first project command. If `mimir bind` reports `unbound`, run `mimir bind AUR`
in that clone. Mimir ignores the old `.mimir.toml` file.

## Add the first task

Keep using the same shell. Each `-f ids` captures the ID Mimir assigns so
the next command can use it.

```sh
initiative=$(mimir create initiative "Release 1.0" --parent AUR -f ids)
phase=$(mimir create phase "Sign-in reliability" --parent "$initiative" -f ids)
task=$(mimir create task "Verify account recovery" --parent "$phase" --size s -f ids)
mimir next
```

Look for **Verify account recovery** in the ready list. Start it when you
begin the investigation and record a finding.

```sh
mimir start "$task"
mimir annotate "$task" "An expired recovery link sends the user back to sign-in."
mimir get "$task" --col annotations
```

The task now shows `in_progress` and the note. It has left `mimir next`.

## Resume in another session

[Connect your agent](working-with-agents.md) and open a new session in
the same clone. Ask it to find the task in progress and explain what happens
when the recovery link expires. It can read the note from the board.

To check the handoff yourself, run `mimir overview -f records`, then
`mimir get ID --col annotations` with the task ID from the overview.
[Submit the task for review](planning-and-running-work.md#submit-and-finish-a-task)
when the work is ready.
