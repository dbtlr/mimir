- Add a brief switch to every project (MMR-863). A project carries `briefed`, on or off, which decides whether the host writes daily briefs for it. It is off for existing projects and for new ones. `mimir update KEY --briefed` and `--not-briefed` set it, and `--no-briefed` is a second spelling of `--not-briefed` (the MCP `update` tool takes `briefed`, and `briefed: false` turns it off), and project reads report it the way they report `pinned`. A store export carries it as transfer document version 16, and an import of an older document reads it as off. Nothing reads the switch yet.

### Migration

**Affected surface.** The Engine's `updateProject` input and its project node view, which gain an optional `briefed` field; the `update` command's new flags; the store's `project` table; and the transfer document, now at version 16.

**Why.** The brief is written per project and only for projects that opt in, so the switch is board data that every client can read and change through the Engine.

**Before and after.** Before, a project had no brief switch. After, it has `briefed` (false until set), `mimir update KEY --briefed` and `--not-briefed` change it, and a project read reports `briefed`. Migration `0025_brief_foundation` adds the column on SQLite and Postgres, so the store's schema version stays 25. A build that reads transfer versions up to 15 refuses a version-16 document.

**Steps.**

1. Update the host first. It migrates its store when it starts and serves the new Engine field.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 25, then run `mimir update KEY --briefed` and `mimir get KEY` and confirm the project reports `briefed`; turn it off again with `--not-briefed`.
