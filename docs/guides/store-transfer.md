---
description: Export a SQLite store to a transfer document, import it elsewhere, and move a Norn vault into the current store.
---

# Store transfer

`mimir store export` and `mimir store import` move work state through one
backend-neutral JSON document. The export is the backup for a local SQLite
store, and the import restores it or loads a board into a new store. A paired
CLI has no store; the host runs the same commands as `mimir-host store export`
and `mimir-host store import` ([Back up the store](host-maintenance.md#back-up-the-store)).

## Back up

Pairing requests and device tokens are host transport credentials and are excluded
from export and import. Moving work state to another host requires pairing its
devices again. Import preserves any credentials already held by the target host.

`mimir store export` writes work state as one JSON document:

```sh
mimir store export board.json
```

The [transfer document](../schema/transfer.md) preserves IDs, timestamps,
project counters, linked records, and history. This includes decisions,
checklist items, deliveries, and briefs. Mimir recomputes derived values
such as status. Keep this file private.

Export refuses to overwrite an existing file. Name a new path, or remove the old
backup first. The export writes to a temporary file beside the target, named
after it, such as `board.json.1a2b3c4d.partial`, and moves it into place only
when the document is whole. So an export that fails or is interrupted before
the document is whole, or is killed, never leaves a file at the backup's name.
Only a killed export can leave the `.partial` file; remove it. On a volume
without hard links, such as exFAT, the finished file is copied into place
instead, and a kill during that copy can leave a truncated file at the backup's
name; check a backup there by importing it with a preview.

Use `-` in place of a filename to stream an export to stdout or an import
from stdin.

## Restore a board

To restore, import the file into an empty store. A local SQLite store creates
and migrates its schema when it opens:

```sh
mimir store import board.json
mimir store import board.json --apply
```

Review the preview before running the second command. Preview checks the
document and rolls back the transaction. `--apply` commits it. Check
`mimir projects` and read a known task with `mimir get ID` after restoring.

A fresh import refuses a project already on the target. If validation
fails, correct the named record and retry. A failed transaction rolls back.
To resume a partial import, use the same complete document with `--resume`.
Mimir skips identical records and refuses a conflicting one.

```sh
mimir store import board.json --resume
mimir store import board.json --resume --apply
```

## Moving from a Norn vault

Releases through v0.20 could keep work state in a Norn-managed Markdown vault.
Norn was the v0.20 default, so a v0.20 config with no `backend` line under
`[store]` is a Norn install too. Current releases use SQLite by default.
`[store] backend = "norn"` is a fatal config error, and a config with no
`backend` line opens an empty SQLite store and never reads the vault. Move the
vault in two steps: export it with mimir v0.20, then import the document with
this release. The importer accepts the earlier transfer format.

On the machine that holds the vault, with mimir v0.20 still installed, export:

```sh
mimir store export vault.json
```

Install this release. Remove the `backend = "norn"` line if the config has one,
and the `[vault]` section. The install now opens the local SQLite store.
To share the board across machines, import the document into a
[host](host.md) instead, as [Move to a host](move-to-a-host.md) describes.

Preview the import, then write it:

```sh
mimir store import vault.json
mimir store import vault.json --apply
```

Verify the result:

```sh
mimir overview
mimir doctor
```

### Removing a leftover snapshot timer

A v0.20 install that enabled the snapshot timer has a snapshot
timer unit, which this release no longer manages. It runs a command that no
longer exists, so remove it by hand.

On macOS:

```sh
launchctl bootout gui/$(id -u)/com.dbtlr.mimir.snapshot
rm ~/Library/LaunchAgents/com.dbtlr.mimir.snapshot.plist
```

On Linux:

```sh
systemctl --user disable --now com.dbtlr.mimir.snapshot.timer
rm ~/.config/systemd/user/com.dbtlr.mimir.snapshot.timer ~/.config/systemd/user/com.dbtlr.mimir.snapshot.service
systemctl --user daemon-reload
```
