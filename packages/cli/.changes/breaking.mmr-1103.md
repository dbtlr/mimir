- Add guidance: what a project has settled for all of its work, kept as rules (`KEY-gN`) with frozen, numbered versions. Agents and the operator revise rules through a change (`KEY-cN`), which holds one draft for each rule it touches, and no draft alters the version in force. A project starts with no rules. A rule can be drafted but not yet approved, so for now each one stays proposed (MMR-1103).
- Add the MCP tool `guidance`, which opens a change, saves its drafts, and withdraws it. An edit of a draft names its session, and a save made over an older draft is refused with the newer text. `get` reads a rule or a change, and `list` takes the kinds `rules` and `changes`. No tool declines a change, which is the operator's ruling (MMR-1103).
- Add rules and changes to `mimir get`: `mimir get KEY-gN` and `mimir get KEY-cN` (MMR-1103).
- Change the transfer document to version 21, which carries guidance. Earlier versions import with none (MMR-1103).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror the method table, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** What a project had settled lived in documents that Mimir could not version, and nothing kept a proposed edit apart from the text in force.

**Before and after.**

```ts
// New Engine methods; none is renamed or removed.
const change = await engine.guidanceOpen({
  drafts: [
    {
      action: 'add',
      applies_to: 'Every parser.',
      kind: 'principle',
      title: 'Keep cells whole',
      why: 'Readers copy them.',
      wording: 'Never trim a cell.',
    },
  ],
  project: 'AUR',
  reason: 'Two parsers trimmed cells',
  session: 's-91',
  title: 'Whole cells',
});
await engine.getGuidanceChange({ id: change.id });
```

[Rules and changes](../../docs/output/guidance.md) describes each method, its input, and its answer.

**Steps.**

1. Export the store with the version you run now, and keep the export. Migration 0039 adds the guidance tables, and a 0.34 host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has no guidance methods. The change is additive, so older clients keep working and the minimum client version stays.
3. Add the guidance methods to each implementation of the Engine interface. `getGuidanceRule`, `getGuidanceChange`, `guidanceRules`, and `guidanceChanges` are reads, and the other seven are writes.
4. Upgrade the destination before you import a version 21 export. A 0.34 export cannot carry guidance, so going back to that version loses the rules and changes made since.

**Validation.** With a write grant or a paired device, call `guidance` with `action` `open`, then run `mimir get` on the change it returns and check that it shows your draft.
