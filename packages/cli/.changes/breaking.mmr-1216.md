- Install the CLI without changing agent settings. Use the [Mimir plugin](../../docs/user/working-with-agents.md) for skills, routing and MCP in Claude Code, Codex and Antigravity CLI (MMR-1216).

### Migration

**Affected surface.** Fresh installs and scripts that relied on automatic MCP registration.

**Why.** The plugin registers the board tools together with the skills. A second registration can expose the same tools twice.

**Before and after.** The installer used to register MCP with Claude Code and Codex. It now prints setup commands. Upgrading leaves existing registrations in place.

**Steps.** Choose the plugin or standalone MCP per client. Follow the [migration steps](../../docs/user/working-with-agents.md#migrate-an-existing-client) before installing the plugin. For scripts that still need standalone registration, run `mimir mcp install` explicitly.

**Validation.** Start a fresh session in a bound clone and ask for project status. Verify that the client has one Mimir server and that the agent reads the correct project.
