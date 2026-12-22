# Run agents on the host

[Run the Mimir host](host.md) · [All guides](README.md)

[Configure Claude](#set-up-agent-runs) to [groom a task](#groom-a-task-with-an-agent)
or [write a daily brief](#write-a-projects-daily-brief). Both use the same
run slot and [token budget](#know-what-the-token-budget-counts).
For private code, [configure Git access](#clone-private-repositories).

## Set up agent runs

The host uses your personal Claude subscription to groom tasks and write
daily briefs. When you configure `MIMIR_AGENT_TOKEN_FILE`, each `todo`
task shows **Groom with agent**. The card reports setup problems. The
host checks settings at startup and before every run.

Use a token from a personal Claude plan. A token from a Team or Enterprise
organization makes Claude Code apply that organization's server-managed
settings to every run, and the host cannot detect or turn them off.

1. On a machine where you are signed in to Claude Code, run
   `claude setup-token` and save the token it prints in a file.
2. Mount the file into the container and set `MIMIR_AGENT_TOKEN_FILE` to its
   path, such as `/run/secrets/agent_token`. The host runs as UID 1000, so the
   file must be readable by that user.
3. Set `MIMIR_HOSTS`. Agent runs stay off without Host filtering.
4. Give `MIMIR_DATA_DIR` a writable directory. Each run keeps its Claude Code
   configuration and temporary files there, under `agent/runs/`. The host
   deletes a run's directory when the run ends, so it keeps no transcripts.

The host reads the token file at each use, so to rotate the token, replace
the file. The console never accepts a token; the Groom with agent card shows
the file's age. A `setup-token` token lasts one year.

When `MIMIR_AGENT_TOKEN_FILE` is set but the file is missing, unreadable, or
empty, or when `MIMIR_HOSTS` is unset or `MIMIR_DATA_DIR` is not writable, the
host starts and logs a warning that names the setting, and agent runs stay off
until it is fixed. When the API refuses the token, agent runs stay
disconnected until you replace the file, and the card shows the refused
file's age.

These settings tune agent runs. Each one is optional. A value that is not
valid logs a warning that names the setting, and the host uses the default.

| Variable | Meaning | Default |
| --- | --- | --- |
| `MIMIR_AGENT_DAILY_TOKENS` | The tokens agent runs may process in one day, counting input, cache reads, cache writes, and output across every model. | `10000000` |
| `MIMIR_AGENT_RUN_TOKENS` | The tokens the host reserves for one run when it starts, and the estimate at which it stops the run. A run's final usage total can still be higher; see [Know what the token budget counts](#know-what-the-token-budget-counts). A value above the daily budget warns, and the host uses the daily budget. | `4000000` |
| `MIMIR_AGENT_MAX_TURNS` | Maximum turns for a grooming run. Brief runs have a separate limit of 60. | `50` |
| `MIMIR_AGENT_BUDGET_TIMEZONE` | The IANA time zone whose midnight starts a new budget day, such as `America/New_York`. Case does not matter: `utc` is stored as `UTC`. A UTC offset such as `+05:00` is not valid. | `UTC` |
| `MIMIR_AGENT_MODEL` | The model a grooming run asks for. | `claude-opus-5-5` |
| `MIMIR_AGENT_BRIEF_MODEL` | The model a brief run asks for: the writer of a project's daily brief. | `claude-fable-5-2` |
| `MIMIR_AGENT_BRIEF_HOUR` | The time of day, `HH:MM` in 24-hour time, from which the morning's brief pass runs. | `07:00` |
| `MIMIR_AGENT_BRIEF_TIMEZONE` | The IANA time zone of `MIMIR_AGENT_BRIEF_HOUR`, read as `MIMIR_AGENT_BUDGET_TIMEZONE` is. The brief writer's day follows it too: the date its prompt gives and the packed page it reads. An invalid value falls back to the budget's time zone. | The value of `MIMIR_AGENT_BUDGET_TIMEZONE` |
| `MIMIR_AGENT_CLAUDE_PATH` | The Claude Code executable a run starts. The image sets it to `/usr/local/bin/claude`, the Claude Code release the host's Agent SDK is pinned to. A path that is not an executable file turns agent runs off with a warning. | The SDK's own executable |

A grooming run reads only the project's clone and reaches the board only
through its run grant: reads within the task's project, and notes, a grooming
state, and planning artifacts on the run's own task. It has no shell, write,
or web tools. It may start read-only subagents, but never in the background.
A brief run reads the project's board and nothing else: no clone, no files,
no subagents, and no writes.

### Know what the token budget counts

The host keeps its own count of the tokens agent runs process, because a
`setup-token` token cannot read your plan's limits. A token is any input,
cache read, cache write, or output token, on any model a run uses: the
model you set, its subagents, and Claude Code's own background calls on
other models.

- **The day.** A budget day starts at midnight in
  `MIMIR_AGENT_BUDGET_TIMEZONE` and resets at the next midnight there. A run
  counts against the day it started in.
- **Starting a run.** The host reserves `MIMIR_AGENT_RUN_TOKENS` for the run.
  It refuses the run unless the day's usage plus that reservation fits
  `MIMIR_AGENT_DAILY_TOKENS`. The check and the reservation are one database
  transaction, so two starts at once, even from two hosts sharing a store,
  cannot both fit a budget that only one fits.
- **While a run works.** The host estimates the run's usage from the main
  agent's streamed usage, plus an allowance for each turn's output and a
  400,000-token allowance for each subagent it starts. It refuses a subagent
  whose allowance does not fit the run's reservation, and it stops the run
  when the estimate reaches the reservation. A grooming run also stops after
  `MIMIR_AGENT_MAX_TURNS` turns.
- **When a run ends.** A run that ends with Claude Code's usage total counts
  that total, which can be less or more than its reservation; a total past
  the estimate is named in the run's outcome. A run that ends without a
  total, because the host stopped it, it crashed, or its host stopped, counts
  its reservation or its streamed usage, whichever is larger. A run whose
  clone failed to sync counts nothing.

The host refuses to start a run, and says why, when:

- agent runs are not set up, or the API refused the token;
- Claude Code managed settings are present, such as
  `/etc/claude-code/managed-settings.json`, because they would apply to the
  run (the image carries none);
- the task is not a `todo` task in the project, or the project has no remote;
- another run is running, because the host runs one at a time;
- the day's budget cannot cover the run's reservation. The refusal names the
  time the budget day resets. To run sooner, wait for the reset or raise
  `MIMIR_AGENT_DAILY_TOKENS`.

A clone that fails to sync is not a refusal. The run has already started, so
it ends as a failed run whose outcome names the reason the sync failed.

A host that stops while a run is running leaves the run's record behind.
After two minutes without a heartbeat from its host, the run shows as stale,
and the next host start or run start marks it interrupted. It then counts as
a run that ended without a total.

### Groom a task with an agent

1. Open a `todo` task's page. The **Groom with agent** card sits above the
   description and shows the model, the day's budget with the run's
   reservation, and the token file's age.
2. Select **Groom with agent**. The card, and the work page's Now section,
   show the run and its token use while it works.
3. Read the agent's notes in the task's timeline when the run ends. The agent
   checks the description against the code, cites files and lines, and sets
   the task's grooming: **groomed**, or **needs answers** with each question
   and a recommended answer. It never changes the task's status.

When a run cannot start, the card says why, using the reasons above. Managed
settings on the host show on the card before you select anything, with their
paths. A run that failed shows its outcome on the card, with **Try again**. A
stale run on the task shows that it stopped reporting, with **Try again**,
because a new start marks it interrupted; a stale run on another task does
not block a start. To set the remote a project needs, run
`mimir update <KEY> --remote <url>`.

### Stop an agent

1. Select **Stop** in the running card's header, or the stop icon on the
   run's row in the work page's Now section.
2. Select **Stop run** in the confirm. **Keep running** closes it and changes
   nothing.

The agent finishes the step it is on and then stops, usually within seconds.
The card reads **Stopping the agent** until the run closes, and then **You
stopped this run**, with the tokens it used. The run is charged what it
really used. If it has not stopped after 5 minutes, the host aborts it, and
it counts its reservation or its streamed usage, whichever is larger. A run
stopped before it reached the agent, during its clone sync, is charged
nothing. Notes the agent already wrote stay on the task.

Only the host process that started a run can stop it. During a deploy, while
an old container still runs a run, the new one shows no **Stop** for it; that
run finishes, or stops reporting and is interrupted by the next start.

### Write a project's daily brief

A brief run writes one project's daily brief. The writer reads the project's
packed page and may open records on that project's board to check a claim.
It cannot change the board. The host checks the brief it returns and saves it
as the project's latest brief.

The host writes briefs on its own each morning (see
[The morning's briefs](#the-mornings-briefs)). To write one now:

1. Open **Brief** and turn on **Daily brief**, or run `mimir update <KEY> --briefed`.
2. On the project's **Brief** tab, select **Refresh**. Or, inside the host
   container, run `mimir-host brief run <KEY>`. The command
   waits for the run and prints its outcome:

   ```text
   ✓ wrote the brief for MMR: succeeded: saved MMR-b3 with 2 pieces (31 turns; settled 2410000 tokens)
   ```

   Ctrl-C, or SIGTERM to the command, stops the run. The writer finishes the
   step it is on, the run closes as cancelled, saves nothing, and is charged
   what it really used. The command waits for that, up to the 5-minute grace
   period a stopped run has; a second Ctrl-C quits at once and leaves the run
   to be interrupted later.

A brief run takes the one running slot and the daily budget that grooming
runs use, and it reserves `MIMIR_AGENT_RUN_TOKENS` like any other run. It may
take up to 60 turns and 20 minutes; a run past either limit stops. A brief run
is refused for an unknown or archived project and for a project whose switch
is off. A run that fails, runs out of time, or returns a brief that the host's
checks refuse saves nothing. The project's latest brief stays as it was, the
command exits 1, and the run's outcome lists each failed check. While a brief
run holds the slot, the **Groom with agent** card says that an agent is
writing that project's brief.

The **Brief** tab shows a run while it writes, and holds **Refresh** while the
switch is off, the page is offline, or another run holds the slot. When the
project's latest brief run did not finish, a banner over the brief says why
and offers **Try again**, which starts a run as **Refresh** does.

#### The morning's briefs

Once a day, from `MIMIR_AGENT_BRIEF_HOUR` in `MIMIR_AGENT_BRIEF_TIMEZONE`,
the host starts a brief run for each project that is due, one at a time. A
project is due when its switch is on, it is not archived, and it has no brief
yet or has changed since its latest brief's page was read. A change is
anything the brief reads: tasks and the rest of the work tree, their
transitions and notes, seeds, artifacts, scratchpads, decisions, and
deliveries with their events. A change to the project's own settings, its
brief switch included, does not count, and neither does the brief itself.

- **One pass a day.** The host records each day's pass in the store before it
  starts a run, so a restart later that day, or a second host on the same
  store, runs no second pass.
- **A missed hour.** A host that was down at the hour runs the day's pass
  when it starts.
- **The database clock.** The host reads the hour from the database's clock,
  as it judges run liveness, so a host with a skewed clock runs the pass at
  the same time as any other.
- **When runs cannot start.** While agent runs are not set up, or Claude Code
  managed settings are present on the host, the day's pass waits and runs
  once runs can start. While another run holds the slot, the pass
  waits for it. A refused project is skipped; a refusal of the runtime, such
  as a spent daily budget, ends the pass, and each is logged.
- **A notification, if you ask for one.** The pass can send one Web Push for the
  new briefs. It is off by default; see
  [Turn on Web Push notifications](host-integrations.md#turn-on-web-push-notifications).

## Clone private repositories

The image carries git, and the host can keep a clone of each project's
repository in `MIMIR_DATA_DIR`.
Each clone has two directories:

- `clones/<PROJECT_KEY>` holds the checked-out files that agent runs
  read. It contains no `.git`.
- `git/<PROJECT_KEY>` holds the clone's git directory. It sits beside
  `clones`, outside every checkout, and only the host's own git calls write it.

Each sync empties the checkout, then checks the remote's default branch out
into it, so nothing left in the checkout since the last sync survives. The host syncs a
project's clone before each agent run and creates no clone otherwise. The host fetches the project's remote over HTTPS only, as
`https://<host>/<path>.git`. A remote that needs SSH or a port other than 443
is not supported, and a project without a remote has nothing to clone.

You can set up the credentials setting now: the host checks it at startup and
warns about a problem, as described below.

Public repositories need no setup. For a private repository, give the host a
credential for that repository:

1. Write a file in git's credential-store format, one line for each
   repository. The path must match the remote's path, with `.git` at the end:

   ```text
   https://<user>:<token>@github.com/owner/repo.git
   ```

   Use a token with read access to that repository only. Percent-encode a
   user or token that holds `@`, `:`, or `/`.

2. Mount the file into the container and set `MIMIR_GIT_CREDENTIALS_FILE` to
   its path, such as `/run/secrets/git_credentials`. The host runs as UID
   1000, so the file must be readable by that user.

The host reads the file with `credential.useHttpPath`, so a credential is sent
only to its own repository, and a redirect to another host never carries it.
If a project's remote changes, its credential does
not follow it. The host only reads the file: git never writes to it, and the
credential is never copied into a clone's configuration, its URL, or the log.
The host reads the file again each time it syncs a clone, so replacing it
takes effect without a restart.

When `MIMIR_GIT_CREDENTIALS_FILE` is set but the file is missing or
unreadable, the host starts and logs a warning that names the setting. It then
clones without credentials: public repositories still sync, and a private
repository's sync fails with a message that names the setting.
