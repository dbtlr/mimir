- Add the `--within` option to `next --delivery`, and the optional `within` input to the Engine `next` read and the MCP `next` tool. It lists a delivery's members counting only waits between the delivery's members, so a wait inherited from a phase or initiative, or any other prerequisite outside the delivery, no longer hides them. Each row then carries `ignored_waits`, the ids of the outside prerequisites it ignored; the field is absent without `--within`. `--within` without `--delivery` is a usage error (exit 2) and an Engine `validation` refusal.

### Migration

**Affected surface.** An Engine host and its paired clients: a client that sends `within` to a host that predates it is refused for the unknown key.

**Why.** An orchestrator whose run agreement lets a delivery go ahead of work outside it needs `next --delivery` to list the members that are ready inside the delivery.

**Before and after.**

```sh
mimir next --delivery MMR-d1            # lists none while the initiative waits
mimir next --delivery MMR-d1 --within   # lists the members, naming the waits it ignored
```

**Steps.**

1. Update the host before its paired clients, so no client sends `within` to a host that rejects it.
2. Use `--within` only when the run agreement lets the delivery go ahead of its outside waits.

**Validation.** Run `mimir next --delivery KEY-dN --within` against the updated host and check that each row names its ignored waits.
