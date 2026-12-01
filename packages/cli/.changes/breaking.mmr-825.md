- **Change `overview` to print each direction narrative's opening only (MMR-825).** The direction section shows the first paragraph of the project's and each container's `## Next` narrative, cut at 600 characters at a word boundary, and adds a line naming `mimir get <id>` when anything was left out. This applies to `records`, `json`, and the MCP `overview` tool. Long narratives had pushed the overview past what an agent reads in one pass, and the overview is meant to be read that way at the start of a session. `get` and the Engine's `overview` read still return the narrative whole.
- **Change the mimir skill to read the board with `-f records` (MMR-825).** `overview` and `triage` print JSON when piped, and an agent's shell is a pipe, so the skill now asks for the records view. The groom-next guidance also keeps a narrative short: one opening paragraph under 600 characters that states the current direction, with history left to session summaries.

### Migration

**Affected surface.** Scripts and agents that read full `## Next` prose from `mimir overview` output, `direction.project` or `direction.containers[].next` in its JSON included.

**Why.** The overview is a session-boot surface. Printed whole, a few long narratives made it larger than one tool read holds, so agents had to page it with `jq`.

**Before and after.**

```sh
mimir overview -f json | jq -r '.direction.containers[0].next'   # was the whole narrative, now its opening
mimir get MMR-717 -f json | jq -r '.next'                         # the whole narrative
```

**Steps.**

1. Read a full narrative with `mimir get <id>` (`mimir get KEY` for the project's).
2. Keep `overview` for orientation, and expect a trailing `(opening only — run 'mimir get <id>' for the full direction)` line on any narrative it shortened.

**Validation.** Run `mimir overview -f records` on a board whose direction has several paragraphs. Check that each narrative shows one paragraph and names its `get` command, and that `mimir get <id>` prints the full text.
