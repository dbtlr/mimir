- Read a project's workflow settings with `mimir workflow`, or `get` with `view` `workflow` over MCP: the nine steps with their methods and extra instructions, the merge proposals, and the review models, each marked as a default or the project's own. `--revision N` reads an earlier save, and `--history` lists them. Projects start with the workflow off. Turn it on in the private console to apply the saved settings to new steps (MMR-1210).
- Keep each save of the workflow settings as a revision of its own. A save names the exact settings it was opened over, so a draft never replaces settings its writer did not see. Only the console can save one: a paired device, an access grant of any level, and a host agent run are refused (MMR-1210).
- Carry workflow settings in the version 28 transfer document. Documents from before version 26 import with the defaults (MMR-1210).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** How a project wants its work done was kept in instructions outside the board, where each agent read its own copy.

**Before and after.**

```sh
mimir workflow -p KEY
# before: Unknown command "workflow"
# after:  KEY workflow · off · revision 0 · defaults
```

**Steps.**

1. Update the host before its clients: an older host has no `workflow` method. Migration 0044 adds one table and changes no existing row. The change is additive, so older clients keep working and the minimum client version stays.
2. Add `workflow` and `console.saveWorkflow` to each implementation of the Engine interface, and treat `console.saveWorkflow` as a write.
3. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** Run `mimir workflow -p KEY` and check that it reads `off` at revision 0, with every value marked `default`.
