- Change the `blocking` verdict to count edges declared on a task's phase or initiative: an unsettled task is blocking while a dependent still awaits one of its ancestors, so `list --is blocking` and the `verdicts` column now include it. A done or abandoned task is never blocking through an ancestor.
- Add those dependents to the `deps` facet's `blocking` list, each with an optional `via` naming the ancestor that carries the edge, as `awaitingOn` already does. `get` prints them as `blocking … (via …)`, and the console's Blocks section lists them.

### Migration

**Affected surface.** Engine and MCP readers of the `deps` facet, and scripts that filter on `--is blocking` or read the `verdicts` column.

**Why.** A task inside a phase that other work depends on holds that work up, but it read as blocking nothing, so a reader could not tell how much a stuck task held up.

**Before and after.**

```sh
# Phase MMR-2 depends on phase MMR-1, and task MMR-5 sits in MMR-1.
mimir get MMR-5    # before: no blocking line
mimir get MMR-5    # after:  blocking  MMR-2 · … (via MMR-1)
```

**Steps.**

1. Update the host before its paired clients.
2. Accept an optional `via` string on each `deps.blocking` entry. An older client ignores the key and still reads the entry.
3. Expect `--is blocking` to include tasks inside depended-on containers. To tell direct edges apart, read `--col deps`: an entry without `via` is a direct edge.

**Validation.** Make a phase depend on another, then run `mimir get` on an unfinished task in the prerequisite phase and check that its `blocking` line names the dependent phase with `via`.
