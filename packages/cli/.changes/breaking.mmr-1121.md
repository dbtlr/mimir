- Add an optional `decisions` list to the Engine's `inboxRead` and `inboxDismiss`: the ids of the decisions the caller showed. A decisions bundle that holds a provisional decision outside the list takes no mark and stays in the inbox. Without the list, a mark covers the bundle as it stands (MMR-1121).
- Add the Engine's `console.inbox`, which lists every project's inbox rows with the facts the console shows for each. It runs the inbox check, so it is a mutation (MMR-1122).
- Remove the Engine's `console.briefInbox`. `console.inbox` lists each unread brief as a row of kind `brief` (MMR-1125).
- Add the bundle's decision ids, on a second line, to the readable output of `read` and `dismiss` (MMR-1121).
- Fix `read` and `dismiss` on a decision that moves to another delivery as the call starts, which marked the bundle the decision had left (MMR-1121).
- Fix a decision that never reached the inbox when it was recorded on a PostgreSQL host at the moment its bundle was marked (MMR-1121).
- Fix a `markBriefRead` call counting as a cause of change, which could push the operator about their own work (MMR-1121).

### Migration

**Affected surface.** Engine implementations, which gain `console.inbox` and lose `console.briefInbox`, callers of `console.briefInbox`, Engine callers of `inboxRead` and `inboxDismiss`, and scripts that read the whole of the readable output of `read` or `dismiss` for a decision.

**Why.** A mark covered every decision in the bundle, including one recorded after the caller listed the inbox, which then never appeared there. The console's inbox page now lists every kind, so nothing reads a list of briefs alone.

**Before and after.**

```sh
mimir read AUR-q1    # before: Marked read: decisions  AUR-q1  Ship it
mimir read AUR-q1    # after:  Marked read: decisions  AUR-q1  Ship it
                     #           decisions: AUR-q1, AUR-q2
```

**Steps.**

1. Update the host before its clients: an older host refuses the `decisions` input. No CLI or MCP command reads `console.briefInbox`, so older clients keep working and the minimum client version stays. After the host update, select **Refresh now** on the update notice in every open console. Reloading the page keeps the earlier version, whose Inbox page reads the removed method and says the host is unreachable.
2. Where a script reads the reply of `read` or `dismiss`, use `-f json` or take its first line.
3. An implementation of the Engine interface adds `console.inbox` and drops `console.briefInbox`. A caller of `console.briefInbox` reads the rows of `console.inbox` whose `kind` is `brief`, each with the brief's id as `subject`, and gets the brief's pieces from `getBrief`.
4. An Engine caller that shows decisions passes their ids as `decisions`. A bundle that was not marked comes back as it stood, so check the mark the call asked for: `read_at` after `inboxRead`, `dismissed_at` after `inboxDismiss`. It is `null` when the call set none and no earlier call had.

**Validation.** Record a decision, run `mimir inbox`, record a second one, then run `mimir read` on the first and check that the reply lists both.
