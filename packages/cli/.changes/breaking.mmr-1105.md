- Add the Engine query `guidanceSearch`, which finds a project's rules in force by words, and with `history: true` only its replaced versions, retired rules, and drafts (MMR-1105).
- Add `kind` `rules` and `rule_history` to the MCP tool `search`. Without `kind` it searches the same records as before (MMR-1105).
- Add the `related` and `replaces` filters to the list of rules. `guidanceRules` returns `{ guidance_number, rules }` (MMR-1105).
- Add the project's guidance number to `mimir get KEY-gN` and the MCP tool `get`. With `history`, a rule also gives the reason for each version, the change that retired it, and the rules it took over from (MMR-1105).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, and callers of `guidanceRules` built from an unreleased version. No CLI command or flag changes.

**Why.** An agent could not find the rules that apply to its work without reading every one, and had no way to search what they used to say without mistaking it for what they say now.

**Before and after.**

```ts
const rules = await engine.guidanceRules({ project: 'AUR' });
```

```ts
const { guidance_number, rules } = await engine.guidanceRules({ project: 'AUR' });
const { hits } = await engine.guidanceSearch({ project: 'AUR', query: 'trim cells' });
```

[Rules and changes](../../docs/output/guidance.md) describes each method, its input, and its answer.

**Steps.**

1. Update the host before its clients: an older host has no `guidanceSearch`. Older clients keep working, and the minimum client version stays.
2. Add `guidanceSearch` to each implementation of the Engine interface. It is a read.
3. Read the rows of `guidanceRules` from `rules` in its answer.

**Validation.** With a read grant, call `search` with `kind` `rules` and a word from a rule in force, and check that the answer names the rule with its version.
