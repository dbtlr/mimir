- Remove project workflow settings, progress tracking and approval controls from the console (MMR-1214). Record agreements with a paired agent and use **Start in T3** to open one conversation. A status change neither requires nor grants approval.

### Migration

**Affected surface.** Host schema 51, transfer format 29, CLI, MCP, Engine and console.

**Why.** Projects decide how agents act on the agreements the board remembers.

**Before and after.** The CLI removes `workflow`, `progress` and `record-progress`. MCP removes the workflow and progress views and the progress note action. Use `mimir agreement TASK` or MCP `get` with the agreement view for approved terms. There is no replacement settings service.

**Steps.**

1. Before starting the new host, [back up and verify the old store](../../docs/guides/host-maintenance.md#retiring-workflow-management). Migration 0050 drops workflow settings, activation and attempts. A board export alone omits activation. Keep old exports intact.
2. Remove calls to retired operations from project instructions and scripts. Update the host first, refresh every open console tab and update paired CLIs to 0.37 or later. Refresh installed skills with `mimir skills update`.
3. Keep the original documents when importing older exports. The importer skips retired workflow data and keeps agreement history.

**Validation.** Check `mimir doctor`, read a known agreement with `--history`, and confirm an ordinary task still opens in the refreshed console.
