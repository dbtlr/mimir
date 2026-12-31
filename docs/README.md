# Mimir documentation

[Set up your first project](user/getting-started.md) to create a task and
hand it to an agent. The CLI and MCP server reach the board through
a [host](guides/host.md), which also serves the console.

## Work on a project

| I want to… | Start here |
| --- | --- |
| Pick the next task or find out why it’s missing | [Plan and run work](user/planning-and-running-work.md) |
| Resume work in another session | [Work with agents](user/working-with-agents.md) |
| Ask for input or revisit an answer | [Questions and decisions](user/decisions.md) |
| Review work from a phone or desktop | [Use the console](user/using-the-console.md) |
| Ship several tasks in one pull request | [Deliver a phase](user/deliveries.md) |
| Save an idea, a working draft, or a finished document | [Choose a record](user/README.md#choose-a-record) |

## Run Mimir

The [operator guides](guides/README.md) cover installation, pairing, backups,
and upgrades. To limit a remote agent to some projects,
[give it an access grant](guides/access-grants.md) and
[connect it over MCP](guides/remote-mcp.md). If an earlier version kept a board on your machine,
[move it to the host](guides/move-to-a-host.md). Pairing alone does not copy data.

## Look up a term or contract

- [Glossary](glossary.md) defines the terms used across Mimir.
- [Output contract](output-contract-reference.md) describes filters, fields, reports, and errors.
- [Schema reference](schema-reference.md) covers stored records, migrations, and the transfer document.
- [Mimir’s six principles](principles.md) explain the choices behind the board.
- [Architecture constraints](architecture.md) describe the boundaries that keep those promises.

## Contribute

[Set up a checkout and run the checks](../CONTRIBUTING.md), then follow
the [delivery checklist](contributing/delivery.md) for a pull request.
See [how the packages fit together](contributing/architecture.md) for the
client and host boundaries and the [console design guide](../packages/host/DESIGN.md)
for interaction patterns.
For prose changes, see the [documentation guide](writing-style.md) and
[CLI output voice](output-voice.md).
