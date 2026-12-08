- **Add the `lastRun` facet (MMR-945).** A done or abandoned task's read can now carry its last run: the harness, sessions, worker, branch, and host that its done, abandon, or an earlier hold or release to `todo` cleared from the task. Ask for it with `--col lastRun` on `get` or `list` (for example `list --status done --col lastRun`; the MCP tools' `col`), or with `lastRun` in the Engine's `facets`. `json` and `jsonl` carry it as `last_run`, and `records` shows a `last run` row.
- **Show a finished task's run on its page.** The Details tab of a done or abandoned task now shows the Run section with the branch and sessions that did the work, read from the task's last run. A task under review shows its live run as before.

### Migration

**Affected surface.** Engine clients that validate the task read against the schema snapshot, and open console tabs.

**Why.** The task read gains the `lastRun` facet and the `lastRun` field, so the Engine contract changes additively.

**Before and after.** Before, a done task's read held no run handles, so its Details tab showed no Run section. After, `get --col lastRun` returns the cleared handles under `last_run`, and the Details tab shows them.

**Steps.**

1. Update the host first.
2. Update the paired CLIs after the host.
3. Refresh open console tabs, so the task page reads the new field.

**Validation.** Open a done task's Details tab and check that its Run section shows the branch and sessions that did the work. Run `mimir get <done task> --col lastRun -f json` and check that it prints `last_run`.
