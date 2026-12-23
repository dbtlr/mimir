- Replace the six preview tools at the host's `/mcp` endpoint with 20 that cover everything an access grant allows: finding and reading work, filing it one record or one outline at a time, moving tasks, and keeping notes, seeds, decisions, deliveries, guidance, artifacts, and scratchpads. `help` explains each tool and action. A read grant gets the eight tools that read (MMR-1098).
- Change the endpoint's answers from JSON to the readable text the CLI prints. A refusal keeps its `failure` object with the code, the message, and the hints (MMR-1098).
- Refuse a seed promotion that names existing work with `--link` and also gives a title, description, priority, size, or tags. Those fields were ignored (MMR-1098).
- Change the hints for a missing project, an archived project, a brief, a record read as the wrong kind, and refused delivery, decision, and seed writes, so that they name only what the caller can do or say that the operator must act (MMR-1098).

### Migration

**Affected surface.** Agents and scripts that call the host's `/mcp` endpoint, which 0.34.0 added as a preview, and scripts that pass `promote --link` with a new task's fields. `mimir mcp` moves to the same tools (MMR-1100).

**Why.** The preview could start a task but not finish one, file work, or record a decision.

**Before and after.**

```json
{ "name": "start", "arguments": { "id": "ENG-12" } }
{ "name": "annotate", "arguments": { "id": "ENG-12", "content": "Empty cells parse as null." } }
```

```json
{ "name": "task_status", "arguments": { "action": "start", "id": "ENG-12" } }
{ "name": "note", "arguments": { "action": "annotate", "id": "ENG-12", "content": "Empty cells parse as null." } }
```

`projects`, `overview`, `next`, and `get` keep their names.

**Steps.**

1. Update the host.
2. Reconnect each remote agent, so that it lists the new tools.
3. In a script that calls the endpoint, use `task_status` and `note` as above, and read the answer's text in place of `structuredContent`.
4. Drop the new task's fields from `promote --link`, and change the linked task with `update`.

**Validation.** Connect with a write grant, list the tools, and check that there are 20.
