- Make the CLI and its stdio MCP server clients of a host. They no longer open or create a local SQLite store. An install that is not paired refuses every board command with the way to pair, and names any `store.sqlite` or `[store]` section an earlier version left without changing it.
- Remove `mimir pair --leave-local-board`. `mimir pair` no longer opens an old `store.sqlite`; it names the file, leaves it as it is, and pairs.
- Remove `mimir doctor --scope`, which narrowed only local store checks. `mimir doctor` checks this install and its host.
- Refuse `mimir store export` and `mimir store import` on every install. Use `mimir-host store` on the host.

### Migration

**Affected surface.** CLI and MCP installs with no `[host]` in `config.toml`, scripts that pass `--leave-local-board` or `doctor --scope`, and backups that run `mimir store export`.

**Why.** Each store has one owner. A CLI that fell back to its own store could read or write a different board from the one the console and other clients use.

**Before and after.**

```sh
mimir projects    # before: an unpaired install opens or creates store.sqlite
mimir projects    # after:  refuses until the install is paired with a host
```

**Steps.** A paired install needs none. For an install that keeps its own board:

1. Export the board before updating: `mimir store export board.json`. If you already updated, run `mimir self-update 0.34.0-next.32` first, the last version that can export it.
2. Start a host and import the document with `mimir-host store import`, as `docs/guides/move-to-a-host.md` describes. The host can run on the same machine.
3. Update the CLI, remove any `[store]` section from `config.toml`, and run `mimir pair <url>`.
4. Drop `--leave-local-board` and `doctor --scope` from scripts, and run backups on the host with `mimir-host store export`.

**Validation.** Run `mimir doctor -f records` and check that every client check passes, then read a known task with `mimir get`.
