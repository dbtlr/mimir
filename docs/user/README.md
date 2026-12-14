# Mimir user guide

1. [Set up a project](getting-started.md) and bind a Git clone to it.
2. [Plan and run work](planning-and-running-work.md) by ordering tasks and recording dependencies.
3. [Work with agents](working-with-agents.md) and leave enough context to resume.
4. [Review questions and decisions](decisions.md) when work needs your input.
5. [Deliver a phase](deliveries.md) when several tasks share a pull request.

The [operator console](using-the-console.md) brings all your projects together.
It requires a [host](../guides/host.md). You can use the CLI and MCP locally
without one.

## Choose a record

| What you have | Where it goes |
| --- | --- |
| An idea that still needs a decision | [Seed](grooming-new-work.md) |
| A concrete outcome with its own status | [Task](planning-and-running-work.md) |
| A small step within one task | [Checklist item](planning-and-running-work.md#track-steps-within-a-task) |
| A fact the next session needs | [Annotation](working-with-agents.md#leave-a-handoff) |
| An investigation or plan still in progress | [Scratchpad](capturing-temporary-work.md) |
| A finished plan, investigation, or session summary | [Artifact](preserving-work-products.md) |

For exact arguments, run `mimir <command> --help`. For setup, backups, and
technical references, see [all documentation](../README.md).
