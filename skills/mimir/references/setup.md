# Setup: install, bind, create, backfill

## Preflight

`command -v mimir` — if missing, install (macOS arm64 / Linux):

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/dbtlr/mimir/main/install.sh | sh
```

(or `bun add -g mimir` from source). A host keeps the board, and every command
reaches it through the pairing in `config.toml` (`[host] url`) and the device
token in `credentials.toml`. The CLI never opens a store. An install that is not
paired refuses every board command and says how to pair. The host can run on the
same machine.

## Pair with a host

The `store` commands refuse in the CLI. Backups run on the host with
`mimir-host store export`.

- **Check it with `mimir doctor`.** A connection, credential, or version error
  from any command means run `mimir doctor` and follow the remedy each finding
  names. A clean setup prints `doctor: no problems found`.
- **Pairing needs the operator.** `mimir pair <url>` prints a code on stderr
  and then waits, up to ten minutes, until someone approves it on the host
  (`mimir-host approve <code>` inside the host container, or the console's
  `/pair` page). Run it in the background or read its stderr as it streams,
  give the user the code and the link it prints, and ask them to approve.
  Never approve on their behalf.
- **A board from an earlier version moves by hand.** When a refusal names an old
  `store.sqlite` or a `[store]` section, tell the user before you pair: pairing
  copies nothing. Never delete the file, or remove the section while its board
  has not moved, to get past the message. If the user confirms that the board
  already moved, remove any `[store]` section and pair. If `[store]` names
  Postgres, run the host against that database, then remove the section and
  pair. Otherwise move the board in order:
  `mimir self-update 0.34.0-next.32`, the last version that can export it;
  `mimir store export board.json`; on the host's machine,
  `docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - < board.json`
  (a preview), then the same with `--apply`; `mimir self-update <the host's version>`;
  remove `[store]`; `mimir pair <url>`; `mimir doctor`. Confirm the move with the
  user before the import, because it writes to the host.

## Case 1 — the project exists, this working copy isn't bound

A clone binds itself when its `origin` matches the remote a project records. If
`mimir bind` still reports it unbound but the project exists in the store
(the `projects` tool, or `mimir projects`, lists its key):

```sh
mimir bind KEY        # validates KEY exists, writes git config mimir.project
```

Done. When the project has no remote yet and the origin is a network remote,
`bind` also records it on the project, so every other clone of the repo binds for
free. Linked worktrees share the binding. A clone with no `origin`, or one whose origin several projects share,
needs its own `mimir bind KEY`.

## Case 2 — new project

**The key is immutable. Confirming it with the user is the one mandatory
stop-and-ask in this skill — even when the user already named one.**

1. Propose a 2–4 uppercase-letter key derived from the project name (`mimir` → `MMR`),
   with one or two alternates. Check them against the `projects` tool with `status`
   `all` (`mimir projects --status all`), which lists every key already taken,
   archived ones included. Ask the user to
   confirm. The CLI enforces this gate: without `-y`/`--yes`, `create project`
   refuses non-interactively (exit 2) — passing `--yes` is the record that
   confirmation happened.
2. Then:

```sh
mimir create project "Display Name" --key KEY -y
mimir bind KEY
```

The bind is per clone and is not committed.

## Structure: start minimal

The hierarchy is project → initiative → phase → task, but **create levels only when
the work demands them**. Tasks may hang directly under an initiative; a phase exists
to bound a testable increment, an initiative to hold a theme. An empty four-level
scaffold is hygiene debt on day one, and empty containers read as `new` in every
rollup.

```sh
INIT=$(mimir create initiative "Build the API" --parent KEY -f ids)
mimir create task "Pick the framework" --parent "$INIT" --priority p1 -f ids
```

## Backfilling completed history

Lifecycle verbs are task-only (containers derive their status), and `done` accepts
todo → done directly — so completed history is cheap to record as **summary child
tasks marked done**:

```sh
T=$(mimir create task "Phases 0-3: scaffold, core, read+write surface" --parent "$INIT" -f ids)
mimir done "$T"
```

One summary task per shipped increment is plenty; the point is honest rollups, not
archaeology.
