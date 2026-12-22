# Evaluate the skill and test the installer

[Development sandboxes](development-sandboxes.md) · [All guides](README.md)

## Evaluate the agent skill

```sh
bun run sandbox skill-eval
bun run sandbox skill-eval --skill path/to/candidate-skill --repeat 3
bun run sandbox skill-eval --harness codex --scenario cross-board,reopen
bun run sandbox skill-eval --mcp --claude-model claude-sonnet-5-5 --repeat 2
```

`skill-eval` gives real Claude Code and Codex agents one request each and grades
what they did. Each scenario seeds a board, makes a request such as "fix the
typo tracked as QEV-2" or "record that QEV-2 waits on another team's parser",
and checks the result. The checks read the store, the working copy, and the
`mimir` commands the agent ran. They never use the agent's own account of its
work. Every scenario also fails a run that guesses a verb the CLI does not have.
`--skill` takes the skill directory under test, so a revision can be measured
before it is embedded in a binary.

By default no MCP server is registered, so the agents drive the board through
the CLI. `--mcp` registers the sandbox binary's `mimir mcp` with each agent as
its only MCP server, the `mimir` server. A tool call counts as a `mimir` call,
read as the CLI words it stands for, so every scenario check grades it like a
shell call. The lane also fails a run that uses the shell for a command a tool
covers. Machine-local commands such as `bind` and `doctor`, and `--help`
lookups, are allowed in the shell. The report records `mcp: true`, and its
`mimirCalls` mark tool calls with `tool:`. Compare revisions within one lane.

Each run pairs a registered copy of the candidate (built from the checkout or
selected with `--binary <path>`) to its own [loopback host](development-sandboxes.md#tests).
The candidate seeds the board. Bound scenarios run `mimir bind KEY` in a fresh
Git working copy. The working copy lives outside the checkout so an enclosing
clone cannot supply a binding. The skill is installed as a project skill.

The agent's `PATH` starts with that installation and drops every directory
that holds another `mimir`. The evaluation checks the path in zsh without
startup files and refuses a `mimir` alias or function in interactive zsh.
Codex runs non-login shells so a login profile cannot reset the path.
Before any Claude scenario, one short Claude session records
`type mimir` from its real tool shell, and the evaluation refuses unless that
names the sandbox binary. If that check fails, the report records why and no
scenario runs. The
evaluation stops, and the agents in flight are killed with every command they
started, if a run fails that check or its transcript could have reached any
other `mimir`: a named executable, one in a directory a `PATH=` assignment
adds, or any call through a relative path.

Claude runs with `--setting-sources project` and `--strict-mcp-config`, so
user-level skills, `CLAUDE.md`, hooks, and MCP servers stay out of the run. It keeps your home directory, which it needs for
its login. Codex runs with its home directory and `CODEX_HOME` inside the
sandbox, so user skills and the global `AGENTS.md` stay out. Only `auth.json`
is linked in for the agent turn. If Codex refreshes its login during a run,
the new file moves back to `~/.codex`, and no run keeps a copy. Use a Codex
version with permission profiles, `codex sandbox`, and the managed network
proxy. Install `curl` for the network check. Codex strips
ports from domain rules, so allowing `127.0.0.1` would also allow other local
services. Instead, the evaluation allows only `mimir.invalid`. The run's
board host handles HTTP requests for that reserved name directly, rejects
other destinations and never forwards traffic. The CLI and stdio MCP server
use the same per-run proxy settings.

Before each Codex turn, the installed Codex sandbox must refuse a direct
connection to the listener and let the paired CLI read the board through
the proxy. The evaluation stops before linking the login if either check
fails. Only Linux requests local binding inside the isolated network
namespace. On macOS that permission would grant direct access to unrelated
local ports, so a release that needs it to reach the board cannot run the
evaluation. Do not enable it to work around a failed check.

Agents vary from run to run. Compare two skill revisions with the same
scenarios, models (`--claude-model`, `--codex-model`), and `--repeat`, never
with single runs. The summary prints passes per scenario and harness. The
report at `.dev/skill-evals/<eval-id>/report.json` records the skill and binary
digests, each check's outcome, the `mimir` calls, the skills the agent loaded,
and the final reply. The grader reads snapshots directly from the host.
“Writes nothing” checks compare the [exported board data](../schema/transfer.md)
before and after the run, ignoring only the export time. They do not cover
device tokens or inbox entries.
The host stops and its device credentials are removed even on failure.
Passing runs are deleted unless `--keep` is given. Under the directory the
summary prints, open `<scenario>-<harness>-<attempt>/` for each retained run.
Look there for `store-before.json`, `store-after.json`, and `transcript.jsonl`.
A run that stopped early may have only some of these files.

## Live installation transition

The [installation guide](install-location.md#upgrade-an-earlier-installation)
describes the operator procedure. The release installer records the binary in
Loom's installation record, and the binary's first run registers the receipt and
resolves Mimir's XDG directories. Updates to a registered installation preserve
those bindings.

`packages/sandbox/src/cli-installer.integration.test.ts` runs the installer
against a fake GitHub release feed in a sandbox home: a fresh install, the first
run's adoption, self-update across two builds, the `next` channel, and an
installation an earlier installer registered. The post-install registration
runs against stand-ins for `claude` and `codex` on `PATH`.

The host advertises the newer of the two fake releases so both builds can
connect. After an update, the test checks that the receipt still names the
original directories and the CLI can read the same hosted board even when the
ambient XDG paths change.

The Loom installer stages the download as `.mimir.XXXXXX` beside the binary and
the record as `.install.json.XXXXXX` in Loom's installation directory, then
renames each into place. The binary's first run writes Mimir's receipt through
`<binary>.installation.json.<uuid>.tmp`. Handled errors remove temporary files.
Abrupt termination can leave them behind; after an interrupted install, look for
those three names. The renames are separate operations, so interruption can leave
a binary without a record, which `self-update` refuses until the installer runs
again.

This workflow never updates an existing live installation during development
or testing. Live-mode records and receipts exist only inside the disposable
test layout.
