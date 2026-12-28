- Change the error for `--fields` on most commands that do not take it, such as `get` and `list`, and for `--format` or `--http` on a few, such as `mcp install` (MMR-1204). It now names the commands that do, as in `Command "get" does not take "--fields". Commands that take it: skills status.`, and its code is `misplaced-option`, where it was `unknown-option`. The exit code is still 2.
- Fix `mimir` failing to start in a folder whose `bunfig.toml` Bun cannot load, such as one that names a missing `preload` (MMR-1204). The binary no longer reads the `bunfig.toml` or the `.env` files of the folder it starts in, so another project's settings do not reach it.

### Migration

**Affected surface.** Scripts that read the error code `unknown-option` from `-f json` or `-f jsonl`, or match the text `Unknown option`, after passing one of these three flags to a command that does not take it. Also a setup that gives `mimir` an environment variable, such as `NO_COLOR` or `XDG_CONFIG_HOME`, through a `.env` file in the folder it starts in.

**Why.** Loom 0.23 recognizes more flags that belong to another command, and names the commands that take them. Its build tool also stops a compiled binary from running or reading another project's Bun configuration.

**Before and after.**

```sh
mimir get MMR-1 --fields id -f json # before: "code":"unknown-option"
mimir get MMR-1 --fields id -f json # after: "code":"misplaced-option"
```

**Steps.**

1. Where a script matches the code `unknown-option`, match `misplaced-option` too. Where it matches the text `Unknown option`, match `does not take` too. Exit code 2 covers every usage error, so read it instead only where the script handles them all alike.
2. Set a variable that `mimir` read from a `.env` file in the environment that starts it.

**Validation.** Run `mimir get MMR-1 --fields id -f json`, and check that the script handles the failure.
