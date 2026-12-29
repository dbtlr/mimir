- Check approval and permission to begin when an enabled project starts, reopens or directly completes a task. Check approval again before review and staging. Queueing remains available for work awaiting an answer (MMR-1209).
- Require a current group agreement, staged and unheld members and answers to all linked decisions before marking an enabled delivery ready. Report late agreement changes when closing reviewed work or landing a delivery (MMR-1209).

### Migration

**Affected surface.** Task and delivery transitions, Engine results, CLI and MCP clients.

**Why.** A reservation or an editable delivery description cannot establish approval to begin work or submit the group.

**Before and after.** Projects start with the workflow off and retain their ordinary transitions. When enabled, an unmet agreement requirement returns a conflict. Results of `done` after review or staging and `land` can include `agreement_changes` alongside `rule_changes`.

**Steps.** Update the host before updating clients. Migration 0045 adds local workflow activation state and enables no project. Accept the optional array of strings on closeout. On a conflict, read the agreement and settle the missing terms before retrying.

**Validation.** Read the project with `mimir workflow -p KEY` and inspect a task with `mimir agreement KEY-N`. Verify that queueing an unapproved task grants no start permission and that disabled projects keep their existing behavior.
