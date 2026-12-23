- Add follow-ups to a guidance change: the tasks of its project, and the seeds on any board, that it calls for. The `follow_ups` action of the MCP tool `guidance` links and unlinks them in every state of the change. A link gates nothing and needs no new check (MMR-1106).
- Add `harness` and `host` to the `start_check` action, so a check says where its session runs (MMR-1106).
- Show a change's follow-ups, and where each check ran, in `mimir get KEY-cN` and the MCP tool `get` (MMR-1106).
- Change the transfer document to version 23, which carries both. Versions 1 through 22 still import (MMR-1106).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, code that reads a guidance change, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** An approved rule often calls for work, and nothing tied that work to the change. Nor could the operator find the agent session that checked it.

**Before and after.**

```ts
await engine.guidanceStartCheck({ id: 'AUR-c1', session: 's-92' });
```

```ts
await engine.guidanceStartCheck({ harness: 't3', host: 'env-1', id: 'AUR-c1', session: 's-92' });
const { follow_ups } = await engine.guidanceFollowUps({ follow_ups: ['AUR-12'], id: 'AUR-c1' });
```

[Rules and changes](../../docs/output/guidance.md) describes the method, its input, its answer, and its refusals.

**Steps.**

1. Export the store with the version you run now, and keep the export. Migration 0041 adds the link table and two columns, and an older host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has no `guidanceFollowUps` and refuses `harness` and `host`. Older clients keep working, and the minimum client version stays.
3. Add `guidanceFollowUps` to each implementation of the Engine interface. It is a write. Every answer that holds a change now has `follow_ups`, and each of its checks has `harness` and `host`, null when the check named neither.
4. Upgrade the destination before you import a version 23 export. An earlier release refuses it.

**Validation.** With a write grant, call `guidance` with `action` `follow_ups`, a change, and a task of its project. Then run `mimir get` on the change and check that it prints a `follow-up:` line with the task.
