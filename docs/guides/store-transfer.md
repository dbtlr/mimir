---
description: Export a host's store to a transfer document, import it elsewhere, and move a Norn vault into a host.
---

# Store transfer

`mimir-host store export` and `mimir-host store import` move work state through
one backend-neutral JSON document. The export is a backup of the host's store,
and the import restores it or loads a board into a new store. Run both in the
host's container, whose file system is read-only, so pass the document through
stdin and stdout. The commands below use `deploy/compose.yaml`.
The CLI has no store. To carry a board out of one an earlier version kept,
see [Move to a host](move-to-a-host.md).

## Back up

Pairing requests, device tokens, and [access grants](access-grants.md) are host
transport credentials and are excluded from export and import. Moving work state
to another host requires pairing its devices again and creating each grant
again, under a new name: history keeps the names the old grants wrote under. Import preserves any credentials already held by the target host.

`mimir-host store export` writes work state as one JSON document:

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store export - > board.json
```

The [transfer document](../schema/transfer.md) preserves IDs, timestamps,
project counters, linked records, and history. This includes decisions,
checklist items, deliveries, briefs, and guidance. Mimir recomputes derived values
such as status. Keep this file private.

The shell overwrites `board.json` and leaves a partial file when the export
fails. [Back up the store](host-maintenance.md#back-up-the-store) shows a form
that keeps a finished backup.

Given a filename instead of `-`, export refuses to overwrite an existing file.
It writes to a temporary file beside the target, named
after it, such as `board.json.1a2b3c4d.partial`, and moves it into place only
when the document is whole. So an export that fails or is interrupted before
the document is whole, or is killed, never leaves a file at the backup's name.
Only a killed export can leave the `.partial` file; remove it. On a volume
without hard links, such as exFAT, the finished file is copied into place
instead, and a kill during that copy can leave a truncated file at the backup's
name; check a backup there by importing it with a preview.

## Restore a board

To restore, start a host on an empty store, then import the file:

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - < board.json
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --apply < board.json
```

Review the preview before running the second command. Preview checks the
document and rolls back the transaction. `--apply` commits it. Check
`mimir projects` and read a known task with `mimir get ID` from a paired CLI.

A fresh import refuses a project already on the target. If validation
fails, correct the named record and retry. A failed transaction rolls back.
To resume a partial import, use the same complete document with `--resume`.
Mimir skips identical records and refuses a conflicting one.

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --resume < board.json
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --resume --apply < board.json
```

A fresh import is also refused when the board's history names an
[access grant](access-grants.md) that the target host already holds, revoked or
not. The two are different grants, and history would show both under one name.
The preview reports the refusal and lists the names. You cannot rename a grant,
and revoking it does not free its name, so import the board into a host that
has no grant of that name, such as a new one.

## Moving from a Norn vault

Releases through v0.20 could keep work state in a Norn-managed Markdown vault.
Norn was the v0.20 default, so a v0.20 config with no `backend` line under
`[store]` is a Norn install too. Current releases never
read the vault. Move it in two steps: export it with mimir v0.20, then import
the document on a [host](host.md). The importer accepts the earlier transfer format.

On the machine that holds the vault, with mimir v0.20 still installed, export:

```sh
mimir store export vault.json
```

Install the current release. Remove the `[store]` and `[vault]` sections from
its config. Copy the document to the host, preview the import, then write it:

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - < vault.json
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --apply < vault.json
```

[Pair the CLI](pairing.md) with the host.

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
