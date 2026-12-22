---
description: Move a CLI-only install's board into a Mimir host, pair the CLI with the host, and confirm that the CLI works through it.
---

# Move a CLI-only install to a host

A CLI-only install keeps its board in the SQLite file `store.sqlite` in its
data directory. After the move, the [host](host.md) owns the board. The CLI
reads and writes it through the host with a device token, and it holds no store
and no database credentials.

A board that already lives in a Postgres database does not move through the
CLI. Run the host against that database instead, as
[Run it on a server against Postgres](host.md#run-it-on-a-server-against-postgres)
describes, and continue from step 4.

The steps use two machines: the one with the CLI and the one that runs the
host. They can be the same machine. The host commands use
`deploy/compose.yaml`, as the [host guide](host.md) does. Add
`-f deploy/compose.postgres.yaml` for a host on Postgres.

## Before you start

- Stop agents and other sessions that write to the board. Work recorded after
  the export stays in the old store. Keep writers stopped until you verify the
  move. Save a copy of `config.toml` before changing it.
- Record the executable path each writer uses. Check launcher and MCP settings
  as well as `command -v mimir` in the writer's environment. Your shell may
  use a different installation.
- Run a host at least as new as the CLI. `mimir pair` checks the host's version
  window before it files a request, and refuses with the remedy when the CLI is
  outside it.

### If the CLI changed before you exported

Check `mimir version`. If a newer binary on your PATH points at a different
installation, run the original registered CLI by its full path for step 1.
A copied binary or an unmanaged install
[does not inherit your board](install-location.md).

If the original binary was replaced, back up the entire local data directory
with writers stopped. If the new CLI can still read the known board and
export it, use it. Otherwise, use the [versioned installer](install-location.md)
at the original installation path with a release that supports both local
export and the database schema on disk. For a missing or mismatched
installation record, follow
[the installation recovery steps](install-location.md#upgrade-an-earlier-installation).
Do not point an older binary at a store a newer version has migrated.
If you already have a verified, up-to-date export and the comparison
results from step 1, start at step 2.

## 1. Export the board

On the CLI's machine, record a known task and the ready queue for comparison.
Replace `AUR` and `AUR-12` with a project and task on your board:

```sh
mimir get AUR-12 --col history,deps
mimir next -s AUR -f ids
```

If the CLI cannot find the task, stop and check the installation.
Project-wide `next` excludes tasks reserved by a delivery. For each active
delivery, also record its ready order. Replace `AUR-d1` with its ID:

```sh
mimir next -s AUR --delivery AUR-d1 -f ids
```

Export the board:

```sh
mimir store export board.json
```

The export is one transfer document that keeps every id, sequence, and
timestamp. It refuses to overwrite an existing file. See
[Store transfer](store-transfer.md) for what the document holds.

## 2. Start the host

Start a host on an empty store, as [Run the Mimir host](host.md) describes:

```sh
docker compose -f deploy/compose.yaml up -d --wait
```

When the CLI runs on another machine, make the host reachable from it first.
See [Reach it from another device](host.md#reach-it-from-another-device).

## 3. Import the board on the host

Copy `board.json` to the host's machine. Preview the import. This command
reports what it would create and writes nothing. `-T` keeps the document's
bytes off a terminal.

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - < board.json
```

Check the preview before applying the same file:

```sh
docker compose -f deploy/compose.yaml exec -T mimir mimir-host store import - --apply < board.json
```

If the copy was cut short, copy the intact export again and repeat the
preview. If the target already holds one of the projects, a fresh import
refuses it. Check whether the first attempt committed before retrying.
Use [`--resume`](store-transfer.md#restore-a-board) only with the same
complete export from that move. It skips identical records and refuses
conflicts. It does not merge two boards.

## 4. Remove `[store]` from the CLI's config

Choose the installation the writers will use after the move. For steps
4–7, use **that installation's** config and replace `mimir` in each CLI
command with its full executable path. If the original CLI is outside the
host's version window, pair a compatible installation and repoint the
writers to it. Pairing a different installation does not switch them over.

Delete the `[store]` section, with every key under it, from the CLI's
`config.toml`. A default SQLite install has no `[store]` to remove. A CLI that
still sets `backend = "postgres"` or a `url` refuses to run and points here.

`mimir pair` refuses while `[store]` is present. Its message names the config
file, and the line after it lists the steps of this guide:

```text
/home/ana/.config/mimir/config.toml declares [store]: this install owns a local board, and pairing would leave it behind
```

A default SQLite install keeps its board in `store.sqlite` instead, and
`mimir pair` refuses while that file holds a project, archived projects
included. Its message names the file:

```text
/home/ana/.local/share/mimir/store.sqlite holds this install's local board, and pairing would leave it behind
```

Step 5 passes `--leave-local-board` to pair anyway. An absent or empty
`store.sqlite` needs no flag.

The old store is not changed. The CLI no longer reads it after pairing. Keep it
as a backup until step 7 confirms the board on the host.

## 5. Pair the CLI with the host

Run `mimir pair` with the URL the CLI's machine reaches the host by, such as
its `tailscale serve` name. When the CLI runs on the host's machine, the URL is
`http://localhost:64647`. Give each installation a unique `--device` name
on that host. The default is the first part of the hostname, so two
installations on one machine can share it. Pairing the second under the
same name revokes the first installation's token.

```sh
mimir pair https://box.tail1234.ts.net --device laptop-cli --leave-local-board
```

Leave `--leave-local-board` off when `store.sqlite` is absent or holds no
project. The CLI shows a code and waits:

```text
pairing code K7QM-2P9D
approve with mimir-host approve K7QM-2P9D on the host
or open https://box.tail1234.ts.net/pair?code=K7QM-2P9D
the request expires at 2026-10-21 14:32 EDT
◐ Waiting for approval · 4.2s
```

Check that the code matches, and approve it on the host:

```sh
docker compose -f deploy/compose.yaml exec mimir mimir-host approve K7QM-2P9D
```

Or open the link and approve the request on the console's `/pair` page. The
CLI reports the pairing:

```text
✔ Approved · 6.1s
✓ paired as laptop-cli with https://box.tail1234.ts.net (host 0.26.0)
```

It saves its device token in `credentials.toml` and the host's URL as
`[host] url` in `config.toml`. See
[Pair the CLI with a host](pairing.md#pair-the-cli-with-a-host) for its flags and
for what happens when a request is denied or lost.

## 6. Check the setup

```sh
mimir doctor
```

A clean remote setup passes every check:

```text
✓ host configuration
✓ credentials file (0600)
✓ credentials origin
✓ host health
✓ version window
✓ device token
record health: run mimir-host doctor inside the host container
✓ doctor: no problems found
```

Doctor stops at the first check that fails and names its remedy. Without color,
`[ok]` replaces `✓`.

## 7. Confirm the board

Read a task from the imported board, by the id it had before the move:

```sh
mimir get AUR-12 --col history,deps
mimir next -s AUR -f ids
```

Repeat the delivery check from step 1 for each active delivery:

```sh
mimir next -s AUR --delivery AUR-d1 -f ids
```

Compare the task, history, dependencies, project queue and each delivery's
order with the local results. Check a linked artifact if you have one.
Keep the old store and export until you have verified the move.

## Move the other machines

Export and import once. Repeat steps 4–7 for each installation that will
write to this board. Before restarting any writer, verify its launcher
resolves to the paired executable and run steps 6 and 7 in its environment.
Check that the configured host URL is the intended one. If any check fails,
keep writers stopped. Once writes resume on the host, the old store is no
longer an up-to-date backup.

## Source

- [Local export and import](../../packages/cli/src/commands/store.ts)
- [Host administration commands](../../packages/host/src/admin/)
- [CLI pairing](../../packages/cli/src/commands/pair.ts)
