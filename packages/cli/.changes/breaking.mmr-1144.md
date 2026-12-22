- Add the Engine method `createOutline`, which files phases, tasks, and the dependencies between them under one existing initiative or phase, all or nothing. Entries refer to each other by temporary names, and the answer maps each name to its new ID. A refusal lists every problem in the outline, and `preview` returns the outline as it would be filed without writing it. A write grant may use it inside its projects. [File a phase with its tasks in one call](../../docs/output/writes.md#file-a-phase-with-its-tasks-in-one-call) describes the input and the answer (MMR-1144).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror the method table, which gain the mutation `createOutline`. No CLI command and no `mimir mcp` tool changes.

**Why.** Filing a phase took one call for each record, because each needs an ID an earlier call returned. A client that cannot script those calls could not file one, and an interruption left the phase half-filed.

**Before and after.**

```ts
// Before: each call waits for an ID from the one before it.
const phase = await engine.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
const schema = await engine.create({ parent: phase.id, title: 'Write the schema', type: 'task' });
const loader = await engine.create({ parent: phase.id, title: 'Load the rows', type: 'task' });
await engine.depend({ id: loader.id, on: [schema.id] });

// After: one call.
await engine.createOutline({
  entries: [
    { name: 'import', title: 'Import', type: 'phase' },
    { name: 'schema', parent: 'import', title: 'Write the schema', type: 'task' },
    { dependsOn: ['schema'], name: 'loader', parent: 'import', title: 'Load the rows', type: 'task' },
  ],
  parent: 'AUR-1',
});
```

**Steps.**

1. Update the host before its clients: an older host has no `createOutline`. The change is additive, so older clients keep working and the minimum client version stays.
2. Add `createOutline` to each implementation of the Engine interface, and treat it as a write wherever your client separates reads from writes.

**Validation.** Call `createOutline` with `preview: true` and check that the answer lists your entries and the board is unchanged.
