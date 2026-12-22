# Install and operate Mimir

## Install the CLI

- [Install the binary](install-location.md) and choose its location.
- [Update Mimir](self-update.md) or switch release channels.

## Run a host and connect to it

1. [Run the host](host.md) on SQLite or PostgreSQL. Keep the console private.
2. [Move an existing board](move-to-a-host.md) if an earlier CLI kept one.
3. [Pair each CLI](pairing.md) and [open the console](../user/using-the-console.md).

## Configure optional features

- [Give a remote agent access to some projects](access-grants.md), or let it manage them all, then [connect it over MCP](remote-mcp.md).
- [Connect T3 Code](host-integrations.md#connect-t3-code) or [turn on Web Push](host-integrations.md#turn-on-web-push-notifications).
- [Run agents](host-agents.md) to groom tasks and write daily briefs.
- [Give agents access to private repositories](host-agents.md#clone-private-repositories).

## Maintain the host

- [Diagnose a problem](host-maintenance.md), [back up the board](host-maintenance.md#back-up-the-store) or [restore a transfer document](store-transfer.md), or [upgrade the host and clients](host-maintenance.md#upgrade-the-host-and-its-paired-clis).
- Look up [environment variables](host.md#configure-the-host) and [HTTP endpoints](host-protocol.md).

For development, use [disposable sandboxes](development-sandboxes.md).
See [all documentation](../README.md) for the user guides and technical references.
