- Add checks of a guidance change. A fresh agent session reads a change's exact text, tries it on cases, and records what it found, through the `start_check` and `finish_check` actions of the MCP tool `guidance`. The `answer` action settles a finding as fixed or left open with a reason. A session that edited a change cannot check it, and a check is finished only by the session that started it, through the same grant or device (MMR-1104, MMR-1151).
- Add the operator's rulings on a guidance change that is checked and has an answer to every finding. `mimir approve KEY-cN --revision N --checks N` puts every rule in the change in force at once, and `mimir return KEY-cN "why" --revision N` sends it back for a new check. `mimir decline KEY-cN "why" --revision N` ends a change in any open state. A ruling on text that has changed since you read it is refused with what changed. Access grants, `mimir mcp`, and the host's own agent runs cannot rule (MMR-1104).
- Add where a change stands, its checks, and the changes approved since to `mimir get KEY-cN` and the MCP tools `get` and `list`. A change that awaits the operator cannot be withdrawn (MMR-1104).
- Add the inbox kind `guidance_change`, for a change that awaits your ruling. It counts in Needs you, its badge starts on, and its push starts off. `mimir read` and `mimir dismiss` take a change's ID (MMR-1104).
- Change the transfer document to version 22, which carries checks and guidance numbers. Versions 1 through 21 still import (MMR-1104).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, code that matches on an inbox or needs-you `kind`, both stores, and transfer documents. No CLI command, flag, or output field is removed, and `return` and `decline` on a task or a delivery are unchanged.

**Why.** An agent's draft of a rule needed a second reader, and then a decision by the operator on exactly the text that was read.

**Before and after.**

```sh
mimir get AUR-c1
```

```sh
mimir get AUR-c1
mimir approve AUR-c1 --revision 4 --checks 2
```

[Rules and changes](../../docs/output/guidance.md) describes each method, its input, its answer, and its refusals.

**Steps.**

1. Export the store with the version you run now, and keep the export. Migration 0040 adds the check tables and the guidance numbers, and an older host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has none of the new methods. Older clients keep working, and the minimum client version stays. They print the new inbox kind by its name.
3. After the host update, select **Refresh now** in every open console. Reloading the page can keep the earlier build, and once a change awaits your ruling, that build's Home and Inbox show an error and its Needs you page leaves the change out. If they already fail, open `/settings/about` and refresh from its footer.
4. Add `guidanceStartCheck`, `guidanceFinishCheck`, `guidanceAnswer`, `guidanceApprove`, and `guidanceSendBack` to each implementation of the Engine interface, and handle the kind `guidance_change` in `inbox`, `console.inbox`, and the `needsYou` rows of `console.review` and the work reports.
5. Upgrade the destination before you import a version 22 export. An earlier release refuses it.

**Validation.** Open a guidance change and check it from a second session with a clean result. Run `mimir inbox` and check that the change is listed, then approve it with the numbers `mimir get` prints and check that `mimir get` on its rule reads `in force`.
