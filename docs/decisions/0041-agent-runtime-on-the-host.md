---
title: 'ADR 0041: The agent runtime runs on the host'
description: The host runs Mimir's agents itself through the Claude Agent SDK, on the operator's own subscription, as personal automation. A run's configuration is code only, a fail-closed PreToolUse hook is its one gate, its board access is a run grant, it reads host-synced clones, and a host-owned runs table backs its budget and its one-at-a-time limit.
status: accepted
date: 2026-11-05
---

# ADR 0041: The agent runtime runs on the host

Console phase 5 (MMR-441) gives the host agents that act on its board. The
first is **Groom with agent**: from a `todo` task's page, an agent reads the
task and the project's code, writes notes on that task, sets its grooming
state, and leaves its recommendation and evidence when it stops on a question.
Until now, every Mimir program has run only code its authors wrote. An agent
run is a model that reads untrusted repository content and calls tools, inside
the process that owns the store. This record settles where agents run, how
they authenticate, how a run is confined, what a run may write, and how a run
is recorded and bounded.

A phase 0 spike (MMR-628, report MMR-a383) tested every load-bearing
assumption below in the host image on arm64, with
`@anthropic-ai/claude-agent-sdk` 0.3.318 and Claude Code 2.1.318, and repeated
the authentication, configuration, gate, subagent, and run-grant checks on
amd64. Where this record says a behavior was observed, the spike observed it.

## The decision

### The host owns the runtime

Agents run in the host's process tree through the Claude Agent SDK, against
the host's Engine, on clones the host keeps. No other program runs Mimir's
agents, and a run needs no agent harness on any client. The runtime is an
optional host feature in ADR 0040's pattern: one enabling setting, absent
(`unconfigured`) when it is unset, and `misconfigured` (logged, never refusing startup) when it or a
prerequisite is wrong.

### The credential is the operator's subscription, read from a file

