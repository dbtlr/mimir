# Pair a device with the host

[Run the Mimir host](host.md) · [All guides](README.md)

Pair once per device to use the host’s board from the CLI and from the agents on
that device, whose MCP server uses the same pairing. A device's token opens `/trpc` and
`/device/mcp` on the host, and never `/mcp`.
**Pairing does not transfer a local board.** If an earlier version kept a
board on this machine, [move it first](move-to-a-host.md).

## Pair the CLI with a host

1. Run `mimir pair http://localhost:64647` on the host machine, or use
   the private HTTPS URL from [another device](host.md#reach-it-from-another-device).
2. Leave the terminal open. Follow its link to the console, check the code,
   and approve the request. The code expires in ten minutes.
3. Wait for the CLI to report the device name and host. Run `mimir doctor`
   to check the connection and `mimir projects` to verify the board.

## Pair devices from the console

The console approves and unpairs devices without a shell on the host.

1. Open `/pair` in the console. A `?code=` in the URL, as `mimir pair` prints it,
   fills the code in.
2. Check that the code matches the one the device's terminal shows. The page
   then shows the device name, when the request was filed, and when it expires.
   A code that is wrong, already used, or expired gets one message: "No waiting
   request has this code."
3. Select **Approve** or **Deny**. When the device is already paired, the page
   warns that approving replaces its token. After approval, the device finishes
   pairing on its next poll.

`/settings/devices` lists the requests that are waiting and the devices that are paired,
with when each was last used. A request's code is stored hashed, so the list
cannot show it. Decide on `/pair` with the code the device displays. Select
**Unpair** on a paired device and confirm to revoke its token at once. The
device must pair again to regain access.

## Options and saved settings

- `mimir pair` uses the URL’s origin. In a terminal it can prompt for a
  missing URL. Scripts must supply one.
- `--device` sets the name shown on the host. The default is the first
  part of the lowercased hostname, so `Laptop.local` becomes `laptop`.
- `-f json` and `-f jsonl` print `device`, `origin`, and `host_version` on
  stdout. The code, approval link, and expiry go to stderr. The CLI never
  prints the device token.

After approval, the CLI writes `credentials.toml` with mode `0600`, then
sets `url` in the `[host]` section of `config.toml`. It preserves comments
and other settings. Pairing again with the same host rotates the token.

Switching hosts prompts for confirmation in a terminal. `--yes`,
`--no-input`, and noninteractive runs skip that prompt. The old host
still recognizes the device until you revoke it there with
`mimir-host unpair <device>`.

## Troubleshoot pairing

### The CLI refuses before showing a code

- **`[store]` section.** An earlier version kept its own board there.
  [Move the board](move-to-a-host.md), then remove the section.
  An old `store.sqlite` does not prevent pairing. The CLI names the file and
  leaves it as it is.
- **Configuration.** Check the named path and its permissions. The CLI
  needs writable configuration and credential directories, valid TOML,
  and a regular `[host]` section if present. An inline table or dotted
  key for `host` prevents the edit.
- **Version.** The CLI reads `/health` before requesting approval. If the
  versions are incompatible, follow the [upgrade order](host-maintenance.md#upgrade-the-host-and-its-paired-clis).

### The code expired or the connection dropped

The CLI polls at the host’s interval, bounded to 1–60 seconds. It uses
the host’s expiry information so a wrong local clock cannot end the wait
early. After a connection failure it retries until that deadline. If the
host keeps reporting `pending`, the CLI waits up to one extra minute.

Denial, expiry, or cancellation normally leaves the files unchanged.
An approval already returned by a poll is saved even if you pressed
Ctrl-C during that poll. If the host issued a token but the response was
lost, the previous token may already be invalid. Follow the CLI’s warning
to unpair the device on the host and pair again.

See the [pairing protocol](host-protocol.md#pair-a-device) for request
and response details.
