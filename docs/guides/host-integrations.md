# Connect T3 Code and enable notifications

[Run the Mimir host](host.md) · [All guides](README.md)

These features work independently. If you enable both, use the same
secret key. Keep it outside the database and back it up separately.

## Connect T3 Code

The host can connect to one T3 Code
server and reach the T3 systems linked to it. The connection's access token is
encrypted in the database with the key you keep separately.

1. If you already use Web Push, reuse its key. Otherwise generate a key
   and save it with your deployment secrets.

   ```sh
   openssl rand -base64 32
   ```

2. Set these variables on the host, then restart it:
   - `MIMIR_T3_URL`: the T3 server's origin, such as
     `https://asgard.tail1234.ts.net`. Use HTTPS, or HTTP on a loopback name.
     It must be the origin T3 reports as its own address.
   - `MIMIR_SECRET_KEY_FILE`, naming a mounted file that holds the key, or
     `MIMIR_SECRET_KEY` with the key itself. Prefer the file: container
     inspection shows environment values.
   - `MIMIR_HOSTS`, to turn on the Host allowlist. An empty value is allowed.
   - `MIMIR_URL`, as an HTTPS origin, unless you open the console only on
     loopback. T3 returns the browser only to an HTTPS or loopback address.

3. Open **Settings**, then **Connections** (`/settings/connections`), in the console. The **T3 Code** card shows the connection's
   state. When a setting is wrong, the card names it.
4. Select **Connect T3**. On T3's screen, approve the connection and pick full
   access if threads that Mimir launches should run without approval prompts.
   T3 returns you to `/settings/connections`, which reports the outcome.

A connection lasts 30 days. When it expires, or T3 stops accepting it, the
card says so: select **Reconnect T3** and approve again. Changing the secret
key makes the saved connection unreadable, and the card asks you to connect
again.

### Recover a task launch

