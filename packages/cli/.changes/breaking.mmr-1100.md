- Replace the tools of `mimir mcp`, one for each CLI command, with the host's 20. `mimir mcp` is now a thin stdio bridge: it passes each request to the paired host with the machine's pairing, so it needs no access grant, and an existing registration with Claude Code or Codex keeps working. It tells the agent which project its clone is bound to. When the machine is not paired, or the host is down, too old, or has revoked the pairing, the agent reads the remedy from the one tool still listed, `help` (MMR-1100).
- Remove the inbox, its marks, and briefs from the tools an agent on a paired machine gets. They stay in the CLI and the console (MMR-1100).
- Add the host endpoint `/device/mcp`, which serves the same tools as `/mcp` to a paired device's token alone, with the authority of a `manage` access grant. The history rows its changes create carry `device:<name>`. `/mcp` still admits access grants alone, so a proxy that forwards `/mcp` needs no change and admits no device token. Keep `/device/mcp` on the private network, as `/trpc` (MMR-1100).

### Migration

**Affected surface.** Agents that use `mimir mcp`, and prompts, allowlists, and scripts that name its tools. If a paired machine reaches the host through a proxy that forwards named paths, add `/device/mcp` beside `/trpc`.

**Why.** Two sets of tools taught agents two ways to do the same thing, and the larger one filled their context with one definition for each command.

**Before and after.**

```json
{ "name": "start", "arguments": { "id": "ENG-12", "worker-session": "s-1" } }
{ "name": "create_task", "arguments": { "title": "Parse quoted cells", "parent": "ENG-2" } }
{ "name": "next", "arguments": {} }
```

```json
{ "name": "task_status", "arguments": { "action": "start", "id": "ENG-12", "workerSession": "s-1" } }
{ "name": "create", "arguments": { "type": "task", "title": "Parse quoted cells", "parent": "ENG-2" } }
{ "name": "next", "arguments": { "project": "ENG" } }
```

[What the agent can do](../../docs/guides/remote-mcp.md#what-the-agent-can-do) lists every tool and action.

**Steps.**

1. Update the host first. A 0.34.0 host refuses the new `mimir mcp`.
2. Update the CLI on each paired machine, run `mimir skills install`, and start new agent sessions. The registration stays as it is.
3. In a client's allowlist or a prompt, replace the old tool names, such as `mcp__mimir__start` with `mcp__mimir__task_status`.
4. If you added a `mimir` server to a client by hand and it runs something else, run `mimir mcp install --force`.

To go back, install the earlier CLI on that machine and run its `mimir skills install`. The registration is the same, and the new host still serves it.

**Validation.** List the `mimir` tools in Claude Code and Codex, and check that there are 20.
