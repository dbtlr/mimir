- **Add the list-only `abandonReason` facet to the Engine's `list` read (MMR-849).** Ask for it in `facets`, or with `mimir list --col abandonReason`, and each abandoned task in the returned window carries `abandonReason`: the reason on its latest lifecycle transition when that transition is the abandon, else `null`. Other rows carry no field. `json` and `jsonl` show it as `abandon_reason`, `null` included, and `records` as an `abandon reason` row, left out when the reason is `null`. Only `list` accepts it: `get`, `next`, `tree`, `projects`, and `projectsByRemote` refuse it. The console's Tasks list asks for it, so an abandoned row in a Finished fold shows its reason under the status word.
- **The `work` read's Shipped rows take an abandoned task's time and reason from its latest lifecycle transition.** When an imported log ends in a transition other than the abandon, the row shows the task's last update and no reason, as `list` does, rather than an earlier abandon's.

### Migration

**Affected surface.** The Engine's `list` read, and the hosts that serve it to newer clients, the console included.

**Why.** Engine inputs are strict, so a host built before this change refuses a `list` call that names the new facet. A newer client, such as the console's Tasks list, sends it; an older client never does.

**Before and after.**

```ts
engine.list({ facets: ['home', 'lede'], project: 'MMR', status: 'terminal' });
engine.list({ facets: ['home', 'lede', 'abandonReason'], project: 'MMR', status: 'terminal' });
```

**Steps.**

1. Update the host before its clients, so the host answers the new facet before a client asks for it.
2. Ask for `abandonReason` on `list` only, and read it from a row only when you asked for it.

**Validation.** List finished tasks with the facet and check that an abandoned task carries its reason and a done task carries none. Ask `get` for the facet and check that it is refused.