In a project with the workflow on, a [task launch](../user/console-projects.md#start-a-conversation-in-t3)
checks the displayed version before contacting T3, after checking the
destination and when reserving the task. An edit during the destination
check stops the launch before a thread opens. If another session claims the
task or the terms change while T3 opens the thread, a thread can exist without a
reservation. The host leaves that thread open and adds no permission.

| What happened | What to do |
| --- | --- |
| T3 did not answer | Use Retry. It reuses the request ID so T3 can return the same thread. |
| T3 answered but the board did not confirm the reservation | Check who has the task. Retry checks the board before attempting the write again. |
| The reservation succeeded but the thread missed its message | Retry the notification or open that thread and ask it to read the board. No new agreement is needed. |

**Tell it again** only sends a notification for the original reservation.
This still works if someone turns the workflow off. If the task was
released or reassigned, the old thread receives nothing. If a temporary hold stops
a launch, retry the same attempt once the hold is lifted.

The console keeps the attempt in the current tab until it finishes or you
dismiss it. With session storage available, reloading that tab keeps the
attempt even if the host was still answering. Reloading never sends it again.
The tab saves the destination, launch options and version identifier, along
with any known thread. It leaves out task text and notes. If the task changed
and you reloaded, the console can show you the current version but cannot
compare it with the text from before the launch.

If you closed the tab, switched devices or blocked storage, check the task’s
session and the existing thread before starting another attempt. The host
remembers the most recent confirmed reservation for a task across restarts.
This receipt stays on the host. A reservation on a different host or in
another session cannot be recovered as this launch.

## Turn on Web Push notifications

The host can send a notification to each browser that subscribed to it when
something needs you. A push carries the record's title and a short text, and
opening it opens the record in the console. The host signs each push with a
key that it stores in the store, encrypted under the secret key.

Set these variables on the host, then restart it:

- `MIMIR_PUSH_CONTACT`: a contact the push services can reach if your host
  misbehaves. Use a `mailto:` URL with one address, such as
  `mailto:you@example.net`, or an `https:` URL whose host is not this
  machine: not `localhost` or a name under it, not an address in
  `127.0.0.0/8`, and not `0.0.0.0` or `[::1]`.
- `MIMIR_URL`, as an HTTPS origin. A notification opens this address. HTTP
  is allowed only on a loopback name, for a development host.
- `MIMIR_HOSTS`, to turn on the Host allowlist. An empty value is allowed.
- `MIMIR_SECRET_KEY_FILE` or `MIMIR_SECRET_KEY`, as for
  [T3 Code](#connect-t3-code). Both integrations use the same key.

Then open the console in each browser and go to Settings › Notifications. Turn
on subscribes that browser; Send test notification checks that it arrives. The
page lists every subscribed browser. Each other browser can be tested or
removed, and one subscribed under an old key can only be removed. On an
iPhone or iPad, open the console from the Home Screen first. Open the console
at the address `MIMIR_URL` names: the host refuses a subscription from any
other.

A notification is sent when the inbox gets a new entry of a kind that has
[push on](#set-badge-and-push-for-each-inbox-kind), unless every change behind it
was your own. The decisions on one delivery are a single entry: a decision that
joins it sends nothing more until you mark the entry read or dismissed, every
decision it opened with is settled, or the delivery reaches its milestone. A device keeps one
notification for each record, so when a record moves to a heavier kind, the new
notification replaces the earlier one. Briefs are announced together by the
morning brief pass.

Five kinds have push off until you turn it on: `blocked` (a task blocked on you
that isn't holding up other work), `decisions` (decisions on a delivery that
isn't at its milestone, or with no delivery), `guidance_change` (a change to a
project's rules that awaits your ruling), `needs_answers`, and `brief`. Turn
on **Notify** for a kind in Settings › Notifications, or use `mimir-host`:

```sh
mimir-host kinds set blocked push on
mimir-host kinds set decisions push on
mimir-host kinds set guidance_change push on
mimir-host kinds set needs_answers push on
mimir-host kinds set brief push on
```

Each browser can also turn kinds off for itself on the Notifications page,
with one switch for each kind that has push on. When you turn a kind's push off,
its switch leaves that list, and the browser's own choice is kept for when push
is on again.

| Kind                  | Device switch            |
| --------------------- | ------------------------ |
| `blocked_holding`     | Blocked, holding up work |
| `blocked`             | Other blocked tasks      |
| `delivery_stopped`    | Stopped deliveries       |
| `decisions_milestone` | Decisions at milestone   |
| `decisions`           | Other decisions          |
| `guidance_change`     | Guidance changes         |
| `needs_answers`       | Tasks that need answers  |
| `brief`               | Briefs                   |

A browser gets a notification when the kind has push on and that browser has not
turned its switch off. A device lists only the kinds with push on, and keeps its
choice for a kind you turn off until you turn that kind on again. **Turn off**
forgets every choice that device made. A test notification ignores both. After a host update a
console can keep running the earlier version, even after a reload. Select
**Refresh now** on its update notice before you change its switches.

When a setting is missing or wrong, the host still starts. It logs one
warning for each problem, naming the setting but never its value, and sends
no notification until you fix the setting and restart.

Changing the secret key makes the stored signing key unreadable. The host
then sends nothing until you restore the old secret key. If the old value is
lost, use Reset push key on the Notifications page. A reset replaces the
signing key, so every device stops receiving notifications until its console is
opened again, and each browser then subscribes again by itself. A browser that
does not report its subscription's key, and that turned notifications on
before the console stored that key, can stay Off after its console is
reopened; tap Turn on there.

## Set badge and push for each inbox kind

The host keeps a badge setting and a push setting for each inbox kind, once for
the whole installation. Badge says whether the kind counts toward the app badge,
and push whether a new entry notifies you outside the app. The console's
top-bar alert and the app icon count the inbox entries you have not cleared of
kinds whose badge is on. A push setting applies to the next notification. A push
for a new inbox entry carries the same badge count; the morning brief push and a
test push carry none. A device updates its icon only when such a push arrives or
its console reads the count, so an entry of a kind with badge on and push off
reaches the icon at the next of either.

| Kind                  | Badge | Push |
| --------------------- | ----- | ---- |
| `blocked_holding`     | on    | on   |
| `blocked`             | on    | off  |
| `delivery_stopped`    | on    | on   |
| `decisions_milestone` | on    | on   |
| `decisions`           | on    | off  |
| `guidance_change`     | on    | off  |
| `needs_answers`       | off   | off  |
| `brief`               | off   | off  |

In the console, change them in Settings › Notifications, under **Every device**.
Each kind has a **Badge** switch and a **Notify** switch, which is its push
setting. Both save even when Web Push is not set up on the host. In the host
container, change the same settings with `mimir-host`
([how to run it](host-maintenance.md)), and an open console shows the change
within seconds:

```sh
mimir-host kinds list
mimir-host kinds set brief push on
mimir-host kinds reset brief
```

`set` changes one setting and leaves the other. `reset` returns both to the
defaults. A change needs no restart. An unknown kind or value exits 2, lists the
valid ones, and writes nothing.