`MIMIR_AGENT_TOKEN_FILE` names a mounted file that holds a token made by
`claude setup-token`. It is the feature's one enabling setting. A missing or
unreadable file reads `misconfigured`, and so do an unset `MIMIR_HOSTS`
(ADR 0040's Host filtering) and a `MIMIR_DATA_DIR` that the host cannot
write to. A token the API rejects reads `disconnected`, and
the console says to replace the file. The console shows the file's age and
never accepts a token. Rotation is replacing the file.

The token authenticates the Agent SDK with the operator's own Claude
subscription. The Agent SDK documentation says: "Unless previously approved,
Anthropic does not allow third party developers to offer claude.ai login or
rate limits for their products, including agents built on the Claude Agent
SDK." (code.claude.com/docs/en/agent-sdk/overview). Mimir's agent runtime is
therefore **personal automation for the operator
who deploys it**. Mimir builds no login flow and offers no subscription access
to anyone. The operator generates the token and mounts it into their own
deployment. Offering agents to people who deploy Mimir for others needs a new
decision: API keys, a dollar budget, or Anthropic's approval.

### A run's configuration is code, never discovery

The runner passes every option the SDK would otherwise discover:

- `settingSources: []` and `strictMcpConfig: true`;
- an explicit `tools` list, and its own in-process MCP server and no others;
- `cwd` at the clone, and the `dontAsk` permission mode;
- a `CLAUDE_CONFIG_DIR` and `TMPDIR` in the host's working directory;
- auto memory off (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`);
- a minimal subprocess environment. It holds the token, `HOME`, `PATH`, and the
  variables above, plus the subagent limits below. It holds no other host
  credential: not the secret key, the database URL, the git credentials, or
  any host secret (ADR 0040).

The SDK's `env` option replaces the subprocess environment, so a setting left
out takes the SDK's default.

Managed policy settings load whatever `settingSources` says. In the spike, a
planted `/etc/claude-code/managed-settings.json` ran its SessionStart hook
despite `settingSources: []`. The image carries no managed settings, and the
runner refuses to start a run while any managed-settings path exists.

Under these options, a clone carrying a `.claude/settings.json` with command
hooks and broad allow rules, a `.mcp.json`, and a `CLAUDE.md` changed nothing.
Under the SDK's defaults, all three took effect.

### One gate, deny by default, failing closed

A `PreToolUse` hook is the only gate. It sees every tool call:

- calls the SDK would approve on its own, such as reads inside `cwd`;
- calls made by subagents, which carry an `agent_id`;
- the subagent tool itself, which reaches the hook as `Agent` (the session's
  init message lists it as `Task`).

It denies anything it does not allow. It is registered with
`onFailure: "block"`, so a hook that throws, returns nothing, or returns
invalid output blocks the call. In the spike, a hook that threw or returned invalid output under
`onFailure: "continue"` let a read through and leaked a canary, under `dontAsk`
and a `canUseTool` that denied everything: reads inside `cwd` never reach
`canUseTool`. `canUseTool` stays as a deny-all backstop. The hook's code is the
whole policy.

The gate allows:

- **Read, Grep, and Glob** whose path arguments resolve, through every
  symlink, to real paths inside the clone;
- **the subagent tool**, from the main agent only;
- **the run grant's tools**, from the main agent only.

There are no shell, write, edit, web, or git tools. The container holds no push
credentials.

### Subagents read; they never write

A run may send read-only subagents out, so a grooming agent can survey code in
parallel. The runner sets `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` (subagents
cannot start subagents) and `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` to a small
limit. It turns off forked subagents (`CLAUDE_CODE_FORK_SUBAGENT=0`) and the
SDK's built-in agents (`CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1`), and
defines its own reader agent. Subagents inherit the main agent's MCP tools by default (the
Agent SDK's subagent documentation), so the gate denies the run grant's tools to any call with an `agent_id`. In the spike,
a launch past the concurrency limit was rejected, not queued.

### Board access is a run grant

The agent never calls the Engine. It reaches the board through an in-process
MCP server whose tools call Engine verbs on its behalf, and which exposes only
the run's **run grant**: the reads the run's kind needs, scoped to the run's
project, and writes scoped to the run's own task. A grooming run's only
writes are `annotate` and `groom` on its own task. A call that names any other
id is refused whole, including a batch with one stray id. Structural and
lifecycle verbs are never exposed.

The grant's `groom` refuses a task that has left `todo`. The check reads the
task before the write, and the core's `groom` mutation, which accepts any
lifecycle (ADR 0033), is unchanged. If the operator starts or queues the task
between the check and the write, the run sets a grooming state that no view
reads, because grooming state is read only for `todo` tasks (ADR 0033). The
state surfaces only if `unqueue` later returns the task to `todo`, and then
it is visible beside the run's own note, so the operator can correct it. The
check therefore needs no compare-and-set in the core. A grooming run never changes
a task's status.

### The host syncs clones; the agent never runs git

A project with a `remote` gets one clone, keyed by its project key, in the
host's working directory. ADR 0036 stores a remote as `host/path` with the
scheme, credentials, and port dropped, so the fetch location is
`https://<host/path>.git`. A remote that needs SSH or a non-default port is
not supported. Credentials for a private repository come from
`MIMIR_GIT_CREDENTIALS_FILE`, a mounted file in git's credential-store format,
read with `credential.useHttpPath` so a credential applies to one repository.
The file is optional and degrades like ADR 0040's optional settings: unset,
the host clones public repositories only; set but missing or unreadable, the
host logs a warning naming the setting and clones without credentials, so
only a private repository's run fails, with an outcome that names the setting.

Before each run, the host's own code:

1. checks that the clone's `origin` still normalizes to the project's
   `remote`, and clones again when it does not;
2. fetches, refreshes `origin/HEAD` with `git remote set-head origin --auto`,
   and fails the run when the remote reports no default branch;
3. hard-resets to `origin/HEAD`;
4. removes untracked files;
5. refuses the run when any symlink in the clone resolves outside it.

A project without a remote cannot use Groom with agent, and the control says
why.

### A run is a host-owned record

Migration 0013 adds a `runs` table in both dialects:

| Column | Meaning |
| --- | --- |
| `id` | Run id |
| `project`, `task` | The record the run acts on |
| `kind` | What the run does: `groom` first |
| `trigger` | `console`; `schedule` is reserved for the daily brief (MMR-442) |
| `state` | `running`, `succeeded`, `failed`, `cancelled`, or `interrupted` |
| `runner` | The host process instance that owns the run |
| `heartbeat_at` | Updated by the owning runner while it runs |
| `model` | The model the run asked for |
| `reserved_tokens` | The run's admission reservation |
| `input_tokens`, `cache_read_tokens`, `cache_write_tokens`, `output_tokens` | Usage, updated as messages stream and settled at the end |
| `cost_estimate_usd` | The SDK's client-side estimate, at the end |
| `started_at`, `ended_at` | Times |
| `outcome` | One line from the runner: what the run did, or why it failed |

A partial unique index on running rows makes the concurrency limit the insert
itself: two simultaneous starts cannot both succeed. Every runner write to its
row is one conditional update that matches the row's `id`, its `runner`, and
`state = 'running'`; an update that matches no row means the runner lost the
run, and it aborts its SDK run. Every write through the run grant checks the
same condition first. That check and the Engine verb that follows are separate
transactions, so a runner whose row was just taken over can still land one
write already in flight. It lands on the run's own task, beside the run's
notes, where the operator sees it.
At boot and at every admission, a host marks a running row `interrupted` once
its heartbeat is older than a stale window. Boot alone never interrupts a run,
so the old container's live run keeps its row during an overlapping deploy.

`runs` is host transport data, like `host_secrets` and device tokens. It never
enters the work-state export or import, and only host server functions read
it; the contract, the wire, the CLI, and MCP gain no run verbs.

### The budget is a token count Mimir keeps

A daily budget bounds what the console can spend of the operator's
subscription. It counts tokens processed (input, cache reads, cache writes,
and output) across every model a run uses. That includes subagents and the
CLI's own background calls on a model the run never names, which in the spike
were about 1.5k Haiku tokens a run.

- **Admission.** A start reserves a per-run ceiling. It is refused unless the
  day's settled and reserved tokens plus the ceiling fit the budget.
- **In flight.** The runner sums the main agent's streamed usage, deduplicated
  by message id. Streamed output counts are placeholders, so it adds a per-turn
  output allowance. Streamed subagent usage is only a lower bound (one spike
  run matched the total, and two covered 81–91% of it), so the gate also charges a fixed per-subagent allowance
  when it admits a spawn, and denies the spawn when the allowance does not fit.
  The spike measured a survey subagent at about 0.33–0.35M tokens processed on
  Opus 5.5, which puts the allowance at about 400k. The runner aborts the run
  when it reaches its ceiling, and `maxTurns` bounds every run.
- **Settlement.** The result message's `modelUsage`, summed over every model,
  replaces the reservation; its `usage` field covers only the main loop. An
  overrun past the allowances still counts against the day and is recorded in
  the run's outcome. An interrupted run, or a failed run with no valid total
  (an aborted run ends with no result message), counts its reservation or its
  streamed usage, whichever is larger. A run that fails before its query is
  created, such as a clone that does not sync or a store fault while the
  runner reads its input, used nothing and settles at zero.

A `setup-token` cannot read the plan's own limits, so the budget is Mimir's
own count.

### Who may start a run

A run starts from a console server function under Start's CSRF check. The
console stays unauthenticated on a single-user tailnet, as ADR 0035 and ADR
0040 accept, and agents require `MIMIR_HOSTS`. The budget and one run at a
time bound what a client that reaches the console can spend. Optional console
authentication (MMR-456) stays parked.

### The SDK is pinned

The host pins the Agent SDK and its Claude Code executable to a version
release-tested against this record's guarantees: the gate's coverage,
`onFailure: "block"`, the managed-settings check, the subagent limits, and the
usage fields. 0.3.318 and 2.1.318 are the first such pair. The executable is a
native binary for each architecture, installed in the image's runtime stage
for each published platform, amd64 and arm64.

## Why

- **The host already owns the store and the console.** A runtime anywhere else
  would need its own credentials to the board, its own deployment, and its own
  answer to who may start a run. On the host, a run uses the same Engine, the
  same Host filtering, and the same store as every other console action.
- **The SDK gives both reach and confinement.** It brings subagents, a
  full tool loop, and per-model usage. It also exposes enforcement points that
  run before any tool executes: `PreToolUse` hooks with a failure policy, an
  explicit tool list, and `settingSources`. The spike showed each one holding
  in the host image, and showed what breaks without it.
- **One gate is reviewable.** With nothing pre-allowed and everything
  discoverable switched off, the gate's code and the run grant's code are the
  whole of what a run may do.
- **Clones need nothing from the agent.** The host's own code keeps them
  current and safe before the agent starts, so the agent needs no shell and no
  git.
- **Records outlive processes.** The budget, the concurrency limit, the work
  page's Now section, and crash recovery all read the run row, so a restart or
  an overlapping deploy cannot lose a run or start a second one.

## Considered and rejected

- **T3 Code threads as the runtime.** The console already launches T3 threads
  for tasks (ADR 0040). As a runtime, T3 would make T3 the operator's
  interface, and it cannot confine a run: a launch takes no tool allow or deny
  list, a Claude thread has no sandbox, and a permission request cannot be
  approved over MCP.
- **API keys.** An API key is the SDK's documented method for products. Mimir's
  runtime is personal automation, and runs draw on the subscription the
  operator already uses. A deployment for others revisits this.
- **A separate runner container, or a separate OS user.** Either would keep the
  store and secrets out of the agent's reach even if the gate failed. The
  runner container needs its own image, pairing, and orchestration across
  containers. The OS user needs root in an image that runs as `bun` on a
  read-only root. The gate inside the host, with the spike's evidence, was
  preferred.
- **`canUseTool` as the gate.** Calls the SDK approves on its own, such as
  reads inside `cwd`, never reach it.
- **Run records as artifacts and notes.** The budget needs a durable count,
  and Now needs live state that survives a restart.
- **Taking the token in the console.** The console is unauthenticated, so any
  client that reaches it could replace the operator's credential. A one-year
  token does not have the 30-day expiry that led ADR 0040 to keep T3's token
  out of configuration. A `setup-token` lasts one year (Claude Code's
  authentication documentation).


## Relation to other records

- **ADR 0002 (no baked-in semantics).** A run row is host execution state, not
  work state or a consumer's processing state. It never enters the work-state
  model, the contract, or the export, as host secrets and device tokens do not.
- **ADR 0010 (transport-only consumption).** The in-process MCP server is part
  of the host, not a Mimir transport: it is the run grant's tool surface,
  built by the host for one run, and never offered to another client. Agents
  outside the host still reach Mimir through MCP or the CLI, which stay 1:1.
- **ADR 0012 (capabilities land in core).** The run grant adds no core
  capability. It narrows existing Engine verbs for one caller, and the CLI and
  MCP keep the verbs as they are. "Capability" keeps ADR 0012's meaning; a
  run's board access is called a run grant.
- **ADR 0026 (resume handles).** Decision 3 keeps model and token counts out of
  a task's handles. A run row is not an assignment handle: it records the
  host's own execution, which Mimir performs, and a task's handles are
  unchanged. `annotate` and `groom` carry no handles, so the run row, by its
  task and time window, is the provenance of what a run wrote. See ADR 0026's
  2026-11-05 refinement.
- **ADR 0033 (grooming state).** The core's `groom` keeps setting grooming
  state at any lifecycle for every caller. Only a grooming run's grant refuses
  a task that left `todo`. ADR 0033 §2 bars the core from inferring a grooming
  state from a description; a grooming agent is a caller that reads the task
  and the code and decides, as a person or an outside agent does, and its
  decision is recorded with its note.
- **ADR 0035 (the host container).** The image gains `git` and the Claude Code
  executable, and `MIMIR_DATA_DIR` becomes the host's working directory for
  every backend. See ADR 0035's 2026-11-05 addendum.
- **ADR 0036 (project remotes).** Clone locations derive from the stored
  `host/path` form.
- **ADR 0040 (outbound integrations and host secrets).** The runtime follows
  its enabling-setting pattern and its Host-filtering requirement. Its
  credentials do not use host secrets: a host secret holds a credential a
  console flow obtains at runtime, such as T3's OAuth token, while the agent
  token and git credentials are supplied by the operator and ride mounted
  files, like `MIMIR_SECRET_KEY_FILE` and `MIMIR_DATABASE_URL_FILE`. ADR 0040
  says the core gains only generic host-secret storage. The runs table extends
  that boundary: it lives in the store's migrations, but nothing outside the
  host reads or writes it, and the core gains no Engine verb or contract type for agents. See ADR
  0040's 2026-11-05 refinement.

## Consequences

- Migration 0013 adds `runs`, and the schema moves to version 13. Rolling the host
  image back past it needs a database restore, as with any migration.
- A deployment that enables agents sets `MIMIR_AGENT_TOKEN_FILE` and
  `MIMIR_HOSTS`, gives `MIMIR_DATA_DIR` a writable directory, and, for private
  repositories, sets `MIMIR_GIT_CREDENTIALS_FILE`. Without a persistent
  `MIMIR_DATA_DIR`, clones and SDK state are rebuilt after each deploy, at the
  cost of a fresh clone.
- Runs draw on the operator's subscription limits, which interactive work
  shares. A one-subagent grooming run on Opus 5.5 processed about 0.36M tokens
  in the spike.
- Prompt injection from repository content can steer a run. With no write
  tools and a one-task run grant, the worst outcome is wrong notes or a wrong
  grooming state on that task, which the operator sees and corrects.
- A project's remote is board data that any client of the host can change, and
  it decides which repository the host clones. Credentials are scoped per
  repository, so they do not follow a changed remote.
- Updating the Agent SDK is a release-tested change: the guarantees above are
  re-checked before the pin moves.
- The daily brief (MMR-442) and the agent panel (MMR-443) build on this
  runtime as new run kinds with their own run grants.

## Refinement (2026-11-06, MMR-631): the clone's git directory and a disposable work tree

"The host syncs clones" names one clone per project. Each clone is split in
two under `MIMIR_DATA_DIR`: its work tree, which the agent reads, is
`clones/<KEY>` and holds no `.git`; its git directory is `git/<KEY>`, outside
every work tree. Only the host's own git calls write the git directory, and
every one names both directories through `GIT_DIR` and `GIT_WORK_TREE`.

The work tree is disposable. Before each checkout the host empties it,
without following symlinks and restoring its own access to every directory
first, then checks `origin/HEAD` out into the empty tree. The git directory
stays, so a sync fetches only what is new. Steps 3 and 4 become this one
step: no file written into the work tree between syncs, such as a
`.gitattributes`, a FIFO, a `.git`, or content under a submodule's directory,
can steer the checkout or outlast it.

The host trusts the git directory because nothing else can touch it. The
runner (MMR-632) enforces that an agent run never reads, writes, or creates a
link to anything under `<MIMIR_DATA_DIR>/git`, and never creates a hardlink
to a file the host owns: a hardlink to a clone's git config would let a
planted filter run on the host at the next sync. The runner also never starts
a run on a clone whose sync failed.

## Refinement (2026-11-08, MMR-632): a grooming run may attach planning artifacts

"A grooming run's only writes are `annotate` and `groom` on its own task"
(The decision, "Board access is a run grant") widens to a third write:
`attach`, so a run can leave a planning document, such as a survey of the
code or a proposed breakdown, that is too long for a note. An artifact is
anchored to its project (ADR 0004), so the grant's write scope reads: writes
to the run's own task, or new records linked only to it. The run grant's
`attach` holds that scope:

- the agent supplies the artifact's title, summary, and content, and nothing
  else;
- the grant always creates the artifact in the run's project, linked to the
  run's own task and to no other record, and tagged `plan`;
- a call that passes links, tags, or a project is refused whole;
- a call whose title, summary, or content contains markdown image syntax
  (`![`) is refused whole, because the console's artifact pages load images
  and an injected image URL would send what the run read to a remote
  address; notes and descriptions already render images as links;
- content is capped in size, and a run creates a bounded number of artifacts.

An artifact's content is frozen, and the grant exposes no `updateArtifact`.
Each `attach` first checks the run's row, like the grant's other writes. Like `annotate`
and `groom`, `attach` carries no handles, so the run row, by its task and
time window, is the provenance of a run's artifacts; the `plan` tag is shared
with people's own planning artifacts and does not mark one as a run's.
Prompt injection's worst case grows by a misleading planning artifact on the
run's own task. Artifacts cannot be deleted, so the operator sees it beside
the run's notes and corrects it with a note on the task or a retitle.

## Refinement (2026-11-08, MMR-632): server-managed settings need a personal plan's token

Server-managed settings are a policy tier that neither `settingSources` nor
the managed-settings check covers: Claude Code fetches them from Anthropic
when a run authenticates with a Team or Enterprise organization's
credential, a `setup-token` included. "A run's configuration is code, never
discovery" therefore holds only for a token from a personal plan, which the
personal-automation premise above already assumes. A run on an
organization's token takes that organization's settings, which come from the
credential owner's administrators, not from repository content.

## Refinement (2026-11-08, MMR-632): two CLI behaviours the pin must re-test

Claude Code 2.1.318 does two things after the `PreToolUse` hook decides, and
the runner guards against both:

- It trims and NFC-normalizes a Grep or Glob path, so the hook could approve
  one file while the tool searches another. "Read, Grep, and Glob whose path
  arguments resolve, through every symlink, to real paths inside the clone"
  (One gate) therefore narrows to paths in one spelling: every path the gate
  checks, and a Glob `pattern` or a Grep `glob`, must already be trimmed, in
  NFC, and free of control characters. The rule covers Read too, whose path
  the CLI does not respell, so the gate has one rule for every path. A file
  the clone holds under another spelling, such as a decomposed Unicode name,
  is unreadable to a run.
- It runs an `Agent` call that omits `run_in_background` as a background
  task, where a reader subagent can outlive the result message that settles
  the run's usage. The subprocess environment in "A run's configuration is
  code, never discovery" gains one variable,
  `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, so every reader runs in the
  foreground. As a backstop, the gate denies a spawn that asks for the
  background. This disables background tasks only. The CLI's own background
  calls on other models are not background tasks: they still happen, and "The
  budget is a token count Mimir keeps" counts them as before.

These are two more guarantees for the list in "The SDK is pinned", re-tested
against the real CLI before the pin moves: the gate and the tool name the same
file, and an `Agent` call that omits the flag runs its reader in the
foreground, so the result message arrives after every reader finishes.

## Refinement (2026-11-09, MMR-635): the operator can cancel a run

Until now a run ended only on its own: with its result, at its token ceiling,
at `maxTurns`, when its clone did not sync, when its runner faulted, or when
its runner lost the row. The console can now cancel a
running run. A cancel stops the run at its next tool call, through the gate,
so the run normally still ends with a result and settles on its real usage.

**Who may cancel, and which runs.** The console's **Stop** cancels a run. It
is offered wherever the console shows a running run that the serving process
holds and that is not stale: the task page's agent card and the work page's Now. It reaches the host through a POST server
function under Start's CSRF check, and the console stays unauthenticated on a
single-user tailnet ("Who may start a run"). The budget and the one running
slot do not bound a cancel. A start cancelled during its clone sync is charged
nothing, so start-and-cancel churn (a row, a sweep of run directories, a fetch)
is bounded only by that premise and by the one running slot, which a run
holds through its sync. This record accepts it.

Only the host process that owns a run can cancel it. A process holds a run in
a process-local registry keyed by run id: the runner adds the entry as soon as
admission returns the row, before any other await, and removes it in a
`finally` that covers every exit after admission, once its last close attempt
has settled, whether it landed, was lost, or threw. A
cancel names a run id. The process first checks its registry, with no await
before it, and then answers with the first of these that holds. Only a
**cancelling** answer records a cancel:

1. **cancelling**: this process holds the run, and its stream has not ended.
   The cancel is recorded. A second cancel of the same run answers the same
   way and changes nothing.
2. **ending**: this process holds the run, and its stream has ended (its
   result arrived, or it stopped without one). The cancel changes nothing, and
   the run closes as it would have.
3. **unknown**: no row has that id.
4. **ended**: the row is no longer running. The answer gives the state it
   ended in.
5. **closing**: the row is running under this process's runner id, but this
   process does not hold it, because its last close write failed. It is refused.
   The row goes stale, and the next admission marks it `interrupted`.
6. **stale**: the row's heartbeat is older than the stale window. It is
   refused, for the same reason.
7. **another host**: the row's `runner` is another process. It is refused,
   since nothing reaches that process. The run finishes, or goes stale if its
   process has stopped.

No cross-host cancel channel exists, and `runs` gains no column. The console
views read from the registry whether the serving process holds a run and
whether it is stopping. During an overlapping deploy, a view served by the
other process offers no Stop and shows no "Stopping".

**How a cancelled run stops.** Once a cancel is recorded:

- **The gate stops the next tool call.** Every tool call, the main agent's
  and a reader's, the run grant's included, passes the one gate ("One gate,
  deny by default, failing closed"). The gate checks for a cancel first,
  before any check that can throw and before it charges a spawn. After a
  cancel it denies each call and answers `continue: false`, which ends the
  run, and its error path does the same. The run grant also refuses every
  write once a cancel is recorded, checking immediately before the write
  verb, with no await between them. The CLI then ends the run with a result.
- **What the spike saw** (SDK 0.3.318 with its pinned Claude Code). The
  result had subtype `success` and arrived 40 ms after the cancel; 4.5 s with
  one reader running, which stopped at its next tool call before the main
  agent did; and 27 s with two readers, one of which was writing its final
  answer and made no further call. The main agent waited for both readers.
  In every run `modelUsage` covered every streamed turn, readers' included.
  The turns being generated when the cancel lands finish first, and a turn
  that ends with no tool call ends the run on its own.
- **Before the SDK query starts**, the runner checks for a cancel before it
  starts the clone sync, and again immediately before it creates the query,
  with no await between that check and the query's creation. A sync already
  under way finishes. A run cancelled before its query closes as `cancelled`
  with no usage, settled, so it is charged nothing.
- **Once the query exists**, a cancel starts a `CANCEL_GRACE_MS` timer (5
  minutes). A cancel recorded before the query exists starts none, since that
  run closes before its query is created. If no result has arrived when the
  timer fires, the runner aborts the run through its controller.
  Five minutes covers a main turn and a reader's turn back to back near the
  per-turn output allowance at typical output speed. A longer turn is aborted
  and charged as below.

**How a cancelled run closes.** A run whose cancel was recorded before its
stream ended closes as `cancelled`, whatever ended it, the runner's fault path
included (a run cancelled before its query is charged nothing, as above). Its usage settles under
the existing rule ("Settlement"): `modelUsage`, summed over every model, when
the run has a result with a valid total, and otherwise the larger of the
reservation and the streamed usage. A run aborted after the grace period,
stopped by its ceiling while it was stopping, or ended without a result is
charged that larger amount. Its outcome line names the console first and keeps
whatever else ended the run, such as a clone that did not sync with its
reason, a refused token with the file to replace, or a stream error. A row
lost to another host stays as that host's recovery wrote it. A run stopped by
its ceiling alone also closes as `cancelled`, as before, and its outcome line
names the ceiling. A run whose stream ended before the cancel closes as it
would have. The console shows "Stopping" on a run with a recorded cancel until
its row closes.

**A write in flight can still land.** As with a lost row, a run-grant write
that passed its cancel check before the cancel was recorded can land after it.
It lands on the run's own task, where the operator sees it.

**The pin re-tests it.** "The SDK is pinned" gains two guarantees, re-tested
against the real CLI before the pin moves, with one reader, with two readers
at once, and with a stop that reaches the main agent while a reader runs:

- a tool call answered `continue: false` with a deny does not run, which a
  canary read outside the clone and a grant write check;
- after `continue: false`, the run ends with a result whose `modelUsage`
  covers every turn, the readers' included.

**Considered and rejected: interrupt and estimate.** `query.interrupt()`
(which needs streaming input) ends a run with a result, but that result's
`modelUsage` leaves out the turn in flight: about 33k tokens in one spike run.
It is only a lower bound. Charging the larger of that result and an estimate
needed a new column, and the estimate could be gamed when a turn's input
jumps. Stopping at the gate needs no migration, and it normally settles on a
result that covers every turn. A run whose stream ends without a result keeps
the fallback above.

## Refinement (2026-12-01, MMR-829): run liveness reads the database clock

Heartbeats, admission, the stale cutoff, and the runner's status and cancel
compare against `StoreDialect.databaseInstant` and `RunStore.databaseNow`,
never a host clock. Hosts need not agree on wall time, and a host with a skewed
clock cannot free a live run's slot.

On Postgres, `databaseInstant` is `statement_timestamp()`, not `now()`:
admission waits on a lock inside its transaction, and `now()` is the
transaction's start, so its cutoff would predate that wait and keep a run that
went stale during it counted as live.

## Refinement (2026-12-03, MMR-862): a run can have another kind and belong to no task

The `runs` table's rule is now: `kind` is `groom` or `brief`; `task` is
optional; `project` is always named. The table lets `task` be null and requires
one only for a `groom` run (its `CHECK` is the second guard). Admission refuses
a `groom` run with no task and a `brief` run with one, before the database
sees either. A `brief` run belongs to a project, so its `task` is null. Every
other column, the one-running index, and the absence of foreign keys on
`project` and `task` are unchanged, so a brief run takes the same one running
slot, heartbeat, and budget as a groom run. Migration `0025_brief_foundation`
carries the change on both backends.

## Refinement (2026-12-04, MMR-865): the brief run

The daily brief ([ADR 0048](0048-the-daily-brief.md)) is a run of its own
kind, `brief`. It writes one project's brief and belongs to that project
alone. It shares the runtime's settings, its token budget and per-run ceiling,
the one running slot, its heartbeat and stale window against the database
clock, cancel, and settlement with the grooming run. A writer that takes
several minutes keeps heartbeating like any other run. Only what follows
differs.

**Admission.** A brief start names a project and no task. Before the
database sees it, the runner refuses, in this order, a start that names a
task, an unknown project, an archived project, and a project whose brief
switch is off. The kind needs no remote and syncs no clone. One brief run per
project at a time follows from the one running slot, which a brief run holds
like any other.

**Its run grant reads the board and nothing else.** The brief grant has the
grooming grant's project-scoped reads (`get`, `list`, `tree`, `search`,
`artifacts`, `artifact`, `seeds`), forced to the run's project with the same
redaction of other projects, and no write. The run is given no built-in tool
(`tools: []`) and no agent definition, and its `cwd` is an empty directory
inside its run directory. Its gate allows the grant's reads and the
structured-output answer from the main agent, and denies everything else: any
file read, any subagent, any write, and any call that carries an `agent_id`.
Once a cancel is recorded it stops the run, as the grooming gate does.

**The answer is structured output.** The runner sets `outputFormat` to the
brief's JSON Schema (core's `briefOutputSchema`): the shape, the run's
project, the seven themes, at most four pieces, one to twenty distinct
citable ids, each field's length in code points, and text that is not blank.
Claude Code 2.1.318 gives the run a `StructuredOutput` tool for it. The call
reaches the gate like any tool. The CLI validates its input against the full
schema and returns a failure to the model, which tries again, and only an
answer that passes reaches the result's `structured_output`. A run that never
gives a valid answer ends `error_max_structured_output_retries`. These
behaviours were probed against that CLI and a mock Messages API; the run's
live check against Claude Fable 5.2 is pending, because this record's probe had
no subscription token. Because the CLI already retries inside the run, the
host adds no retry of its own.

**Saving.** A run that ends with a success result passes its answer to the
Engine's `saveBrief`, with the model the run used and the page time. The
page time is the host's instant just before the packed page read, so a change
made during the read counts as newer than the brief. The save first checks
that the run still holds its row, as a grant write does. `saveBrief`'s checks
are the authority: they also judge what a schema cannot, such as citations
that resolve, record ids in prose, and action pairing, and they refuse a
project that was archived or switched off while the run wrote. A run that
fails, is cancelled, runs out of time, ends without an answer, or returns a
brief the checks refuse closes as `failed` (or `cancelled`) and saves
nothing. The project's latest brief and its read mark stay as they were, and
the run's outcome line lists the reasons, every failed check included.

**Limits.** The writer made 19 to 37 board lookups per brief in the trials
(ADR 0048). A brief run takes at most 60 turns, which leaves room for the most
lookups made one at a time plus the answer and its retries. Its token ceiling
is the per-run reservation every run takes (`MIMIR_AGENT_RUN_TOKENS`, 4M by
default). Every turn re-reads a context that starts at the packed page (up to
150 kB) and grows with each lookup, so about 40 turns process roughly 3M
tokens, mostly cache reads. The run also has a time limit of 20 minutes, which
a grooming run does not: past it the runner aborts the run, which fails and
saves nothing.

**The writer's model** is the host setting `MIMIR_AGENT_BRIEF_MODEL`,
`claude-fable-5-2` by default, recorded on the run's row and on the brief.

**Who may start one.** A console server function (`startBrief`, a POST under
Start's CSRF check, as "Who may start a run" requires) and the operator's
`mimir-host brief run <KEY>` inside the host container. The command builds
the host's runtime in its own process with its own runner id and waits for
the run, so the one running slot and the budget hold across it and the
serving host. The console cannot stop a run held by another process, but the
command can: Ctrl-C or SIGTERM to it records a cancel, as **Stop** does, and
the command keeps waiting through the grace period, so the run stops at its
gate and settles `cancelled` on its real usage. A second signal ends the
process at once, and the run is then interrupted as a stale run. The command
runs the brief run through an Engine of its own, which the serving host's
notifier does not observe (ADR 0045).
Both are manual requests and record the trigger `console`; `schedule` stays
reserved for the schedule (MMR-871).

**The groom views.** While a brief run holds the slot, the Groom with agent
card reads busy with another run, naming the project whose brief is being
written, and a refused groom start names the brief run. A stale brief run
blocks nothing, as a stale groom run on another task does not.

**The pin re-tests it.** "The SDK is pinned" gains three guarantees,
re-tested against the real CLI before the pin moves: a `StructuredOutput` call
reaches the `PreToolUse` gate; the CLI refuses an answer that fails the
schema and the model may answer again; and only a valid answer reaches
`structured_output`.

## Refinement (2026-12-04, MMR-871): the schedule trigger

The `schedule` trigger this record reserved is the daily brief's morning pass
([ADR 0048](0048-the-daily-brief.md)). A run it starts records `schedule`;
Refresh on a project's Brief tab is the console's `startBrief` and records
`console`, as `mimir-host brief run` does. Both start the same brief run,
under the same admission, slot, budget, and limits.

**Where it runs.** The serving host runs the schedule only while agent runs
are enabled; with `MIMIR_AGENT_TOKEN_FILE` unset there is none. It checks at
boot, then sleeps until the hour or for an hour at most, whichever is sooner,
so a clock change or a daylight-saving shift is caught within the hour. The
hour is `MIMIR_AGENT_BRIEF_HOUR` (`HH:MM`, `07:00` by default) in
`MIMIR_AGENT_BRIEF_TIMEZONE` (the budget's time zone by default). A bad value
of either warns and falls back, as the other tuning settings do.

**It reads the database clock.** Each check reads `RunStore.databaseNow` and
takes the operator's local date and time from it, so the hour, like run
liveness, never rests on a host's own clock. From the hour on, the day's pass
is due.

**A day's pass is claimed in the store.** Migration `0027_brief_schedule`
adds the host-owned `brief_schedule_pass` table, one row per local date,
with the claiming runner and the database instant. The pass inserts its
day's row before it starts a run, and an insert that finds the row claims
nothing, so the insert is the claim: a host that restarts later that day,
or a second host on the same store, runs no second pass. A host that was
down at the hour finds the day unclaimed at boot and runs it then, so a
missed hour runs at most once that day. The pass claims its day only while
a start would pass the runner's own runtime checks (`AgentRunner.runtimeReady`:
the runtime ready and no managed-settings path present), so a runtime fixed,
or managed settings removed, later that day still runs it. It reads the
due projects before it claims, so a failed read leaves the day to the next
check. A host that stops while its claim is in flight waits for the claim
to land and hands the day back (`RunStore.releaseBriefPass`), so its next
start that day runs the pass. A host that stops partway through its pass
hands the day back too, so the next check, on this host or its
replacement, runs a pass over the projects due then. A project the cut
pass already briefed is due again only if its board changed since, and one
whose run failed gets a second attempt. A project whose read or start fails is skipped and logged, and
the pass goes on to the next. Like
`runs`, the table is host transport data outside the transfer document.

**Which projects are due.** The store answers in one SQL read
(`BriefStore.due`, under ADR 0032's rule): the brief switch on, not
archived, and either no brief yet or activity the brief would see at or
after the latest brief's page time. The sources of that activity and what
it leaves out are ADR 0048's MMR-871 refinement; a write in the same
millisecond as the page time counts, so the worst case is one redundant run.
The project read's last activity is unchanged.

**One run at a time.** The pass starts each due project's run in key order
and waits for it to settle before the next. Before each start it reads
which projects are due again, and skips a project no longer due, such as
one a request briefed while an earlier run held the slot. A busy slot is waited out, a
minute at a time for up to 30 tries, and then the project is skipped. A
refusal of the project (its switch turned off, archived, gone) skips it; a
refusal of the runtime (not set up, the token refused, or the day's budget
spent) ends the pass. The pass does not claim its day while managed
settings are present; settings that appear mid-pass end it like the other
runtime refusals. Each is logged, with each run's
outcome line. A pass that ends early, or a host that stops mid-pass, leaves
the rest of the day's projects to the next morning.

**The console reads the run.** A project's Brief tab reads the project's
latest brief run and the run holding the slot through a host server function
(`briefRun`), polled every 5 seconds while a run holds the slot. It shows a
run writing, holds Refresh while another run holds the slot, and shows the
state banner when the latest brief run failed, was interrupted, or stopped
reporting. A cancelled run shows no banner.

## Refinement (2026-12-14, MMR-962): 0.3.346 and 2.1.346 are the second release-tested pair

The pin moves to `@anthropic-ai/claude-agent-sdk` 0.3.346 and Claude Code
2.1.346. Before it moved, every guarantee in "The SDK is pinned" and the
MMR-632, MMR-635, and MMR-865 refinements was re-tested on amd64 against
2.1.346: through the host's runner, gate, grant, and options with a mock
Messages API, in the host image for the managed-settings check, and in live
runs on a personal plan's token, among them a Groom with agent run and a brief
run on a sandbox host. Every guarantee held. The re-test did not cover arm64.

- The read tools' and the subagent tool's input keys are unchanged from
  0.3.318, and the subagent tool still reaches the gate as `Agent` while the
  init message lists `Task`.
- The CLI still trims a Grep or Glob path after the gate decides. The NFC
  normalization the MMR-632 refinement describes did not reproduce, on 2.1.346
  or on 2.1.318, with a decomposed path beside a composed symlink; only the
  trim is observed. The one-spelling rule keeps requiring NFC, as part of
  having one spelling for every path rather than as a guard against an
  observed CLI respelling.
- A planted `managed-mcp.json` makes the CLI refuse to start under
  `strictMcpConfig`; the runner refuses the run before that, as for the other
  managed-settings paths.
- In every stopped run against the mock API, with one reader, two readers,
  and a stop that reaches the main agent while a reader runs, the stopped call
  did not run, and `modelUsage` equalled the mock API's per-model totals
  across every turn, the readers' and the CLI's own Haiku calls included. A
  live stopped run with two readers matched: no stopped call ran, and
  `modelUsage` covered every streamed turn.
- The brief run's live check, pending in the MMR-865 refinement, passed on
  Claude Fable 5.2: the run answered through `StructuredOutput` and its brief
  was saved.
