---
description: Released Mimir changes and upgrade guidance, compiled from pending changelog fragments at each release cut.
---

# Changelog

All notable changes to this project are documented here. Mimir is
**pre-release** (`0.x`): a minor release may include breaking changes and
features, and a patch release holds only fixes.

This file holds released sections only. Pending entries accrue as per-PR
fragments in [`.changes/`](.changes/README.md), and `loom changelog write`
cuts them into a new release section at each release.
Sections before v0.26.0 follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
later sections group entries as Breaking Changes, Features, and Fixes.

## v0.36.0 - 2026-12-30

### Breaking Changes

- Record that a task's title and description fit every rule in force, with `mimir check` or the `check_task` action of the `guidance` MCP tool. When a rule or the text changes later, the task reads as out of date (MMR-1108).
- Say when an unfinished task needs a check against its project's rules, in every list, tree, overview, and record: `not checked`, `2 rules changed`, or `edited since its check`. Each task in JSON carries it as `guidance`, and `--eq guidance:outdated` filters by it on `list` and `next`. It changes no order (MMR-1108).
- Read what changed since a task was checked, with the exact words of each rule, with `mimir get KEY-N --col guidance`, or `get` with `view` `guidance` over MCP. `--history` adds every check (MMR-1108).
- Let one task depart from a rule, with a reason, with `mimir except`. The exception stands until that rule changes or a later check relies on it. It is the operator's, so it has no MCP tool (MMR-1108).
- Carry task checks in the transfer document, now version 28. An export from an earlier release imports with none (MMR-1108).
- See in the console why a task's check is out of date: a chip in its lists and on its page, a held **Start** that leads to the reason, each changed rule with its words marked, and a way to clear the check with a reason (MMR-1108).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** A task kept no record of which rules it was written against, so nobody could tell when a new rule had overtaken it.

**Before and after.**

```sh
mimir list -f json
# before: each task has no "guidance"
# after:  each task has "guidance", such as { "edited": false, "rules_changed": 0, "state": "never_checked" }
#         in a project with a rule in force
```

**Steps.**

1. Export the store with the version you run now, and keep the export. This release's migrations, 0042 to 0049, bring the store to schema 49, and an older host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has no `taskGuidance`, `checkTask`, or `exceptTask`. Migration 0042 adds two tables and checks no existing task. The change is additive, so older clients can still read, and the minimum client version stays. They cannot record a check, which a project with a rule in force now needs.
3. Add the three methods to each implementation of the Engine interface, and treat `checkTask` and `exceptTask` as writes wherever your client separates reads from writes.
4. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** Run `mimir get KEY-N --col guidance` on a task in a project with a rule in force, run the `mimir check` command it prints, with `--session SESSION` outside an agent's shell, and check that the task reads `current`.

- Refuse to start a task that was never checked against its project's rules, or whose text or rules changed since its check. The refusal names each changed rule. It covers `mimir start`, the MCP tools, and the console, and `reopen` of an abandoned task as well. This check refuses nothing in a project with no rule in force, and `next` keeps its order. A project with its workflow on also needs an agreement (MMR-1109).
- Tell an agent that a T3 launch gives such a task to check it before starting it (MMR-1109).

### Migration

**Affected surface.** Scripts and agents that start a task, or reopen an abandoned one, in a project with a rule in force: `mimir start`, `mimir reopen`, the `task_status` MCP tool, and Engine `start` and `reopen`. Every existing task in such a project needs a first check.

**Why.** An agent could build from a task written before the rules it breaks.

**Before and after.**

```sh
mimir start AUR-12
# before: AUR-12 starts
# after:  AUR-12 needs a check against the rules before start: rules changed since its check: AUR-g5 reworded

mimir get AUR-12 --col guidance    # what changed, and the check to run
mimir check AUR-12 --guidance 149 --text 5f0c2a9be1d47730 --session SESSION
mimir start AUR-12
```

**Steps.**

1. Update the host, and then its clients, so that each has `mimir check`. An older client is refused as well, and cannot record the check.
2. Update the installed skills with `mimir skills install`, so that agents check a task when they pick it up.
3. In a script that starts tasks, treat the `conflict` as work to do: compare the task with the rules, and check it. Do not check it blindly. For a task never checked, `mimir rules -p KEY`, `list` with `kind` `rules` over MCP, or the project's Guidance page names the rules.

**Validation.** Run `mimir start` on a task that `mimir list` marks `not checked`, and see that it is refused. Check the task, then start it.

- Refuse to stage a task, or to finish one that was not staged, when a rule changed since the task was checked or it was never checked. The refusal names each changed rule. For this check, an edit of the task's text holds up neither, and a project with no rule in force refuses nothing. A project with its workflow on also needs a current agreement to stage a task, and an edit makes the agreement outdated (MMR-1110).
- Show on a delivery each staged task that no check covers against the rules as they are, with the rules that changed, so that it can be checked before the merge. JSON carries it as `rule_changes` (MMR-1110).
- Name those tasks in the answer of `land`, and in the delivery's history, and do the same for `done` on a staged task. Neither is refused, because the work is already accepted (MMR-1110).
- Show on a task's page in the console why a changed rule holds Stage, Mark done, or Reopen, with the changed words and the way to clear the check (MMR-1110).
- Let the operator make an exception from the console: pick the changed rules one task may depart from, and give the reason. The task's details keep each exception that stands (MMR-1110).
- List on a delivery's page in the console the staged tasks that need a check before the merge (MMR-1110).

### Migration

**Affected surface.** Scripts and agents that run `mimir stage` or `mimir done`, the `task_status` MCP tool, and Engine `stage` and `done`, in a project with a rule in force. Engine clients that mirror the output of `getDelivery`, `deliveryLand`, or `done`, which gain `rule_changes`. A task already in progress or under review needs a first check before `stage` or `done`.

**Why.** A rule could change while a task was being built, and the work was accepted with nobody told.

**Before and after.**

```sh
mimir stage AUR-12
# before: AUR-12 is staged
# after:  AUR-12 needs a check against the rules before stage: rules changed since its check: AUR-g5 reworded

mimir get AUR-12 --col guidance    # what changed, and the check to run
mimir check AUR-12 --guidance 150 --text 5f0c2a9be1d47730 --session SESSION
mimir stage AUR-12
```

**Steps.**

1. Update the host, and then its clients. The new output fields are additive, so the minimum client version stays. An older client is refused in the same words. Its text output prints `rule_changes:` on each delivery it reads, and `agreement_status:` on one with an agreement, with no usable value. Its JSON output, and the history after `land`, name the tasks.
2. Update the installed skills with `mimir skills install`, so that agents compare finished work with the rules that changed.
3. In a script that stages or finishes tasks, treat the `conflict` as work to do: compare the work with each changed rule, and check the task.

**Validation.** Approve a change to a rule while a task is under review, run `mimir stage` on it, and see that it is refused. Check the task, then stage it.

- Change `mimir skills status -f jsonl --fields` to warn about a field the output does not hold (MMR-1189). It prints the fields it does hold and exits 0, where it used to exit 2 and print nothing.
- Fix `install.sh --unmanaged` replacing the recorded binary when the installation record cannot be read (MMR-1189). It now refuses with exit 2 and names the file or directory to make readable.
- Fix help printing `(default: true)` beside `--no-input`, which read as though Mimir asked no questions by default (MMR-1189).

### Migration

**Affected surface.** Scripts that run `mimir skills status -f jsonl --fields` and read exit 2 to detect a field the output does not hold. No other command takes `--fields`.

**Why.** Loom 0.22 reads a result's fields after the command has done its work, so a wrong field name no longer fails a run that has finished.

**Before and after.**

```sh
mimir skills status -f jsonl --fields skill,nope # before: exit 2, no rows
mimir skills status -f jsonl --fields skill,nope # after: exit 0, rows with `skill`, a warning on stderr
```

**Steps.**

1. Check that each row holds the fields the script needs, in place of the exit code.

**Validation.** Run the script with a field name that does not exist, and check that it reports the missing field.

- Show why a task was sent back when it is read. `mimir get`, the MCP `get` tool, and the Engine's `getNode` now say when a task in progress was returned or reopened, and the reason given, for as long as it stays in progress. JSON carries it as `sent_back` (MMR-1177).
- Show the reason on the task's page in the console, on a card of its own headed "Sent back" or "Reopened" (MMR-1177).

### Migration

**Affected surface.** Engine clients that mirror the output of `getNode`, which gains the optional `sentBack`. Scripts that read `mimir get -f json` see the new key `sent_back` on such a task.

**Why.** The reason was only in the task's history, so an agent that picked up a returned task could submit the same work again.

**Before and after.**

```sh
mimir return AUR-12 "The empty case has no test"
mimir get AUR-12
# before: lifecycle  in_progress, and no reason
# after:  returned   2026-12-27 09:00 UTC — The empty case has no test
```

**Steps.**

1. Update the host, and then its clients. The field is additive, so the minimum client version stays. An older client leaves it out.
2. Update the installed skills with `mimir skills install`, so that agents look for the reason.

**Validation.** Return a task with a reason, run `mimir get` on it, and see the reason. Submit it, and see that the reason is gone.

- Say on a Needs you card when your answer releases other work, when a delivery's decisions are at its milestone, or when a question's task will still wait, also after you dismiss its inbox entry. A blocked task that holds up others opens with `Holding up 3 tasks.`, a delivery's decisions at its milestone with `At milestone.`, and a question whose task still waits on other work with `Still waits on BCN-3.` Home's Inbox gives a question's card the same opening (MMR-1142).
- Carry those facts in the Engine's `review` report. In `needsYouFacts`, each decision bundle has `atMilestone`, and `tasks` gives each blocked task and question its `heldUp` and `awaitingOn` (MMR-1142).

### Migration

**Affected surface.** Engine clients that mirror the output of `console.review`. No CLI command, MCP tool, flag, or output field changes.

**Why.** Only the inbox carried these facts, and only until the entry was dismissed or, for a question, read.

**Before and after.**

```json
{
  "bundles": [{ "set": { "kind": "delivery", "id": "BCN-d1" }, "tasks": ["BCN-3"] }],
  "deliveries": [{ "id": "BCN-d1", "phase": { "id": "BCN-2", "title": "Events" }, "title": "Event schema v2" }]
}
```

```json
{
  "bundles": [{ "atMilestone": true, "set": { "kind": "delivery", "id": "BCN-d1" }, "tasks": ["BCN-3"] }],
  "deliveries": [{ "id": "BCN-d1", "phase": { "id": "BCN-2", "title": "Events" }, "title": "Event schema v2" }],
  "tasks": [{ "awaitingOn": ["BCN-3"], "heldUp": null, "id": "BCN-12" }]
}
```

**Steps.**

1. Update the host before its clients. The new fields are additive, so the minimum client version stays.
2. A client that builds `review` reports, such as a test fixture, adds `atMilestone` to each bundle and a `tasks` list.

**Validation.** Dismiss the inbox entry of a blocked task that another task waits on, and see `Holding up 1 task.` on its card on the Needs you page.

- Change the error for `--fields` on most commands that do not take it, such as `get` and `list`, and for `--format` or `--http` on a few, such as `mcp install` (MMR-1204). It now names the commands that do, as in `Command "get" does not take "--fields". Commands that take it: skills status.`, and its code is `misplaced-option`, where it was `unknown-option`. The exit code is still 2.
- Fix `mimir` failing to start in a folder whose `bunfig.toml` Bun cannot load, such as one that names a missing `preload` (MMR-1204). The binary no longer reads the `bunfig.toml` or the `.env` files of the folder it starts in, so another project's settings do not reach it.

### Migration

**Affected surface.** Scripts that read the error code `unknown-option` from `-f json` or `-f jsonl`, or match the text `Unknown option`, after passing one of these three flags to a command that does not take it. Also a setup that gives `mimir` an environment variable, such as `NO_COLOR` or `XDG_CONFIG_HOME`, through a `.env` file in the folder it starts in.

**Why.** Loom 0.23 recognizes more flags that belong to another command, and names the commands that take them. Its build tool also stops a compiled binary from running or reading another project's Bun configuration.

**Before and after.**

```sh
mimir get MMR-1 --fields id -f json # before: "code":"unknown-option"
mimir get MMR-1 --fields id -f json # after: "code":"misplaced-option"
```

**Steps.**

1. Where a script matches the code `unknown-option`, match `misplaced-option` too. Where it matches the text `Unknown option`, match `does not take` too. Exit code 2 covers every usage error, so read it instead only where the script handles them all alike.
2. Set a variable that `mimir` read from a `.env` file in the environment that starts it.

**Validation.** Run `mimir get MMR-1 --fields id -f json`, and check that the script handles the failure.

- Record what the operator approved for one or more tasks, which may begin and who may merge (MMR-1208). Read the current answer with `mimir agreement ID` and add `--history` to see earlier terms. A paired device can record an answer with `mimir agree`.

### Migration

**Affected surface.** Implementations of the Engine interface, which gain `agreement` and `recordAgreement`. Engine clients that mirror the output of `getNode` or `getDelivery`, which gain the optional `agreement_status`. Paired MCP clients, which gain the `agree` tool. Board transfer.

**Why.** The host stores the approved text and the paired device or console that recorded each reply. Only an updated host supports the new agreement operations.

**Before and after.** Existing notes stay as evidence. A board without a recorded agreement shows missing approval. Older exports import with no agreements.

**Steps.** Update the host before its clients. Migration 0043 adds two empty tables for agreements. Treat `recordAgreement` as a write. If a read of a task or delivery returns a `conflict` because the record changed during the read, read it again. Use the new host to import a board carrying agreements. Confirm existing terms at pickup before recording them.

**Validation.** Run `mimir agreement ID` on a task. Check its current text and version, then verify a recorded answer with `mimir agreement ID --history` on another client.

- Check approval and permission to begin when an enabled project starts, reopens or directly completes a task. Check approval again before review and staging. Queueing remains available for work awaiting an answer (MMR-1209).
- Require a current group agreement, staged and unheld members and answers to all linked decisions before marking an enabled delivery ready. Report late agreement changes when closing reviewed work or landing a delivery (MMR-1209).

### Migration

**Affected surface.** Task and delivery transitions, Engine results, CLI and MCP clients.

**Why.** A reservation or an editable delivery description cannot establish approval to begin work or submit the group.

**Before and after.** Projects start with the workflow off and retain their ordinary transitions. When enabled, an unmet agreement requirement returns a conflict. Results of `done` after review or staging and `land` can include `agreement_changes` alongside `rule_changes`.

**Steps.** Update the host before updating clients. Migration 0045 adds local workflow activation state and enables no project. Migrations 0048 and 0049 each add an empty column to the delivery history, for the approval a delivery was marked ready under and the last answer on record when it landed. Accept the optional array of strings on closeout. On a conflict, read the agreement and settle the missing terms before retrying.

**Validation.** Read the project with `mimir workflow -p KEY` and inspect a task with `mimir agreement KEY-N`. Verify that queueing an unapproved task grants no start permission and that disabled projects keep their existing behavior.

- Read a project's workflow settings with `mimir workflow`, or `get` with `view` `workflow` over MCP: the nine steps with their methods and extra instructions, the merge proposals, and the review models, each marked as a default or the project's own. `--revision N` reads an earlier save, and `--history` lists them. Projects start with the workflow off. Turn it on in the private console to apply the saved settings to new steps (MMR-1210).
- Keep each save of the workflow settings as a revision of its own. A save names the exact settings it was opened over, so a draft never replaces settings its writer did not see. Only the console can save one: a paired device, an access grant of any level, and a host agent run are refused (MMR-1210).
- Carry workflow settings in the version 28 transfer document. Documents from before version 26 import with the defaults (MMR-1210).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** How a project wants its work done was kept in instructions outside the board, where each agent read its own copy.

**Before and after.**

```sh
mimir workflow -p KEY
# before: Unknown command "workflow"
# after:  KEY workflow · off · revision 0 · defaults
```

**Steps.**

1. Update the host before its clients: an older host has no `workflow` method. Migration 0044 adds one table and changes no existing row. The change is additive, so older clients keep working and the minimum client version stays.
2. Add `workflow` and `console.saveWorkflow` to each implementation of the Engine interface, and treat `console.saveWorkflow` as a write.
3. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** Run `mimir workflow -p KEY` and check that it reads `off` at revision 0, with each method, merge setting, and model marked `default`.

- Review task changes and merge terms in the private console when the project workflow is on. Approve for later or give permission to begin. An old note supplies evidence and a member answer covers only the named task (MMR-1211).
- Open a grooming conversation for work awaiting agreement. A T3 launch of an approved task grants permission only with a confirmed reservation of the same version. Retry an interrupted launch without duplicating the reservation (MMR-1211).

### Migration

**Affected surface.** Console Engine methods, T3 task launch, agreement history and transfer format 28.

**Why.** Approval, permission to begin and confirmation of a thread are separate decisions. A changed task or interrupted launch must leave the board accurate.

**Before and after.** Projects with the workflow off keep their previous launch behavior. Enabled projects use the displayed pickup version for approval and launch. The optional `member_only` field identifies an approval within a group. Older documents contain no such answers.

**Steps.** Update the host before its clients and refresh open console tabs. Migration 0046 adds the task reference and host-local reservation receipts. Implement `console.pickup`, `console.answerPickup`, `console.reservePickup` and `console.pickupReservation` in clients that implement the whole Engine. Update the destination host before importing an export from this release, which is version 28.

**Validation.** In an enabled test project, approve a task for later and check `mimir agreement KEY-N`. It should show current approval without permission. Give the go-ahead and verify that the task can begin without opening a thread.

- Turn a project's [saved workflow](../../docs/user/console-projects.md#switch-a-workflow-on-or-off) on or off from the private console. A step already running keeps its settings (MMR-1212).
- Continue a task or delivery from [recorded progress](../../docs/output/progress.md) with `mimir progress` and `mimir record-progress`, or MCP `get` and `note`. Recover review results before starting another attempt (MMR-1212).

### Migration

**Affected surface.** Workflow reads, console activation, Engine progress methods, CLI, MCP and board transfer format 28.

**Why.** A new agent needs the method chosen when work started and the results that are already available.

**Before and after.** Existing projects stay off. An enabled project checks agreements and permission to begin. New steps use the latest settings. Progress survives a transfer, while a newly imported project starts off.

**Steps.** Update the host before its clients and refresh open console tabs. Migration 0047 adds an empty progress table. Engine implementations need `progress`, `recordProgress`, `console.setWorkflowEnabled` and the activation `generation` on workflow reads. Send the generation reviewed in Preview with `console.saveWorkflow`. Update the destination host before importing a version 28 document.

**Validation.** Read `mimir workflow -p KEY` and `mimir progress KEY-N --history`. Check the switch on a disposable project and verify that a second client reads the same settings and progress.

### Features

- Carry a discovery from a task to a reviewed rule change. The `mimir` skill and the MCP server's instructions now tell an agent to note what it noticed on the task, the task's review to decide whether it stays there, and a proposal to name the tasks it came from (MMR-1111).
- Tell an agent that builds a task whose guidance is current to work from the task, without opening the project's rules (MMR-1111).

- Show each change of a seed's state, with its time, caller, and reason, in `mimir get KEY-sN`, so a reader can see why a seed was rejected, resolved, or parked. JSON carries them as `history`. The `get` MCP tool shows them too, and takes `history: false` to leave them out (MMR-1161).
- Indent the later lines of a reason in a task's history, so none of them reads as another change (MMR-1161).

- Add `mimir rules`, which lists a project's guidance rules with what each applies to: those in force by default, or by `--state`, `--kind`, `--tag`, `--related`, or `--replaces` (MMR-1178).

### Fixes

- Keep the device token and the pairing poll secret out of the CLI's output when Bun's fetch tracing (`BUN_CONFIG_VERBOSE_FETCH=curl`) is on. Every command that reached the host, `mimir mcp` included, printed the token to stderr, and `mimir pair` printed the poll secret. The setting no longer shows the CLI's requests to the host (MMR-1157).

- Keep the console usable at a large browser text size, up to 200%. A phone's top bar keeps every control on screen: from 150% text, More was cut off or out of reach. A long button label in a sheet's footer wraps instead of running off a narrow screen. The time on an Artifacts row stays inside the row. The Seeds filter no longer ends over empty space, and New grant's Expires fits the screen (MMR-1164).
- Scroll a form or a Filter sheet as a whole when large text or a short window leaves its fields too little room, so Save can always be reached. The end of a sheet's scroll shows its last field whole, label included, when the field fits (MMR-1165).

- Put focus in the message to the agent after you send a guidance change back from its Wording tab, on a slow phone or computer too. Focus could land on More instead (MMR-1166).

- Fix the MCP tools suggesting `claude-code` as the name for Claude Code. The harness fields now suggest `claude`, the name the CLI and the `mimir` skill record, so one program is less likely to be stored under two names (MMR-1193).

- Hide another project's seed from a host agent run when it reads a task's notes. When a seed that a task waits on closes, triage notes the seed's ID and closing reason on the task. A grooming or brief run could read both even when the seed belonged to another project. It now reads `outside this project` in place of the ID, and no reason, as an access grant already does (MMR-1160).

- Return a Scratchpad to active when Mimir refuses to create its Artifact, so you can edit it, freeze it again, or discard it. The Scratchpad stayed locked, and every later write was refused. A freeze that was interrupted, such as by a busy store, still stays locked until you retry it (MMR-1155).

- Save one Artifact when two callers retry the same interrupted Scratchpad freeze. Report a conflict and preserve both records if an active Scratchpad already has an Artifact. If a locked Scratchpad and its Artifact disagree, unlock the Scratchpad and report the conflict so you can recover your notes (MMR-1195).

- Keep a project's own links in an ID search through an access grant. Newer links on boards outside the grant no longer take their places among the eight returned (MMR-1159).

- Refuse text that holds half a character, such as an emoji cut in two, with a validation error that names the field, the same on SQLite and PostgreSQL. A title or an artifact body was saved with `�` in place of the character, and decision options or Scratchpad notes failed on PostgreSQL with a raw database error. `untag` refuses it too, instead of removing a tag that ends in `�`. So does a search, which could match text saved with `�`. An import that holds one is refused and names the record: if an export from an older SQLite store is refused, edit the character out of the file and import it again (MMR-1158).
- Name the delivery, guidance change, rule, or project that owns a row when an import refuses its text. Some rows were named only by their position (MMR-1158).

- Fix **Retry deps** in the console's New task and Promote seed: when the host's answer was lost, a dependency you take off before retrying is now removed from the saved task instead of staying attached. One that another edit added stays (MMR-1043).

- Fix the focus ring on a console form field with an error: it is now one teal ring, as on any other field, instead of a red edge inside a teal outline. The edge is red again when focus leaves (MMR-1044).

- Refuse a dependency, a move, or a new task that would leave tasks waiting on each other for good through their phases or initiatives. The refusal names the loop and the dependency to remove; before, the tasks read `awaiting` and never came up in `next` (MMR-1153).

- Fix faint edges in the console: a light menu's edge now reads against its own shadow, light control edges are slightly darker, and the violet Answer…, Take and Note… buttons have a clear outline in both themes (MMR-1047).

- Fix faint red outlines in the console: Unpair, Revoke, Stop, Decline and Abandon have a clear edge in both themes, and an unavailable Abandon in a menu fades like any disabled button (MMR-1167).
- Change a field with an error to keep its plain label, so its red edge and message carry the error, and give rows in phone menus and list headings the same keyboard focus ring as buttons (MMR-1167).
- Remove the spinning icon while the installed console checks for updates. The row says "Checking for updates" (MMR-1167).

## v0.35.0 - 2026-12-24

### Breaking Changes

- Add the Engine method `createOutline`, which files phases, tasks, and the dependencies between them under one existing initiative or phase, all or nothing. Entries refer to each other by temporary names, and the answer maps each name to its new ID. A refusal lists every problem in the outline, and `preview` returns the outline as it would be filed without writing it. A write grant may use it inside its projects. [File a phase with its tasks in one call](../../docs/output/writes.md#file-a-phase-with-its-tasks-in-one-call) describes the input and the answer (MMR-1144).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror the method table, which gain the mutation `createOutline`. No CLI command changes.

**Why.** Filing a phase took one call for each record, because each needs an ID an earlier call returned. A client that cannot script those calls could not file one, and an interruption left the phase half-filed.

**Before and after.**

```ts
// Before: each call waits for an ID from the one before it.
const phase = await engine.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
const schema = await engine.create({ parent: phase.id, title: 'Write the schema', type: 'task' });
const loader = await engine.create({ parent: phase.id, title: 'Load the rows', type: 'task' });
await engine.depend({ id: loader.id, on: [schema.id] });

// After: one call.
await engine.createOutline({
  entries: [
    { name: 'import', title: 'Import', type: 'phase' },
    { name: 'schema', parent: 'import', title: 'Write the schema', type: 'task' },
    { dependsOn: ['schema'], name: 'loader', parent: 'import', title: 'Load the rows', type: 'task' },
  ],
  parent: 'AUR-1',
});
```

**Steps.**

1. Update the host before its clients: an older host has no `createOutline`. The change is additive, so older clients keep working and the minimum client version stays.
2. Add `createOutline` to each implementation of the Engine interface, and treat it as a write wherever your client separates reads from writes.

**Validation.** Call `createOutline` with `preview: true` and check that the answer lists your entries and the board is unchanged.

- Keep a discarded scratchpad on record instead of deleting it. It leaves `scratch list`, the overview, and its delivery's `journal`, refuses every later write, and `scratch get` still reads it. A reason is stored whenever one is given (MMR-1139).
- Add `discarded_at` and `discard_reason` to `scratch get` (`discardedAt` and `discardReason` on the Engine's scratchpad) (MMR-1139).
- Carry each scratchpad's discard in the transfer document, now version 23. An export from 0.34.0 or earlier imports with every pad live (MMR-1139).

### Migration

**Affected surface.** Engine, CLI, and MCP clients of scratchpads, both stores, and transfer documents.

**Why.** Discard erased the journal and agenda, and the reason it asked for.

**Before and after.**

```sh
mimir scratch discard "$id" --expected-updated-at "$stamp" --reason "dead end"
mimir scratch get "$id"
# before: not found
# after:  the pad, with its discarded at and discard reason
```

**Steps.**

1. Update the host before its paired clients. Migration 0037 adds the columns, and stored pads stay live. The fields are additive, so the minimum client version stays. A client that was not updated reads a discarded pad without the two new fields.
2. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** Discard a scratchpad with a reason, then run `mimir scratch get <id>` and check that the reason shows.

- Replace the six preview tools at the host's `/mcp` endpoint with 20 that cover everything an access grant allows: finding and reading work, filing it one record or one outline at a time, moving tasks, and keeping notes, seeds, decisions, deliveries, guidance, artifacts, and scratchpads. `help` explains each tool and action. A read grant gets the eight tools that read (MMR-1098).
- Change the endpoint's answers from JSON to the readable text the CLI prints. A refusal keeps its `failure` object with the code, the message, and the hints (MMR-1098).
- Refuse a seed promotion that names existing work with `--link` and also gives a title, description, priority, size, or tags. Those fields were ignored (MMR-1098).
- Change the hints for a missing project, an archived project, a brief, a record read as the wrong kind, and refused delivery, decision, and seed writes, so that they name only what the caller can do or say that the operator must act (MMR-1098).

### Migration

**Affected surface.** Agents and scripts that call the host's `/mcp` endpoint, which 0.34.0 added as a preview, and scripts that pass `promote --link` with a new task's fields. `mimir mcp` moves to the same tools (MMR-1100).

**Why.** The preview could start a task but not finish one, file work, or record a decision.

**Before and after.**

```json
{ "name": "start", "arguments": { "id": "ENG-12" } }
{ "name": "annotate", "arguments": { "id": "ENG-12", "content": "Empty cells parse as null." } }
```

```json
{ "name": "task_status", "arguments": { "action": "start", "id": "ENG-12" } }
{ "name": "note", "arguments": { "action": "annotate", "id": "ENG-12", "content": "Empty cells parse as null." } }
```

`projects`, `overview`, `next`, and `get` keep their names.

**Steps.**

1. Update the host.
2. Reconnect each remote agent, so that it lists the new tools.
3. In a script that calls the endpoint, use `task_status` and `note` as above, and read the answer's text in place of `structuredContent`.
4. Drop the new task's fields from `promote --link`, and change the linked task with `update`, or its tags with `tag`.

**Validation.** Connect with a write grant, list the tools, and check that there are 20.

- Replace the tools of `mimir mcp`, one for each CLI command, with the host's 20. `mimir mcp` is now a thin stdio bridge: it passes each request to the paired host with the machine's pairing, so it needs no access grant, and an existing registration with Claude Code or Codex keeps working. It tells the agent which project its clone is bound to. When the machine is not paired, or the host is down, too old, or has revoked the pairing, the agent reads the remedy from the one tool still listed, `help` (MMR-1100).
- Remove the inbox, its marks, and briefs from the tools an agent on a paired machine gets. They stay in the CLI and the console (MMR-1100).
- Add the host endpoint `/device/mcp`, which serves the same tools as `/mcp` to a paired device's token alone, with the authority of a `manage` access grant. The history rows its changes create carry `device:<name>`. `/mcp` still admits access grants alone, so a proxy that forwards `/mcp` needs no change and admits no device token. Keep `/device/mcp` on the private network, as `/trpc` (MMR-1100).

### Migration

**Affected surface.** Agents that use `mimir mcp`, and prompts, allowlists, and scripts that name its tools. If a paired machine reaches the host through a proxy that forwards named paths, add `/device/mcp` beside `/trpc`.

**Why.** Two sets of tools taught agents two ways to do the same thing, and the larger one filled their context with one definition for each command.

**Before and after.**

```json
{ "name": "start", "arguments": { "id": "ENG-12", "worker-session": "s-1" } }
{ "name": "create_task", "arguments": { "title": "Parse quoted cells", "parent": "ENG-2" } }
{ "name": "next", "arguments": {} }
```

```json
{ "name": "task_status", "arguments": { "action": "start", "id": "ENG-12", "workerSession": "s-1" } }
{ "name": "create", "arguments": { "type": "task", "title": "Parse quoted cells", "parent": "ENG-2" } }
{ "name": "next", "arguments": { "project": "ENG" } }
```

[What the agent can do](../../docs/guides/remote-mcp.md#what-the-agent-can-do) lists every tool and action.

**Steps.**

1. Update the host first. A 0.34.0 host refuses the new `mimir mcp`.
2. Update the CLI on each paired machine, run `mimir skills install`, and start new agent sessions. The registration stays as it is.
3. In a client's allowlist or a prompt, replace the old tool names, such as `mcp__mimir__start` with `mcp__mimir__task_status`.
4. If you added a `mimir` server to a client by hand and it runs something else, run `mimir mcp install --force`.

To go back, install the earlier CLI on that machine and run its `mimir skills install`. The registration is the same, and the new host still serves it.

**Validation.** List the `mimir` tools in Claude Code and Codex, and check that there are 20.

- Add guidance: what a project has settled for all of its work, kept as rules (`KEY-gN`) with frozen, numbered versions. Agents and the operator revise rules through a change (`KEY-cN`), which holds one draft for each rule it touches, and no draft alters the version in force. A project starts with no rules (MMR-1103).
- Add the MCP tool `guidance`, which opens a change, saves its drafts, and withdraws it. An edit of a change names its session. A save made over an older draft, a rule drafted over an older version, and a title or reason edited over an older one are each refused with the newer text. `get` reads a rule or a change, and `list` takes the kinds `rules` and `changes` (MMR-1103, MMR-1151).
- Add rules and changes to `mimir get`: `mimir get KEY-gN` and `mimir get KEY-cN` (MMR-1103).
- Carry guidance in the transfer document. An export from an earlier release imports with none (MMR-1103).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror the method table, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** What a project had settled lived in documents that Mimir could not version, and nothing kept a proposed edit apart from the text in force.

**Before and after.**

```ts
// New Engine methods; none is renamed or removed.
const change = await engine.guidanceOpen({
  drafts: [
    {
      action: 'add',
      applies_to: 'Every parser.',
      kind: 'principle',
      title: 'Keep cells whole',
      why: 'Readers copy them.',
      wording: 'Never trim a cell.',
    },
  ],
  project: 'AUR',
  reason: 'Two parsers trimmed cells',
  session: 's-91',
  title: 'Whole cells',
});
await engine.getGuidanceChange({ id: change.id });
```

[Rules and changes](../../docs/output/guidance.md) describes each method, its input, and its answer.

**Steps.**

1. Export the store with the version you run now, and keep the export. Migration 0039 adds the guidance tables, and a 0.34 host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has no guidance methods. The change is additive, so older clients keep working and the minimum client version stays.
3. Add the guidance methods to each implementation of the Engine interface. `getGuidanceRule`, `getGuidanceChange`, `guidanceRules`, and `guidanceChanges` are reads, and the others this entry adds are writes.
4. Upgrade the destination before you import an export from this release. An earlier release refuses it. A 0.34 export cannot carry guidance, so going back to that version loses the rules and changes made since.

**Validation.** With a write grant or a paired device, call `guidance` with `action` `open`, then run `mimir get` on the change it returns and check that it shows your draft.

- Add checks of a guidance change. A fresh agent session reads a change's exact text, tries it on cases, and records what it found, through the `start_check` and `finish_check` actions of the MCP tool `guidance`. The `answer` action settles a finding as fixed or left open with a reason. A session that edited a change cannot check it, and a check is finished only by the session that started it, through the same grant or device (MMR-1104, MMR-1151).
- Add the operator's rulings on a guidance change that is checked and has an answer to every finding. `mimir approve KEY-cN --revision N --checks N` puts every rule in the change in force at once, and `mimir return KEY-cN "why" --revision N` sends it back for a new check. `mimir decline KEY-cN "why" --revision N` ends a change in any open state. A ruling on text that has changed since you read it is refused with what changed. Access grants, `mimir mcp`, and the host's own agent runs cannot rule (MMR-1104).
- Add where a change stands, its checks, and the changes approved since to `mimir get KEY-cN` and the MCP tools `get` and `list`. A change that awaits the operator cannot be withdrawn (MMR-1104).
- Add the inbox kind `guidance_change`, for a change that awaits your ruling. It counts in Needs you, its badge starts on, and its push starts off. `mimir read` and `mimir dismiss` take a change's ID (MMR-1104).
- Carry checks and guidance numbers in the transfer document (MMR-1104).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, code that matches on an inbox or needs-you `kind`, both stores, and transfer documents. No CLI command, flag, or output field is removed, and `return` and `decline` on a task or a delivery are unchanged.

**Why.** An agent's draft of a rule needed a second reader, and then a decision by the operator on exactly the text that was read.

**Before and after.**

```sh
# New in this release; nothing is renamed or removed.
mimir get AUR-c1
mimir approve AUR-c1 --revision 4 --checks 2
```

[Rules and changes](../../docs/output/guidance.md) describes each method, its input, its answer, and its refusals.

**Steps.**

1. Export the store with the version you run now, and keep the export. Migration 0040 adds the check tables and the guidance numbers, and an older host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has none of the new methods. Older clients keep working, and the minimum client version stays. They print the new inbox kind by its name.
3. After the host update, select **Refresh now** in every open console. Reloading the page can keep the earlier build, and once a change awaits your ruling, that build's Home and Inbox show an error and its Needs you page leaves the change out. If they already fail, open `/settings/about` and refresh from its footer.
4. Add `guidanceStartCheck`, `guidanceFinishCheck`, `guidanceAnswer`, `guidanceApprove`, and `guidanceSendBack` to each implementation of the Engine interface, and handle the kind `guidance_change` in `inbox`, `console.inbox`, and the `needsYou` rows of `console.review` and the work reports.
5. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** Open a guidance change and check it from a second session with a clean result. Run `mimir inbox` and check that the change is listed, then approve it with the numbers `mimir get` prints and check that `mimir get` on its rule reads `in force`.

- Add the Engine query `guidanceSearch`, which finds a project's rules in force by words, and with `history: true` only its replaced versions, retired rules, and drafts (MMR-1105).
- Add `kind` `rules` and `rule_history` to the MCP tool `search`. Without `kind` it searches the same records as before (MMR-1105).
- Filter the list of rules with `related` and `replaces`. The Engine query `guidanceRules` returns `{ guidance_number, rules }` (MMR-1105).
- Add the project's guidance number to `mimir get KEY-gN` and the MCP tool `get`. With `history`, a rule also gives the reason for each version, the change that retired it, and the rules it took over from (MMR-1105).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror the method table. No CLI command or flag changes.

**Why.** An agent could not find the rules that apply to its work without reading every one, and had no way to search what they used to say without mistaking it for what they say now.

**Before and after.**

```ts
// New in this release; nothing is renamed or removed.
const { guidance_number, rules } = await engine.guidanceRules({ project: 'AUR' });
const { hits } = await engine.guidanceSearch({ project: 'AUR', query: 'trim cells' });
```

[Rules and changes](../../docs/output/guidance.md) describes each method, its input, and its answer.

**Steps.**

1. Update the host before its clients: an older host has no `guidanceSearch`. Older clients keep working, and the minimum client version stays.
2. Add `guidanceSearch` to each implementation of the Engine interface. It is a read.
3. Read the rows of `guidanceRules` from `rules` in its answer.

**Validation.** With a read grant, call `search` with `kind` `rules` and a word from a rule in force, and check that the answer names the rule with its version.

- Answer a task blocked on you from the console. _Reply…_ on its card opens the preview, where the reply is optional: _Reply and unblock_ clears the block and saves your words on the task, and _Unblock_ clears it without any. The task's page, the focus queue and the Tasks inspector take the same reply, and _Unblock…_ in More takes one for a block on others (MMR-959).
- Tell the T3 thread that waited on a block once the console clears it, on a host set up for T3. The message names the task and never carries the reply; when T3 does not take it, the reply is still saved and a notice says what you can do. The CLI and the MCP tools clear a block without telling a thread (MMR-959).
- Take an optional reply on `mimir unblock <id> [reply…]`, on the `unblock` MCP action, and as `reason` on the Engine method `unblock`. `mimir get <id> --col history` shows it on the row that cleared the block (MMR-959).

### Migration

**Affected surface.** Implementations of the Engine interface and Engine clients that mirror its input schemas: `unblock` gains the optional `reason`. Older clients and scripts need no change.

**Why.** An answer to a block had nowhere to go: clearing it took no words, so the answer went into a separate note or a chat the next agent could not read.

**Before and after.**

```sh
# Before: two writes, and nothing ties the answer to the block.
mimir annotate AUR-15 "Use SQLite."
mimir unblock AUR-15

# After: one write.
mimir unblock AUR-15 "Use SQLite."
```

**Steps.**

1. Update the host before its clients: an older host does not know `reason` on `unblock`. The minimum client version stays.
2. Accept the optional `reason` in each implementation of the Engine interface, and save it on the history row that clears the block.

**Validation.** Run `mimir unblock` with a reply on a blocked task, then check that `mimir get <id> --col history` shows the words on the newest hold row.

- Read a project's rules in the console, under **Guidance**. Each rule has a page with its wording, what it applies to, why it exists, and its history. Edit its wording, propose a rule, or retire one, and nothing changes until you approve it (MMR-1106).
- Rule on a guidance change from its page. _Review the rule_ (or _rules_) reads you each one beside what it says now, then what the check found, then asks for your call: approve it, send it back, or decline it. When the wording moves while you read, nothing is approved and you see what changed. A change in Needs you, the inbox, or a push opens its page (MMR-1106).
- Send a change to an agent for its check from the console, on a host set up for T3, with a message you can edit first. Without T3, copy the message (MMR-1106).
- Add follow-ups to a guidance change: the tasks of its project, and the seeds on any board, that it calls for. The `follow_ups` action of the MCP tool `guidance` links and unlinks them in every state of the change. A link gates nothing and needs no new check (MMR-1106).
- Add `harness` and `host` to the `start_check` action, so a check says where its session runs (MMR-1106).
- Show a change's follow-ups, and where each check ran, in `mimir get KEY-cN` and the MCP tool `get` (MMR-1106).
- Carry follow-ups, and where each check ran, in the transfer document, now version 23. Every earlier version still imports (MMR-1106).

### Migration

**Affected surface.** Implementations of the Engine interface, Engine clients that mirror the method table, code that reads a guidance change, both stores, and transfer documents. No CLI command, flag, or output field is removed.

**Why.** An approved rule often calls for work, and nothing tied that work to the change. Nor could the operator find the agent session that checked it.

**Before and after.**

```ts
// New in this release; nothing is renamed or removed.
await engine.guidanceStartCheck({ harness: 't3', host: 'env-1', id: 'AUR-c1', session: 's-92' });
const { follow_ups } = await engine.guidanceFollowUps({ follow_ups: ['AUR-12'], id: 'AUR-c1' });
```

[Rules and changes](../../docs/output/guidance.md) describes the method, its input, its answer, and its refusals.

**Steps.**

1. Export the store with the version you run now, and keep the export. Migration 0041 adds the link table and two columns, and an older host then refuses the database. Mimir never downgrades one.
2. Update the host before its clients: an older host has no `guidanceFollowUps`. Older clients keep working, and the minimum client version stays.
3. Add `guidanceFollowUps` to each implementation of the Engine interface. It is a write. Every answer that holds a change has `follow_ups`, and each of its checks has `harness` and `host`, null when the check named neither.
4. Upgrade the destination before you import an export from this release. An earlier release refuses it.

**Validation.** With a write grant, call `guidance` with `action` `follow_ups`, a change, and a task of its project. Then run `mimir get` on the change and check that it prints a `follow-up:` line with the task.

### Features

- Add a third access-grant level for an agent that runs the board: `mimir-host grant <name> --access manage`. It takes no `--project`, because it covers every project on the host, archived ones and ones created later included. It can do everything a write grant can, create, archive, and restore projects, and change a project's name, remote, pin, and brief setting. It is still refused the inbox and briefs. At `/mcp`, `create`, `edit`, and `task_status` list these actions for a manage grant only. `mimir-host grants` shows `every project` for it, and `{"every":true}` as its `projects` in JSON. Migration 0038 changes the table and keeps every stored grant (MMR-1133).
- Change the hints of a refused project action and of a write to an archived project, so that they name a paired device and a manage grant as remedies beside the operator (MMR-1133).

- Add Settings › Access grants to the console: list the access grants, create one at the read, write, or manage level, and revoke one. After you create a grant, the page shows its token once, with the command that connects Claude Code or Codex and the URL for another client (MMR-1131).
- Change the head of Settings › Devices on a phone: Enter a code stays beside the title, and the subtitle sits under them (MMR-1131).

### Fixes

- Fix a dependency loop that broke every read of a project: filing the first task of a phase or initiative is refused when that container waits on work that already waits on it. `create`, `promote --parent`, and `createOutline` say which container is involved and store nothing (MMR-1147).
- Fix `depend` accepting a dependency that closes such a loop behind another open prerequisite, which broke those reads once that prerequisite finished (MMR-1147).

- Fix `mimir inbox` and `mimir inbox -f ids` printing a delivery's id for a decisions entry whose last decision was settled while the inbox was being read. That id names the delivery's stopped entry, so `dismiss` with it dismissed the stop. The inbox now leaves such an entry out, for every reader (MMR-1135).

- Fix a push that was never sent when the host's first read of the inbox failed at start: the next check that succeeds now sends a push for each entry that began since the host started, and stays silent about the older ones (MMR-1134).

- Keep 0.34.0-next.32 published after later releases, so the version the CLI names for exporting an old local board stays installable (MMR-1146).

- Fix the `next` table to show the compact columns `--col` names, such as dependency IDs and tags, as `list` does, and to report a usage error pointing to `-f records` for long columns such as history (MMR-1036). Before, the table left those columns out without saying so.

- Fix `get` to refuse a `--col` that an artifact, seed, delivery, decision, or brief cannot show, in every format, with a hint naming what the record accepts (MMR-856). An artifact accepts `content` and `tags`; the others accept none. Before, the column was ignored, except for a node column in an artifact table, so a script that passes one to such a record now exits 2 until it drops it.

- Fix a store import that refused a whole export because a live scratchpad held a line break in an agenda item or a superseded reason, an unclosed code fence, or CRLF text. An export refused for this reason imports once the host is updated (MMR-1150).
- Keep the sections of a frozen scratchpad in place when an entry leaves a code fence or raw HTML open, and keep the later lines of an agenda item inside it (MMR-1150).

- Fix the focus queue putting keyboard focus on an action below the fold: every card now takes the focus itself, so Space scrolls it and a held key runs nothing. *Answer…* on a question is a few Tabs away rather than one Enter (MMR-1046).
- Fix a long URL inside a sentence that made the focus queue and a blocked task's page scroll sideways on a phone (MMR-1046).
- Fix a record's trail of ancestors that squeezed its middle steps to nothing as the page widened, or kept the old layout after the record moved to another parent (MMR-1038).
- Fix keyboard focus lost when "…" opens the rest of a record's trail: it moves to the first ancestor shown (MMR-1039).
- Fix keyboard focus left on the dialog when a write is refused: it returns to the button that sent it (MMR-1050).

- Fix lines that overlapped or crowded their row in the console when the browser's text size is large, on task pages, finished work and artifact lists, and the last step of the decisions and question walkthroughs. A preview's **Open** button also stays inside the panel beside a long action (MMR-851).

- Fix buttons cut off at the left of the console's desktop sheets when the browser's text size is large: **Clear** in a list's Filter sheet and **Cancel** in New task now stay whole, and the buttons wrap when one row is too short (MMR-855).
- Fix the Filter sheet at a large text size: a row of choices such as **Show** no longer runs past the sheet for a moment as the text grows, and the end of the Seeds filter's scroll no longer cuts a label (MMR-855).

- Fix form fields, their options, the tag field, checkbox labels, walkthrough answers and an artifact's headings on a phone in the console that kept their size when the browser's text size grew: they now scale with the text around them, and a growing text box still shows four whole lines (MMR-1041).

- Keep every project's board fast and readable when one project, phase or task holds very many tags, or when phases wait on each other in a very long chain. Either could slow or fail reads of every project, and an access grant that writes to one project could cause it (MMR-1152).

## v0.34.0 - 2026-12-22

### Breaking Changes

- Add the `--within` option to `next --delivery`, and the optional `within` input to the Engine `next` read and the MCP `next` tool. It lists a delivery's members counting only waits between the delivery's members, so a wait inherited from a phase or initiative, or any other prerequisite outside the delivery, no longer hides them. Each row then carries `ignored_waits`, the ids of the outside prerequisites it ignored; the field is absent without `--within`. `--within` without `--delivery` is a usage error (exit 2) and an Engine `validation` refusal.

### Migration

**Affected surface.** An Engine host and its paired clients: a client that sends `within` to a host that predates it is refused for the unknown key.

**Why.** An orchestrator whose run agreement lets a delivery go ahead of work outside it needs `next --delivery` to list the members that are ready inside the delivery.

**Before and after.**

```sh
mimir next --delivery MMR-d1            # lists none while the initiative waits
mimir next --delivery MMR-d1 --within   # lists the members, naming the waits it ignored
```

**Steps.**

1. Update the host before its paired clients, so no client sends `within` to a host that rejects it.
2. Use `--within` only when the run agreement lets the delivery go ahead of its outside waits.

**Validation.** Run `mimir next --delivery KEY-dN --within` against the updated host and check that each row held up by a prerequisite outside the delivery names it.

- Fix the order of a finished `list` (`--status done`, `abandoned`, `terminal`): rows now order by when each task finished, newest first, so an abandoned task no longer sorts after every done one and a `--limit` window no longer drops a newer abandonment (MMR-854).
- Add `finishedAt` to the Engine node view (`finished_at` in `--json` output): on a finished list's rows, a done task's completion time or an abandoned task's abandon time (its last change when the log is silent). The console files its Tasks list by it.

### Migration

**Affected surface.** An Engine host and its paired clients: a client built against the new schema reads `finishedAt` from a host that predates it and finds it absent, and the Engine schema snapshot changed.

**Why.** An abandoned task never stamped `completed_at`, so a finished list could not order or window it by when it finished.

**Before and after.**

```sh
mimir list --status terminal --limit 2   # abandoned tasks last, a newer abandon dropped
mimir list --status terminal --limit 2   # newest finish first, abandoned included
```

**Steps.**

1. Update the host before its paired clients.
2. After the host update, select **Refresh now** on the update notice in every open console. Reloading the page keeps the earlier version.

**Validation.** Abandon a task after finishing another, run `mimir list --status terminal --limit 1`, and check that the abandoned task comes first.

- Change the `blocking` verdict to count edges declared on a task's phase or initiative: an unsettled task is blocking while a dependent still awaits one of its ancestors, so `list --is blocking` and the `verdicts` column now include it. A done or abandoned task is never blocking through an ancestor.
- Add those dependents to the `deps` facet's `blocking` list, each with an optional `via` naming the ancestor that carries the edge, as `awaitingOn` already does. `get` prints them as `blocking … (via …)`, and the console's Blocks section lists them.

### Migration

**Affected surface.** Engine and MCP readers of the `deps` facet, and scripts that filter on `--is blocking` or read the `verdicts` column.

**Why.** A task inside a phase that other work depends on holds that work up, but it read as blocking nothing, so a reader could not tell how much a stuck task held up.

**Before and after.**

```sh
# Phase MMR-2 depends on phase MMR-1, and task MMR-5 sits in MMR-1.
mimir get MMR-5    # before: no blocking line
mimir get MMR-5    # after:  blocking  MMR-2 · … (via MMR-1)
```

**Steps.**

1. Update the host before its paired clients.
2. Accept an optional `via` string on each `deps.blocking` entry. An older client ignores the key and still reads the entry.
3. Expect `--is blocking` to include tasks inside depended-on containers. To tell direct edges apart, read `--col deps`: an entry without `via` is a direct edge.

**Validation.** Make a phase depend on another, then run `mimir get` on an unfinished task in the prerequisite phase and check that its `blocking` line names the dependent phase with `via`.

- Add `--on you|others` to delivery blocks. A delivery waiting on others stays stopped and leaves Needs you. Delivery details and history show who can clear the obstacle (MMR-1083).

### Migration

**Affected surface.** CLI and MCP `block`, Engine `deliveryBlock`, delivery records and history, Needs you, both stores and transfer documents.

**Why.** A delivery waiting on an external service used to ask the operator for action.

**Before and after.**

```sh
mimir block AUR-d1 "CI outage"              # waits on you
mimir block AUR-d1 "CI outage" --on others  # waits on the service
```

**Steps.**

1. Upgrade the host before paired clients. Migration 0031 assigns existing stops to `you`.
2. Accept the nullable `block_owner` field on deliveries and history entries. Omit `--on` to keep the default of `you`. To change an existing stop, unblock it and block again.
3. Upgrade the destination before importing a version 19 export. Older exports still import.

**Validation.** Run `mimir get AUR-d1` on a delivery stopped on others. Check that its `block_owner` is `others` and that `mimir inbox` lists no `delivery_stopped` entry for it.

- Add the Engine method `inbox`, `mimir inbox`, and the MCP tool `inbox`. They list one project's inbox in kind order, or every active project's through the Engine. The read first checks the board and writes inbox entries, never a record (MMR-1087).

### Migration

**Affected surface.** Engine clients, the paired `/trpc` surface, and agents that list MCP tools: the Engine gains the mutation `inbox`, so a client that mirrors the method table must know it, and an MCP client sees a new write tool.

**Why.** The inbox of entries had no read. A mutation reports the board's inbox as it stands after the check that keeps the entries current.

**Before and after.**

```sh
mimir overview -s AUR   # no inbox read
mimir inbox -s AUR      # entries in kind order
```

**Steps.**

1. Upgrade the host before paired clients. The change is additive, so the minimum client version stays.
2. Treat `inbox` as a write wherever your client separates reads from writes: it opens and ends entries.
3. Read `entries[].id` for the entry id, `subject` for the record to pass to `get` (a decisions bundle's is its delivery, or its project when the decisions have none), and `decisions` for a bundle's decision ids, each of which `get` also reads.

**Validation.** Run `mimir inbox -s AUR -f json` against a board with a task blocked on you. Check that the task appears as a `blocked` or `blocked_holding` row.

- Add the Engine methods `inboxRead` and `inboxDismiss`, `mimir read` and `mimir dismiss`, and the MCP tools `read` and `dismiss`. They mark the inbox entry a task, delivery, decision, or brief id names, and never change work state: the one record write is a brief's own read mark. `mimir inbox` leads each row with the id these verbs take, and `-f ids` prints only those ids (MMR-1088).
- Change the brief read, `markBriefRead`, to mark the brief's open inbox entry read in the same transaction.

### Migration

**Affected surface.** Engine clients that mirror the method table, and agents that list MCP tools: the Engine gains the mutations `inboxRead` and `inboxDismiss`, and an MCP client sees two new write tools.

**Why.** An inbox entry had no way to be marked.

**Before and after.**

```sh
mimir inbox             # lists entries; nothing marks one
mimir inbox -f ids      # MMR-7, MMR-q3: the ids that read and dismiss take
mimir read MMR-7
mimir dismiss MMR-q3
```

**Steps.**

1. Upgrade the host before paired clients. The change is additive, so the minimum client version stays.
2. Treat `inboxRead` and `inboxDismiss` as writes wherever your client separates reads from writes.

**Validation.** Block a task on you that has no priority and holds up no other work, run `mimir inbox -f ids`, then `mimir read` on the task's id and `mimir inbox` again. Check that the entry has left the list. An entry of a kind that does not clear on read, such as `delivery_stopped`, stays and shows as read.

- Send notifications for new inbox entries, not for records that enter the needs-you set. A record that moves to a heavier kind, such as a blocked task that comes to hold up other work, notifies again and replaces its earlier notification on the device. A decisions bundle is one notification however many decisions it holds, one that reaches its delivery's milestone is a new entry, and each push for an inbox entry carries the app badge count (MMR-1119).
- Add `replaced_kind` to the rows of `inbox`, `inboxRead`, and `inboxDismiss`: `blocked` on a `blocked_holding` row, or `decisions` on a `decisions_milestone` row, whose entry took over from that lighter one (MMR-1119).

### Migration

**Affected surface.** Engine and MCP readers of inbox rows, `mimir inbox -f json` and `-f jsonl`, and the `-f json` output of `read` and `dismiss`.

**Why.** A read or dismissed entry leaves the inbox, so a reader could not tell a record that had grown more urgent from one that began that way.

**Before and after.**

```sh
# Task AUR-5 was blocked on you, then became priority p0.
mimir inbox -s AUR -f json    # before: { "kind": "blocked_holding", "subject": "AUR-5", … }
mimir inbox -s AUR -f json    # after:  { "kind": "blocked_holding", "replaced_kind": "blocked", "subject": "AUR-5", … }
```

**Steps.**

1. Update the host before its paired clients. The field is additive, so the minimum client version stays.
2. Accept an optional `replaced_kind` string on each inbox row. An older client accepts the key, and its `mimir inbox -f json` prints it.

**Validation.** Block a task on you that has no priority and holds up no other work, run `mimir inbox`, set its priority to `p0`, then run `mimir inbox -f json` and check that its row carries `replaced_kind`.

- Make the CLI and its stdio MCP server clients of a host. They no longer open or create a local SQLite store. An install that is not paired refuses every board command with the way to pair, and names any `store.sqlite` or `[store]` section an earlier version left without changing it.
- Remove `mimir pair --leave-local-board`. `mimir pair` no longer opens an old `store.sqlite`; it names the file, leaves it as it is, and pairs.
- Remove `mimir doctor --scope`, which narrowed only local store checks. `mimir doctor` checks this install and its host.
- Refuse `mimir store export` and `mimir store import` on every install. Use `mimir-host store` on the host.

### Migration

**Affected surface.** CLI and MCP installs with no `[host]` in `config.toml`, scripts that pass `--leave-local-board` or `doctor --scope`, and backups that run `mimir store export`.

**Why.** Each store has one owner. A CLI that fell back to its own store could read or write a different board from the one the console and other clients use.

**Before and after.**

```sh
mimir projects    # before: an unpaired install opens or creates store.sqlite
mimir projects    # after:  refuses until the install is paired with a host
```

**Steps.** A paired install needs none. For an install that keeps its own board:

1. Export the board before updating: `mimir store export board.json`. If you already updated, run `mimir self-update 0.34.0-next.32` first, the last version that can export it.
2. Start a host and import the document with `mimir-host store import`, as `docs/guides/move-to-a-host.md` describes. Without `--apply` the import only previews what it would create, so run it again with `--apply` before you pair. The host can run on the same machine.
3. Update the CLI, remove any `[store]` section from `config.toml`, and run `mimir pair <url>`.
4. Drop `--leave-local-board` and `doctor --scope` from scripts, and run backups on the host with `mimir-host store export`.

**Validation.** Run `mimir doctor -f records` and check that every client check passes, then read a known task with `mimir get`.

- Add an optional `decisions` list to the Engine's `inboxRead` and `inboxDismiss`: the ids of the decisions the caller showed. A decisions bundle that holds a provisional decision outside the list takes no mark and stays in the inbox. Without the list, a mark covers the bundle as it stands (MMR-1121).
- Add the Engine's `console.inbox`, which lists every project's inbox rows with the facts the console shows for each. It runs the inbox check, so it is a mutation (MMR-1122).
- Remove the Engine's `console.briefInbox`. `console.inbox` lists each unread brief as a row of kind `brief` (MMR-1125).
- Add the bundle's decision ids, on a second line, to the readable output of `read` and `dismiss` (MMR-1121).
- Fix `read` and `dismiss` on a decision that moves to another delivery as the call starts, which marked the bundle the decision had left (MMR-1121).
- Fix a decision that never reached the inbox when it was recorded on a PostgreSQL host at the moment its bundle was marked (MMR-1121).
- Fix a `markBriefRead` call counting as a cause of change, which could push the operator about their own work (MMR-1121).

### Migration

**Affected surface.** Engine implementations, which gain `console.inbox` and lose `console.briefInbox`, callers of `console.briefInbox`, Engine callers of `inboxRead` and `inboxDismiss`, and scripts that read the whole of the readable output of `read` or `dismiss` for a decision.

**Why.** A mark covered every decision in the bundle, including one recorded after the caller listed the inbox, which then never appeared there. The console's inbox page now lists every kind, so nothing reads a list of briefs alone.

**Before and after.**

```sh
mimir read AUR-q1    # before: Marked read: decisions  AUR-q1  Ship it
mimir read AUR-q1    # after:  Marked read: decisions  AUR-q1  Ship it
                     #           decisions: AUR-q1, AUR-q2
```

**Steps.**

1. Update the host before its clients: an older host refuses the `decisions` input. No CLI or MCP command reads `console.briefInbox`, so older clients keep working and the minimum client version stays. After the host update, select **Refresh now** on the update notice in every open console. Reloading the page keeps the earlier version, whose Inbox page reads the removed method and says the host is unreachable.
2. Where a script reads the reply of `read` or `dismiss`, use `-f json` or take its first line.
3. An implementation of the Engine interface adds `console.inbox` and drops `console.briefInbox`. A caller of `console.briefInbox` reads the rows of `console.inbox` whose `kind` is `brief`, each with the brief's id as `subject`, and gets the brief's pieces from `getBrief`.
4. An Engine caller that shows decisions passes their ids as `decisions`. A bundle that was not marked comes back as it stood, so check the mark the call asked for: `read_at` after `inboxRead`, `dismissed_at` after `inboxDismiss`. It is `null` when the call set none and no earlier call had.

**Validation.** Record a decision, run `mimir inbox`, record a second one on the same delivery (or leave both with no delivery), then run `mimir read` on the first and check that the reply lists both.

- Store which client made each change, and add `caller` to every history entry of tasks, seeds, deliveries, and decisions. It is `device:<name>` for a paired device, `grant:<name>` for an access grant, `console`, `agent-run`, or null when none was recorded; `records` output prints it as `by <caller>` on task, delivery, and decision history (MMR-1130).
- Change the transfer document to version 19, which carries `caller` on each history row. Versions 1 through 18 import with null (MMR-1130).

### Migration

**Affected surface.** Engine, CLI, and MCP readers of history entries, both stores, and transfer documents.

**Why.** A reader could not tell which client changed a record.

**Before and after.**

```sh
mimir get AUR-8 --col history -f records
# before: … lifecycle todo -> in_progress
# after:  … lifecycle todo -> in_progress by device:laptop
```

**Steps.**

1. Update the host before its paired clients. Migration 0035 adds the column, and earlier rows keep null. The field is additive, so the minimum client version stays.
2. Upgrade the destination before importing a version 19 export.

**Validation.** Start a task from a paired CLI and run `mimir get <id> --col history -f records`. Check that the line names your device.

### Features

- Add a wake on confirm: confirming a decision in the console on a stopped delivery now wakes the delivery's T3 thread, so the agent may clear a cap stop once confirms bring its provisional decisions under the cap. A confirm on a running or paused delivery sends nothing.

- Add a `mimir-host doctor` check, `rank-mismatch` (MMR-688), that reports a rank on a task outside the rankable set as an error, and a rankable task with no rank as a warning, with the commands that give it one.

- Add the `inbox_entry` table (migration 0032) on SQLite and PostgreSQL, which records when each record enters an inbox kind and when it is read, dismissed, or leaves. Exports and imports leave it out.

- Add `mimir-host kinds` to list, set, and reset the badge and push setting of each inbox kind. The host keeps the settings for the whole installation, outside the board export.

- Send Web Push notifications by inbox kind: a kind with push off sends none, and `mimir-host kinds set` changes that without a restart. Four kinds have push off by default: `blocked`, `decisions`, `needs_answers`, and `brief`. Each covers a push that was sent before, so if you rely on one, turn it on with `mimir-host kinds set <kind> push on`, for example `mimir-host kinds set blocked push on`.

- Change the console's top-bar alert and app icon badge to count the inbox entries you have not cleared, of kinds whose badge is on. The number can be lower than the Needs you list, which is unchanged.

- Show a delivery stopped on others as _Waiting on others_, with amber bars, on its page, in its Journal, and on its phase's Deliveries tab. A delivery stopped on you keeps _Stopped_ with violet bars, and _Clear stop_ stays the main action for both. The Deliveries tab's cards now lead with that state's mark and word, in place of the lifecycle and hold chips (MMR-1129).

- Turn any of the seven inbox kinds off for one device: the Notifications page has one switch for each kind that notifies, in place of five fixed ones. A device's earlier choices carry over, and a switch that covered two kinds turns both off. After you update the host, a console can keep running the earlier version, with its five switches, even after a reload: select _Refresh now_ on its update notice to get the new page.

- Set each inbox kind's badge and push for every device in the console, under Settings › Notifications. They are the settings `mimir-host kinds` changes, and they save whether or not Web Push is set up on the host (MMR-1128).
- Change a device's own list on that page to hold only the kinds with Notify on. A kind you turn off for every device leaves the list, and the device's choice is kept for when it returns. Turn off forgets all of that device's choices (MMR-1128).
- Rename the "This device" group in Settings to "Preferences" (MMR-1128).

- Mark a record's inbox entry read when you open the record in the console: in its preview, in the Tasks inspector, on its page, in the focus queue, or in a question or decisions walkthrough. An entry that clears on read then leaves the inbox and the badge, and its record stays on Needs you. Seeing a record in a list marks nothing, and nothing is sent while you are offline (MMR-1126).
- Show the question a task waits on at the top of its page's Work tab, where a block already shows its reason, with **Answer…** under it (MMR-1126).

- List every kind of inbox entry on the console's Inbox page, not unread briefs alone: blocked tasks, stopped deliveries, decisions, questions, and briefs, with those that count toward your badge first. Select an entry to preview its record and act on it, or dismiss it from the list (MMR-1125).

- Open the console's Home with the inbox entries that count toward your badge, each with Dismiss, in place of everything that needs you. That list is one step away, under **Needs you** in the sidebar and **Everything that needs you** on Home (MMR-1127).
- Open the inbox, not the Needs you page, from the console's top-bar alert, which now reads "Inbox" and its number. An unread brief counted there no longer opens an empty page (MMR-1127).
- Show one badge number on the alert, the app icon, Home, and the sidebar's Inbox row, which change together when you read or dismiss an entry. The sidebar lists Needs you under Inbox on every page outside Settings (MMR-1127).
- Count cards wherever the sidebar, the project switcher, and the Projects page say how much needs you, so a bundle of decisions counts once. Some of them counted each decision (MMR-1127).

- Add access grants for remote agents: `mimir-host grant <name> --project KEY --access read|write` creates a token for the projects you name, `mimir-host grants` lists the grants, and `mimir-host revoke <name>` stops one at its next call. A read grant cannot change anything, a record outside the grant reads as one that does not exist, and the history rows a grant's writes add name it as `grant:<name>`. A fresh `mimir-host store import` is refused when the board's history names a grant the host already holds. A client uses the token at the host's `/mcp` endpoint; `/trpc` refuses it. Migration 0036 adds the table (MMR-1097).

- Add a preview MCP endpoint for remote agents: the host serves Streamable HTTP at `/mcp`, so an agent with a URL and an access grant's token can list its projects, read a project's overview, its ready tasks, and any task, start a task, and add a note, with no checkout and no CLI. A read grant gets the four reads, and a revoked or expired grant is refused at its next request. [Connect a remote agent over MCP](../../docs/guides/remote-mcp.md) has the setup for Claude Code, Codex, and other clients, and the proxy that keeps the console private (MMR-55).

### Fixes

- Fix the delivery Journal and its counts on an imported board: a transition time with an offset past 14:00, such as `+14:01` or `-14:59`, is no longer read as an instant, so it stays out as other malformed times do.

- Fix a delivery's member history imported out of order dropping a member's abandon, with its reason, from the delivery's status changes.

- Fix the delivery since feed on an imported board: a member transition time spelled with an offset, such as `-05:00`, is now read as its instant, so it is no longer dropped from `get KEY-dN --since`. A time that is no instant stays out, as in the Journal.

- Fix the Now rows on the delivery, Work, and review pages when a task's start or submit time was imported in a non-canonical form: those times are read as instants, so an offset-spelled time shows as the instant it names. A submit time that is no instant shows no submit time, and a start time that is no instant shows the task's last-updated time, instead of failing the whole page.

- Fix the delivery page loading slowly on a delivery with many membership windows: its Journal and Journal count now read in seconds.

- Fix the delivery page showing a member that has already left beside a history that records the leave: the delivery's members, its history, and the Journal's size are read in one snapshot, so the page never lists a member beside a history that records its leave.

- Fix the Markdown budget check so that text nested past the limit can no longer hide behind a code fence the Markdown parser never opens (MMR-1029, MMR-1034). The check now reads paragraphs, lazy continuation lines, GFM tables, indented code, HTML blocks, and footnote definitions as the console's parser does. A numbered line after a paragraph, or a fence marker inside an HTML comment or block, no longer hides the lines after it, and descriptions that nest them too deeply are refused on the line the parser reads.
- Change seed ledes and search text to read descriptions as GFM, the dialect the console renders and the budget checks (MMR-1029). Table cells read as words, strikethrough drops its tildes, and a task item's checkbox and footnote definitions no longer appear in the text.

- Fix `mimir skills install` writing the repository-only `ui-sdk` skill into each agent's global skills directory. The next install removes a copy an earlier version wrote (MMR-1068).

- Fix a leftover rank on a finished, held, under-review, or staged task (MMR-750): opening the store now clears it, so `reorder` no longer moves such a task and a resumed import over an older partial import completes. The host migrates before its paired CLIs update.

- Fix the Markdown budget check so that a list item inside a quote no longer ends at a line holding only `>` (MMR-1065). The console's parser keeps the item open across such a line, so text nested past the limit after it, or inside a code fence the item holds, is now refused on the line the parser reads. A list item that starts empty now closes at its first line of content after a blank line, as the parser reads it, so a fence indented past it can no longer hide text nested too deeply, and text the parser nests within the limit after such an item is no longer refused.

- Fix `mimir-host store import` leaving a ready task without a rank when the document gives it none (MMR-837). The import now places each such task at the bottom of its project's order, as creating it would, so `next`, Home's Ready to start count and Up next list it alongside the Tasks list. A resume of the same document places it the same way.

- Fix the Markdown budget check so that text nested past the limit can no longer slip through after a lone HTML tag on a lazy continuation line, or after a link definition the console's parser reads as a GFM table (MMR-1069). Such descriptions are now refused on the line the parser nests too deeply, and text after a lone tag that the parser holds in an HTML block is no longer refused.

- Fix the Markdown budget check so that text nested past the limit can no longer slip through after a lone HTML tag followed by a table delimiter row, or after a link definition whose destination or title sits on a lazy continuation line (MMR-1073). Such descriptions are now refused on the line the console's parser nests too deeply, and text that the parser holds in the HTML block a lone tag starts there is no longer refused.

- Fix a create past the last int32 node, artifact, or seed id so a project whose counter stands at 2147483647 refuses it as a `validation` error ("project KEY has used every node id it can hold") on both backends, instead of storing an id the transfer schema refuses (SQLite) or failing with a raw `integer out of range` driver error (Postgres) (MMR-686).

- Fix the Engine so a seed verb, `promote --parent`, `depend`/`undepend --on`, and every task or container verb refuse an id of the wrong kind as `validation`, naming what the id is with a hint at what to do instead, rather than `not_found` (or, for `undepend --on` called on the Engine directly, a silent no-op). On the CLI and MCP, whose own checks already refused these ids, only `promote --parent` changes (MMR-687).

- Fix a NUL character (U+0000) in stored text: every write that holds one, and an import of a document that holds one, is now refused with a validation error that names the field, the same on SQLite and Postgres, instead of failing with a raw database error on a Postgres host or storing text a Postgres host cannot import (MMR-831).

- Fix where keyboard focus goes when the console control holding it leaves the page (MMR-788). In Settings › Notifications, removing another browser now moves focus to the next browser's row, or to the list's heading when none follows, instead of the page. In the navigation drawer's Needs you slot, a row or See all that a refresh removes hands focus to the next row or the slot's heading, instead of dropping it to the page body.

- Keep keyboard focus on a walkthrough's Back or main button when the reply bar changes its layout (MMR-784). Resizing the window, or rotating a tablet, across 768px, or narrowing it until the note moves above the buttons, used to move focus to the screen's heading while Back or the button at the foot of a decisions or questions walkthrough had focus. Focus now stays on that button, as it already did in the note.

- Fix keyboard focus dropping to the page when a row in a record's More sheet becomes unavailable on a phone, such as Edit when the browser goes offline (MMR-853). The row now keeps focus, is announced as unavailable, and does nothing when pressed, as the desktop menu's rows do. A row that is unavailable when the sheet opens is now reachable with Tab.

- Explain [Mimir’s six principles](../../docs/principles.md) and show [how agents share a correction across sessions](../../README.md#why-agents-love-using-mimir) (MMR-1076).

- Fix `--is blocking` and the `blocking` verdict so finished prerequisites and dependents in archived projects no longer count. Direct links remain visible after completion in `deps.blocking` (MMR-1084).

## v0.33.0 - 2026-12-16

### Breaking Changes

- **Guard a seed edit against a change made elsewhere (MMR-990).** The Engine's `seedUpdate` takes an optional `expected`: what each saved field (`title`, `kind`, `description`) held when the edit began. When a guarded field has changed since, the update is refused as a `conflict` that names the changed fields, and nothing is saved. The check runs inside the write on SQLite and Postgres. A guard on a field the update does not save is refused as a validation error.
- **Keep a newer seed description when a console edit started from older text.** Edit on a seed's page and in the desktop Seeds inspector sends the guard, so a save made over a cached or since-replaced value is refused rather than overwriting the newer text. The sheet stays open on the draft and says which fields changed. If another session settles the seed, an open draft stays available to copy. A change to a field the edit leaves alone still lets the save through.

### Migration

**Affected surface.** Engine clients that call `seedUpdate`, locally or over the remote wire. The CLI's `update KEY-sN` and the MCP seed update send no guard and behave as before.

**Why.** An edit that began from cached or older text could silently overwrite a description another session had just saved.

**Before and after.** Before, `seedUpdate({ id, description })` always replaced the stored text. After, `seedUpdate({ id, description, expected: { description: 'Text the edit began from.' } })` replaces it only while the stored text is still that, and otherwise refuses with a `conflict`. A call without `expected` is unchanged.

**Steps.**

1. Update the host before a paired client that sends `expected`: an older host refuses the unknown input.
2. To guard an edit, pass in `expected` the value each saved field held when the edit began, and only for fields the update saves.
3. On a `conflict`, read the seed again and make the edit over its current values.

**Validation.** Call `seedUpdate` with `expected.description` set to text other than the stored description, and check that it fails with a `conflict` and the stored description is unchanged. Call it again with the stored text as `expected.description`, and check that it saves.

- Reject descriptions with more than 32 nested levels of quotes, lists or footnotes, or more than 1,000 link and footnote definitions (MMR-993). The console keeps a refused draft open for correction and displays existing descriptions beyond the limits as plain text.

### Migration

**Affected surface.** Creating or changing a project, initiative, phase, task or seed description through the CLI, MCP, console or Engine. Promoting a seed into a new task checks the description that task will receive.

**Why.** Deeply nested blocks and large sets of definitions could freeze the console when opening a record.

**Before and after.** Previously, these descriptions could be saved. The write now reports the line or count that exceeds the limit and leaves the record unchanged. Ordinary long descriptions have no new length limit. Existing boards and backup imports retain their text.

**Steps.** Flatten deeply nested blocks or reduce the number of definitions before retrying. If a seed already exceeds the limits, supply a shorter description when promoting it.

**Validation.** Retry the write and open the saved record. Check that its description renders and contains the revised text.

- Change every write that sets tags to trim each tag and refuse a tag that is empty or only whitespace (MMR-995). This covers `create`, `tag`, `attach`, `promote`, and `scratch freeze`, and the same calls over MCP and the Engine. A tag keeps its inner spaces, and two spellings that trim to the same tag are stored as one tag. A trimmed tag is now found by both `--eq tag:<tag>` and `--in tag:<tag>`.
- Change transfer import, preview included, to trim tags and store spellings on one record that trim to the same tag as one tag. Import refuses a document that holds an empty or whitespace-only tag, names the record, and writes nothing.

### Migration

**Affected surface.** Scripts, agents, and integrations that write a tag with leading or trailing whitespace, or an empty tag, such as `mimir tag MMR-1 ' a '`, `mimir tag MMR-1 ''`, or an MCP agent that splits `a, b` into `a` and ` b`. Transfer documents that hold such tags. Existing boards keep their stored tags unchanged.

**Why.** The `in` filter trims each value and drops empty values. It silently missed records with padded or empty tags.

**Before and after.** Before, `mimir tag MMR-1 ' a '` stored ` a `, which `mimir list --in 'tag:a'` did not find, and `mimir tag MMR-1 ''` stored an empty tag. After, the first command stores `a`, which `--in 'tag:a'` finds, and the second fails with `a tag can't be empty or only whitespace`. A transfer document with a tag ` a ` imports it as `a`. A document with an empty tag is refused and names the record that holds it.

**Steps.**

1. Update the host first, then the paired CLIs. The host enforces the rule for every client.
2. Remove empty tags from scripts and agent prompts. Use the stored spelling for `untag` and `--eq`. For example, after tagging a task with ` a `, pass `a` to remove or find the new tag.
3. To find a padded tag that an earlier release stored, use `--eq` with its exact spelling, such as `mimir list -s MMR --eq 'tag: a '`. To replace it, run `mimir tag <id> a`, then `mimir untag <id> ' a '`. `untag` matches the exact spelling.
4. To import a transfer document that holds an empty or whitespace-only tag, remove that tag from the document's `tags` list or from the artifact's `tags` array, then import it again. A `resume` that finishes an import an earlier release started refuses a record that holds a padded tag, because the earlier release stored the padded spelling and the import now compares the trimmed one. Finish a partial import before upgrading, or import the original document into a clean target. Editing tags on the partial target can also change timestamps and leave the conflict unresolved.

**Validation.** Run `mimir tag <id> ' a '` and check that `mimir get <id> --col tags` shows `a` and `mimir list -s <KEY> --in tag:a` lists the record. Run `mimir tag <id> ' '` and check that it fails with `a tag can't be empty or only whitespace`.

- Change every MCP tool to answer text, with no `structuredContent` on success: the record's fields for one record or a write's echo, and a table for most lists. `list`, `next`, `overview`, `triage`, and `status` answer their `records` view, so every column `col` offers arrives (MMR-1026). A failed call still carries `structuredContent.failure`. Coding agents read the text in place of one compact JSON line with every null field.

### Migration

**Affected surface.** An MCP client program that reads a successful tool call's `structuredContent`. Coding agents that read tool results need no change.

**Why.** Claude Code shows the model a result's `structuredContent` in place of its text, so every Mimir tool result reached agents as raw JSON.

**Before and after.**

```sh
# Before: the get tool answered structuredContent {"id":"MMR-3","type":"task",…}
# After: the get tool answers the records text; a program takes JSON from the CLI
mimir get MMR-3 -f json
```

**Steps.**

1. Find each program that calls a Mimir MCP tool and reads `structuredContent` from a successful result.
2. Move that read to the CLI with `-f json` or `-f jsonl`, which keep the versioned machine contract.

**Validation.** Run the program against the new release and check that it reads its values from the CLI's JSON.

- Fix the `--format` help of `overview`, `triage`, `doctor`, `store export`, and `store import`, which named one default although each prints records on a terminal and JSON in a pipe. It now reads `records on a terminal and json otherwise` (MMR-826).
- Change a piped run of those commands, and of `mimir-host`'s `doctor`, `brief run`, `approve`, `deny`, `unpair`, `pending`, `tokens`, `store export`, and `store import`, that fails without `-f` to write its sentence and hints to stderr, as a terminal run does, in place of the JSON error envelope. `-f json` and `-f jsonl` still write the envelope (MMR-826).

### Migration

**Affected surface.** A script that pipes `overview`, `triage`, `doctor`, `store export`, or `store import`, or one of `mimir-host`'s `doctor`, `brief run`, `approve`, `deny`, `unpair`, `pending`, `tokens`, `store export`, and `store import`, without `-f` and parses the JSON error envelope on stderr when the command fails. The exit code is unchanged.

**Why.** Loom 0.21 picks the piped view natively, and a failure keeps the form of the command's terminal default.

**Before and after.**

```sh
mimir overview >out.json 2>err.json          # before: a failure wrote {"error":{…}} to err.json
mimir overview -f json >out.json 2>err.json  # after: pass -f json to keep the envelope
```

**Steps.**

1. Find each script that pipes one of these commands and reads stderr as JSON.
2. Add `-f json` or `-f jsonl` to its command line.

**Validation.** Run the script against a failing call, such as `mimir overview -s NOPE -f json`, and check that stderr holds the envelope.

### Features

- Keep project navigation visible on desktop while you open records. Use the sidebar to switch views or expand an initiative and open a phase. The project’s status and description are on Details.

- Scan desktop tasks in a table with aligned ID, Task, Parent, Status and Updated columns. Search and filter the list from a compact toolbar. Phones keep the card list.

- Inspect tasks beside the console's desktop Tasks table without leaving the list. Select a row to read the task in a side panel, and select another row to switch. Escape, Close or the toolbar's inspector button put the panel away and keep your place, selection, filters and sort. The table is now one list in status order, and the toolbar adds a Sort menu. Phones keep the preview sheet.

- Open tasks deliberately from the console's desktop Tasks table, and come back to the same place. The arrow keys move the selection and update an open inspector. Double-click a row or press Enter to open the full task, or Ctrl- or Cmd-click to open it in a new tab. Back restores the filters, scroll, selection and inspector as you left them. Moving the selection adds nothing to your browser history. Phones keep the preview sheet.

- Review tasks directly in the desktop Tasks inspector or on the full task page. Stage accepts work on its branch, Mark done requests completion, and Send back… returns the task to work with an optional reason. The inspector keeps these actions below the task. New task becomes an outline while the inspector offers Stage, Start, or Unblock. Both views disable transitions for the same task while a transition from either view is pending. Phones keep Approve and Send back…, with Stage in More.

- Work through a filtered desktop Tasks list from the inspector without losing your place. When Stage, Mark done, Send back… or another transition from the inspector takes the task out of the list, the inspector moves to the task that followed it, or the one above when it was last, and closes when none is left. A task that stays keeps its selection, and a failed or cancelled write moves nothing. Focus moves to the next task's row only when it would otherwise be lost, so a repeated key press writes nothing to the next task.

- Show each task once on the console's desktop Work tab. When an agent grooms a task that is waiting for your answer, the task's Needs you card shows the run's progress and its Stop button beside Answer…, and Now no longer repeats it. After you answer, the running task returns to Now, and Up next shows only tasks that no section above already shows. While Up next shows a card, its count and See all still cover every task that can start, and the Tasks list still lists every task. Until the Needs you section loads, or if it fails to load, each task stays in its usual section. Phones and narrower windows are unchanged.

- Triage seeds beside the list on the console's desktop Seeds tab. In a window 1024 pixels or wider, seeds show as a table with their ID, title, kind, lane, what came of them and when they were filed. Press a seed to read it in a panel beside the list, then promote, reject, park, unpark or resolve it there without leaving the list. When a seed leaves the list, the next one is selected. Enter or a double-click opens the seed's page, and Back returns you to the same place. File a seed is now the Seeds page's main button, and New task moves into its More menu. Narrower windows and phones are unchanged.

- Browse a project's artifacts across the whole desktop window. From 1024 pixels wide, the Artifacts list uses the page's full width, with the search, Filter and a link's tag or date chips on one row. Each row shows the artifact's kind, its tags when the window is wide enough, and the records it is attached to with their titles: two, then "and N more", or all three when there are three. New task is an outline button there. Opening an artifact shows one reading page with no tabs: the text is set in larger reading type no wider than 600 pixels, and a margin beside it holds Attached to, with four records before "N more records", and the artifact's details. Download .md is a button beside More. A wide table or a long code line scrolls inside the text column. Back returns you to the same filtered list. Phones and narrower windows are unchanged.

- Read a task or a seed on the desktop console with its details beside it. From 1024 pixels wide, a task's or seed's page has no Details tab: what it held sits in a margin beside the text on every tab. A task's margin groups its status facts, its record (parent, dates) and its run (harness, worker, branch, then Open in T3), and a seed's holds its kind, who asked, and when it was filed and updated. The breadcrumb trail above a task, seed or artifact goes, since the sidebar already names the project and marks the container, and the summary stops at the reading column. The review banner no longer repeats the summary, and the Agent at work banner leaves the run's details and Open in T3 to the margin. On Work, Home and Needs you, a card behaves like a row in the Tasks table: a click on the card or its ID shows the preview, and a double-click or Enter opens the full record. Phones and narrower windows are unchanged.

- Recognize Mimir by the eye above an open book in the console header, browser tabs, notifications, and installed app.

- Give the console warm paper and deep indigo themes, teal links and a larger Home target with the Mimir wordmark.

- **Show that a pinned header has rows above it in the dark theme (MMR-938).** Once you scroll the console's preview panel, the desktop inspector, a form sheet, a walkthrough, or the project switcher's list, the line under the fixed header turns brighter beside its shadow, as the footer's line does when more follows below. In the switcher the line appears 8 pixels below the search box only while the list is scrolled. Nothing changes until you scroll.

- **Draw every state the console shows as one family of marks (MMR-940).** A task's status, a seed's lane, a delivery's lifecycle and hold, a decision's or a question's outcome, and the error, warning, and success signals now lead with a 10-pixel mark whose shape says where the state stands and whose colour says what it means. A ring is not started, a ring with a centre is lined up, a half is moving, a solid circle has arrived, two bars are held, a dash is dropped, and a diamond is trouble. Six colours carry one meaning each: grey set aside, blue work ahead, amber being done, green accepted, red wrong, and violet waiting on you. The marks read apart in greyscale and under colour blindness, and every mark keeps at least 3:1 contrast in both themes. A seed to triage no longer borrows the link teal, a delivery's member bar draws each task's shape as a pattern, Doctor and record health findings lead with a red outline diamond instead of amber, decision and question outcome words draw in plain ink beside their marks, and the Needs answers chip takes no mark and stays ink.

- **Name the project a Home spare-minute row opens (MMR-941).** On Home's When you have a minute, a row that opens one project's list now shows that project's key before its name, as Shipped by project does. A row that counts work across several projects leaves the key space empty, so every name starts on the same edge, and when no row opens a single project the rows show no key space at all. A project's own Work tab is unchanged, since the page already names the project.

- **Title a project's decisions card by what it holds (MMR-942).** The Needs you card for a project's provisional decisions without a delivery now reads "2 open decisions" ("1 open decision") in place of "Mimir decisions without a delivery", which the sidebar cut to "Decisions  Mimir decisions with…". Its detail leads with the missing delivery: "No delivery yet. Across 2 tasks.", or "No delivery yet. No tasks linked." when the decisions link no task that is not abandoned. Home, the Needs you page, the Work tab, and the sidebar's Needs you list show the new title; the Review button and the preview keep their words.

- **Keep a description's headings quieter than the preview's title (MMR-943).** In the preview panel and the desktop Tasks and Seeds inspectors, a description's headings, at every level, now read at the size and color of the text they head, in semibold with space above, and everything after the first paragraph is body text. Task and seed pages keep their larger heading sizes.

- **Sort the Tasks list in queue order (MMR-944).** Sort gains Up next, ahead of Recent, Priority, and Oldest: tasks in the order Up next shows them, then the tasks that hold no place in the queue, newest activity first. Ready to start now opens on Up next, so Up next's See all and Home's Ready to start keep the order you just saw; every other view still opens on Recent. A link can still ask for either, such as `?show=ready&sort=recent` or `?sort=next`. On a phone all four sorts show whole at 320 pixels wide, and on desktop the Sort menu opens with the current sort highlighted.

- Add `--col artifacts` to `get`'s records, which lists each linked artifact as `KEY-aN · title` in place of a count, so a reader can open each one with `get KEY-aN --col content` (MMR-1027).
- Add each event's id to the records of a since read, `get KEY-dN --since <instant>`, at the end of its line in brackets, so a heartbeat reading records can drop the settle window's repeats (MMR-1027).

### Fixes

- Use the full workspace for desktop Tasks while keeping task descriptions at a comfortable reading width.

- Create a task in the phase or initiative you are viewing. When the console's Tasks list is narrowed to one, such as through a phase's See all, New task suggests it as the parent, and you can still choose another. An unnarrowed list keeps its usual default.

- Fix the console's grooming and stale chips, which read in lowercase and drew Stale's mark as an empty box on many systems. They now read Not groomed, Needs answers, Groomed and Stale, with a drawn check on Groomed and a drawn clock on Stale.

- Fix the console's drawers, dialogs and menus casting a heavy grey shadow in both themes. In light they take the console's own softer shadows, in dark they cast none, and a floating menu keeps a visible edge so it still stands clear of the card under it.

- **Updated dependencies to their current patch and minor releases** (MMR-987). The CLI, MCP server, and host move to tRPC 11.36.15. The console builds on Vite 8.4.3, and its tests run on Playwright 1.66.0 and jsdom 31.3. oxlint stays on 1.97, the version vite-plus 1.10 runs. UI SDK, the Claude Agent SDK, and nitro move in their own updates.

- Update the host to the current Nitro release candidate, 3.0.261211-rc (MMR-963). A request for a missing `/assets` chunk still answers 404, without the console's HTML fallback or an immutable cache header.

- Update the host's Claude Agent SDK to 0.3.346 (MMR-962). Agent runs, such as Groom with agent and the daily brief, now start Claude Code 2.1.346 instead of 2.1.318, and the host image installs that release's executable for amd64 and arm64.

- Update the console to UI SDK 0.1.0-beta.25 (MMR-961). The console's dialogs, sheets, menus, and pickers run on the newer UI SDK beta, which fixes focus, Back gesture, and drawer handling inside them. On a phone, a sheet opened by touch, such as New task or Edit task, now puts focus in its first field, so the keyboard comes up at once.

- Fix `mimir-host store import` on the default read-only SQLite host image. Imports could fail with `disk I/O error` when SQLite needed temporary files. The host and `mimir-host` now use `MIMIR_DATA_DIR` for these files unless you set `SQLITE_TMPDIR` (MMR-991).

- Keep a task that needs you on a Work tab while the details of Needs you load or fail to load (MMR-992). A blocked task, or one with an open question, that the Work tab knows about keeps its card in Needs you with an Open button for the task. The card shows a loading line while the details load. If they fail to load, one line above the cards says so and offers Try again for all of them. Work announces loading and failed retries to screen readers. Before, such a task could appear in no section, for example when a question was answered while the Work tab was still refreshing.

- Fix `get` and `list` tables to show requested compact columns such as dependency IDs and tags, and report a usage error pointing to `-f records` for long columns such as history or an artifact’s content (MMR-996).

- Fix `mimir scratch checkpoint <id> -` to read piped text into the journal and refuse empty input (MMR-997).

- Fix `get -f table` to name the returned project, initiative, phase, or task in the count above its row (MMR-999).

- Fix the stdin examples in `mimir annotate --help` and `mimir attach --help` so they can be run as printed (MMR-998).

- Keep compact `tree` and `overview` entries on one line and display stored directional controls and Unicode line and paragraph separators as visible escapes in styled output (MMR-1001).

- Keep keyboard focus on an agent run's Stop when the run moves back from a Needs you card to Now on a desktop Work tab (MMR-1019). When a question is answered elsewhere while the run keeps going, focus now follows that run's Stop into Now. Before, focus fell to "Nothing here needs you." or to another card. Focus anywhere else stays where it is.

- Fix the console on a phone so a link that is the whole of its paragraph, list item, or table cell, or a reason that is only a URL, is a 44 by 44 tap target, while a link inside a sentence stays inline (MMR-1007).

- Fix the console record trail on desktop, which could hide a middle step behind "…" on first load although the whole trail fit. The trail now shows every step whenever the line has room and folds a middle step only once it runs out (MMR-1010).

- Keep the desktop task inspector usable at large text sizes in a short window (MMR-1015). When the inspector's header would leave its content too little room, a bar at the top keeps the task ID, Open task and Close in view, the task's actions stay at the bottom, and the status, title and details scroll between them. When the space below the toolbar is too short, the inspector fills the visible list area instead. Opening, switching and closing the inspector no longer scroll the list. Before, Close could be clipped and the task's content was below the fold.

- Fix the console's New task and Promote seed sheets after a task saves but its dependencies don't attach: the footer names the saved task in the error ink, Depends on shows why, and Cancel reads Close. When the host's answer is lost, the sheet says the dependencies aren't confirmed instead of claiming they failed, and Retry deps adds only the ones the task is missing (MMR-1009). If the host refuses the remaining dependencies, the footer shows how many already attached.

- Fix the console's Artifacts list below 1024 pixels, where a row whose kind left no room for its linked records showed only a count such as "+2", which read as two records. The row now names as many linked IDs as fit and counts only the hidden ones, or gives the total, such as "On 5 records", when no ID fits (MMR-1011).

- Let the console's list search follow the browser's text size (MMR-1014). On Tasks, Seeds and Artifacts, the search query and its prompt now grow with a larger default font, like the Filter chip and the rest of the page, and the desktop search field still widens enough to show its whole prompt. Before, the search text stayed at 15 pixels at every text size.

- Fix the console so a task preview's leading note and its description each follow their own footnotes: a footnote reference, its back-reference, and its Footnotes label no longer reach the other text when both number from 1 (MMR-1008).

- Make the focus queue easier to scan with marked statuses, sentence-case headings and full-size action labels. Each project and container link has a separate tap target of at least 44 by 44 pixels on phones (MMR-1012).

- Keep the console's highlighted destructive menu row readable in dark (MMR-1021). In the anchored Action menu, a highlighted Abandon… or other destructive row drew its red label at 4.31:1 on a light wash; it now keeps the menu's fill at 5.0:1 and shows the highlight with a full-strength red hairline. Light is unchanged. A part's status mark on a project or initiative page also now centres on the first line of the part's name. Before, it sat 1 pixel low beside a one-line name and 2 pixels low beside a wrapped one.

- Fix question walkthrough steps so a hard-wrapped line that starts with a year, such as `2025.`, stays in its sentence, and a tab after a list marker opens a step whose continuation lines follow tab stops; as in Markdown, only a bullet or a list numbered from 1 interrupts a paragraph (MMR-1024).

- Open a task or seed on a double press anywhere on its row in the desktop Tasks and Seeds tables (MMR-1016). The first press still opens the inspector at once. When the inspector opens under the pointer, at the row's status, its age or its right edge, the second press now opens the record once instead of landing on the inspector, and it never acts on an inspector button that appeared there. Back returns to the list with the inspector closed, as before the double press. Before, a double press there only opened the inspector.

- Keep the Reason and Note labels visible while you type in console dialogs. Screen readers now announce “optional” as a separate word after the field name (MMR-1023).

- Bring four console screens in line with the design rules (MMR-1022). A task's Created, Updated and Completed dates in its Details are now set in the mono face used for timestamps. Settings titles use the page title size. The Jump palette's rows are 44 pixels tall on a phone, up from 40, and its desktop panel uses the 8-pixel dialog corner instead of 16.

- Prevent a second Start while a task is starting (MMR-1018). Starting from Up next holds the same task’s actions in the inspector and on its page. An action there also holds Start in Up next. Other tasks stay available. If the host refuses Start, you can retry. If it accepts, the task moves to In progress and leaves Up next. An offline Start sends nothing, even after you reconnect.

- Keep your place when you go Back from a finished task on desktop or from an artifact at any screen width (MMR-1017). The list restores the pages you loaded, days you opened or expanded, scroll position and focus on the row. On desktop, Tasks also restores the task you were inspecting. Switching projects or changing filters starts a fresh list.

- **Drive the board through the MCP tools whenever the mimir skill finds them listed (MMR-1025).** The skill used to prefer the tools in one paragraph while its examples, its reading steps, and a broad exception for creates that need an earlier id all led agents to the shell. It now puts the tools first: each CLI example is one tool call, Claude Code agents load the deferred `mcp__mimir__*` tools with ToolSearch, and the CLI keeps the machine-local commands and one job, filing a linked batch such as a phase with its tasks and dependencies (`skills/mimir/references/authoring.md`). The skill evaluation gains `--mcp`, which registers the sandbox binary's MCP server with Claude Code and Codex and fails a run that uses the shell where a tool covers the command ([development agents guide](../../docs/guides/development-agents.md)).

- Fix `install.sh --unmanaged --dir <directory>` replacing the binary that `install.json` records. When the directory holds the recorded installation, the installer now exits 2 before it downloads anything and leaves the binary and its record as they were (MMR-1027).

- Fix a double press on a desktop Work, Home or Needs you card whose second press landed on the preview its first press opened. When the preview opened under the pointer, the second press could press its Start, which moved the task to In progress and kept you on Work. It now opens the task's page and never acts on a preview control (MMR-1028).
- Fix the questions that Still needs answers carries forward, so a question whose lines are indented with tabs keeps its nested lists and code exactly as asked. Before, renumbering such a question could move its code out of a nested list and add spaces to each code line (MMR-1028).

## v0.32.0 - 2026-12-09

### Breaking Changes

- **Add the packed page (MMR-859).** Engine clients can read one Markdown page with the project's direction, recent work, queues, seeds, decisions, and deliveries.

### Migration

**Affected surface.** Engine clients that call `packedPage`.

**Why.** The host now serves a project's packed page through a new Engine query.

**Before and after.** No Engine query returned a packed page before. Clients can now call `packedPage` with a project key and the caller's IANA time zone, which is required: a call without one, or with an unknown zone, is refused.

**Steps.**

1. Update the host before updating its clients.
2. Call `packedPage` with the caller's time zone from clients that need the Markdown board.

**Validation.** Call `packedPage` for an active project and check that it returns Markdown, its UTF-8 byte count, and a shortening flag.

- Change the host's `runs` table so a run can have another kind and belong to no task (MMR-862). `kind` now admits `brief` beside `groom`, `task` may be null, and `project` stays required. The table requires a task only for a `groom` run, and admission refuses a `groom` run with no task and a `brief` run with one. Every existing run keeps its row, and migration `0025_brief_foundation` carries the change on SQLite and Postgres. No command or Engine method changes.

### Migration

**Affected surface.** Stores that hold the host's `runs` table, and any build older than this one that opens a store this build has migrated.

**Why.** The daily brief's run belongs to a project, not a task, so the table must admit a run with no task and a second kind.

**Before and after.** Before, `runs.task` was required and `runs.kind` allowed only `groom`. After, `runs.task` is nullable, `kind` allows `groom` and `brief`, and the table requires a task only for a `groom` run; admission refuses a `groom` run with no task and a `brief` run with one. The store's schema version is now 25.

**Steps.**

1. Update the host first. It migrates its store when it starts.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 29, the last migration in this release, and that `mimir doctor` passes.

- Add a brief switch to every project (MMR-863). A project carries `briefed`, on or off, which decides whether the host writes daily briefs for it. It is off for existing projects and for new ones. `mimir update KEY --briefed` and `--not-briefed` set it, and `--no-briefed` is a second spelling of `--not-briefed` (the MCP `update` tool takes `briefed`, and `briefed: false` turns it off), and project reads report it the way they report `pinned`. The transfer document carries it from version 16; this release's store export writes version 17 (see the brief store entry), and an import of a document older than 16 reads it as off. The host writes briefs only for a project whose switch is on (MMR-865, MMR-871), and the switch sits in the header of the project's Brief tab (MMR-868).

### Migration

**Affected surface.** The Engine's `updateProject` input and its project node view, which gain an optional `briefed` field; the `update` command's new flags; the store's `project` table; and the transfer document, now at version 16.

**Why.** The brief is written per project and only for projects that opt in, so the switch is board data that every client can read and change through the Engine.

**Before and after.** Before, a project had no brief switch. After, it has `briefed` (false until set), `mimir update KEY --briefed` and `--not-briefed` change it, and a project read reports `briefed`. Migration `0025_brief_foundation` adds the column on SQLite and Postgres, so the store's schema version stays 25. A build that reads transfer versions up to 15 refuses a version-16 document.

**Steps.**

1. Update the host first. It migrates its store when it starts and serves the new Engine field.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 29, the last migration in this release, then run `mimir update KEY --briefed` and `mimir get KEY` and confirm the project reports `briefed`; turn it off again with `--not-briefed`.

- **Add the brief store (MMR-864).** A project's daily brief now has its own record, `KEY-bN`, saved by the host's brief run. The store holds each brief's model, the page time, its pieces, and a read mark. Engine clients can call `saveBrief`, `getBrief`, `latestBrief`, and `markBriefRead`, and the console gains `console.briefInbox`. `get KEY-bN` prints one brief, and every other verb refuses a brief id. Migration `0026_brief_store` adds the `brief` table and a brief counter on each project, and the transfer document is now version 17.

### Migration

**Affected surface.** Stores that hold the Mimir schema, store export and import documents, and Engine clients.

**Why.** The daily brief's saved result needs a record of its own, with an id and a read mark, so the console can show an unread brief once.

**Before and after.** Before, no brief was stored, and the schema version was 25. After, the `brief` table exists, each project carries `last_brief_seq`, and the schema version is 26. `store export` writes transfer document version 17 with a `briefs` list and a brief counter on each project. An import of version 16 or older still works and imports no briefs. A build older than this one cannot import version 17.

**Steps.**

1. Update the host first. It migrates its store when it starts.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 29, the last migration in this release, that `mimir doctor` passes, and that a store export reports `schema_version` 17, the transfer document's version: `mimir-host store export backup.json -f json` inside the host container, or `mimir store export backup.json -f json` for a CLI with its own local store.

- **Count what changed since a brief's predecessor (MMR-867).** The console Engine read `console.briefChanges` takes a brief id and counts the tasks finished, the session summary artifacts written, and the seeds filed on its project after the previous brief's page time, through its own. It returns the matching Tasks, Artifacts, and Seeds links with those date bounds. A project's first brief has no previous brief and reads as null. The console's Tasks and Seeds lists take those date bounds from a link and show each as a removable chip, as the Artifacts list does.

### Migration

**Affected surface.** The console Engine contract.

**Why.** The brief derives the counts and links from current board records.

**Before and after.** The Engine now exposes `console.briefChanges` for the console. Existing clients continue to use their current methods.

**Steps.**

1. Update the host first.
2. Update paired clients after the host.

**Validation.** Compare the counts from `console.briefChanges` for a brief with the records in its three linked lists.

- **Read the records a brief cites in one call (MMR-868).** The console Engine read `console.briefRecords` takes a brief id and returns each record its pieces cite, once each in reading order, with its kind and title. A record whose project is archived, or an id that names no record, reads as missing. An unknown brief, or one on an archived project, is not found. `console.briefChanges` also returns `previousSavedAt`, the save time of the brief it counts from, so the strip names that brief by the day it was written.

### Migration

**Affected surface.** The console Engine contract.

**Why.** A brief's page showed each cited record's title through one record read per id, and named the previous brief by its page time rather than its save time.

**Before and after.** The Engine now exposes `console.briefRecords` for the console, and `console.briefChanges` adds a field. Existing clients continue to use their current methods.

**Steps.**

1. Update the host first.
2. Update paired clients after the host.

**Validation.** Open a project's Brief tab: each record in the margin shows its title, and a record on an archived project reads "No longer on the board".

- **Add the morning's daily briefs (MMR-871).** Once a day, from `MIMIR_AGENT_BRIEF_HOUR` (default `07:00`) in `MIMIR_AGENT_BRIEF_TIMEZONE` (default the budget's time zone), the host starts a brief run, one at a time, for each project whose switch is on, that is not archived, and that changed since its latest brief. Activity on the work tree, decisions, and deliveries counts as change; the project's own settings and the brief itself do not. A host that was down at the hour runs the day's pass when it starts, and a day's pass runs once, whatever restarts or second host follow. An invalid hour or time zone warns and falls back. Store migration `0027_brief_schedule` adds the table that records each day's pass.
- **Add Refresh to a project's Brief tab**, which writes a brief now whether or not the project changed. The tab shows a run while it writes and says why Refresh waits: another run holds the slot, or agent runs are not working on the host. When the latest brief run did not finish, a banner over the brief says why and offers Try again. Refresh and Try again are held while the switch is off or the page is offline.

### Migration

**Affected surface.** Stores that hold the Mimir schema.

**Why.** The morning's pass claims its day in the store, so a host that restarts later that day, or a second host, runs no second pass.

**Before and after.** Before, the schema version was 26. After, the `brief_schedule_pass` table exists and the schema version is 27. The table never enters the transfer document, so the transfer version stays 17.

**Steps.**

1. Update the host first. It migrates its store when it starts.
2. Update the paired CLIs after the host. A CLI with a local SQLite store migrates it when it opens.

**Validation.** Check that the host's `/health` reports schema 29, the last migration in this release, and that `mimir doctor` passes.

- **Add the `lastRun` facet (MMR-945).** A done or abandoned task's read can now carry its last run: the harness, sessions, worker, branch, and host that its done, abandon, or an earlier hold or release to `todo` cleared from the task. Ask for it with `--col lastRun` on `get` or `list` (for example `list --status done --col lastRun`; the MCP tools' `col`), or with `lastRun` in the Engine's `facets`. `json` and `jsonl` carry it as `last_run`, and `records` shows a `last run` row.
- **Show a finished task's run on its page.** The Details tab of a done or abandoned task now shows the Run section with the branch and sessions that did the work, read from the task's last run. A task under review shows its live run as before.

### Migration

**Affected surface.** Engine clients that validate the task read against the schema snapshot, and open console tabs.

**Why.** The task read gains the `lastRun` facet and the `lastRun` field, so the Engine contract changes additively.

**Before and after.** Before, a done task's read held no run handles, so its Details tab showed no Run section. After, `get --col lastRun` returns the cleared handles under `last_run`, and the Details tab shows them.

**Steps.**

1. Update the host first.
2. Update the paired CLIs after the host.
3. Refresh open console tabs, so the task page reads the new field.

**Validation.** Open a done task's Details tab and check that its Run section shows the branch and sessions that did the work. Run `mimir get <done task> --col lastRun -f json` and check that it prints `last_run`.

- **Refuse a comma in a tag (MMR-951).** A tag never holds a comma now, because the `in` filter splits its value on commas, so a tag such as `a,b` could never be matched by `tag in a,b`, and the console's Tag field missed it. Every write that sets tags (`create`, `tag`, `attach`, `promote`, `scratch freeze`, and the same calls over MCP and the Engine) refuses a comma in a tag with a validation error that names the tag. Importing a transfer document that holds a comma tag is refused the same way, naming the tag.
- **Split existing comma tags.** The store migration `0028_split_comma_tags` runs when the host or CLI first opens an existing store, on SQLite and on Postgres.

### Migration

**Affected surface.** Scripts, agents, and integrations that write a tag containing a comma, such as `mimir tag MMR-1 'a,b'` or `--tag 'a,b'`. Transfer documents exported before this change that hold a comma tag. Existing boards that hold such a tag.

**Why.** The `in` filter reads a comma as a separator between values, so a tag with a comma matched `eq` but never `in`. Refusing the comma makes every comma-free tag matchable by `in`.

**Before and after.** Before, `tag MMR-1 'a,b'` stored one tag `a,b`, which `list --in tag:a,b` did not find. After, the write fails with a validation error. An existing tag `a,b` is now two tags, `a` and `b`, and `list --in tag:a,b` finds the record.

**Steps.**

1. Update the host first, then the paired CLIs. The host migrates its store when it starts; a local CLI store migrates when it first opens.
2. The migration splits each existing comma tag on its commas, trims each part, drops empty parts, and drops a part that the same record already has as a tag. The comma tag itself is removed. It does the same for tags on tasks, phases, initiatives, projects, and artifacts. It does not change `updated_at`.
3. Change any script that writes a tag with a comma to pass one tag per argument: `mimir tag MMR-1 a b`.
4. To import a transfer document that holds a comma tag, split that tag in the document first, then import it: a node or project tag becomes one `entity_id`/`tag` pair per part in the document's `tags` list, and an artifact tag becomes one entry per part in that artifact's `tags` array.

**Validation.** Run `mimir tag <id> 'a,b'` and check that it fails with `a tag can't hold a comma`. On a board where a task held the tag `a,b`, run `mimir list -s <KEY> --status all --in tag:a,b` and check that the task is listed. For that task, or any other record that held `a,b`, run `mimir get <id> --col tags` and check that it shows `a` and `b`.

- Refuse an id spelled with a leading zero in its sequence. `MMR-b01`, `MMR-s01`, `MMR-a01`, `MMR-d01`, `MMR-q01`, and `MMR-01` used to read as `MMR-b1`, `MMR-s1`, `MMR-a1`, `MMR-d1`, `MMR-q1`, and `MMR-1`. Every read and write on the CLI, the MCP tools, and the Engine now fails with a validation error that names the canonical id, such as `MMR-b01 is not a canonical id; use MMR-b1`. The console's decisions walkthrough refuses a padded decision or delivery id the same way.
- **Canonicalize stored upstreams.** `--upstream` used to store a padded seed id as typed. The store migration `0029_canonical_upstream` rewrites each one to its canonical id when the host or CLI first opens an existing store, on SQLite and on Postgres, and import does the same for a transfer document.

### Migration

**Affected surface.** Scripts, agent prompts, and Engine clients that spell an id with a leading zero in its sequence, such as `get MMR-01`, `--delivery MMR-d03`, or a decision answer for `MMR-q07`. Existing boards with a task whose upstream was stored padded, such as `upstream XYZ-s01`, and transfer documents exported from them.

**Why.** An id that reads as another id hides typos and gives one record two spellings, so the Engine accepts one spelling for each.

**Before and after.** Before, `mimir get MMR-b01` exited 0 and printed `id: MMR-b1`. After, it exits 1 with a validation error that says `MMR-b01 is not a canonical id; use MMR-b1`. A task stored with `upstream XYZ-s01` was skipped by `triage`, and its board's export failed to import. After the migration it reads `upstream XYZ-s1`, `triage` annotates it when `XYZ-s1` resolves, and the export imports.

**Steps.**

1. Search your scripts and prompts for ids such as `KEY-01`, `KEY-s01`, `KEY-a01`, `KEY-d01`, `KEY-q01`, and `KEY-b01`.
2. Rewrite each one without the leading zeros, as the error message names it.
3. Update the host first, then the paired CLIs. The host migrates its store when it starts; a local CLI store migrates when it first opens. The migration rewrites only an upstream that is a seed id with a leading zero, keeps its key, and does not change `updated_at`.
4. An older transfer document needs no change for a padded upstream: import reads one as its canonical id. A document that holds a comma tag is still refused until its tags are split (see the MMR-951 entry).

**Validation.** Run `mimir get <KEY>-01` and check that it exits 1 and names `<KEY>-1`. Run `mimir get <KEY>-1` and check that it still prints the task. On a board that held a padded upstream, run `mimir get <id>` and check that it shows the upstream without leading zeros.

### Features

- **Change the console's card preview to open over the page and show more of the task** (MMR-873). On a desktop the preview was a panel that pushed the page aside, sliding the sidebar out and moving the feed, and it showed little the card did not. It is now a drawer over a lightly dimmed page: nothing behind it moves, and a click outside it, or Escape, closes it. A task's preview reads the task when it opens and shows its newest note in full, its earlier updates one line each, its summary and the opening of its description with the rest a click away, then its facts. A card that needs you still opens with the reason it waits on you. A preview that is open no longer switches when another card is clicked: the click closes it.
- **Add a link from a feed card's ID to its record** (MMR-873). From 768 pixels wide, the ID on a card is a link to the record's page, shown as a link while the card is under the pointer or holds keyboard focus. A click anywhere else on the card still opens its preview.

- **Build a staging host image for one main commit** (MMR-905). Dispatch the `staging-image.yml` workflow with a full commit SHA on main to publish `ghcr.io/dbtlr/mimir-host:sha-<sha>` for linux/amd64, including for a commit no prerelease built. The run reuses an image already published for that SHA, writes the digest to its summary, and moves no `latest`, `next`, or version tag. The host guide's "Build a staging image for one main commit" section has the details.

- **Add the inbox of unread daily briefs to the console** (MMR-869). The inbox, at `/inbox`, lists each active project's latest brief with pieces, while it is unread, newest first, with how many pieces it holds and when it was written. A row opens its brief's page. The Inbox row, the first row after Jump to in the sidebar and the navigation drawer, counts the unread briefs. An unread brief does not count as needing you: the needs-you count, the top-bar alert, and the app badge stay as they are.

- **Add the brief run to the host's agent runtime (MMR-865).** The host writes one project's daily brief as an agent run. The run reads the project's packed page, and its writer may open records on that project's board to check a claim. It cannot change the board, read files, or start subagents. The writer answers in the brief's schema as structured output, and the host saves the brief through `saveBrief`, whose checks still decide. A run is refused for an unknown or archived project, for a project whose brief switch is off, and for a start that names a task. Brief runs share the one running slot and the daily budget with grooming runs. A run that fails, runs past its 20-minute limit, or returns a brief the checks refuse saves nothing, keeps the last good brief, and records why on the run.
- **Add `mimir-host brief run KEY`**, which writes one project's brief now and waits for the run to finish. The run uses the host's agent settings and exits 1 with the reason when it saves nothing. Ctrl-C or SIGTERM stops the run: the command waits while the run closes as cancelled on the tokens it really used, and a second Ctrl-C quits at once.
- **Add the `MIMIR_AGENT_BRIEF_MODEL` setting**, the brief writer's model. It defaults to `claude-fable-5-2`. An invalid value warns and falls back to the default.
- **Change the console's Groom with agent card while a brief run holds the slot.** The card says that an agent is writing that project's daily brief, and the Groom button stays off until the brief run ends. A refused start names the brief run, where it used to say that the holder had just ended.

- **Add a Brief tab to a project's page** (MMR-868). The tab, at `/p/KEY?tab=brief`, shows the project's latest daily brief and carries a dot while that brief is unread. From 768 pixels wide the brief reads as one column: each piece's lens, claim, and support, with the records it rests on in a margin by ID and title, and a closing strip whose counts of tasks finished, sessions, and new seeds since the previous brief open their lists. On a phone the brief reads one piece to a screen, with its position, a progress bar, and Previous and Next pinned at the bottom once the brief is in view, landscape included (MMR-906). A cited ID opens its record in the preview drawer, and a record whose project was archived since stays listed without a link. The tab's header holds the project's brief switch. A brief is marked read once one of its pieces' claims is wholly on screen, clear of the pinned bar, not when its pieces are only drawn below the fold (MMR-906).
- **Add a page for each daily brief** (MMR-868). `/p/KEY/bN` reads that brief under its project, says when it is not the latest, and links to the latest. A bare `/KEY-bN` moves to it.

- **Start a thread from a daily brief piece's action** (MMR-870). A piece with an action shows a button labelled with the action statement. It opens the action prompt, shown whole in an editable field, beside the launch settings Start in T3 has: system, project, model, runtime, and the advanced settings. _Start thread_ sends exactly the text in the field as the first message of a new T3 thread titled with the action statement. Nothing is filed on the board. A prompt holding hidden characters (zero-width or formatting characters, an emoji joined by a zero-width joiner included) is refused, so text the field cannot show never reaches the agent; the brief's checks refuse them in every piece's text too. A start T3 did not answer is retried with _Start thread_ and reaches the same thread; an edited prompt starts its own. Without a T3 connection the button is disabled and says what is missing.
- **A Form sheet that opens on a text box puts the caret after its text** (MMR-870). It already did for a one-line field; a multi-line one opened with the caret before its first character.

- **Add a notification for the morning's briefs (MMR-872).** When the morning pass writes a brief with pieces for one or more projects, the host sends one Web Push that says how many projects have a new brief and names them; a tap opens the inbox. The pass sends at most one, however many briefs it wrote. A pass that wrote no brief with pieces, and a Refresh, send nothing. The push leaves the app badge on the count of what needs you. Settings › Notifications gains a "New briefs each morning" switch, on by default, so each browser can turn it off.

- **Answer a task's question in its own walkthrough** (MMR-958). _Answer…_ on a question's card, in its preview, on the Needs you page, and in the focus queue now opens the question walkthrough at `/p/KEY/SEQ?mode=questions`, in place of the small answer dialog. Each top-level item of a list in the question note is one screen, where you leave the question open or write an answer, with the rest of the note shown as its context and the task's summary and description a click away. A last screen checks your answers and takes the grooming call: Groomed, Not groomed, or Still needs answers, which fills a box with the questions you left open to become the task's next question. One _Send_ records the answers and the call together as one note, or nothing at all when it is refused. A note with no list is one screen that holds the call too. Choices are kept as a draft in the browser until you send. _Answer…_ now opens a page instead of writing, so it stays live offline, and the walkthrough's _Send_ waits for the connection. Closing returns focus to the _Answer…_ that opened it, and the done screen offers the next question waiting. A tap on a question's card still opens its preview.

### Fixes

- **The console holds its size on a phone** (MMR-874). Fix the page zooming by accident: a pinch, a double tap, or a tap into a field no longer zooms the console, and a pull past the top or bottom of the page no longer reloads it or drags the whole frame. A pinch no longer enlarges the console on a phone, so use the browser's text size setting there. The lock covers every finger on a screen, a touchscreen laptop's included; a browser's keyboard, mouse, and trackpad zoom work as before.

- **Show every option's detail whole in the decisions walkthrough** (MMR-875). An option's detail no longer clamps to two or three lines until you select it: every detail reads in full as the screen opens, at a comfortable line length on desktop, and selecting an option no longer moves the rows. The screen now says when it scrolls: the reply bar lifts while there is more below it, and the header takes a shadow once you have scrolled. On a phone the progress bar is part of the fixed header, so scrolling text no longer runs up against it. Under _Built on this answer_, a task ID no longer breaks across two lines on a phone.

- **Fix the console's offline page so a card no longer clashes with the page behind it** (MMR-771). While the console could not reach its host, a page lost its color and darkened, but the ground behind its cards did not: in the light theme a card drew darker than the page, and in the dark theme it drew level with it. An offline page now loses its color without darkening, ground included, so a card stands off the page as it does online and text keeps its online contrast. The top bar, the sidebar, and the offline banner keep their color.

- Fix `mimir update KEY` and the MCP `update` tool dropping a project's pin when another of the project's fields changes, such as its name, remote, direction, or description. The pin now changes only when `--pinned`, `--not-pinned`, or the tool's `pinned` names it, or `--no-pinned`, a new second spelling of `--not-pinned`. A task, a container, a seed, or an artifact refuses `--no-pinned` and an MCP caller's `pinned: false`, as it refuses `--not-pinned`.

- **A seed write can no longer land on a board archived mid-write** (MMR-685). The seed verbs checked whether the board was archived before they wrote, in a separate step, so an archive that committed in between let a seed be filed, edited, moved along its lifecycle, or promoted on a frozen board. Each seed write now reads the board inside its own write and refuses an archived one, as delivery and decision writes already did; all three now share one lock.

- **An agent run's outcome counts its real turns** (MMR-865). Fix the turn count on a run's outcome line, which counted the agent's tool calls plus one: it now counts the agent's model requests, the turns `MIMIR_AGENT_MAX_TURNS` limits.

- **A Launch in T3 made offline is refused, never sent later** (MMR-870). It waited for the browser to come back online and then launched the task with no click; it now says the browser is offline and sends nothing, as every other console write does.

- **An agent run that faults before it starts is charged nothing** (MMR-871). Fix a run that hit a store or file error before its model query was created, which counted its full token reservation against the day's budget: it now closes as failed with no usage, as a clone that does not sync already did. A brief the store fails to save now keeps the run's settled usage and cost.

- **Fix `store export` running out of memory on a large board** (MMR-927). The export built the whole transfer document in memory, several copies of it at once, before it wrote a byte, so on a large board `mimir-host store export` inside a container with a 1 GiB memory limit was killed and wrote nothing. The export now writes the document as it reads the store. Artifacts, most of a board's bytes, are read a page at a time, up to 8 MiB of content per page and always at least one artifact, so artifact bodies add little to its memory; the other collections are still read whole, so memory still grows with the number of tasks and their prose. The document is the same, byte for byte. An export to a file now writes a temporary `<target>.<id>.partial` file beside the target and moves it into place only when the document is whole, so an export that fails or is interrupted before the document is whole, or is killed, never leaves a file at the backup's name; only a killed export can leave the `.partial` file. On a volume without hard links, such as exFAT, the finished file is copied into place instead, never over an existing one; there a kill during that copy can leave a truncated file.

- **Fix the overview's next list counting tasks that a live delivery reserves** (MMR-922). A ready task that belongs to a live delivery no longer appears in the overview's next list or adds to its count, so the count and the list head match what `next` returns.

- **The bundled Mimir skill answers five questions it left open** (MMR-930). Change the skill: it says when to drive the board through the CLI although the MCP tools are available, to read a board's key from `mimir projects` before filing a seed on it, how to add a note to a seed, that a direction states work state and never a process rule, and how to read a direction from its `next` field before rewriting it.

- **Fix a date filter with an unknown time zone failing as an internal error** (MMR-923). Through the Engine and the host, the artifacts, seeds, list, and next reads threw a raw `RangeError: invalid time zone` when a bare calendar date came with a zone such as `Invalid/Zone`, which the host reported as a request that did not complete. They now refuse it as the validation error `unknown timezone: Invalid/Zone`, as the packed page does. A numeric offset such as `+05:00` is not an IANA zone and is now refused on these reads the same way, where the Engine used to resolve it. The CLI's `--tz` and MCP's `tz` already refused both, and an IANA zone resolves as before.

- **`mimir annotate KEY-N -` reads the note from stdin** (MMR-921). Fix `annotate` storing the note "-" and dropping piped text when the text was exactly "-": it now selects stdin, as `attach` does, and an empty pipe is refused with exit 2 and writes nothing. A "-" beside other words stays literal text. The MCP `annotate` tool has no stdin, so it now refuses the text "-" where it stored it, and its `text` description no longer mentions stdin.

- **`--col leafCounts`, `artifactCount`, `seedCounts`, and `home` now print in the terminal views** (MMR-920). Fix tally columns that were accepted and sent in `json` but printed nothing: `records` shows a row for each, and `table` shows them on a dim line under the row. `json` and `jsonl` are unchanged.

- **A long lede is cut at the end of a sentence** (MMR-935). Fix the `lede` preview, which cut text over 240 characters at a word, so it ended mid-sentence. A lede now ends at its last whole sentence within the budget, with no ellipsis, when that keeps at least 120 characters; otherwise it is cut at a word with "…" as before, so a preview never shrinks to a short opening line. Text within the budget is unchanged. This applies wherever a lede shows: `seeds` and `triage`, `list` and `next` with `--col lede`, the Engine's seed and list reads, and the console's seed preview.

- **The /kit preview names the untriaged lane "To triage"** (MMR-909). The console's component kit showed a seed card's lane as "Untriaged", where the Seeds list and the seed preview say "To triage". The kit now reads the lane's name from the same label the Seeds list uses. A seed page's status line still reads "Untriaged", the lifecycle word its design sets.

- **Fix the console drawing browser-made parts light in the dark theme** (MMR-948). The console now sets CSS `color-scheme` to match its theme, so the parts the browser draws itself (a native date or select picker, autofill and spell-check surfaces, and a scrollbar where the console's scrollbar color is not honored) are dark in the dark theme and light in the light theme, whatever the system is set to. Before, they drew for a light page in both themes.

- **A phone action sheet has one left edge** (MMR-911). Fix the console's phone action sheets (a record's More, the top bar's More, and a browser's sheet in Settings › Notifications), whose heading sat 4 pixels right of their rows. The heading now starts where the rows' labels start, and a separator sets the last group of actions apart from Cancel. A project's More sheet reads "Project key SMK" under its title, as the project's edit sheet does.

- **A task preview shows a description with footnotes or link definitions whole** (MMR-914). Fix the console's task preview, which rendered a description's opening and the rest that "Show the full description" opens as two separate texts, so two footnotes both numbered 1, a footnote shared by both parts rendered twice with duplicate ids, and a description of link definitions alone showed a blank About block. A description that holds a footnote or link-reference definition now shows whole, with no "Show the full description", and renders as the task's Work tab does; one of definitions alone shows no description. Every other description still opens on its first paragraph. Following a footnote reference, its back-reference, or any link within the text now scrolls to its target in place, so it no longer closes the preview.

- **Archiving a project keeps its Undo notice when you leave the page** (MMR-916). Fix Archive project in a project's More, whose "Archived" notice with Undo never appeared when you left the project's page before the archive finished. The notice now always appears. The console returns you to Home only when you are still on one of that project's pages, including its Tasks, Seeds, and Artifacts, as the archive finishes; if you moved to another project or another page, you stay there. Archive project also stays unavailable while the archive is in flight, even on the project's page opened again.

- **The desktop More menu reads at control size** (MMR-933). Fix the console's action menus from 768 up (a record's More, the top bar's More, and a browser's menu in Settings › Notifications), which drew 28-pixel rows in 12-pixel type, the size of a tag. Its rows are now 36 pixels tall in 15-pixel type, and the menu is at least 240 pixels wide. A group heading in an action menu, such as Theme, now reads in sentence case at 13 pixels, on a phone too, rather than as a small uppercase caption.

- **Promote seed keeps your dependencies when they fail to attach** (MMR-946). Fix Promote seed, which closed and dropped the chosen dependencies when they failed to attach to the new task, offline included. The sheet now stays open with them and offers Retry deps, as New task does; a retry adds them to the task the promote already made and never promotes the seed again.

- **A record address with a trailing slash opens its page** (MMR-915). Fix the console's delivery, brief, seed, and artifact pages, whose canonical-address check counted `/p/MMR/d4/` as a different address from `/p/MMR/d4` while the router counted them as one, so the redirect between them repeated without changing the address and the page could stay loading. Any console address with a trailing slash, a task's included, now opens its page and moves to the address without the slash once, replacing its history entry, so Back skips it.

- **A long project name gives way in a record's trail** (MMR-934). Fix the record header's trail on a phone, where a long project name beside the parent pushed the parent and the line past the screen's edge. The project now truncates first, to 120 pixels, and the parent keeps its whole name until it alone overflows the line.

- **The installed console has a PNG Home Screen icon** (MMR-917). Fix the iPhone Home Screen icon, which the console declared as an SVG that iOS does not read for `apple-touch-icon`, so an installed console could show a page screenshot or a letter tile in place of the Mimir mark. The console now links a 180 x 180 PNG of the mark, and its web manifest lists 192 and 512 PNG icons and a 512 maskable PNG beside the SVGs, all cached for offline launch.

- **A disabled outline button's label stays readable** (MMR-936). Fix the console's disabled outline buttons, such as a Needs you card's _Clear stop_ while offline, which faded whole to 40% and left the label at 2.4:1 on a card in light. The edge still fades to 40%, and the label now draws in the secondary ink at full opacity, 5.5:1 in light and 6.6:1 in dark.

- **Identifiers are mono beside sans words** (MMR-926). Fix two console lines that set an identifier and its words in one face. The decisions walkthrough's reply bar and its check step now set each record ID in mono and the words around it in sans ("Redoes `MMR-3`"). A start's sessions on a record's Timeline tab and in a preview's update row, and both sides of a session reassignment, now set the role ("Main", "Worker") in sans and the handle in mono. A preview's reassignment sides now read in `ink-dim`, as on the Timeline tab.

- **The top bar's Jump to shows its edge** (MMR-908). Fix the console's Jump to in the top bar on a tablet, or on a page with no sidebar, whose edge measured about 1.2:1 against the bar. It now takes the sidebar Jump to's secondary-ink edge, 5.2:1 in light and 7.2:1 in dark.

- **See all lines up with the cards** (MMR-932). Fix the See all link on a feed section's head (Now, Up next, Shipped this week), whose words sat 4 pixels inside the right edge its cards end on. The words now end on that edge at every width, and the link keeps its 44-pixel tap target on a phone.

- **A long artifact kind stays inside its row** (MMR-910). Fix the project's Artifacts list on a phone, where a custom kind wider than the row ran past the row's edge and scrolled the page sideways. The records the artifact is on now give way first, then the kind truncates, and the "+N" count stays.

- **Fix the console's edges sitting under a notch on a phone held sideways** (MMR-947). The console now keeps its content clear of a notched phone's left and right safe-area insets in landscape: the top bar, every page, the Form and content sheets, the preview panel, the Walkthrough, the project drawer, and toasts start past the notch, while their backgrounds and hairlines still run to the screen's edge. A drawer from the right or left takes only the inset on its screen edge. Held upright, nothing moves. On a phone, a banner's action, such as Refresh now, takes a 44-pixel tap without making the banner taller.

- **Loading text shows on a card or drawer** (MMR-912). Fix the console's loading lines on a card, panel, or drawer, where the card-shaped placeholder showed only its faint edge. A line of text loading there now draws at 2.46:1 against its ground in dark and 2.27:1 in light, as the preview drawer's loading lines do. Settings › Devices shows a loading row shaped like a device's in each list, where its placeholder read as an empty panel. On Settings › Devices, Enter a code shows its edge at 3:1 or better in both themes and, on a phone, is 44 pixels tall, and every Settings page's "← Settings" link takes a 44-pixel tap.

- **Fix the console's 13px meta text drifting from its 20px line** (MMR-956). Meta text (sidebar rows, the Projects list's figures, a related record's status line, help and context lines) now draws at 13 / 20 everywhere, as the type scale states. Before, a meta line that set no line height of its own took its surroundings' line: 19.5px in the sidebar and on the Projects list, about 18.6px under 14px text. Rows keep their stated minimum heights; a row sized by its content may grow by up to 1.4px.

- **The focus queue scrolls** (MMR-907). Fix the console's focus queue, whose page did not scroll, so a long task card's actions sat below the screen on a phone and Up next ran under the version footer on a phone held sideways. The queue now scrolls inside the page, as every other page does.

- **The console's frame stays put** (MMR-907). Fix the console's frame on a project's Work tab and other long pages, where screen-reader-only text deep in the page stretched the document past the screen, so a wheel or a swipe over the top bar scrolled the top bar away. Only the page scrolls now, under a fixed top bar and version footer.

- **Fix `store import` running out of memory on a large board** (MMR-953). The import read the whole transfer document into memory, then parsed it, and on a resume read every artifact the target held, so on a large board `mimir-host store import` inside a container with a 1 GiB memory limit was killed. The import now reads the document from the file or stdin as it arrives and holds the board without its artifact bodies, which it copies into the target as they arrive; a resume compares those bodies inside the database. Its memory therefore grows with the number of records and their prose, not with the board's total artifact bytes, for a preview, an apply, and a resume alike; a single body is still held whole until it is copied, so one very large body raises the peak by its own size. If a concurrent write to a Postgres store conflicts with the import, the import is rolled back and refused rather than retried; run it again.

- **Fix `promote --parent` so an archive can no longer leave an orphan task** (MMR-952). The promote created its task and then wrote the seed in a second step, so an archive of the seed's board that committed in between left a task with no spawned link and the seed unchanged, and a retry after `mimir unarchive` created a second task. The task and the seed's spawned link are now one write: an archive that lands meanwhile refuses the promote with neither a task nor a link, and a retry after unarchiving creates the task once.

- **Fix stored control characters reaching the terminal in `records` and `table`** (MMR-950). A control character in stored text now prints as visible text. The terminal views passed a stored title's, description's, annotation's, seed's, artifact's, or brief's escape sequences to the terminal's renderer: a stored color code, written with ESC or the C1 CSI, recolored the output, an unterminated control string swallowed everything after it, and other controls were dropped without a trace. Every C0 control but newline and tab, DEL, and every C1 control now prints as an escape, `\x1b`, `\x07`, `\x7f`, or `\u009b`. A backslash prints doubled only where stored text spells such an escape, so stored text that spells `\x1b` never passes for a real one, while paths, regexes, and other backslashes print as written. A title in a `table` row prints on one line, with its newlines and tabs collapsed to spaces. `json` and `jsonl` are unchanged.

- **Updated dependencies to their current releases** (MMR-960). The binary and the host image now build on Bun 1.4.5. The CLI, MCP server, and host move to tRPC 11.36.8, kysely 0.29.9, and superjson 2.2.7. The console moves to the current TanStack Query, Router, and Start releases and Vite 8.4.2. The build and test toolchains move to vite-plus 1.10, which runs oxlint 1.97 and Vitest 5.1.2, plus Playwright 1.65.2, jsdom 31, jest-dom 8, and PGlite 0.6.3. The Compose example and the development sandboxes run Postgres 18.7, so a sandbox created on 18.6 refuses with a request to create a new one. UI SDK and the Claude Agent SDK stay where they are until their own updates land.

## v0.31.0 - 2026-12-02

### Breaking Changes

- Add `needsYouFacts` to the Engine's `review` report (MMR-721): for each delivery the Needs you deck shows, its title and its phase's ID and title, and for each set of provisional decisions, the tasks they link that are not abandoned. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `review` method, the console among them.

**Why.** The Needs you deck names a bundle's delivery, phase, and tasks, which the needs-you rows do not carry.

**Before and after.** The `review` report has `needsYou`, `queue`, and the other sections. It now also has `needsYouFacts: { deliveries, bundles }`. No existing field changes.

**Steps.** Update the host before its clients. A client that builds `review` reports, such as a test fixture, adds `needsYouFacts: { bundles: [], deliveries: [] }`.

**Validation.** Open the console against the updated host and check that the review page loads.

- Add the `seedCounts` facet to a project's record (MMR-787): `{ total, open }`, where `total` counts every seed on the board, settled ones included, and `open` counts the seeds that are neither resolved nor rejected. `mimir get KEY --col seedCounts --format json` carries it as `seed_counts`. The console's project page now draws its Seeds tab from this tally, so the Work, Tasks, and Artifacts tabs no longer load the board's whole seed history every few seconds. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `getNode` method, the console among them.

**Why.** The project page's Seeds tab needs only how many seeds exist and how many are open, and loading every seed to count them grew with the board's seed history.

**Before and after.** The `facets` list accepts `seedCounts`, and a project read that asks for it carries `seedCounts: { total, open }`. No existing field changes.

**Steps.** Update the host before its clients.

**Validation.** Open a project with seeds in the console against the updated host, and check that the Seeds tab shows with its open count on the Work tab.

- Change the Engine's `review` report to carry Home's counts on each project instead of building rows Home only counts (MMR-763). Each `projects` entry adds `runnable`, `untriaged`, and `findings` beside its existing counts, and the report drops its top-level `runnable`, `goingCold`, `triage`, and `lastFinished`. Home's When you have a minute rows read the per-project counts, so a console poll no longer builds a view of every ready or going-cold task, nor reads the history of recent abandons. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `review` method, the console among them. No CLI or MCP command reads the `review` report, so the minimum client version does not change.

**Why.** Home shows only how many tasks are ready to start or going cold, and how many seeds and doctor findings wait, so building and sending every row on each poll was wasted work.

**Before and after.** Before, the `review` report had `runnable` and `goingCold` row lists, `triage` groups with each project's untriaged seeds, and `lastFinished`. After, those four fields are gone, and each `projects` entry has `runnable`, `untriaged`, and `findings` counts. `needsYou`, `needsYouFacts`, `queue`, `now`, `shipped`, and the existing project counts do not change.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes, and the old Home cannot read the new report. A client that reads the removed fields reads the `projects` counts instead. A client that builds `review` reports, such as a test fixture, drops the four fields and adds the three counts to each project.

**Validation.** Open the console against the updated host and check that Home's When you have a minute rows show the same counts as before and open the same lists.

- **Add lifecycle history to the console's seed read (MMR-813).** The seed detail includes its transitions from oldest to newest, with each transition's timestamp and recorded reason.

### Migration

**Affected surface.** Clients of the Engine's `getSeed` method, including the console.

**Why.** The console uses the stored lifecycle history to show when a seed changed lanes and why.

**Before and after.** `getSeed` now returns a `history` array with `at`, `from`, `reason`, and `to` on each entry. A seed with no transitions has an empty array. An entry whose `at` is not a canonical instant, as some imported v0.20 logs carry, is left out of `history`. A new optional `history: false` input returns `history: []` without reading the log, which the CLI and MCP use.

**Steps.** Update the host before its clients.

**Validation.** Read a seed that was parked with a reason through the Engine's `getSeed` method over the wire. Check that the history contains the park transition and its reason in log order. The CLI and MCP deliberately omit seed history.

- **Add a delivery journal read for the console's Journal tab (MMR-816).** The Engine gains `deliveryJournal`, the whole run journal with every decision on the delivery in any status and the titles of the tasks its history names, which the delivery page's Journal tab reads only while it is open. The delivery page read stays capped at its five newest journal notes.

### Migration

**Affected surface.** Clients of the Engine's methods, which gain `deliveryJournal`; the delivery page read keeps its shape apart from a `journalSize` count.

**Why.** The Journal tab needs the whole history of a run, and the page read, which the console polls on every tab, stays small.

**Before and after.** Before, the delivery page read was the only delivery read the console used. After, `deliveryJournal` returns the journal, the decisions in every status, and the named tasks' titles, and the page read adds `journalSize` beside its capped journal.

**Steps.** Update the host before its clients.

**Validation.** Open a delivery's Journal tab in the console and check that it lists the run's notes and its decisions, including a confirmed one, and that the Work tab's requests do not call `deliveryJournal`.

- **Change `overview` to print each direction narrative's opening only (MMR-825).** The direction section shows the first paragraph of the project's and each container's `## Next` narrative, cut at 600 characters at a word boundary, and adds a line naming `mimir get <id>` when anything was left out. This applies to `records`, `json`, and the MCP `overview` tool. Long narratives had pushed the overview past what an agent reads in one pass, and the overview is meant to be read that way at the start of a session. `get` and the Engine's `overview` read still return the narrative whole.
- **Change the mimir skill to read the board with `-f records` (MMR-825).** `overview` and `triage` print JSON when piped, and an agent's shell is a pipe, so the skill now asks for the records view. The groom-next guidance also keeps a narrative short: one opening paragraph under 600 characters that states the current direction, with history left to session summaries.

### Migration

**Affected surface.** Scripts and agents that read full `## Next` prose from `mimir overview` output, `direction.project` or `direction.containers[].next` in its JSON included.

**Why.** The overview is a session-boot surface. Printed whole, a few long narratives made it larger than one tool read holds, so agents had to page it with `jq`.

**Before and after.**

```sh
mimir overview -f json | jq -r '.direction.containers[0].next'   # was the whole narrative, now its opening
mimir get MMR-717 -f json | jq -r '.next'                         # the whole narrative
```

**Steps.**

1. Read a full narrative with `mimir get <id>` (`mimir get KEY` for the project's).
2. Keep `overview` for orientation, and expect a trailing `(opening only — run 'mimir get <id>' for the full direction)` line on any narrative it shortened.

**Validation.** Run `mimir overview -f records` on a board whose direction has several paragraphs. Check that each narrative shows one paragraph and names its `get` command, and that `mimir get <id>` prints the full text.

- **To groom counts every ungroomed task you could groom, and opens them** (MMR-802). On a project, initiative, or phase page, the _To groom_ row now counts every ungroomed task that is ready or awaiting a prerequisite, however many steps from startable, and opens the Tasks list on a new _To groom_ preset that lists the same tasks. A task that needs answers stays under _Needs you_. The Engine's work report (`console.projectWork` and `console.nodeWork`) follows: `frontier.toGroom` holds those tasks in rank order and no longer lists initiatives or phases with no children, and frontier rows drop their `breakDown` field. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `console.projectWork` and `console.nodeWork` methods, the console among them. No CLI or MCP command reads the work report, so the minimum client version does not change.

**Why.** The _To groom_ row counted tasks within one step of startable plus empty initiatives and phases, a set no task list can show, so the row could not open a list whose count matched it.

**Before and after.** Before, `frontier.toGroom` held the ungroomed tasks at most one step from startable, then the initiatives and phases with no children, and each frontier row carried `breakDown` (true for those containers). After, `frontier.toGroom` holds every ungroomed, un-held todo task that is ready or awaiting, in rank order, and no frontier row carries `breakDown`. `runnable`, `nextToUnlock`, and `waitingOnOthers` do not change.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes. A client that reads `breakDown` drops it, since every frontier row is now a task. A client that builds work reports, such as a test fixture, drops `breakDown` from each frontier row.

**Validation.** Open a project page against the updated host, open its _To groom_ row, and check that the Tasks list's count equals the row's count.

- **Home counts what there is to groom and what waits on others** (MMR-753). Home's _When you have a minute_ gains **To groom** and **Waiting on others**, the same counts a project page shows, summed across projects, and its rows read To groom, Seeds to triage, Ready to start, Going cold, Waiting on others, Doctor findings: a project page's order, with Ready to start and Doctor findings Home's own. When one project holds a row's whole count, the row opens that project's Tasks list on its _To groom_ or _Waiting on others_ preset, which lists the same tasks. The Engine's review report (`console.review`) adds `toGroom` and `waitingOnOthers` to each project's counts. The store does not change.

### Migration

**Affected surface.** Clients of the Engine's `console.review` method, the console among them. No CLI or MCP command reads the review report, so the minimum client version does not change.

**Why.** Home could not count tasks to groom or tasks waiting on others, because the review report held neither count.

**Before and after.** Before, each `projects` entry of the review report carried `findings`, `goingCold`, `inFlight`, `live`, `needsYou`, `runnable`, `triage`, and `untriaged`. After, each also carries `toGroom` (the length of that project's work report `frontier.toGroom`) and `waitingOnOthers` (the length of its `frontier.waitingOnOthers`). No existing field changes, and `triage` still sums `untriaged`, `goingCold`, and `findings`.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes. A client that builds review reports, such as a test fixture, adds `toGroom` and `waitingOnOthers` to each project.

**Validation.** Open Home against the updated host and check that _To groom_ and _Waiting on others_ equal the sum of those rows on each project's page.

- **The delivery Journal's reads carry the members' status changes (MMR-822).** The Engine's `deliveryJournal` read gains `transitions`, each member's lifecycle and hold changes while it was a member, oldest first, bounded by its membership spans as the delivery's since read bounds them. The delivery page read's `journalSize` gains `transitions`, their count, and `history`, the delivery's history rows the Journal shows, so the Journal tab's count includes the changes. A member's abandon stands in for its `abandoned` history row, carrying the reason, so `history` leaves that row out.

### Migration

**Affected surface.** Clients of the Engine's `deliveryJournal` and `deliveryPage` console reads, and anything that builds their outputs, such as a test fixture.

**Why.** The delivery page's Journal shows when each member started, was submitted, staged, and done, and its tab counts those rows.

**Before and after.** Before, `deliveryJournal` returned `decided`, `journal`, and `titles`, and `journalSize` held `decisions` and `notes`. After, `deliveryJournal` adds `transitions` (`task`, `kind`, `from`, `to`, `reason`, `at`), and `journalSize` adds `transitions` and `history`.

**Steps.** Update the host before its clients. Then refresh every open console tab: a tab keeps its old console until it refreshes. A client that builds these reads adds `transitions` to each, and `history` to `journalSize`.

**Validation.** Open a delivery whose members have started or finished work, open its Journal tab, and check that each member's Started, Submitted for review, Staged, and Completed rows show at their times and that the tab's count includes them.

- **Add the list-only `abandonReason` facet to the Engine's `list` read (MMR-849).** Ask for it in `facets`, or with `mimir list --col abandonReason`, and each abandoned task in the returned window carries `abandonReason`: the reason on its latest lifecycle transition when that transition is the abandon, else `null`. Other rows carry no field. `json` and `jsonl` show it as `abandon_reason`, `null` included, and `records` as an `abandon reason` row, left out when the reason is `null`. Only `list` accepts it: `get`, `next`, `tree`, `projects`, and `projectsByRemote` refuse it. The console's Tasks list asks for it, so an abandoned row in a Finished fold shows its reason under the status word.
- **The `work` read's Shipped rows take an abandoned task's time and reason from its latest lifecycle transition.** When an imported log ends in a transition other than the abandon, the row shows the task's last update and no reason, as `list` does, rather than an earlier abandon's.

### Migration

**Affected surface.** The Engine's `list` read, and the hosts that serve it to newer clients, the console included.

**Why.** Engine inputs are strict, so a host built before this change refuses a `list` call that names the new facet. A newer client, such as the console's Tasks list, sends it; an older client never does.

**Before and after.**

```ts
engine.list({ facets: ['home', 'lede'], project: 'MMR', status: 'terminal' });
engine.list({ facets: ['home', 'lede', 'abandonReason'], project: 'MMR', status: 'terminal' });
```

**Steps.**

1. Update the host before its clients, so the host answers the new facet before a client asks for it.
2. Ask for `abandonReason` on `list` only, and read it from a row only when you asked for it.

**Validation.** List finished tasks with the facet and check that an abandoned task carries its reason and a done task carries none. Ask `get` for the facet and check that it is refused.

### Features

- **Send Web Push notifications from the host** (MMR-709). Set `MIMIR_PUSH_CONTACT` to a `mailto:` or `https:` contact, with `MIMIR_URL`, `MIMIR_HOSTS`, and the secret key, and the host sends each needs-you event as an encrypted Web Push to every subscribed browser, and opening a notification opens its record. Each browser subscribes from Settings › Notifications (MMR-711). The host signs with a VAPID key sealed under the secret key, keeps at most 20 subscriptions, and accepts endpoints only on the Apple, Google, Mozilla, and Microsoft push services. A push service's 404 or 410 removes the subscription. A missing or wrong setting warns at startup by name and leaves the channel off. The store schema advances to 23 with a `push_subscriptions` table, which export and import skip. See [Turn on Web Push notifications](../../docs/guides/host-integrations.md#turn-on-web-push-notifications).

- **Show each Web Push in the installed console and open its record on a tap** (MMR-710). The console's service worker shows every push the host sends with its title, body, and tag, and alerts again for a push whose tag repeats. A push it cannot read still shows a generic notification, so no push arrives silently. A tap brings an open console window to the record and focuses it, or opens the console at the record; it follows only addresses on the console's own origin. The app icon's badge shows the needs-you count, set by each push and kept current by the open console. On an iPhone the browser shows and opens the declarative push itself, without the service worker.

- Add a Settings area to the console, opened from the "…" menu at every width. Appearance, Devices, Connections, and About are its pages. Devices and the T3 Code connection moved into it, so `/devices` now opens `/settings/devices`, and the T3 sign-in returns to `/settings/connections`. Appearance can follow the system theme again with Match system.

- **Turn on Web Push notifications from the console** (MMR-711). Settings has a new Notifications page, first in "This device", where a browser turns notifications on or off, sends itself a test, and sees every subscribed browser: each other browser's row offers Send test notification and Remove, and a row made for an old key offers only Remove. A browser's label is generated, such as `Mac · Chrome` or `iPhone · Home Screen app`. Each state says what to do next: set up the host, add the console to the Home Screen on an iPhone, or undo a blocked permission. When the console opens, it subscribes a browser again after the host resets its push key, or after the browser drops or replaces its subscription, and leaves a browser that another device removed off. Reset push key asks first, and is the one action when the host cannot open its key.

- **The review page suggests turning on notifications, once** (MMR-734). A browser that can receive Web Push and has not been asked for permission sees a card above Needs you, "Get notified when something needs you", with Turn on and Not now, when the host's push channel is ready. Either answer retires the card in that browser, and so does a Turn on from Settings › Notifications. If Turn on does not work, the card stays to say why and links to Settings › Notifications until you close it.

- **Choose which kinds of needs-you records notify each browser** (MMR-712). On Settings › Notifications, a browser that is on gets a "Notify this device about" group with a switch for each kind: stopped deliveries, decisions to confirm, tasks blocked on you, and tasks that need answers. Another subscribed browser's row offers "Choose what notifies…" while it is on the current push key (a row on an old key does not), which opens the same switches in a sheet on a phone or a dialog on a desktop. A switch saves the moment it flips, and the host then sends that browser no push of a muted kind. Every kind is on by default, turning every kind off is allowed, and a test notification still goes through. A browser keeps the choice it last knew when it subscribes again after a push key reset or a new endpoint, and starts with every kind on after Turn off and Turn on. The badge still counts everything that needs you. The host's store moves to schema 24, so update the host before its paired CLIs, as with every schema step.

- **Every `mimir mcp` tool declares whether it reads and whether it deletes** (MMR-697). Each tool in `tools/list` now sets both `readOnlyHint` and `destructiveHint`, so an MCP client or proxy that filters on either hint alone sees an explicit value. The 14 read tools now also say `destructiveHint: false`; before, they left it out, and a client that checks it without `readOnlyHint` took MCP's default of true. Only `scratch_discard`, which deletes a scratchpad and its content, is destructive. `undepend` and `untag` are no longer destructive: they remove an edge that another call restores, as `update` and `scratch_update` do. `scratch_freeze` stays non-destructive because the scratchpad's content is kept as an artifact.

- **Ask through one confirm dialog for Unpair, Deny, and the push key reset** (MMR-740). On Settings › Devices, _Unpair_ now opens a centred confirm dialog instead of swapping in place, and on _Pair a device_, _Deny_ asks before it discards the request. Resetting the push key opens the same dialog instead of a bottom sheet. Each opens on _Cancel_ and ignores a press outside. While the call runs, _Stop run_, _Unpair_, the push key reset, _Deny_, and the answer to a question hold the dialog open: _Cancel_ is disabled, Escape does nothing, and a second press sends nothing. The answer to a question is saved without its leading and trailing spaces. _Cancel_ or Escape returns focus to the button that opened the dialog, also when several buttons open the same one. Stopping an agent run, and every action that takes a reason (park, block, abandon, return, reject, resolve, pause or abandon a delivery, answer a question, and a decision's note), share the same two dialogs.

- **Menus open as a bottom sheet on a phone, and notices share one look** (MMR-742). The top bar's _More_ menu, the T3 launch caret, and another browser's actions on Settings › Notifications now open as a bottom sheet below the tablet width, with rows 44 pixels tall and a _Cancel_ row, and as a menu anchored to the button from there up. The theme in _More_ is now a pair of choices, _Dark_ and _Light_, and picking one leaves the menu open. On Settings › Notifications, another browser's row shows its _•••_ button from the tablet width up, where its menu opens anchored to it. _Remove this browser_ there now asks first, in a centred confirm that opens on _Cancel_, because removing another browser cannot be undone. After _Send test notification_ from a phone's row sheet, focus returns to the row. The archive toast now offers _Undo_ where it said _Unarchive_. Every toast, with its _Retry_ or _Undo_ button, and the offline and update banners go through one notice component.

- **Create and edit records in one Form sheet** (MMR-743). File a seed, New project, Project settings, and Launch in T3 now open as a form that fills the screen on a phone and slides in as a 640px panel from the right on a desktop. A pinned header names the form, and a pinned footer holds the commit, with Cancel beside it on a desktop. The form opens on its first field, keeps the commit disabled until the form can be sent, sends it once, and holds while it saves. Fields are larger and further apart, with 14px labels and 15px values. Help appears only for a field that behaves unexpectedly, such as the seed's _Shift+Enter_ line or the key's permanence. A scrolled form rests with a field's label 24px below the header, and a field you tab to is never hidden under the header or the footer, even on a short screen. Text boxes, menus, and folds show a solid focus ring.
- **File a seed** keeps the `s` hotkey and Enter to file. Kind is now _Idea_, _Bug_, or _Feature_, and Project is picked by search. The button reads _File seed_.
- **New project and Project settings** are now one project form, and both label the name _Title_. Settings names the project's key under its title. Archiving still asks nothing: the Notice reads _Archived **Mimir**_ with _Undo_. Later in this release, MMR-794 replaces Project settings with the project edit sheet and moves _Archive project_ to the end of the project's _More_.
- **Launch in T3** names the task under its title and offers System, Project, Model, and Runtime as menus, with reasoning effort in the provider's own words (`low`, `medium`, `high`). Workspace, Branch, and _Plan first_ fold under _Advanced_, and Branch shows only for a new worktree. Closing the form on a desktop now returns focus to the control that opened it instead of the page.
- **Find records with one picker**: the jump palette is the Record picker in a dialog, and a form's project field opens a searchable list that names the chosen project to a screen reader. The project switcher opens in the Record picker's popup but keeps its own list for now, with sentence-case _Pinned_ and _Recent_ headings.
- **Notices sit on the page's gutter**: 8px below the top bar and 14px from the sides on a phone, and on the content column's 20px gutter on a desktop, 20px above the version footer. A Notice now has an edge brighter than a card's and a lighter shadow in the light theme, and its action is a text button such as _Undo_.
- **Another browser's notification kinds** open in the same sheet as the console's other content: from the bottom on a phone and as a 440px panel on a desktop.

- **Install a side copy with `install.sh --unmanaged`** (MMR-746). `install.sh --unmanaged --dir <directory>` installs the binary into that directory with no installation record, no PATH advice, and no post-install command. A side copy has no receipt, so it runs on development directories, not your board. `--unmanaged` needs `--dir`.
- **Release a feature as a minor version** (MMR-746). Below 1.0, a release with a new feature now bumps the minor, as a breaking change does, and a patch release holds only fixes. A CLI on a newer minor than its host is outside the version window, so update the host before its CLIs after a feature release.

- **Notes and decision answers use one text box each, built to the console's design guidelines** (MMR-744). A task's note composer now starts one line tall and grows with its text to four lines, in the same 15px box as the console's forms, with _Append_ beside it at the same height. While a note saves, its text stays read-only and _Append_ holds. A saved note empties the box and returns focus to it for the next one. A refused note keeps its text and returns focus to _Append_.
- **The decisions walkthrough answers with arrow-key choices.** Its answers are now a radio group in the console's accent, so the arrow keys move the selection and the whole row, its detail included, takes a tap. While a _Send_ writes, the answers and notes stay readable but cannot change. Its text, buttons, and spacing follow the console's type and spacing scale: 44px controls, the 13px meta voice, and IDs that keep to one line in the header.

- **The console reads at a glance on a phone** (MMR-718). No text that carries information is smaller than 12px, and none draws in the faint inks: IDs, timestamps, captions, counts, hints, and placeholders now use the dim ink, at 4.5:1 or better in both themes. Feed row and card titles are 16px at medium weight, so they lead their 13px meta lines, on phones and desktops alike. A status reads as its coloured dot and a bright semibold word, so _Parked_ and _Abandoned_ are as legible as _In progress_. A record header now leads with its status, then its type and ID. The rules are in the console's design guidelines ([DESIGN.md](../host/DESIGN.md)).

- **The Needs you deck** (MMR-721). It shows what needs you as one ranked deck of cards across projects: a stopped delivery with _Clear stop_, a delivery's or a project's provisional decisions in one card with _Review N decisions_, a question, led by _Question_, with _Answer…_ (MMR-752), and a task blocked on you. A phone shows one card at a time with the next one peeking, and a desktop shows pages of four. Each card names its project after its ID. After a decisions walkthrough opened from the deck, Close turns the deck back to that card and focuses its button, even when the card is on another page. Home shows the deck (MMR-722), and the console's `/kit` page shows it over sample data.

- **Home is one feed column** (MMR-722). It opens with the day as its title and one sentence under it that says how many cards need you and how many items they hold, how many tasks are running, and how many shipped this week. Below it come the one-time notifications card when it applies, _Needs you_ as the ranked deck of cards, its head counting both ("10 cards, 26 items"), and _Now_ as title cards for the tasks that moved most recently, four on a phone and six on a desktop, its head reading "6 of 9" when more are running. _Shipped this week_ shows the seven-day chart and a count per project, and _When you have a minute_ counts tasks to groom, seeds to triage, tasks ready to start, tasks going cold, tasks waiting on others, and `doctor` findings (the to-groom and waiting-on-others counts since MMR-753). A section with nothing in it is left out, and when nothing needs you, one line says so. Tapping a _Now_ card opens its preview, as a deck card does. The right rail and its project health strip are gone, since the sidebar lists the projects. Home no longer lists seeds, runnable tasks, or going-cold tasks one by one; the seeds page and each project's work page still do. `/?mode=focus` is unchanged.

- **Record pages share one header, with tabs on projects, initiatives, and phases** (MMR-726). A project, initiative, phase, or task page opens with a quiet trail of its ancestors (a phone folds the middle ones into "…"), the title, a status line that reads the status, then the type and ID, and the summary clamped to three lines with _more_. Beside it sits the one action the record's state calls for: _New task_ on a project, initiative, or phase; _Start_ on a ready task; _Approve_ and _Send back…_ on a task in review, where the review block no longer repeats them; and nothing while an agent runs a task or it waits on others. Everything else is under _More_, grouped as _Edit_ (with _Move…_ and _Set grooming…_), the status changes, the holds, then _Abandon…_ on its own. The _Launch in T3_ split button moves into _More_ as a one-click _Start on <System>_ row per T3 system, the default system first, then _Start in T3…_, which opens the launch settings; and a project's settings open from _More_ › _Edit_. Initiatives and phases trade their right rail and its _Direction_, _About_, and _Artifacts_ chips for _Work_, _Details_, _Timeline_, and _Artifacts_ tabs; a project has _Work_, _Tasks_, _Seeds_, _Artifacts_, and _Details_, its task, seed, and artifact lists now opening under its header. A tab with nothing in it is hidden, and the URL keeps the tab (`?tab=details`), so a reload or a shared link opens the same one. The project's findings chip becomes a _Record health_ row at the top of _Work_. A task's _Actions_ chip is gone, and MMR-728 later replaces the task page's rail and chips with tabs.

- **_Jump to_ moves to the top of the sidebar, and every page without a rail is one centred column** (MMR-729). On a desktop, with the sidebar beside the page, the top bar holds only the brand, _Needs you_, and "…", and _Jump to…_ leads the sidebar, with its shortcut (⌘K or Ctrl K) beside it. The phone and tablet drawer opens with _Jump to…_ too: choosing it closes the drawer and opens the search. The phone and tablet top bars keep their _Jump to_, and so does any page with no sidebar. ⌘K or Ctrl K still opens the search from any page, though no longer over a confirmation such as _Unpair_, where the `s` capture key now waits too. _Record health_, the not-found and unavailable project pages, an archived project's page, a fresh store's page, and a page still loading now sit in one centred column no wider than 900px, as Home, the work pages, and Settings already do. The task, seed, artifact, and delivery pages keep their right rail for now.

- **The Needs you page lists everything that needs you, by project** (MMR-723). The console has a page at `/needs-you` with Home's cards for every item that needs you, one section per project. The project with the most urgent card comes first, and each section's head counts its cards and the items they hold ("3 cards, 5 items"). A bar at the bottom holds _Work through all_, which opens focus mode; focus mode's _Back to the list_, and its return once nothing is left, now come back to this page instead of Home. The top-bar _Needs you_ alert now opens this page at every width, in place of its popover and its phone sheet, and Home's _Needs you_ deck gains _See all_ to it. The alert's count, its color, and the app badge are unchanged.

- **The Tasks list has presets, a Filter sheet, and doors from Home** (MMR-724). A project's Tasks tab opens with a count line, a search field, and a chip for the active preset. The presets include _In flight_, _Ready_, _Going cold_, and _Shipped, last 7 days_. Each preset is a `show` value in the URL, so a link can open it, and removing its chip shows every live task. _Filter_ opens a sheet with Show, Status, Priority, Size, Tag, and Sort, and nothing changes until its button, which names the result ("Show 5 tasks"), is pressed. Live tasks are cards grouped by status, and a group's heading stays in view while the group scrolls. Shipped tasks are rows folded by day, with only the latest day open. On Home, each project's row in _Shipped this week_ opens that project's _Shipped, last 7 days_, and _Now_, _Ready to start_, and _Going cold_ gain _See all_ when everything in them belongs to one project. Existing `?status=` and `?q=` links still work.

- **The Seeds and Artifacts tabs move onto the list layout, and Home's Seeds to triage row links into it** (MMR-725). A project's Seeds tab opens with a count line that leads with the open seeds and breaks them down by lane ("43 open seeds: 11 to triage, 2 ready to resolve, 15 promoted, 15 parked"), _File a seed_ beside it, a search field, and _Filter_. Seeds are cards grouped by lane that open a preview; Parked and Settled fold after the live lanes. _To triage_, _Ready to resolve_, _Parked_, and _Settled_ are each a `show` value in the URL with a removable chip, and the Filter sheet sets Show and any number of kinds (`kind=bug,feature`). The Artifacts tab lists artifacts newest first, folded by day with only the newest day open and five rows a day before _Show N more_; the list loads 50 at a time with _Show 50 more_ in place of loading on scroll. Its Filter sheet picks one kind, and a tag or date a link carries keeps its own removable chip. An artifact's kind now reads from a `kind:` tag, then from the bare tags `session_summary`, `spec`, `plan`, `mock`, `investigation`, `report`, `spike`, `audit`, and `verification`. On Home, _Seeds to triage_ opens that project's _To triage_ seeds when every seed to triage belongs to one project. The ⌘ glyph now draws from a system symbol font, since the console's fonts have none.

- **The Projects page lists every project, the ones that need you first** (MMR-790). The console has a page at `/projects` with a row for each active project, ordered by how many items need you, then by how much work is live, then by name. On a phone a row shows one count: "2 need you" in the violet pill, else "36 live", else "Nothing live" with the name dimmed. On desktop a row shows five columns: _Need you_, _To triage_, _In flight_, _Live_, and _Going cold_, with a dash for zero. Archived projects sit in a closed _Archived_ fold after the list, and _New project_ sits beside the title. Every row opens the project's page. In the sidebar outside a project, the list of projects ends in _See all N projects_, which opens the page.

- **A task's page opens on Work, with Details, Timeline, and Artifacts a tab away** (MMR-728). The console's task page drops its right rail and its _Links_, _Agent_, and _Details_ chips and takes the one page column, with tabs as initiatives and phases have. _Work_ leads with a card for the task's state: _Agent at work_ while a run is live (the latest note, harness, worker, branch, and _Open in T3_), _Submitted for review_ with the review summary and its pull request, or the hold with its reason (_Blocked on you_ in violet). The description follows, then what the task depends on and blocks. _Details_ holds _Status_, _Record_, and _Run_: _Record_ has the parent, the dates (as "Today, 14:52" or "23 November, 09:14", the full time on hover), and the external ref, and _Run_ keeps the sessions, branch, and host while the task is in review. `?tab=details`, `timeline`, or `artifacts` opens a tab directly. A task blocked on you offers _Unblock_ as its main action.
- **Every record's timeline is newest first, folded by day** (MMR-728). On task, initiative, and phase pages, _Timeline_ starts with the note box (its button now reads _Add note_), then shows entries newest first under one fold per day, with only the latest day open. Notes are cards on a thread through the events. A note longer than 12 lines is cut at the twelfth line under _Show all N lines_.

- **A task's Edit opens one sheet for everything about it** (MMR-731). In the console, _Edit_ in a task's _More_ opens a sheet (full screen on a phone, a panel from the right on desktop) with the title, summary, and description (with _Write_ and _Preview_), then _Planning_ (size, priority, grooming while the task is to do, and its parent) and _Links_ (tags and the external ref). _Move…_ and _Set grooming…_ leave _More_: the parent and the grooming are fields of the sheet. Choosing _Needs answers_ asks for the open questions, saved as a note on the task; the other grooming states no longer take a note. _Save_ sends only what changed; when part of it fails, the sheet stays open on the field that didn't save, says what did, and a second _Save_ sends only what failed. A size, priority, summary, or external ref can now be cleared from the console.

- **Change a project's, initiative's, or phase's Work tab to Home's page for that record** (MMR-727). It runs Needs you (the deck, kept to the record's work), Now (with a running agent's row and Stop above the cards), Up next (up to three tasks that can start, each with _Start_, and one row for what unlocks next), Shipped this week split by phase or initiative (a phase lists its done tasks), When you have a minute as count rows, and the record's parts with the finished ones folded. When nothing is running, ready, waiting on you, or shipped this week, one sentence says so and when the last task finished. The progress bar, its legend, and the closing "All tasks" link are gone; a project's Record health findings are a spare-minute row. A phase's live deliveries move to a _Deliveries_ tab at `?tab=deliveries`, and an initiative whose only parts are open-ended phases now has Work.

- **The console's sidebar lists containers** (MMR-730). On every page it shows a ← link up one level, the project, initiative, or phase you are in, and the initiatives or phases inside it, each with its status dot and done-over-total count (∞, _parked_, or _Empty_ where that fits). Finished ones fold into one line that closes again when you move on. On Home and other pages outside a project, the list is Home and up to six projects: those that need you first, then pinned, then recent, then **See all N projects**. A task's page outlines the phase or initiative that holds it. The Work, Tasks, Seeds, and Artifacts rows and the full outline are gone, since the project page's tabs reach those lists. The switcher's edge and chevron now match Jump to's.

- **A project's sidebar shows what needs you there** (MMR-804). On every page of a project, the console's sidebar holds a _Needs you_ slot under the switcher. Its head counts the project's Needs you cards. Up to three rows follow in the deck's order, each the card's word (_Question_, _Stopped_, _Decisions_, or _Blocked_) and its title, and each opens where the card's Open leads. _See all N_ opens the project's Work tab when more cards wait. A project with nothing waiting says "Nothing needs you in" and its name. Home, Settings, and archived projects have no slot.
- **The phone drawer clears the top inset** (MMR-804). On a phone with a notch or status bar, the sidebar drawer's first row no longer sits under it.

- **The sidebar drawer closes with a swipe** (MMR-799). Below 1024 pixels wide, the sidebar's drawer now closes when you drag or flick it toward the left edge, as well as on Escape or a tap outside it. It also closes when you go Back between two tabs of one page or from an in-page link, where it used to stay open. It sits over the same dimmed, blurred backdrop as the console's other sheets. Its rows, its size, and Jump to behave as before.

- **The project switcher works like every other picker** (MMR-800). It now uses the Record picker's search box and list, so it looks and behaves like the jump palette and a form's project field: the highlighted row takes the accent tint, and the current project (or _All projects_ outside a project) carries the picker's check. It still opens on where you are (unless that is an archived project, which stays folded away), and Alt+P still pins the highlighted project. Archived projects stay folded away behind _Show archived · N_, a row of the list after your recent projects: the arrow keys and Enter reach it like any other row, a click or Enter shows the archived projects just below it and keeps the list open, and pressing it again hides them. A search lists the archived projects it matches after the rest, under an _Archived_ heading, so Enter opens an archived project you typed the name of. A long list shows when it scrolls: a shadow under the search box once it has scrolled, and one over _+ New project_ while more rows sit below. Tab from the search box reaches _+ New project_ with the list still open. _All projects_ on the Doctor page still leads home.

- **A record page's More is the ⋯ icon button** (MMR-812). On a project, initiative, phase, or task page, More is now an outlined ⋯ button in the place the labelled More held: after the main action, or alone when the record's state calls for none. It is a 44-pixel square on a phone and 36 from 768 wide, and a screen reader names it "More actions for" and the record's ID. It opens the same menu.

- **An artifact's page reads like the other record pages** (MMR-815). It opens under the record header in the one page column, with no right rail: the trail runs through the work the artifact is attached to, the status line reads "Frozen", the kind sits in the chip row, and More holds _Copy link_ and _Download .md_. Three tabs follow. _Content_, the default, holds the whole body, its headings stepped down on a phone so none outranks the title. _Attached to_ lists the records the artifact is attached to and is hidden when there are none. _Details_ holds the kind, the project, when it froze, and its tags. The rail's list of the host record's other artifacts is gone; that record's _Artifacts_ tab lists them. The sidebar rings the container that ends the trail, not only the project.

- **Edit direction… opens the console's form sheet** (MMR-818). A project's, initiative's, or phase's More opens the direction in the same sheet as the other edit forms: full screen on a phone and a panel from the right on a desktop, titled "Edit direction" with the record's ID and title, and the direction in the Write and Preview editor, whose Preview renders it as the Details tab does. Save still replaces the whole text, a refused write still keeps the draft, and closing returns focus to More. Save waits while the browser is offline.

- **A delivery's page reads like the other record pages, with a run strip under its status line** (MMR-816). It opens under the record header, and on every tab a run strip under the status line shows the run's time against its budget over a bar, and its members done over the total over their distribution, with the legend in words. The status line reads the hold (Paused or Stopped) when there is one, else the lifecycle. Clear stop or Resume is the one main action under a hold, and More holds Pause…, Copy link, and Abandon…. The page's sections move into Work, Tasks, Journal, and Details tabs in the one page column, and the right-hand rail is gone.

- **New task and a seed's Promote open in the console's form sheet** (MMR-819). The sheet now has a visible title for what it creates ("New task", "New phase", "New initiative", or "Promote seed"), a close button, and a footer with Cancel, Create & open, and Create. It fills the phone screen like the console's other forms, and opens as a 640-wide panel from the right on a wider screen. Create another is now a checkbox row at the end of the form, and Promote names the seed under the title. The fields, the home picker, the dependency chips, and the create and promote flows behave as before. The commit buttons no longer show ↵; Enter in a field still creates.

- **A seed's page reads like the other record pages, and a Your call card holds its triage** (MMR-814). It opens under the record header in the one page column, with no right rail: the trail is the project, then its Seeds list; the status line leads with the seed's lane; the chips show its kind and, for a seed another board filed, where it came from; and More holds _Copy link_, with _Edit_ before it while the seed is live. Work opens on a _Your call_ card: one sentence on what each choice does, then the lane's verbs, such as _Promote_, _Reject…_, and _Park…_ on an untriaged seed, with the card in the attention tone when the seed is ready to resolve. Once the seed settles, an outcome banner takes the card's place with the reason its history recorded and links to the tasks it became. _What came of it_ lists those tasks and any task that names the seed upstream. _Details_ holds the kind, who asked, the project, and the dates, and _Timeline_ shows the seed's filing and each lane change with its reason. _Edit_ opens the console's form sheet, with the kind as Idea, Bug, or Feature and the description in the Write and Preview editor.

- **The Tasks list narrows to an initiative or phase, and their pages open it** (MMR-801). `/p/KEY/tasks?in=ID` lists only the tasks under that initiative or phase, at any depth, and shows an _In_ chip with the container's title after _Filter_; removing the chip lists the whole project again. The filter combines with the presets, the search, and the Filter sheet, whose count and tags cover only the narrowed tasks and which keeps `in` through Apply and Clear. An `in` that names no initiative or phase of the project is ignored. On an initiative's or phase's page, Now's and Shipped this week's _See all_ and the Going cold row open the list in that container, a phase's row under Shipped this week opens that phase's week, and the page ends with an "All N tasks" link to every task under it.

- **Initiatives and phases open an edit sheet** (MMR-793). Edit in an initiative's or phase's More opens the console's form sheet in the task edit sheet's layout: Title, Summary, and Description, then Planning with Completion (Finishes or Open-ended), and Links with Tags. A phase adds Target and Parent, which lists its project's initiatives. Save sends only what changed, and a save that partly fails stays open with the error under each field that didn't save, as the task sheet does.

- **Projects open the same edit sheet** (MMR-794). Edit in a project's More opens the form sheet with Title, Description, Tags, and Remote, in place of Project settings, and Save sends only what changed. Archive project moves out of the sheet to its own row at the end of the project's More: it still archives at once with no confirm, shows the Undo notice for ten seconds, and returns to Home.

- **Waiting on others opens its tasks** (MMR-803). On a project, initiative, or phase page, the _Waiting on others_ row opens the Tasks list on a new _Waiting on others_ preset, the tasks blocked with an owner of `others`, so the count and the list agree. The Filter sheet's Show options list both new presets, and a project's `/p/KEY/tasks?show=waiting-on-others` link reads them from the URL.

- **A project, initiative, or phase page's _Up next_ gains _See all_** (MMR-792). It opens the Tasks list on _Ready to start_ for the same scope, so the list shows the same tasks _Up next_ counts.

- **A delivery's Journal shows its members' status changes** (MMR-822). Each member's start, submit for review, stage, completion, and hold changes while it was in the run appear in the Journal's day folds beside the run's own events, each with the task's ID, its title, its reason, and its time, and the Journal tab's count includes them.

### Fixes

- Change the bundled Mimir skill's authoring guide: when a ruling changes a task's contract, rewrite the task's description in the same step, not only an annotation.

- **Fix the phone top bar's small, uneven icons and the fade at its top** (MMR-715). On a phone the top bar holds the project menu, _Jump to_, a 34px _Needs you_ pill, and a new _More_ menu; each icon control is 44px with a 22px icon. The update action and the theme toggle move into _More_, and a waiting update marks the _More_ button. Menu rows take the 44px phone touch target too. The bar is solid with no blur, and the browser's status bar takes the same color. Sheet and dialog close buttons, search fields, and chip remove buttons use the same icons instead of text characters. The desktop top bar keeps its controls, now at one 36px size.

- **Refuse a bad `block --on` value as a usage error** (MMR-681). `mimir block KEY-9 --on me` now exits 2 with code `usage` before it opens the store, as every other enum flag does, instead of exiting 1 with a `validation` error. The message and hint are unchanged: `invalid on: me`, `block on takes one of: you, others`. The skill drift check now catches a bad `--on` value in a skill file.

- **Fix a host started by its launcher refusing its own secret key** (MMR-710). On a host started with `bun scripts/start.ts` or from the container image, every seal or open of a host secret failed: the Web Push channel could not make its VAPID key, so no push was sent, and T3 could not save or read its sign-in. A key the launcher reads now works everywhere in the host.

- **Return focus to the entry that opened the decisions walkthrough when it closes** (MMR-714). Closing a walkthrough that an entry opened, or following the done screen's link back to the page you came from, now puts keyboard focus on the entry you activated, on the review page or the delivery page, instead of losing it. An entry in the _Needs you_ popover or sheet returns focus to the _Needs you_ alert, because the popover is closed. When the entry is gone, because you answered the whole set, focus lands on the page's main region.

- **Read words after `--` as arguments, and refuse the ones no argument takes** (MMR-746). Mimir now builds on Loom 0.20.0, where words after `--` fill a command's arguments. A title, note, reason, tag, or query that leads with a dash still works, as in `mimir park MMR-3 -- -1 day` or `mimir create task --parent MMR-2 -- --two words`, and now works on `decide`, `confirm`, `overturn`, `decline`, and `create project` too, which refused it before. `mimir bind -- KEY` now binds `KEY`, as `mimir bind KEY` does; it used to ignore the word and print the current binding. A word that no argument takes now fails with exit 2 on every command. Commands that never read words after `--`, such as `get`, `list`, `update`, `seed`, `promote`, and `item check`, used to ignore them and run. The lifecycle verbs and `land` now say `Command "start" accepts 1 argument.` with code `unexpected-argument`, where they said `unexpected argument: <word>` with code `usage`. `item check MMR-3 -- -1` now reads `-1` as the item number and refuses it as not positive. Help lists Loom's `--fields` on every command with `--format`, but Mimir's own `json` and `jsonl` views refuse it with exit 2, and the MCP tools do not take it.
- **Refuse words beside the flag that replaces them** (MMR-746). `create` with a title and words after `--`, `decline` and `item drop` with `--reason` and reason words, `scratch create` with `--title` and title words, `scratch agenda supersede` with `--reason` and reason words, and `scratch agenda complete` with words after the item number each kept one and dropped the other in silence. Each now fails with `unexpected argument: <words>` and exit 2, and writes nothing. These also refuse, with exit 2 and a message that names the conflict, and write nothing: `create project` refuses a name given both as the argument and as `--name`, `triage` refuses a board given both as the argument and as `--scope`, `scratch agenda add` and `complete` refuse `--reason`, which only `supersede` takes, and `scratch checkpoint` refuses inline text beside `--file -`.
- **Refuse `mimir mcp --http`** (MMR-746). Loom 0.20.0 offers MCP over HTTP, with no authentication unless the application adds one. Mimir serves MCP over stdin and stdout only, so `mcp --http` fails with exit 2 before any server starts, and an HTTP request would get 401. Help still lists the option.
- **Known limitation: skills installed by this release cannot be updated by an older one** (MMR-746). Loom 0.20.0 writes the skills installation record in a newer format. Before you downgrade to 0.30.x, run `mimir skills uninstall` with this release, then `mimir skills install` with the older one. After a downgrade, `mimir skills update` and `mimir skills install` fail and name the record. Remove the record and the skill folders it lists, then run `mimir skills install` again.

- **Clear the rank of an imported task that is under review, staged, held, or finished** (MMR-700). Importing a task outside the rankable set now stores no rank for it, as an import already releases the hold of a finished task, so `reorder` refuses it instead of moving it. A task you can pick next keeps its rank, and older exports stay importable.

- **Stop a host whose clock runs ahead from interrupting another host's live agent run** (MMR-698). Agent run heartbeats and the stale cutoff now read the database's clock instead of each host's own, so a second host during an overlapping deploy no longer marks the first host's live run interrupted or admits a second run beside it. The console's running-run status and Stop judge a stale run by the same clock, so a host whose clock is off no longer shows a live run as stopped reporting.

- **A choice list on a phone shows where it starts against the dimmed page** (MMR-720). The top edge of a Select's bottom list now draws in a brighter ink in the dark theme and a darker one in the light theme, so it stands out at 3:1 or better against the dimmed page behind it, wherever the page is scrolled. The light theme's edge measured under 3:1 before.
- **Sheets open in place on a phone when you ask for reduced motion** (MMR-720). On a touch screen with reduced motion turned on, a sheet such as the seed capture form now appears at once. Before, it still slid up from the bottom.

- **An open answer dialog waits while the console is offline** (MMR-721). When the connection drops while you answer a task's questions, the dialog keeps your answer, and its _Answer_ button does nothing until the console is back online. Before, it sent the answer anyway.

- **Every row in the sidebar drawer is a 44px tap target** (MMR-716). Below 1024px, where the sidebar opens as a drawer, the project switcher, the Settings pages, the _finished initiatives_ fold, and the project list are each at least 44px tall. The project list's rows on a phone, in the sidebar and in the project switcher, grow from 40px to 44px. The desktop sidebar does not change.

- **The _Needs you_ pill in the phone top bar takes a full 44px tap** (MMR-754). The pill still draws 34px tall, but a tap up to 5px above or below it now opens the _Needs you_ page (`/needs-you`), so the pill's tap target meets the 44 × 44 phone minimum, as the icon buttons beside it do. The desktop pill does not change.

- **Fix a double click on a walkthrough's Close going back two pages** (MMR-764). Closing a walkthrough that an entry opened goes back one page to where you were. A fast double click on Close, or Close and then the link back to the page, used to go back twice, past that page or out of the console; a second click is now ignored while the first is going back.

- **Keep typing in a walkthrough note when the window crosses the phone and desktop width** (MMR-770). Resizing the window, or rotating a tablet, across 768px while you type a note used to move focus to the screen's heading, so the next keystrokes missed the note. The note now keeps focus, with your draft and the caret or selection where you left them.

- **Hide the notifications card on Home when another tab answers it** (MMR-758). With Home open in two tabs, answering the card in one tab now hides it in the other at once, so Turn on there no longer asks for permission a second time. If keyboard focus was on the hidden card, it moves to the page.

- **Keep the reset's reload from failing when another browser's kind saves meanwhile** (MMR-759). On Settings › Notifications, saving what another browser notifies about in the moment right after a push key reset could cancel the page's reload of the device list. The page then said "The push key was reset, but this page couldn't reload" and left this browser to heal on its next load. It now reads the list again, and this browser heals at once.

- **Keep a browser's ••• button in place while Settings › Notifications rereads** (MMR-760). While the page reread this browser's subscription, for example after a Send test, every row's actions disappeared, so keyboard focus on one fell to the page. The buttons now stay, unresponsive until the reread ends, with their text still readable, and focus stays where it was.

- **Finished titles on a phone take up to two lines** (MMR-779). In the day folds of finished work, a title on a phone now wraps to a second line before it ends in an ellipsis, so most titles read in full. On a desktop a finished title still keeps to one line.

- **A finished row you are on stays put when newer work finishes** (MMR-761). In the day folds of finished work, when a refresh adds a newer row while keyboard focus is on the last row shown, that row now stays shown and keeps focus, and _Show N more_ counts the rest. Before, the row went under _Show N more_ and focus fell to the page.

- **The size chip reads S, M, or L** (MMR-778). The console's size chip on cards, rows, and record pages now shows its letter in uppercase, and so does the size picker in the authoring sheet. At the chip's small size on a phone, a lowercase l read as a pipe or a 1. Screen readers still hear the size in words, such as "Size large".

- **A save from one project no longer closes the next project's settings** (MMR-768). When you save a project's settings, move to another project before the save finishes, and start editing there, the finished save now leaves the new project's settings sheet open with your draft in it. Before, it closed the sheet and dropped what you had typed. The save itself always went to the project it started on.

- **Launch settings start from a model that can launch** (MMR-769). When a T3 project's default model sits on a provider that offers no runtime mode, the launch settings now start from the first model whose provider offers one, or from your last launched model when it still can. Before, they started with no model chosen.

- **A disabled field keeps its value readable** (MMR-777). The console's shared field controls (text box, text area, tag input, menu, and record picker) now show their value in full-strength secondary ink when disabled, and only the edge and chevron step down, as a disabled commit button already does. A disabled field that is invalid keeps its red edge. Before, the whole field faded to 40% or 50%, and a disabled menu's value measured about 2.4:1 in the light theme. Checkboxes, radios, switches, and outline buttons still fade.

- **Body text in the console keeps one line height** (MMR-749). Every paragraph of body text now draws with the same 23px line, as the console's design guide sets, where most drew at 21px and only a few states reached 23. Labels that are not prose take the tighter 20px label line: a button's label, the project picker's name, the notification switches, and the needs-you count on a phone. So a default button is 32px tall wherever it sits, and the project picker's row in the desktop sidebar and a Settings › Notifications row are each 1px shorter.

- **Say each sidebar row's status in words, not only by its dot's colour** (MMR-807). A screen reader now hears the status of every project, initiative, and phase row in the console sidebar, for example "initiative MMR-1 0/3, Ready", where before a ready initiative and a blocked one read the same. Home's row, which draws no dot, is unchanged. A project row with nothing needing you no longer carries a stray space before the status.

- **Say each project's status in words in the project switcher, not only by its dot's colour** (MMR-808). A screen reader now hears every switcher row's status, for example "MMR Mimir, In progress", and an archived project's row and button end with "Archived". The switcher button says the current project's status too.

- **Tab no longer stops on the project switcher's list** (MMR-809). In a list long enough to scroll, Chromium-based browsers made the list itself an unnamed Tab stop; Tab from the switcher's search box now goes straight to _+ New project_.

- **The delivery page’s sidebar rings its phase** (MMR-817). While a delivery's page is open, the project sidebar rings the phase the delivery belongs to, so the page shows where the run sits in its project. When the delivery is gone, the ring goes back to the project, and the next page does not keep it.

- **A project remote read back can be written back** (MMR-827). A project stores its remote as `host/path`, such as `github.com/owner/repo`, and every read returns that form, but setting it, as in `mimir update KEY --remote github.com/owner/repo` or saving the console's project edit sheet unchanged, was refused with "not a Git remote". Creating or updating a project now takes the stored form as well as a clone URL, lowercases its host, and drops a trailing `/` or `.git`, so a remote edited in place saves. Sending a project's remote back exactly as read is no change, even for one stored before these rules, so a client that saves every field is not refused. A local path such as `../upstream/repo` or `~/src/repo` is still refused, and a clone whose origin is a local path still does not bind by remote.
- **A remote whose host starts with `.`, `~`, `$`, or `-`, a `file://` URL with a host, or a remote holding a NUL, is refused** (MMR-827). Such a remote, like `https://.github.com/o/r`, was stored as a value that reads as a local path, and an origin of `file://localhost/srv/r.git` read as the network remote `localhost/srv/r`, so `mimir bind` could record it on the project. A remote holding a NUL was refused by a PostgreSQL store with a database error instead of a validation one. All are now refused as not a remote, and a clone with such an origin no longer binds by remote.

- **Counts in a row list line up whether or not a row opens a list** (MMR-753). In a list of count rows, such as Home's _When you have a minute_, a row that opens nothing drew its count further right than the rows that do, because it had no chevron. It now keeps the chevron's space empty, so every count shares one right edge.

- **Fix the gap above the console's _Needs you_ deck when a block sits above it** (MMR-833). On Home, while the card that offers to turn on notifications shows, _Needs you_ or its "Nothing needs you." line sat right under the card. It now sits 32px below, the space between feed sections. A feed card list placed after another block now gets the same space. Pages where the deck or list comes first keep their spacing.

- **Keep Home's notifications card up until this browser is on, and start a new subscription with every kind on** (MMR-834). A Turn on from the card whose permission ends denied now stays on the card, says notifications are blocked in this browser, and links to Settings › Notifications, instead of leaving without a word. A Turn on no longer carries the muted kinds of a local record that an earlier host on the same origin left, or that this host no longer lists, so the new subscription notifies every kind. One the host still lists keeps the kinds its row holds, including a choice made since on another device.

- **Fix Home's _Ready to start_ opening more tasks than it counts** (MMR-792). The row counts the groomed tasks that can start now, but its door opened the Tasks list's _Ready_ preset, which also listed ready tasks still to groom, the ones _To groom_ already counts. The preset, now named _Ready to start_, lists the groomed ready tasks alone, so its count equals the row's, and it and _To groom_ never list the same task. `?show=ready` links keep working.

- Change the console project edit sheet's Remote help to name both forms it accepts, a clone URL or `host/path` such as `github.com/owner/repo`, since the stored form shown in the field now saves as it is (MMR-828).

- **Keep the console's edit sheets honest when the connection drops mid-Save** (MMR-796). In the task, initiative, phase, and project edit sheets, a write that Save reaches after the browser goes offline is no longer held to send on reconnect. It fails at once, its field says "you're offline", and the footer names what saved and what didn't, so nothing sends without another Save. Save now closes the sheet only once the record has been read back. When that read fails, or waits for the connection, the sheet stays open and says the page didn't refresh, and Save never stays busy waiting for a reconnect. Edit in a record's More is off while the browser is offline and until the record has read back a change the sheet saved, and it opens on the newest record the console has read, so reopening it never starts from the old values.

- Fix the console's invalid edge on two controls: a multiple-choice combobox keeps its blocked edge under the pointer, and a select inside an invalid field shows the blocked edge instead of its resting one.

- Fix a delivery's since read (`mimir get KEY-dN --since`) so a second join recorded while the task is already a member keeps the first membership span, instead of leaving it open with no end (MMR-822). Only an imported delivery history can hold such a join; the verbs refuse it.

- **Set a new task's size and priority with the same control the edit sheet uses** (MMR-795). Under _Signals_ in the console's _New task_ and _Promote seed_ sheets, Size (None, Small, Medium, Large) and Priority (None, then `p0` to `p3`) are now full-width segmented controls that select with the accent, as _Edit task_ draws them, instead of small pills that showed sizes as S, M, and L. Choose None to clear a value you picked. _Signals_ itself now opens from a group heading marked optional, as _Advanced_ does in _Launch in T3_.

- **Return focus to the button that ran a refused _Clear stop_, after a click in Safari** (MMR-789). In the console's _Needs you_ deck and list, a click in macOS Safari does not focus the button it presses. A refused _Clear stop_ then sent focus to whatever held it before the click, when the operator had moved focus into the same card while the write was in flight. Focus now returns to the card's _Clear stop_ or its preview's footer action, whichever ran the write, while focus is still in that card or its preview.

- Fix the console's Form sheets (the edit sheets, New task, and Launch in T3) so a Tab onto a field below the view scrolls the body to a clean rest with the field above hidden whole, instead of leaving it where the browser centred the field, with the control above showing under the header without its label (MMR-832).

- **Keep Stop's red edge on a selected Now card** (MMR-805). On a project, initiative, or phase Work tab, a Now card that carries its running agent's Stop now keeps Stop's red hairline while the card's preview is open. Before, the edge turned grey and only the stop glyph stayed red. The card's outline buttons still step their edge up on the selected card.

- Fix the console's Home when every project is archived: it says so and links to the archived projects on the Projects page, beside New project, where before it offered no way to reach them.

- **Keep keyboard focus on a scoped Work tab's agent run when its Stop leaves or moves** (MMR-806). When the run turns to stopping or ends while Stop's confirm is open, closing the confirm now returns focus to the run's Now card, else its row, else Now's head, instead of the page body. A focused Stop that leaves hands focus on the same way, or to the page's main region when Now leaves with it. When the card cap moves the run between its card and its own row, focus follows Stop to its new place, also while the run's card is previewed.

- **Keep the card preview's footer whole at a large text size** (MMR-762). On a short screen, such as a landscape phone at 200% text, a long title used to push Open and the card's action out of the console's preview. When the header would leave the details too little room, the header now scrolls with them, and the footer stays whole and reachable. The title is never cut short.

- Fix the console's delivery Journal and seed Timeline drawing a second hairline under their tab row (MMR-847). A thread of days draws its top rule only when something sits above it: the task Timeline's note composer, or a delivery's frozen journal link.

- Fix the console's New task and Promote seed sending their dependency write on reconnect when the connection dropped while the task was being created: the write now refuses while offline, New task's sheet says the task was created without its dependencies and Retry deps adds them once back online, and Promote's recap says its dependencies didn't attach (MMR-845).

- **Keep a record's Edit off until a Save reads back, even after leaving its page.** In the task, initiative, phase, and project edit sheets, Edit in a record's More now stays off from a Save's first write until the record has read back, so leaving the page mid-Save and returning no longer opens the sheet on the old values. Edit no longer stays off on a record once the console's cached read of it is dropped and read again (MMR-842).

- Fix the console's preview panel overlapping the lines of its reason and fact values at 200% text (MMR-839). Their line heights now grow with the text size, as do the desktop Close's glyph and its offset from the edge; at the usual text size the panel looks as before.

- Fix the console's Filter sheet raising a "ResizeObserver loop completed with undelivered notifications" error on a phone at large text sizes (MMR-848). The sheet still ends its first view a field gap below the last field that fits whole.

- **Fix a Form sheet field the keyboard focuses while a PageDown or Space scroll is still moving** (MMR-838). The field no longer ends up with its label under the header. When the scroll settles, the body moves to the nearest rest that shows the whole field.

- Fix the console's Form sheet leaving a block cut under its header when a fold closes with the body scrolled to its end (MMR-843). The browser clamps the scroll to the shorter end, and the body now moves it to its end rest, following the fold as it closes.

- Fix the console's New task drawing its home, Depends on, and tags in controls unlike the rest of the form (MMR-846). The field that chooses where the task goes is now Parent, Edit task's parent picker; New task opened in a project names that project in its context line and offers no Project field, since a task never moves to another project (only the jump palette outside any project still asks for one). Depends on is a labelled field of task chips with no placeholder, and Tags is Edit task's tag field. While Create runs, these fields hold as the rest of the form does, so a dependency removed mid-create is no longer still attached, and Retry deps adds the dependencies to the created task even when the form's Parent no longer resolves.

## v0.30.0 - 2026-11-18

### Breaking Changes

- Add optional `decide --detail "N: text"` (repeatable, also MCP `detail`) and aligned `option_details` on every decision read. Store and transfer schemas advance to 22 and 15.

### Migration

**Affected surface.** Engine `decide` inputs, decision read records, and store exports.

**Why.** An option can carry context without changing its concise answer text.

**Before and after.** Decision records gain required `option_details`, an aligned list of nonblank text or null. Engine `decide` accepts the list optionally. Exports carry null when no option has a detail.

**Steps.** Add the aligned list to decision fixtures and consumers that construct records. Upgrade the store owner to apply migration 0022. Existing commands need no changes.

**Validation.** Record a decision with `--detail "2: Context"`, then check that `get` pairs the detail with option 2 and that export/import preserves it.

### Features

- Add the decisions walkthrough to the console: open `?mode=decisions` on a delivery page, or on a project page for its decisions with no delivery, to answer each provisional decision on its own screen with the agent's reasoning, keep or change the answer with an optional note, check the answers, and send them together. Unsent answers are kept in the browser, and one Send wakes the delivery's T3 thread once when any answer overturns.

- Add the operator notifier to the host: after writes it compares the needs-you set and logs one `needs_you_event` line for each record that enters the set, which is a stopped delivery, a task that needs answers or is blocked on the operator, or a group of provisional decisions (per delivery, or per project when they name none). An entry is withheld only when console writes alone are behind its check. No channel delivers events yet.

- Open the decisions walkthrough from links: each project group in the Needs you popover and on the review page links, under its heading, to one walkthrough for each delivery with a decision waiting and one for decisions with no delivery, and a delivery page links to its own above its decisions. Close then returns you to the page you came from. The link back to the page shows the walkthrough's own page without stacking another history entry, and the link to the next set replaces the walkthrough instead of stacking another.

- Show an option's detail under its text in the console decisions walkthrough: dim, line breaks kept, clamped to two lines (three at `md` and up) until the option is selected. Tapping anywhere on the option's row, its detail included, selects it. The detail stays out of the radio's name, which is the option's text and its flags, and `aria-describedby` carries the detail.
- Fix the walkthrough's radio name for a flagged option, which ran the option's text into its flag; it now reads after a comma, as in "Remove, Agent recommends".

### Fixes

- Change the console sidebar so each finished initiative inside the "finished initiatives" fold starts collapsed to its own row. A toggle beside it shows its phases, and it opens on its own when the page you are on sits inside it.

## v0.29.0 - 2026-11-17

### Breaking Changes

- **Stage a task whose code is accepted on its branch but not yet on `main`** (MMR-675). `mimir stage <id>` and the MCP `stage` tool move a task from `under_review` to the new `staged` status; any other task is refused, with a pointer to `submit` when it is `todo`, `queued`, or `in_progress`. A staged task keeps its handles, leaves `next`, counts as work in flight, and is chased by `stale`. It finishes with `done`, goes back to `in_progress` with `return`, or ends with `abandon`. `list --status staged` selects it. In a phase or initiative, `staged` reads just below `under_review`, so a phase whose remaining tasks are all staged reads `staged`. A dependent of a staged task still reads `awaiting`. The console shows a green `staged` badge, offers **Stage** on a task in review, and lists a staged task in _Now_ as _Staged · submitted 2h ago_, timed from its latest submit like a review.
- **Schema version 14 admits the `staged` status** (MMR-675). A SQLite store, a local CLI's included, migrates to schema 14 when it is opened, and the host's Postgres store migrates at host startup. Older binaries then refuse the store, so rolling back past this release needs a restore from a backup taken before the upgrade. Transfer version 8 carries staged tasks, and older releases refuse it. Later entries in this section raise the transfer version further: this release's `mimir store export` writes version 14, and it imports versions 1 to 14.

### Migration

**Affected surface.** Engine clients and scripts that read a task's `lifecycle` or status word, and a host serving clients of this release.

**Why.** The Engine contract gains the `stage` method and the `staged` value in the lifecycle and status vocabularies. A reader that switches over a closed list of statuses meets a value it does not know. Earlier CLIs are such readers: their table output fails on a `staged` task. `MIN_CLIENT` rises to `0.29.0-next`, so a host of this release refuses them with the update to run. From this release on, the CLI renders a status word it does not know instead of failing.

**Before and after.**

```json
{ "lifecycle": "under_review", "status": "under_review" }
{ "lifecycle": "staged", "status": "staged" }
```

**Steps.**

1. Update the host before its clients, as for every Engine change.
2. Update every CLI paired with that host to this release; the host refuses an older one and names the update.
3. In scripts that branch on a task's status, treat `staged` as live, non-terminal work.

**Validation.** Run `mimir stage <id>` on a task under review, then `mimir get <id>` and check that it reads `staged`.

- **Add delivery records (MMR-676).** Record a phase attempt with `create delivery --phase`, read it with `deliveries` or `get KEY-dN`, and replace its terms with `update`. Both stores preserve delivery records, history, and sequence allocation through export and import.

### Migration

**Affected surface.** Engine and tRPC consumers, CLI and MCP command descriptors, store schema 15, and transfer schema 9.

**Why.** Deliveries are project-anchored records with their own identities and terms.

**Before and after.** The Engine gains `deliveryCreate`, `getDelivery`, `deliveries`, and `deliveryUpdate`. `deliveryCreate` takes the `phase` and no `project`: the delivery belongs to the phase's project. Node verbs now refuse a `KEY-dN` id as a validation error. Transfer documents gain deliveries and the delivery counter.

**Steps.** Update the host before its clients. Host startup migrates hosted stores; local SQLite stores migrate on open. Regenerate Engine adapters and transfer readers against the new schemas.

**Validation.** Create a phase and delivery, read and update the delivery, then export and import into a throwaway store.

- **Reserve tasks with delivery membership (MMR-682).** Delivery creation sweeps eligible tasks or selects repeated `--task` ids. Join and leave with `update --delivery`. Queue, move, done, staged leave, and staged abandon enforce the reservation: `done` refuses a member, which finishes when its delivery lands. Reopen clears a task's delivery reference. Import refuses, and doctor reports, a delivery reference no verb produces. Task and delivery reads expose membership and its ordered history.

### Migration

**Affected surface.** Engine, tRPC, CLI and MCP descriptors, store schema 16, and transfer schema 10.

**Why.** Membership reserves unclaimed work for one delivery.

**Before and after.** Tasks gain nullable `delivery`, delivery views gain `members`, and delivery creation accepts optional `tasks`. Creation now joins eligible phase tasks by default. `done` on a member now refuses; leave first with `update <task> --delivery none` to finish it alone.

**Steps.** Update the host before its clients. Stores migrate on open or host startup. Regenerate Engine adapters against the new snapshot.

**Validation.** Create a delivery with phase tasks, leave and rejoin a task, verify queue refusal, and round-trip members through export and import.

- **Deliver and release an attempt (MMR-683).** Delivery ids accept start, block, unblock, park, unpark, submit, return, and abandon. Land completes every staged member in one transaction; abandon releases live members back to unclaimed todo work while preserving their holds. Delivery history records lifecycle, hold, and release events.

### Migration

**Affected surface.** Engine, tRPC, CLI and MCP.

**Why.** One milestone lands or releases all of an attempt's work atomically.

**Before and after.** The Engine gains nine delivery verb methods. Existing task verbs dispatch delivery ids to those methods. Delivery reasons are required for block, park, and abandon, and recorded in the delivery history; a blank return reason records none. Task start handles and block --on are refused on deliveries. Each delivery verb's help and MCP description names its own delivery transition and reason policy, and its id argument names `KEY-dN`. A task-only verb (queue, unqueue, stage, done, reopen, archive, unarchive) refuses a `KEY-dN` before checking its own inputs, with `done` naming `land` and the rest listing the delivery verbs.

**Steps.** Update the host before clients and regenerate Engine adapters from the contract snapshot.

**Validation.** Start and submit a delivery, stage its members, and land it. Abandon another delivery and confirm its members return to todo with their holds preserved.

- **Apply delivery board rules (MMR-684).** Board-wide next excludes delivery members; next --delivery lists an attempt's ready members in rank order. A submitted or staged prerequisite settles a direct dependency only for another member of the same live delivery, even when held. Blocking follows the same rule.

### Migration

**Affected surface.** Engine, tRPC, CLI and MCP next reads.

**Why.** Reserved delivery work belongs to its attempt's queue, and review on the shared branch unlocks its dependents.

**Before and after.** Engine next gains optional delivery. Board-wide next omits members; next --delivery KEY-dN selects ready members. Dependencies remain advisory; start stays ungated.

**Steps.** Update the host before clients and regenerate adapters from the contract snapshot. Use next --delivery to select work in an attempt.

**Validation.** Submit a prerequisite shared with a dependent in one delivery. Confirm the dependent appears in next --delivery and is absent from board-wide next.

- **Record provisional answers as decisions (MMR-677).** `decide` records a question the agent answered without stopping, with its options, recommendation, answer taken, and class. `update KEY-qN` links the tasks built on it and its delivery, `confirm` and `overturn` settle it, and `get KEY-qN` reads the whole record. Overturn annotates every linked task in the same transaction. A task's `get` lists its linked decisions.
- **Delivery and decision records show times in your zone (MMR-677).** `get KEY-dN` and `get KEY-qN` records print `created_at`, `updated_at`, and history times in the caller's zone, as task records do. `json` and `jsonl` keep ISO instants.

### Migration

**Affected surface.** Engine, tRPC, CLI, MCP, store schema and transfer documents.

**Why.** Provisional answers need durable records that the operator can settle.

**Before and after.** Engine gains `decide`, `getDecision`, `decisionUpdate`, `confirm`, and `overturn`. Task `get` gains `decisions`. Store schema 17 adds decisions, links, history and a project counter. Export schema 11 carries decisions; older exports default to no decisions.

**Steps.** Upgrade the host before clients and regenerate Engine adapters from the contract snapshot. Reopen local stores to migrate them.

**Validation.** Record a decision, link a task, read both, and confirm or overturn the answer. Check that an overturn annotates all linked tasks and terminal decisions refuse writes.

- **Read decisions and cap filters (MMR-690).** Add `decisions` to CLI and MCP and `decisions` to Engine and tRPC. Read provisional decisions by default, filter by lifecycle, alternative classes, delivery, and linked non-abandoned tasks, in decision sequence order.
- **Count provisional decisions in overview (MMR-690).** Show every provisional decision in the project, including those outside the cap subset.

### Migration

**Affected surface.** Engine, tRPC, CLI, MCP, and overview reports.

**Why.** Decision reads and the cap query need a shared contract across transports.

**Before and after.** Engine gains `decisions`. Overview gains `provisionalDecisions` in Engine and `provisional_decisions` in CLI and MCP JSON. No store migration is required.

**Steps.** Upgrade the host before clients. Regenerate Engine adapters from the contract snapshot and add the provisional count to overview fixtures.

**Validation.** Run `decisions --class product --class architecture --linked` and compare overview's provisional count with the unfiltered default `decisions` total.

- **Add checklist items on tasks (MMR-678).** `item add <task> "text"` adds an open numbered item to a task, `item check <task> N` marks it done, and `item drop <task> N "reason"` marks it as not to be done. Checked and dropped items are final. Each subcommand returns the task's whole checklist, and the MCP tools are `item_add`, `item_check`, and `item_drop`.
- **Show items on a task's `get`.** `get <task>` carries `items` in `json` and `jsonl`, shows a count by state in `records`, and `--col items` lists each item. Items are allowed on a task in any status and gate nothing.
- **Carry items in the store export.** The transfer document is schema version 12 and holds `checklist_items`; import refuses an item that breaks a checklist rule, and `doctor` reports it as `invalid-checklist-item`. Migration 0018 adds the `checklist_item` table.

### Migration

**Affected surface.** Engine and tRPC clients, the CLI and MCP surface, the store schema, and store export and import.

**Why.** A task needs a list of small follow-ups that can be checked off, which annotations and child tasks cannot give.

**Before and after.** Engine gains `itemAdd`, `itemCheck`, and `itemDrop`, and a task's `getNode` carries `items`. The store schema moves to version 18, and the transfer document to version 12. An export of version 11 or older imports with no items.

**Steps.**

1. Upgrade the host before its clients, so the store reaches schema 18 first.
2. Regenerate Engine adapters from the contract snapshot.
3. Before upgrading, keep an export taken with your current binary if an older binary may need to read it. This release writes transfer version 14, which older binaries refuse, and importing an old backup with this build does not change that.

**Validation.** Run `mimir item add <task> "text"`, then `mimir get <task> --col items`, and `mimir doctor`; the doctor reports no `invalid-checklist-item` finding.

- **Add known limitations and declined findings on a delivery (MMR-691).** `limitation KEY-dN "text"` records an edge case a delivery ships knowingly, and `decline KEY-dN "finding" "reason"` (or `--reason`) records a review finding it chose not to act on. Entries are numbered together per delivery, never edited, and accepted in any delivery lifecycle. The MCP tools are `limitation` and `decline`.
- **Show them on `get KEY-dN`.** `json` and `jsonl` always carry `limitations`, `declined`, and `journal`, and `records` prints each non-empty list and a `journal` line.
- **Let a Scratchpad be a delivery's run journal.** `scratch create --link KEY-dN` and `scratch update --link KEY-dN` take one delivery id. Freeze names the delivery on the artifact and links every task that was ever a member. Scratchpad and artifact views carry `delivery`, and a delivery has at most one live pad.
- **Carry them in the store export.** The transfer document is schema version 13 and holds `delivery_findings` and the `delivery` of pads and artifacts. Import refuses, and `doctor` reports as `invalid-delivery-finding` or `invalid-run-journal`, an entry or journal reference that breaks a rule. Migration 0019 adds the `delivery_finding` table and the `delivery` columns.

### Migration

**Affected surface.** Engine and tRPC clients, the CLI and MCP surface, the store schema, and store export and import.

**Why.** A build's delivery needs a record of what it ships knowingly and what it declined, and a run journal that outlives the delivery.

**Before and after.** Engine gains `deliveryLimitation` and `deliveryDecline`; `getDelivery` carries `limitations`, `declined`, and `journal`; and scratchpad and artifact views carry `delivery`. The store schema moves to version 19, and the transfer document to version 13. An export of version 12 or older imports with no entries and no journal delivery.

**Steps.**

1. Upgrade the host before its clients, so the store reaches schema 19 first.
2. Regenerate Engine adapters from the contract snapshot, and read the new `delivery` field on scratchpad and artifact views.
3. Before upgrading, keep an export taken with your current binary if an older binary may need to read it. This release writes transfer version 14, which older binaries refuse, and importing an old backup with this build does not change that.

**Validation.** Run `mimir limitation <delivery> "text"`, then `mimir get <delivery> -f json`, and `mimir doctor`; the doctor reports no `invalid-delivery-finding` or `invalid-run-journal` finding.

- **Read what changed on a delivery with `get KEY-dN --since <instant>` (MMR-692).** The answer is `{ delivery, since, as_of, events }`: the delivery as `get` reads it, the cursors, and every event strictly after `since` (the delivery's history and lists, its members' transitions, notes, and checklist items while they were members, its decisions, and its frozen run journal), oldest first. Each event has an `id` and the fields `at`, `record`, `kind`, `task`, `number`, `from`, `to`, `reason`, and `text`. Pass `as_of`, which lags the clock by 5 seconds, as the next `--since` and drop ids already seen.
- **Accept `--since` only on a delivery id.** On any other id it is a usage error that names the list reads (`list`, `next`, `artifacts`, `seeds`) whose `--at-or-after` windows a list. The retired `--since` stays retired on every other command, and a value that is not a zoned ISO 8601 instant whose UTC year is 0100 to 9999 is a usage error before the store opens. The MCP `get` tool takes `since` with the same rule.

### Migration

**Affected surface.** Engine and tRPC clients, and the CLI and MCP `get` surface.

**Why.** An orchestrator's heartbeat and an agent before close-out need what changed on a delivery since their last look, without storing a cursor in Mimir.

**Before and after.** Engine gains the query `deliverySince({ id, since })`, and `get` gains `--since` and the MCP `since` input. Nothing is stored. Store migration 0020 adds four indexes the read searches by (`artifact(delivery)`, `decision(delivery)`, and two on `decision_history`) and changes no row, so the store migrates forward on first open. `--since` on a command other than `get KEY-dN` still fails as it did.

**Steps.**

1. Upgrade the host before its clients (it migrates its store to schema version 20 on start), so a remote client's `deliverySince` has a server to answer it.
2. Regenerate Engine adapters from the contract snapshot.
3. Poll with `get KEY-dN --since <instant> -f json`, pass each answer's `as_of` back, and drop events whose `id` you have seen.

**Validation.** Run `mimir get <delivery> --since 2000-01-01T00:00:00Z -f json` and see the delivery's events; run it again with the answer's `as_of` and see the overlap with the same ids.

- **Link a delivery's follow-up tasks and seeds (MMR-693).** `update KEY-dN --follow-up ID` and `--unfollow-up ID` repeat and work in any lifecycle. Tasks stay on the delivery's board; seeds may be cross-board. `get` and update echoes carry the standing `follow_ups`; since reads include `follow_up` events. Archived projects hide linked records and events.
- **Preserve link history in transfer.** Migration 0021 adds `delivery_follow_up`; export version 14 carries retained link rows. Import and doctor validate references, standing uniqueness, and canonical timestamps.

### Migration

**Affected surface.** Engine and tRPC clients, CLI and MCP output, store schema,
and store export and import.

**Why.** A delivery links work it gave rise to, including follow-ups filed after
landing, and retains the history of those links.

**Before and after.** `deliveryUpdate` now returns the detail view, `get` carries
`follow_ups`, and delivery events admit `follow_up`. Store migration 0021 adds
the link table; export version 14 carries its rows. Older exports import without
links. The current unreleased version window remains `0.29.0-next`.

**Steps.** Upgrade the host before clients. Regenerate Engine adapters from the
contract snapshot. Read new exports with a binary that supports version 14.

**Validation.** Link a record with `update KEY-dN --follow-up ID`, inspect
`get KEY-dN -f json`, and run `doctor`.

- **Read delivery progress in the console (MMR-680).** Delivery pages show the stop reason, open decisions and answers taken, member progress, follow-up checklists, known limitations, declined findings, and recent journal entries. Phase pages link their live deliveries.

### Migration

**Affected surface.** The console Engine namespace and its tRPC contract.

**Why.** Operators need a read-only view of a delivery’s progress and pending decisions.

**Before and after.** The additive `console.deliveryPage` and
`console.phaseDeliveries` reads assemble read-only delivery pages and cards.

**Steps.** Upgrade the host before clients. Regenerate Engine adapters from the
contract snapshot when maintaining an adapter.

**Validation.** Open a delivery at `/p/KEY/dN` or follow its card from a phase.

- **Include decisions and stopped deliveries in Needs you (MMR-694).** The console uses one ordered set and count across review, alerts, focus queues, and work pages.

### Migration

**Affected surface.** Console Engine reports and their tRPC contract.

**Why.** Stopped deliveries and provisional decisions also wait on the operator.

**Before and after.** Review `decisions` becomes `needsYou`, project counts use
`needsYou`, and review groups and work reports carry tagged `delivery`,
`decision`, and `task` rows. The focus queue carries `{ kind, id }` entries.

**Steps.** Upgrade the host before clients. Regenerate adapters from the contract
snapshot. MIN_CLIENT stays at the current minor’s floor.

**Validation.** Open review or a work page and check the Needs you set.

### Features

- Add the wake to the host: its console functions for clearing a delivery's stop, pausing, resuming, sending back, abandoning, or editing it, and for overturning one of its decisions, now send a short message to the delivery's T3 thread after the write saves, and answer whether the thread was told. Confirming a decision sends nothing. The delivery page that offers these actions comes in a later change.

- Answer provisional decisions from the console with Confirm, Take, or a required note. Delivery pages now offer Clear stop, Pause, Resume, and Abandon when legal, with refusal-safe dialogs and keyboard focus handoff.

## v0.28.0 - 2026-11-09

### Breaking Changes

- **A task in review shows and sorts by when it was submitted** (MMR-618). Its _Now_ row in the console reads _In review · submitted 2h ago_, timed from its latest move into review, so a task sent back and resubmitted counts from the resubmit. The review page lists _Now_ by each row's latest move: a review's submit time, otherwise its start or reservation time. A task that ran for days and was just submitted now sorts near the top instead of near the bottom. The work page and review reports' `now` rows gain `submittedAt`, the time of the latest submit for a task under review and `null` for a queued or in-progress task. `startedAt` keeps its meaning.

### Migration

**Affected surface.** Engine clients that read the work page or review report's `now` rows, and a host serving a console of this release.

**Why.** The new `submittedAt` output field changes the Engine contract. The change is additive, so an older client ignores the field.

**Before and after.**

```json
{ "startedAt": "2026-10-01T09:00:00.000Z", "task": { "status": "under_review" } }
{ "startedAt": "2026-10-01T09:00:00.000Z", "submittedAt": "2026-10-03T17:00:00.000Z", "task": { "status": "under_review" } }
```

**Steps.**

1. Update the host before its clients, as for every Engine change.

**Validation.** Open the console's review page and check that a task under review reads _In review · submitted_ with the time it was last submitted.

### Features

- **`queue` and `start` record the T3 thread they run in** (MMR-623). When the shell carries a nonblank `T3CODE_THREAD_ID`, an omitted main harness and session fill as `t3` and that thread id, so the task points at the T3 thread you resume rather than the agent session T3 wraps. T3 wins over every agent detected under it, including agents started from inside the thread that otherwise fill nothing and report multiple harnesses. When `T3CODE_THREAD_ID` is nonblank, the skill tells the agent to pass `--harness t3 --session "$T3CODE_THREAD_ID"`. Passed flags keep their existing rule: `--harness claude` inside T3 records no session. T3 0.1.6 sets the variable only for its Claude threads, so a Codex thread in T3 still records `codex` and its own thread id.

- **The host console connects to T3 Code** (MMR-624). Set `MIMIR_T3_URL` to a T3 Code server's origin and the Devices page shows a T3 Code card: **Connect T3** signs in on T3's own screen, and the card reports the connection's server and expiry, an expired or refused connection with **Reconnect T3**, an unreachable T3, or the setting that is missing. The connection's token is stored encrypted under a new secret key, `MIMIR_SECRET_KEY` or `MIMIR_SECRET_KEY_FILE`, which never enters the store; setting both refuses startup. The integration also needs `MIMIR_HOSTS` and, unless the console is used only on loopback, an HTTPS `MIMIR_URL`. A problem with any of these logs a warning at startup and keeps the integration off without stopping the host. Without `MIMIR_T3_URL`, nothing changes.
- **Schema version 12 stores host secrets** (MMR-624). A SQLite store, a local CLI's included, migrates to schema 12 when it is opened, and the host's Postgres store migrates at host startup. Older binaries then refuse the store, so rolling back past this release needs a restore from a backup taken before the upgrade. Export and import skip the new table, so a board transfer never carries a credential.

- **Launch a T3 Code thread from a task** (MMR-625). With T3 connected, a ready task's page shows **Launch on <system>** beside Start. One click creates a thread on that T3 system with the task's defaults: the T3 project's default model (else the last one used for this project in this browser), each option's default, the last runtime mode used for this project when the provider still offers it, else the broadest the connection allows, and the system's default workspace. The thread's first message is `Work <id>.`, and the task is queued with `harness=t3`, the thread as its session, and the system's environment id as its host. The caret menu launches on another linked system or opens **Choose settings…** for the model, effort, runtime mode, workspace, branch, and plan mode. A retry after a lost reply reaches the same thread, and a task another session has already queued is refused rather than launched twice. Tasks with a T3 thread show **Open in T3** on their Now row and task page; it opens the thread in the T3 app through its `t3code://` link.
- **Starting a queued task keeps its host and branch** (MMR-625). A plain `start` of a queued task no longer clears the host and branch its reservation recorded, so a task queued for a T3 thread keeps its Open in T3 link once the agent starts it. A start that leaves the task with a worker still clears them, and a host or branch the start supplies still replaces the stored one.

- **`queue` and `start` record the T3 host inside a T3 thread** (MMR-627). When the main identity recorded is the shell's T3 thread and `T3CODE_ENVIRONMENT_ID` is nonblank, an omitted `--host` fills with that environment id, so a task an agent queues or starts by hand gets the console's Open in T3 link. This applies whether the shell filled the harness and session or the agent passed them. A passed `--host` wins, another harness or session fills no host, and without the variable no host is recorded. The skill tells agents in T3 to pass `--host "$T3CODE_ENVIRONMENT_ID"` when it is set.

- **Schema version 13 stores the host's agent runs** (MMR-630). A SQLite store, a local CLI's included, migrates to schema 13 when it is opened, and the host's Postgres store migrates at host startup. Older binaries then refuse the store, so rolling back past this release needs a restore from a backup taken before the upgrade. The new `runs` table holds one record per agent run and allows only one running run at a time. Export and import skip the table, and no command or tool reads it yet.

- Add `git` to the host image, and add the optional `MIMIR_GIT_CREDENTIALS_FILE` setting, which names a git credential-store file for cloning private project repositories. You can set it now: at startup the host checks the file and, when it is missing or unreadable, logs a warning that names the setting and keeps running. The host also gains the clone sync that agent runs use, which keeps one clone per project in `MIMIR_DATA_DIR`, with its files at `clones/<KEY>` and its git directory at `git/<KEY>`, fetched over HTTPS from the project's remote; the host syncs a project's clone before each agent run and creates none otherwise. Each credential is sent only to its own repository and is never copied into a clone, a URL, or the log. See [Clone private repositories](../../docs/guides/host-agents.md#clone-private-repositories).
- Change `MIMIR_DATA_DIR` to be the host's working directory for every backend, not only SQLite's. A Postgres host still writes nothing there at startup.

- Add Claude Code to the host image (MMR-632). The image installs the Claude Code 2.1.318 executable for amd64 and arm64, checked against its published checksum, and sets `MIMIR_AGENT_CLAUDE_PATH` to it. A `MIMIR_AGENT_CLAUDE_PATH` that is not an executable file turns agent runs off with a warning that names the setting.
- Add agent-run setup to the host (MMR-632). Set `MIMIR_AGENT_TOKEN_FILE` to a file holding a `claude setup-token` token to turn on agent runs. With it, `MIMIR_HOSTS` and a writable `MIMIR_DATA_DIR` are required. A missing or empty token file or a missing prerequisite logs a warning that names the setting and keeps the host running. See [Set up agent runs](../../docs/guides/host-agents.md#set-up-agent-runs).
- Add the agent-run tuning settings (MMR-632). `MIMIR_AGENT_DAILY_TOKENS`, `MIMIR_AGENT_RUN_TOKENS`, `MIMIR_AGENT_MAX_TURNS`, `MIMIR_AGENT_BUDGET_TIMEZONE`, and `MIMIR_AGENT_MODEL` set the daily token budget, a run's ceiling, its turns, the budget day's time zone, and the model. A bad value, a UTC offset as the time zone included, warns and falls back to its default.
- Add the agent runner and its daily token budget to the host (MMR-632). The host runs one agent run at a time against a `todo` task in a project with a remote, after it syncs the project's clone. Each run reserves `MIMIR_AGENT_RUN_TOKENS`, and the host refuses a run when the day's usage plus that reservation exceeds `MIMIR_AGENT_DAILY_TOKENS`, even when two runs start at once; the refusal names when the budget day resets. A run counts the tokens it processed on every model, is stopped when its estimate reaches its reservation, and leaves no transcript. See [Know what the token budget counts](../../docs/guides/host-agents.md#know-what-the-token-budget-counts).

- **Groom a task with an agent from the console** (MMR-633). With agent runs set up, a `todo` task's page shows a **Groom with agent** card above its description. One click starts an agent on the host that reads the task and the project's code, writes its findings as notes with evidence, and sets the task's grooming: groomed, or needs answers with each question and a recommended answer. It never changes a task's status or touches another task. The card shows the model, the day's token budget with the run's reservation, and the token file's age. While the run works, the card and the work page's Now show it with its token use. When a run cannot start, the card says why: the budget, with when it resets and the budget day's time zone; another run, with its task; a refused token, with the token file's age; a missing setting; a project with no remote; or Claude Code managed settings on the host, which the card names before any click. A run that fails, including a clone that does not sync, shows its outcome on the task. A run whose host stopped reporting blocks no start: the next start marks it interrupted. See [Set up agent runs](../../docs/guides/host-agents.md#set-up-agent-runs).

- **Stop a running agent run from the console** (MMR-635). The running Groom with agent card has a **Stop** button in its header, and the work page's Now row has a stop icon. Each opens a confirm that names the task and opens on **Keep running**. A stopped run finishes the step it is on and then stops, usually within seconds. The card reads **Stopping the agent** until the run closes, and then **You stopped this run**, with the tokens the run used. A stopped run is charged what it really used, not its reservation. If it has not stopped after 5 minutes, the host aborts it, and it counts its reservation or its streamed usage, whichever is larger. A run stopped before it reached the agent is charged nothing. Notes the agent already wrote stay on the task. **Stop** is offered only on a run this host is running and that is still reporting. If the run finishes or changes before the stop lands, the confirm says what happened instead. See [Set up agent runs](../../docs/guides/host-agents.md#set-up-agent-runs).

### Fixes

- **A remote with a bracketed host is now refused** (MMR-613). A scp-style remote with an IPv6 host, such as `git@[::1]:o/r`, was cut at the first `:` inside the brackets and stored as `[/:1]:o/r`, which is not the repository's identity, so two such remotes on one host could collide or fail to bind. Any remote whose host is in brackets, in the scp form or a URL such as `https://[::1]/o/r`, is now refused as "not a Git remote" when it is set, as the URL form with a port already was. A store that already holds a remote in the garbled form keeps it, and its export still imports, but a clone with that origin no longer binds to the project on its own: run `mimir bind KEY` in the clone, and clear the stored remote with `mimir update KEY --remote ""`.

- **An import refuses a hold reason on an open task with no hold** (MMR-621). A transfer document could give an open task `hold: none` with a `hold_reason`, and the task then read as unheld with a reason, a state no command writes. `mimir store import` now refuses that document with "node KEY-N.hold_reason must be null while the hold is none", as it already refused a `block_owner` on a task that is not blocked. A done or abandoned task with a leftover reason still imports, with the reason cleared. Earlier releases' import stored such a document as given, so a store that once imported one exports a document this release refuses: set that task's `hold_reason` to `null` in the document (the key is required). Parking and unparking the task before exporting also clears it, except on a queued task, which cannot be parked; the release moves the task to the bottom of the queue and drops its session.

- **The going-cold chip no longer reads as in progress** (MMR-620). The console's `⧗ stale` chip, on work-page rows, rows in _Needs you_, and a task page's signals, used the in-progress amber, so a stale ready, queued, or blocked task looked like work in flight. It now draws as a neutral chip in the secondary text colour, in both themes, and its tooltip reads "untouched in a while" instead of "in flight too long".

- **Stop priority and seed-kind chips reading as statuses** (MMR-626). In the console, a p0 priority chip and a `bug` seed used the blocked red, p1 and `idea` the in-progress amber, and `feature` the ready blue, so a p0 task looked blocked and an idea looked like work in flight. Priority chips now draw in neutral text that dims from p0 (brightest, semibold) to p3, and every seed kind draws as the same neutral chip, in both themes. The selected priority and kind in the new-task sheet and the seed capture use the same neutral selection as the size picker.

## v0.27.0 - 2026-11-03

### Breaking Changes

- **`mimir store upgrade`** (MMR-582). The command is removed and now fails as an unknown command. A SQLite store migrates whenever the CLI opens it, so `store upgrade` had nothing left to do. `store export` and `store import` stay.
- **A CLI whose `[store]` names Postgres** (MMR-582). A `backend = "postgres"` or a `url` in the CLI's `[store]` now makes every command that opens the local store fail with a config error that points to `mimir pair` and `docs/guides/move-to-a-host.md`. The host is the only Mimir program that opens Postgres; the CLI opens a SQLite store, or reaches a host.
- **Sandbox `snapshot-schema`, `restore`, `verify`, `upgrade`, `rehearse`, and `run`** (MMR-582). They served the Postgres snapshot rehearsal, which installed a candidate CLI against a restored snapshot that the CLI no longer opens, and they fail as unknown commands. The sandbox keeps disposable Postgres for the development host and `bun run test:postgres`.

### Migration

**Affected surface.** Scripts that run `mimir store upgrade`, CLI installs whose `config.toml` has `[store] backend = "postgres"` or `[store] url`, and sandbox runs of `snapshot-schema`, `restore`, `verify`, `upgrade`, `rehearse`, or `run`.

**Why.** The host owns the board and is the only program that opens Postgres, so the CLI never opens Postgres and has no command that migrates one.

**Before and after.**

```toml
# before: config.toml of a CLI that opens Postgres itself
[store]
backend = "postgres"
url = "postgres://user:secret@db.example.test/mimir"

# after: config.toml of a CLI paired with a host
[host]
url = "https://mimir.example.test"
```

**Steps.**

1. Run a host against the database that `[store] url` names; the host migrates it when it starts. `docs/guides/host.md` covers a host on Postgres.
2. Remove the `[store]` section from the CLI's `config.toml`, and delete any script line that runs `mimir store upgrade`.
3. Run `mimir pair` against that host. `docs/guides/move-to-a-host.md` walks through pairing.

**Validation.** Run `mimir doctor` and `mimir overview`. Both answer from the host.

- **Blank `--direction` and `--desc` text** (MMR-606). `mimir update` and the Engine refuse a `description` or `next` that is empty or only whitespace, and a seed's `description` too. The refusal is a `validation` error that leaves the stored text unchanged. A blank used to clear the field, and a script whose input file was missing or empty cleared a direction or description that Mimir keeps no earlier version of.
- **`--clear-direction` and `--clear-desc`** (MMR-606). Add the flags that clear a direction or a description. Each is accepted where its text flag is, and passing one with its text flag is a usage error. MCP takes `clear-direction: true` and `clear-desc: true`, and an Engine client sends `null`. The operator console sends `null` when a person saves an emptied editor, and the task edit form can now clear a description.

### Migration

**Affected surface.** Scripts that clear a direction or description with `--direction ""` or `--desc ""`, MCP callers that send a blank `direction` or `desc`, and Engine clients that send a blank `next` or `description`.

**Why.** Clearing prose destroys it for good, and a blank usually comes from an empty script input rather than a decision to clear. Making the clear its own flag turns that mistake into a refusal.

**Before and after.**

```sh
mimir update MMR-4 --direction ""
mimir update MMR-4 --clear-direction

mimir update MMR-7 --desc ""
mimir update MMR-7 --clear-desc
```

**Steps.**

1. Update the host before the clients. A client from before this change that sends a blank is refused, the text survives, and it cannot clear until it is updated. `MIN_CLIENT` does not change.
2. Replace `--direction ""` with `--clear-direction` and `--desc ""` with `--clear-desc` in each script.
3. Change MCP callers to send `clear-direction: true` or `clear-desc: true`. An Engine client sends `null` for `next` or `description`.

**Validation.** Run `mimir update <id> --direction ""` and check that it is refused with a hint that names `--clear-direction`, then run `mimir get <id>` after the clear flag and check that the field is gone.

- **A task under review is work in flight, not a decision** (MMR-615). The console's _Needs you_ no longer lists tasks under review: not on a work page, the review page, the top-bar alert and its popover, the project health strip, or the focus queue. A review shows in _Now_ as _In review_, and the task page keeps _Approve_ and _Send back…_ in its verdict block, without the attention hue. The review gate itself, such as a pull request's review request, asks for the operator when it needs them. The work page and review reports' needs-you `reason` drops `under_review`, and their `now` rows and in-flight counts include tasks under review.

### Migration

**Affected surface.** Engine clients that read the work page or review report and expect a needs-you or decision row with reason `under_review`, and workflows that rely on the console's _Needs you_ to tell the operator a review is waiting.

**Why.** A review gate is often settled without the operator, by automated reviewers and checks and then a merge by the agent that owns the task. Listing every review as a decision filled _Needs you_ with work that nothing asked the operator to move.

**Before and after.**

```text
Before: mimir submit MMR-9  → Needs you: MMR-9 · In review   (Approve · Send back…)
After:  mimir submit MMR-9  → Now:       MMR-9 · In review · started 2h ago
```

**Steps.**

1. Update the host before the clients. `MIN_CLIENT` does not change.
2. In an Engine client, read tasks under review from the work page or review report's `now` rows, and stop handling a needs-you `reason` of `under_review`.
3. Where the operator must review or merge, ask through the review gate, for example by requesting their review on the pull request.

**Validation.** Submit a task and check that the console lists it under _Now_ as _In review_ and not under _Needs you_, and that its task page still offers _Approve_ and _Send back…_.

### Features

- **The installer registers Mimir with Codex** (MMR-604). After it installs the binary, `install.sh` now runs `mimir mcp install` without `--agent`, so it registers the MCP server with Claude Code and Codex, skipping either one that is not installed. The server now speaks the protocol revision Codex opens with, so Codex lists and calls Mimir's tools. An installation made by an earlier installer registered Claude Code alone: run `mimir mcp install --agent codex` once to add Codex. When Codex already has a `mimir` server that `mcp install` did not register, the installer registers with neither agent; run `mimir mcp install --force` once to replace it. See [Install location](../../docs/guides/install-location.md).

- **The skill describes Mimir, not a delivery process** (MMR-608). The `mimir` skill states what each record, status, and verb claims and leaves which work to take, how follow-ups are routed, and how a session is organized to the user's and the project's own process. It no longer requires orienting before every request, preferring groomed work, holding one `in_progress` task per session, or filing every deferred follow-up as a task. It keeps what each claim means: `start` before the first edit, `done` only when verified, each transition recorded before the claim it makes is reported, a cancelled run's reservation released, `reopen` only to correct a wrong terminal call, a task's owner making its transitions and releasing or handing off work it stops, the finishing records in the order their data requires, what a Scratchpad and a `groomed` task are for, and that only a board's owners create its tasks. `submit` now means the work is ready for its review gate, and fixes made in response to that review need no status change. The skill loads when a request names a Mimir id or reads or changes the board, rather than at the start of every session.
- **The skill prefers the MCP tools** (MMR-608). When the Mimir MCP tools are available, the skill directs the agent to them instead of shell calls, and to the CLI when they are not, whether no server is configured or the server has disconnected. It names the machine-local commands that have no tool and stay on the CLI: `bind`, `pair`, `doctor`, `store`, `version`, `skills`, `self-update`, and `mcp`.

### Fixes

- **The skill's direction guidance** (MMR-605). The authoring reference now shows how to replace a container's `## Next` narrative from a file without clearing it when the file is missing or empty, and says where JSON reads carry the narrative: the `next` key of `get -f json`, and `direction` in `overview -f json`.

- **A blank project description reads as none** (MMR-607). `mimir create project --desc "   "` stored the whitespace, and `get`, `projects`, and the console showed a description of spaces. A project now treats a blank description as no description, as a task and a seed already do, and that includes projects already stored with one. A project description also reads back trimmed, like a task's.

- **A resume import accepts padded prose and remotes spelled as clone URLs** (MMR-609). A transfer document whose `## Next` text or task description had leading or trailing whitespace, or whose project remote was not in its stored form (such as `git@github.com:org/repo.git`), imported fresh, then refused to resume onto that same import with "already exists and differs from the transfer document". A resume now compares those fields as the target stores them, so a document always resumes onto its own fresh import. A present `## Next` with blank text still counts as present, and prose that truly differs is still refused. A store holding a project remote with a space in its path, such as `github.com/org/my repo`, can also now import its own export, where before it refused with "not a Git remote".

- **An imported seed's blank description reads as none, and a padded one trimmed** (MMR-611). A transfer document whose seed description was only whitespace, such as `'  '`, imported and read back as those spaces, while a seed written from the CLI stores no description at all. A seed description now reads the same either way: blank as none, and leading or trailing whitespace trimmed. A document with a padded seed description still resumes onto its own fresh import, and a seed description that truly differs is still refused.

- **A project remote that could not be stored is now refused, and the user part of a remote ends at its last `@`** (MMR-612). A remote whose host held `?`, `#`, or a backslash, such as `git@a?b.com:x` was accepted and stored, then refused as "not a Git remote" when the store imported its own export. Such a remote is now refused when it is set. A URL whose user part holds `?`, `#`, or a backslash, such as `https://a?b@c.com/x`, is refused too, since those characters end a URL's authority and the host it named was not the one Git uses. The user part of a remote now ends at its last `@`, as OpenSSH reads it, so a username that is an email address, as in `ssh://john.doe@example.com@gerrit.example.com:29418/project`, works and the host never holds `@`. A scp-style remote whose user part holds a `:`, such as `u:p@host.com:o/r`, is refused, since Git reads its host as `u`. Trailing whitespace of any kind before a stripped `/` or `.git`, as in `https://github.com/org/repo /`, is also dropped, so every stored remote imports from its own export. A store that already holds a remote in the old form keeps it; such a row may also stop matching its clone for binding until you correct it with `mimir update KEY --remote <url>`.

- **A task under review has its own status color in the console** (MMR-617). The `under_review` status dot, card border, chip, bar segment, and timeline marker were the same violet the console uses for decisions waiting on you, so a review in _Now_ looked like something you owed. Review is now chartreuse, between in-progress amber and done green, in both themes. Violet now marks only what waits on the operator.
- **A promoted seed's spawned-work line no longer reads as waiting on you** (MMR-617). On the seeds pages, "spawned MMR-118" was violet for every seed with spawned work. It is now plain text while that work is in flight, and violet only once the seed is ready to resolve.

- **Fix the faint going-cold count on the review page** (MMR-619). In the light theme, the per-project cold count in the review page's health strip was too faint to read against the page (2.49:1) and used the same gray as the `awaiting` status dot; in the dark theme it used nearly the same gray. It now uses the console's secondary text color in both themes.

- **A done or abandoned task no longer keeps its hold** (MMR-616). `done` and `abandon` on a blocked or parked task left the hold, its reason, and its block owner in place. The task still showed up in `--eq hold:blocked` and `--eq block_owner:you` filters, and `reopen` brought the old hold back. Both verbs now release the hold. The store's migration to schema 11 releases it on every task already closed this way, and `store import` does the same for an export written by an earlier version. The task's history still records the block.

## v0.26.0 - 2026-10-29

### Breaking Changes

- **`mimir serve`, `mimir service`, and the embedded console** (MMR-536). The `mimir` binary is now the CLI and the MCP server only. The console and the transitional `/api` are served by the host container `ghcr.io/dbtlr/mimir-host`; [`docs/guides/host.md`](../../docs/guides/host.md) covers running it. `serve` and `service` now fail as unknown commands with a hint to that guide, and the `--port`, `--no-hunt`, and `--store` flags go with them.
- **`mimir setup`** (MMR-536). It only installed the service and wrote `[serve] port`, and it now fails as an unknown command with a hint to the getting-started guide. The SQLite store is created on first use, and Postgres is configured in the `[store]` section.
- **The `[serve]` config section and `MIMIR_PORT` for the CLI** (MMR-536). A leftover `[serve]` section in a CLI config is ignored. The host keeps `MIMIR_PORT`, `MIMIR_URL`, and `MIMIR_HOSTS`.
- **Sandbox `service-verify` and `service-destroy`** (MMR-536). They exercised the service lifecycle, which no longer exists. The `service-verify` workflow and the `bun run assets` build step are gone with them.
- **`mimir self-update` no longer restarts a service** (MMR-536). It replaces the binary in place and keeps the installation receipt. Its JSON report drops the `restarted` and `restart_failed` fields, and it no longer writes the service event log.

### Migration

**Affected surface.** Scripts and habits that run `mimir serve`, `mimir service`, or `mimir setup`, pass `--port`, `--no-hunt`, or `--store`, set `[serve]` or `MIMIR_PORT` for the CLI, use the sandbox `service-verify` or `service-destroy` commands, or read `restarted` and `restart_failed` from the `self-update` JSON report.

**Why.** The console and the transitional `/api` now run in the host container `ghcr.io/dbtlr/mimir-host`, so the `mimir` binary no longer manages a service.

**Before and after.**

```sh
mimir serve
docker run ghcr.io/dbtlr/mimir-host
```

**Steps.**

1. Run the console from the `ghcr.io/dbtlr/mimir-host` container as [`docs/guides/host.md`](../../docs/guides/host.md) describes.
2. Drop `mimir setup`; the SQLite store is created on first use, and Postgres is configured in the `[store]` section.
3. Stop reading `restarted` and `restart_failed` from the `self-update` JSON report.

**Validation.** Run each script and check that no command fails as unknown; check that the host container serves the console.

- **The `/api` HTTP envelope** (MMR-541). The host no longer serves the resource-shaped `/api` routes, and the `@mimir/api` package, the console's `/api` client, and the `/api` entries in the PWA navigation denylist are gone. The console runs on server functions over the Engine, and remote clients use `/trpc`; every method on `/api` now answers `410` with a JSON `gone` refusal that names `/trpc`, so a stale probe fails instead of passing on the console's HTML. A store-backed health probe reads the Engine instead: `curl --fail --get <host>/trpc/projects --data-urlencode 'input={"json":{}}'` answers `200` with the project list. `/health` is unchanged and still does not query the store. See the [host guide](../../docs/guides/host.md#check-health).

### Migration

**Affected surface.** Clients, scripts, and health probes that call the host's `/api` routes.

**Why.** The console runs on server functions over the Engine, and remote clients use `/trpc`.

**Before and after.**

```sh
curl --fail <host>/api/projects
curl --fail --get <host>/trpc/projects --data-urlencode 'input={"json":{}}'
```

**Steps.**

1. Point remote clients at `/trpc`.
2. Replace a store-backed `/api` probe with the `/trpc/projects` call above; `/health` is unchanged and does not query the store.

**Validation.** The `/trpc/projects` probe answers `200` with the project list, and a stale `/api` call answers `410` naming `/trpc`.

- **Clones bind through git config** (MMR-544). A command that needs a default project now reads `mimir.project` from the clone's git config; an unbound clone matches its `origin` remote against project remotes and, on exactly one match, writes the binding to git config and prints one line naming the key and source. Several matches leave the clone unbound and say to run `mimir bind KEY`. Linked worktrees share the binding, and the MCP server resolves it from the directory it starts in. `mimir bind KEY` writes git config and records the clone's origin on a project with no remote; a bare `mimir bind` prints the bound key or exits non-zero with `unbound: run mimir bind KEY`. `.mimir.toml` is no longer read; `bind` notes when one is present and ignored.

### Migration

**Affected surface.** Clones that bind to a project through `.mimir.toml`.

**Why.** Binding through git config lets linked worktrees share one binding and lets an unbound clone bind itself from its `origin` remote.

**Before and after.**

```sh
# .mimir.toml names the project
mimir bind KEY
```

**Steps.**

1. Run `mimir bind KEY` in each clone; it writes `mimir.project` to git config and records the clone's origin on a project with no remote.
2. Remove the ignored `.mimir.toml`.

**Validation.** A bare `mimir bind` prints the bound key instead of exiting non-zero with `unbound: run mimir bind KEY`.

- **Failures print Loom's envelope** (MMR-555). With `-f json` or `-f jsonl`, a
  failure is `{"error":{"code","exitCode","message","hints"}}`, where `hints` is
  an array and `code` is kebab case (`not-found`, `usage`, `unknown-option`).
  Human formats print `mimir: <message>` and then each hint. Usage errors exit 2
  and domain refusals exit 1, as before.
- **`mimir version` replaces `--version`** (MMR-555). It prints the bare version.
- **`mimir skills install` replaces `mimir skill install`** (MMR-555). It installs
  into your home folder for every supported agent; `--agent claude|agents`
  chooses one and `--project` installs into the current repository.
  `--global`, `--local`, and `--agent codex` are gone.
- **A stricter parser** (MMR-555). Options go after the verb: `mimir -s MMR list`
  now fails, so write `mimir list -s MMR`. A single-value option given twice
  (`list -s A -s B`) and an extra positional (`get A-1 B-2`) now fail with exit 2
  instead of being ignored. Board reads name exactly one project, so `-s all` and
  `-p all` are retired; loop over `mimir projects -f ids`. Under `-f jsonl`,
  `status` and `overview` print one compact JSON document, not rows.

### Migration

**Affected surface.** Scripts that parse `-f json` or `-f jsonl` failures, pass options before the verb, repeat a single-value option, pass an extra positional, use `-s all` or `-p all`, read `status` or `overview` rows under `-f jsonl`, call `mimir --version`, or call `mimir skill install`.

**Why.** The CLI is now built on Loom, which fixes the parser, the error envelope, and the command names.

**Before and after.**

```sh
mimir -s MMR list
mimir --version
mimir skill install
mimir list -s MMR
mimir version
mimir skills install
```

**Steps.**

1. Move options after the verb, and remove repeated single-value options and extra positionals.
2. Replace `-s all` and `-p all` with a loop over `mimir projects -f ids`.
3. Read a failure as `{"error":{"code","exitCode","message","hints"}}`, with `hints` as an array and `code` in kebab case.
4. Read `status` and `overview` under `-f jsonl` as one compact JSON document.
5. Use `mimir version`, and `mimir skills install` with `--agent claude|agents` or `--project` in place of `--global`, `--local`, and `--agent codex`.

**Validation.** Run each script and check that no command exits 2 for a usage error.

- **Self-update uses channels and a version argument** (MMR-555). `mimir
  self-update --channel next` replaces `--next` and `MIMIR_NEXT=1`, and `mimir
  self-update <version>` replaces `--tag <tag>`; both old spellings are refused
  with the replacement named. It replaces only a binary that `install.sh` placed
  and that nothing has changed since, and `--check` reports without replacing.
- **The old `install.sh` environment variables on the Loom installer** (MMR-555).
  `MIMIR_INSTALL_DIR`, `MIMIR_VERSION`, and `MIMIR_NEXT` do nothing there; use
  `--dir`, the version argument, and `self-update --channel next`. The
  installer at the v0.25.0 tag keeps them for older versions.

### Migration

**Affected surface.** Scripts and installs that call `mimir self-update --next` or `--tag <tag>`, or that set `MIMIR_NEXT`, `MIMIR_INSTALL_DIR`, or `MIMIR_VERSION` for the Loom installer.

**Why.** Loom's installer and updater take channels, a version argument, and flags in place of environment variables.

**Before and after.**

```sh
mimir self-update --next
mimir self-update --tag 0.26.0-next.5
mimir self-update --channel next
mimir self-update 0.26.0-next.5
```

**Steps.**

1. Replace `--next` and `MIMIR_NEXT=1` with `--channel next`, and `--tag <tag>` with a version argument.
2. Pass `--dir <directory>` and a version argument to the Loom installer in place of `MIMIR_INSTALL_DIR`, `MIMIR_VERSION`, and `MIMIR_NEXT`; the installer at the v0.25.0 tag keeps them for older versions.
3. Run the Loom installer once on an existing install, as the "One reinstall after upgrading" entry describes, so `self-update` accepts it.

**Validation.** `mimir self-update --check` reports without replacing.

- **The CLI and MCP server run on Loom** (MMR-555). The `mimir` binary is now
  built from `packages/cli` with `loom build --release`, and the old hand-rolled
  CLI and MCP SDK server are gone. Commands, flags, and exit codes change in the
  ways the entries below list. `mimir mcp` serves MCP protocol revision
  2026-07-28 only, so older MCP clients cannot connect, and an existing Codex
  registration of mimir stops working until Codex supports that protocol
  (tracked upstream as LM-s39).
- **MCP tool names and inputs follow the commands** (MMR-555). A tool is named for
  its command path joined with `_` (`create_task`, `scratch_checkpoint`), and its
  inputs are the command's arguments and options by their kebab-case names
  (`worker-session`, `at-or-before`). A board read takes `scope` or the project
  the server's directory is bound to, and has no `all`. The `mimir` skill lists
  the verbs and flags; install it again with `mimir skills install`.

### Migration

**Affected surface.** MCP clients that connect to `mimir mcp`, the Codex registration of mimir, and callers of the old tool names and inputs.

**Why.** The MCP server now runs on Loom's MCP plugin, which serves MCP protocol revision 2026-07-28 only and names each tool for its command.

**Before and after.**

```sh
mimir skill install
mimir skills install
```

**Steps.**

1. Use an MCP client that supports protocol revision 2026-07-28; Codex stops working until it does (LM-s39).
2. Rename tool calls to the command path joined with `_` (`create_task`, `scratch_checkpoint`) and pass the command's kebab-case arguments and options (`worker-session`, `at-or-before`).
3. Pass `scope`, or run the server from a bound directory, for a board read; `all` is gone.
4. Install the `mimir` skill again with `mimir skills install`.

**Validation.** The client connects to `mimir mcp`, and a tool call such as `create_task` succeeds.

### Features

- A shared Engine contract with local and tRPC implementations of `getNode` and
  `done`. Engine timestamps are `Date` values; existing CLI and HTTP output keeps
  its current string timestamps.

- **Every read is an Engine method, local and remote** (MMR-516). The Engine and the host's `/trpc` now carry `next`, `list`, `projects`, `getArtifact`, `getSeed`, `status`, `tree`, `overview`, `artifacts`, `search`, `seeds`, `scratchList`, and `scratchGet` beside `getNode`. Every timestamp they return is a `Date`. Board reads require a project; only `projects` lists across projects. The CLI, MCP, and `/api` keep their current paths.

- **Every node write and uniform verb is an Engine method, local and remote** (MMR-517). The Engine and the host's `/trpc` now carry `create`, `update`, `updateProject`, `annotate`, `attach`, `depend`, `undepend`, `move`, `reorder`, `groom`, `tag`, and `untag`, plus the twelve uniform verbs (`start`, `submit`, `return`, `done`, `abandon`, `reopen`, `park`, `unpark`, `block`, `unblock`, `archive`, `unarchive`), which are derived from the operation facts. Each write answers with the written record (`tag` and `untag` with the ids and tags) and `Date` timestamps. The CLI, MCP, and `/api` keep their current paths.

- **Seed and Scratchpad writes are Engine methods, local and remote** (MMR-518). The Engine and the host's `/trpc` now carry `seedCreate`, `seedPromote`, `seedResolve`, `seedReject`, `seedPark`, `seedUnpark`, `seedUpdate`, `triage`, `scratchCreate`, `scratchUpdate`, `scratchCheckpoint`, `scratchAgendaAdd`, `scratchAgendaComplete`, `scratchAgendaSupersede`, `scratchFreeze`, and `scratchDiscard`. Scratchpad writes take their concurrency guard as a `Date`, and every timestamp they return is a `Date`. The CLI, MCP, and `/api` keep their current paths.

- **The console's composite views are Engine methods** (MMR-519). The Engine and the host's `/trpc` now carry a `console` namespace with `review`, `projectWork`, `nodeWork`, and `overview`, local and remote, with `Date` instants. `review` spans every active project; the others take a project key or container id. The HTTP routes and the Engine share one core assembly, and the host supplies the review page's finding counts through a findings provider on `LocalEngine`. The CLI and MCP register nothing for them, and `/api` keeps its current paths.

- **Container host integration slice** (MMR-529). The console runs as a TanStack Start SPA on Bun with a local SQLite store and the existing `/api` contract. A root Dockerfile builds the host runtime.

- The container host validates environment configuration, accepts Postgres connection URLs directly or from secret files, and migrates its store before serving. Image builds grant Postgres authority; development hosts use isolated SQLite or `bun run sandbox host <id>` for owned Postgres.

- The container host serves `/health` without querying the store, and Docker probes it with Bun using the configured port. The doctor endpoint reports the host store's record findings without CLI configuration diagnostics.

- **The host serves the Engine at `/trpc`** (MMR-532). Remote clients can read and complete work through the host's shared `LocalEngine` and store. The route inherits the host's Host allowlist and cross-origin write checks; device pairing and version gates remain pending.

- **Releases include a multi-architecture host image** (MMR-533). `ghcr.io/dbtlr/mimir-host` follows the CLI's release version. `next` and `latest` retain the highest verified prerelease and official version, respectively. GitHub Releases publish only after the image supports anonymous pulls for Linux amd64 and arm64. Pull requests build both architectures without pushing.

- **A guide and Compose example for the host container** (MMR-534). `docs/guides/host.md` covers running `ghcr.io/dbtlr/mimir-host` on Docker Desktop over SQLite and on a server against Postgres with the URL in a secret file, reaching it through `tailscale serve` or a reverse proxy, health, the host-first upgrade order for CLIs that share Postgres, and backups. `deploy/compose.yaml` runs the host on a loopback port, and `deploy/compose.postgres.yaml` adds a Postgres service.

- **The console's browsers, seed and artifact pages, and record health read the Engine** (MMR-540). The task, seed, and artifact browsers, the seed and artifact pages, the seed writes, and the record-health panel now run on the host's server functions instead of `/api`. A seed's page finds the tasks that name it as upstream on every board through the new `console.upstreamTasks` Engine method, and the dependency picker finds open tasks on every board through the new `console.openTasks`. The CLI and MCP expose neither.

- **Projects store a Git remote** (MMR-543). `create project --remote` and `update KEY --remote` (and the MCP `create` and `update` tools) set a project's Git remote, stored normalized so the ssh and https forms of one repository compare equal; a blank value clears it on update. `get KEY` shows it, store export and import carry it (transfer document version 5, with a store migration), and the Engine gains `projectsByRemote`, which finds projects by remote locally and over tRPC. Remotes are not unique, and nothing binds from them yet.

- **The Mimir skill checks the binding with `mimir bind`** (MMR-545). Orientation runs a bare `mimir bind` to find the clone's project instead of looking for `.mimir.toml`, and the setup reference binds a clone through git config, with the first bind recording the origin so other clones bind themselves.

- **A new installer at the same URL** (MMR-555). The root `install.sh` is now
  Loom's installer, a copy of `packages/cli/install.sh`, and installs Loom-built
  releases, 0.26.0-next prereleases and later. To install 0.25.0 or earlier, fetch
  the installer from the v0.25.0 tag:
  `https://raw.githubusercontent.com/dbtlr/mimir/v0.25.0/install.sh`. It verifies
  the download against the release's `SHA256SUMS`, records the installation in
  Loom's `install.json`, and then runs `mimir mcp install --agent claude` to
  register the MCP server with Claude Code. Flags replace the environment
  variables: `--dir <directory>` replaces `MIMIR_INSTALL_DIR`, and a version
  argument such as `0.26.0` or `0.26.0-next.5` replaces `MIMIR_VERSION` and
  `MIMIR_NEXT`. `--skip-post-install` skips the registration. Codex is not
  registered, because it cannot connect to this MCP revision yet. A `mimir` server
  you added to Claude Code by hand makes the registration fail; run `mimir mcp
  install --agent claude --force` once.
- **One reinstall after upgrading** (MMR-555). An old binary's `self-update`
  replaces the binary but writes no Loom installation record, so the new binary's
  `self-update` refuses it as installed some other way. Run the Loom installer once
  with the install's directory and a Loom-built version: `curl -fsSL
  https://raw.githubusercontent.com/dbtlr/mimir/main/install.sh | sh -s --
  --dir <dir> <version>`. It writes the record and keeps the receipt's directories.
- **First run binds the installation** (MMR-555). The installer records the
  binary, and its first run registers the receipt that binds the configuration,
  data, and cache directories, only when every XDG root is HOME's default. A
  machine whose directories sit under custom XDG roots can keep them only through
  a receipt the earlier installer already wrote; a fresh install there adopts
  nothing, prints the variables to unset, and uses the development directories
  beside the binary. The first run is the installer's own post-install command,
  so the adoption line appears during the install.

- **The changelog moves to `packages/cli/CHANGELOG.md`** (MMR-556). Release
  sections from v0.26.0 group entries as Breaking Changes, Features, and Fixes,
  and each breaking change carries its migration steps. The pending changes
  decide each release's version, and prereleases are tagged for the version
  the next release will carry.

- **The Engine's `archive` lists the tasks it released** (MMR-561). `archive`, local and over the host's `/trpc`, now answers with the project record plus `released`, the ids of the out-of-project tasks the archive freed. The CLI names them from that answer instead of reading the store, so its archive output is unchanged.

- **The All projects sidebar lists your pinned projects** (MMR-562, MMR-567). On `/` and `/doctor` the sidebar now has a Projects section under Work: the pinned projects as links with their decision counts, or the five most recently active projects when none is pinned. A pinned project now opens with one click from the home page; the switcher above still finds every other project.

- **The Engine edits an artifact** (MMR-563). `updateArtifact` retitles an artifact or changes its summary and answers with the artifact, local and remote. The Loom CLI's `update` uses it for `KEY-aN`, and edits a seed (`KEY-sN`) with `--title`, `--kind`, and `--desc`.

- Reserve tasks for autonomous runs with `queue --session`, start queued tasks with worker handles, and release reservations with `unqueue <id> "reason"`. Queued tasks stay ranked, appear in status lists and the console, and surface when stale. Existing stores upgrade to support the new lifecycle.
- Container rollups prefer `awaiting` over `ready`: a container with both dependency-gated and ready children now reads `awaiting`, following the queued lifecycle precedence.

- **Harness handle fallback** (MMR-565). CLI `start` and `queue` fill omitted harness and session flags from Claude Code, Codex, or OpenCode shell environments. Explicit flags, including blanks, take precedence. Nested harness signals leave omitted handles unchanged and print a note asking for explicit flags.

- **The Mimir skill teaches run reservations and explicit agent identity** (MMR-566). Orchestrators queue tasks with their run handles, workers start with their own, and cancelled runs release outstanding reservations with a reason. A sandbox skill-eval scenario checks the transitions, handle succession, and explicit flags.

- Remote Engine clients send their build version on every tRPC call. Hosts refuse missing, invalid, too-old, and newer-minor clients with the CLI or host update remedy. `/health` advertises the minimum supported client.
- Engine schema changes require a regenerated JSON Schema snapshot for compatibility review.

- Host credential storage for revocable device tokens on SQLite and Postgres. Tokens are hashed at rest and excluded from work-state transfers.

- Every Engine procedure under `/trpc` requires an active bearer device token after the version check. Console server functions remain tokenless.

- **`mimir-host` administers the host from inside its container** (MMR-577). `pending`, `approve`, and `deny` decide pairing requests by the code the device shows; `unpair` revokes a device; `tokens` lists device tokens; `doctor` reports record health; and `store export` and `store import` carry the transfer document, including through standard streams. It opens the host's store without creating or migrating it and refuses a schema other than the image's. See [Run the Mimir host](../../docs/guides/host-maintenance.md#administer-the-host-with-mimir-host).
- **The host guide backs up both backends with `mimir-host store export`** (MMR-577). A SQLite volume copy remains the backup that keeps device tokens.

- **The Loom CLI reaches a host in remote mode** (MMR-578). When `config.toml` names a host with `[host] url`, the Loom CLI sends every work-state command through `RemoteEngine` to that host's `/trpc`, using the device token from `credentials.toml` beside the config, and opens no store of its own. It refuses with the fix when the config holds both `[host]` and `[store]`, when the credentials are missing, not private to their owner, or recorded for another host, and when the host rejects the token, redirects, fails inside, answers without a Mimir response, or cannot be reached. In remote mode `mimir store` refuses (export and import point to `mimir-host`; `store upgrade` points to updating the host), and `mimir doctor` refuses and points to `mimir-host doctor` until its remote checks arrive with pairing. Pairing with a host follows in MMR-579.
- **A config that names a host opens no local store** (MMR-578). Each store has one owner, so a CLI without remote mode refuses a `config.toml` with a `[host]` section instead of opening a local SQLite store in the host's place.

- **`mimir pair` connects the Loom CLI to a host** (MMR-579). `mimir pair <url>` files a pairing request, prints the code to approve with `mimir-host approve` or at the console's `/pair` page, waits for the operator, and then saves the device credentials and `[host] url`. It asks questions only in a terminal (`--yes` and the new global `--no-input` answer them), refuses a config that declares `[store]` with the migration steps, and writes nothing when the request is denied, expires, or is cancelled.

- **A guide for moving a CLI-only install to a host** (MMR-580).
  `docs/guides/move-to-a-host.md` walks through exporting the board, importing
  it into the host with `mimir-host store import`, removing `[store]`,
  `mimir pair`, and `mimir doctor`, and `bun run test:host` runs the same
  commands against the built image. Getting started now covers working through
  a host, and the bundled skill's setup reference covers remote installs.

- **The console's first load parses about 30% less JavaScript** (MMR-583). Each console page now loads as its own chunk, and the New task and New project sheets load the first time they open, so the initial script drops from 1,187 kB (355 kB gzip) to 831 kB (264 kB gzip) and the build no longer warns about a chunk over 500 kB. Once the console is idle it loads every remaining chunk, so a tab still holds its whole build when another tab applies an update.

- **Clients request pairing and the host approves it** (MMR-584). `POST /auth/pairing/requests` files a pairing request for a named device and returns a display code and a private poll secret. The operator approves or denies the code on the host, and `POST /auth/pairing/poll` collects the device token once. New requests are limited host-wide to ten in a rolling ten minutes, and a request cannot displace an approval its client has not collected. Unknown `/auth` paths answer a JSON `404`.
- **Store schema 10 adds `pairing_requests`** (MMR-584). Prerelease hosts on schema 9 drop the `pairing_codes` table and any pending code when they upgrade.

- **Console pairing and unpairing of devices** (MMR-585). The console's `/pair` page checks a pairing code and approves or denies the waiting request, and `/devices` lists waiting requests and paired devices with a confirmed Unpair, beside `mimir-host approve`, `deny`, and `unpair`.

- **Remote doctor checks with remedies** (MMR-588). The Loom CLI checks host configuration, credential permissions and origin, health, version compatibility, and token acceptance in order. It stops at the first error, reports a remedy with exit 0, and points to `mimir-host doctor` for record health. Terminal output includes passed checks; JSON and JSONL remain findings only.
- Doctor findings can carry a separate `remedy` field, rendered as an indented `fix:` line. Config-permission findings use this field for their existing fixes.

- **`mimir-host` output fits the terminal** (MMR-589). The host's admin CLI moves to Loom 0.14, so its help, tables, and records wrap to the terminal's width, and a table too wide to fit shrinks its widest columns. Piped output keeps its layout.

- **`create project` asks with the same prompt as `mimir pair`** (MMR-591). The Loom CLI's immutable-key confirmation now goes through `@loomcli/prompts`, so it renders like every other question and Ctrl-C cancels it with exit 130, writing nothing. The hand-rolled readline prompt is gone, leaving the CLI one way to ask.

- **`mimir pair` refuses while the local SQLite board holds work** (MMR-592). A default install keeps its board in `store.sqlite` with no `[store]`, so pairing used to leave that board behind without a word. It now refuses, before any request is filed, when `store.sqlite` holds a project (archived ones included) or cannot be read, and names the file with the export and import steps. `--leave-local-board` pairs anyway and leaves the old store unchanged. An absent or empty `store.sqlite` needs no flag, an install that already names a host re-pairs without the check, `--yes` does not imply the flag, and the flag does not lift the `[store]` refusal.

- **Updated dependencies to their current releases** (MMR-593). The binary and
  the host image now build on Bun 1.4.4. The CLI and MCP server move to MCP SDK
  1.32.2, kysely 0.29.7, and zod 4.6.7. The console moves to React 19.3.1 and
  the current TanStack Query, Router, and Start patch releases. The build and
  test toolchains move to vite-plus 1.4, which runs oxlint 1.89 and Vitest
  5.0.5, plus Vite 8.3.5, Playwright 1.64.1, and PGlite 0.5.11. Loom stays on
  0.14 until its 0.15 migration lands.

- **Loom 0.15 across the CLI, host admin CLI, and sandbox** (MMR-594). Migrate default views while preserving format order, and check application assembly and Loom declarations in the ordinary verification gate. The Loom-based `mimir-host` and sandbox commands now end silently with exit 141 when their stdout pipe closes.

- **`json` and `jsonl` print through Loom's own views** (MMR-595). The Loom CLI and `mimir-host` hand Loom the data each format prints rather than pre-serialized text, so encoding and control escaping are Loom's. Output bytes stay as they were, including the one empty line an empty `jsonl` list prints and the one-line `json` documents of scratchpad, bind, notice, and store commands.

- **`mimir-host tokens` leads with the device and drops the empty revoked column** (MMR-596). Columns are now DEVICE, USER, LAST USED as an age (`19m ago`, or `never`), and PAIRED as a date. REVOKED appears only under `--all`, as a date or `-`. JSON output is unchanged.

### Fixes

- **`update` refuses `--name` on anything but a project** (MMR-499). `mimir update <task> --name x` used to exit 0 and drop the flag. A task, container, seed, or artifact now refuses `--name` with an error naming the flag, as `--pinned` already does, and the MCP `update` tool refuses `name` the same way.

- **A long unbroken title no longer widens the console on a phone** (MMR-524). A path or URL in a title used to push the task, seed, and artifact lists and the record pages past the screen's width, so the page scrolled sideways. Titles, breadcrumbs, and row meta now break mid-word, and every page stays at the screen's width.

- The container host applies the shared Host allowlist and cross-origin write checks before dispatching console pages, static assets, API routes, server functions, and tRPC. Host filtering remains opt-in through `MIMIR_HOSTS`; `MIMIR_URL` adds its hostname only when filtering is enabled.

- **Unexpected Engine faults keep diagnostic details on the server** (MMR-532). tRPC logs structured request diagnostics and returns a generic internal failure with a doctor hint. Responses omit stack traces; domain error codes, messages, and hints are preserved.

- **Internal-fault logs keep messages that stacks omit** (MMR-546). The `/api` and `/trpc` fault records now carry the error's `message` and `stack` as separate fields in place of a single `detail`, so a validation failure whose stack reads only `ZodError` still names the failing fields. Client replies are unchanged and expose neither.

- **Tagging a nonexistent artifact reported success** (MMR-547). `tag` and `untag` on an artifact id that does not exist, such as `KEY-a999`, now fail with `not_found` on the CLI, over MCP, and through the Engine, matching a missing task or project. Nothing is written when any target in the call is missing.

- **Tasks preserve the main conversation when a distinct agent takes ownership** (MMR-568). Main harness and session identify the user conversation or workflow; optional worker harness and session identify a separate agent responsible for the whole task lifecycle. Helpers leave task identity alone. Queueing reserves the main identity, starting preserves it and any explicitly assigned worker, worker flags record handoffs without ambient identity inference, and holds, cancellation, and completion clear all live handles while retaining ownership history. CLI starts reject concurrent main-identity or lifecycle changes between reading and claiming a task. CLI, MCP, query, overview, and console surfaces expose both identities; the Mimir skill and isolated evaluation scenarios teach and verify solo and delegated ownership.

- `queue` and `start` fill an omitted harness or session from the shell only when every handle you passed, blanks included, matches the shell's own value. `--harness codex` in a Claude shell no longer stores the Claude session, and `--session ""` no longer stores the Claude harness.

- **Pairing refuses device names that could pass for another device** (MMR-586). A pairing request whose device name holds an invisible or text-reordering character (zero-width, bidi override, filler, variation selector, private-use, unassigned, or line separator) is now refused with the existing device-name error. Accepted names are stored in NFC with each run of spaces folded to one ASCII space, so names that differ only in composition or spacing match, and `mimir-host unpair` matches a typed name the same way. Such a name used to look identical to an already paired device on `/pair` and in `mimir-host pending`, so approving it raised no "already paired" warning and minted a second token. Emoji that need a joiner or variation selector are refused along with them.

- **`bun run sandbox` refusals print one line** (MMR-590). An unknown sandbox
  or snapshot, a failed subprocess, or a refused ownership check prints its
  sentence and exits 1, and a malformed option or ID exits 2, instead of an
  unhandled-exception report with a stack trace.

- **`store export -` keeps terminal controls in the document intact** (MMR-595). The `records`, `ids`, and `table` formats of the Loom CLI and `mimir-host` dropped DEL and C1 controls from the streamed transfer document, and a CSI or control-string character swallowed the text after it, so a piped backup could be truncated. Every format now writes them as `\uXXXX` escapes, which parse to the same characters.

- **`mimir-host tokens` and `pending` align wide-character device names** (MMR-596). Columns align by terminal cell, so a wide-character device name no longer pushes its row out of line. Cells wrap to the terminal's width, and a terminal too narrow for the columns prints one `LABEL value` block per row.

## v0.25.0 - 2026-10-14

### Added

- **Projects report their latest activity** (MMR-494). Every project read and the project list carry `last_activity_at`: the newest instant across the project's own row, tasks, transitions, annotations, seeds, artifacts, and scratchpads, falling back to the project's `updated_at` when it has no children. It rides HTTP, MCP, and the CLI `json`, `jsonl`, and `records` output; the console will use it to order the project switcher.
- **Projects can be pinned** (MMR-493). Every project now carries a `pinned` flag in the store, so a pin follows you across devices and the console can list pinned projects first. Set it with `mimir update KEY --pinned` (`--not-pinned` unpins), the MCP `update` tool's `pinned` argument, or `PATCH /api/projects/KEY` with `{"pinned": true}`; project reads and the project list carry `pinned`, and `mimir get KEY` shows a `pinned` row while it is set. Only a project can be pinned; a task, container, seed, or artifact refuses it. Schema migration `0005_project_pinned` adds the column to both backends (existing projects read unpinned), and the store transfer document moves to version 4, still importing versions 1 to 3.
- **The sidebar header opens a searchable project switcher** (MMR-497). It lists pinned projects first, then the rest by most recent activity, each with its decision count and a pin you toggle with Alt+P or a click, without leaving the page. Type to filter by key or title, use the arrows and Enter to switch, and Escape to close. Switching keeps your section, so Tasks on one project opens Tasks on the next. Archived projects sit in a folded section, and the header shows "N elsewhere" when other projects have decisions waiting.
- **The review report carries cross-project work rows** (MMR-504). `GET /api/review` adds `now`, `shipped`, `runnable`, and `going_cold` across every active project, built by the work page's own rules and each row tagged with its `project` key. Each project in `projects` adds `live` (the `--status live` group) and `going_cold` counts, and the list is now ordered pinned first, then by latest activity. The route now requires the caller's `?tz=`, as the work routes do, which places `shipped`.

### Changed

- **The work page's direction clamps to six lines** (MMR-484). A long direction no longer pushes the rest of the rail off screen; when it overflows, **Read more** opens the full text in the reading pane.
- **The top bar marks the active section** (MMR-485). Tasks, Artifacts, and Seeds wear the accent wash while you are in them, including under a project filter, and so does the matching item in the phone overflow menu.
- **A project's rail splits About from Artifacts** (MMR-486). About shows the description, or points at project settings when there is none. Artifacts get their own section listing the five newest; a project with more than five also gets an **All N artifacts** link to the artifact browser filtered to the project. A container lists the artifacts attached to it.
- **Needs you opens a popover of decisions** (MMR-498). The top-bar alert no longer jumps to the review page. It opens a popover, or a bottom sheet on a phone, listing the decisions grouped by project with **Approve**, **Send back…**, and **Answer…** in place. The decision for the page you are on is marked, and links lead to the review page and to **Work through these**.
- **The tasks, seeds, and artifacts browsers move under their project** (MMR-495). They are now `/p/KEY/tasks`, `/p/KEY/seeds`, and `/p/KEY/artifacts`, and no longer carry a project filter chip, because the address names the project. The old `/tasks`, `/seeds`, and `/artifacts` redirect: with `?project=KEY` to that project's browser keeping the other filters, and bare to the current project's, which is the project you are in, else the last one you visited on this device, else the first in the switcher. With no projects they open the review page. The top bar's Tasks, Artifacts, and Seeds links point at the current project.
- **The console has a project sidebar** (MMR-496). A sidebar on the left frames every page for the current project: a header that names it and opens the project menu, **Work**, **Tasks**, **Seeds**, and **Artifacts** with the active one marked, and the project's initiative and phase outline, which marks where the open record sits. It replaces the record page breadcrumb and the work page rail's Structure section. Below 1024px wide, such as a phone or a small tablet, it is a drawer behind a button in the top bar, and a link to the parent stands above a record's ID. The top bar now holds the brand, the jump palette, **Needs you**, and the theme toggle. The work page's **All tasks** link moves from the rail to the foot of its sections, and the rail's Other views section is gone.
- **The switcher offers All projects, and `/` reads as All projects** (MMR-505). The project switcher opens on an **All projects** option, with the decisions across every project, that leads to `/`. On `/` and `/doctor` the sidebar's header reads **All projects** and only **Work** (`/`) sits under it, with no outline, Tasks, Seeds, or Artifacts. The phone drawer does the same. Bare `/tasks`, `/seeds`, and `/artifacts` still open the last project you visited.
- **The root page is a cross-project work page** (MMR-506). `/` now shows Needs you, Now, and Shipped across every active project in the work page's row style, with a rail of the project health strip (decisions, live, and going-cold counts per project, each linking to its work page) and a _When you have a minute_ section: runnable tasks with Start, untriaged seeds with their triage verbs, tasks going cold, and `doctor` findings per project. The per-project triage table and the project rail's archived shelf and New project button are gone from the page; the switcher has both.
- **An archived project's page offers Unarchive** (MMR-506). Opening an archived project from the switcher now names it as archived, with the date, and offers **Unarchive**, which lands on its work page. A key that names no project still shows the unavailable notice.

### Removed

- **The board view is gone** (MMR-487). `/p/KEY/board`, its swimlane bands, and drag-to-reorder are removed from the console, along with the rail's Board link; the work page and the `/tasks` browser cover the same ground. `mimir reorder` and the reorder API are unchanged.

### Fixed

- **A wrapping task title no longer pulls its chips under the id** (MMR-488). Task, artifact, and seed rows keep the id in its own column, and the title and its chips wrap within theirs.
- **Links in the timeline are clickable and open in a new tab** (MMR-490). A URL in a transition reason or a hold callout is now a link, and external links in notes, descriptions, direction, and artifacts open in a new tab instead of navigating away from the console.

## v0.24.0 - 2026-10-13

### Added

- **Tasks carry a grooming state** (MMR-464). A task is `not_groomed`, `needs_answers`, or `groomed`, set with `mimir groom <ids> <state> [note]` (MCP `groom`, HTTP `POST /api/nodes/:id/groom`) or born groomed with `create task --groomed`. The note is written as an annotation, and `needs_answers` requires one.
- **`next`, `list`, and `overview` rows show each todo task's grooming state** (MMR-464). `--eq grooming:groomed` narrows the queue, and `next` keeps its rank order and membership. The agent skill now teaches agents to prefer groomed tasks.
- **Blocks record who can clear them** (MMR-465). `mimir block --on you|others` (MCP and HTTP `on`) says whether the operator or someone outside the board must clear the block. Without `--on`, a task with an `upstream` seed blocks as `others` and any other task blocks as `you`. `mimir get` shows a `block owner` line, and `--eq block_owner:you` narrows a list. Changing an owner is `unblock`, then `block`.
- **The console's "for you" count includes only blocks you own** (MMR-465). A block waiting on others keeps its blocked status but leaves the needs-you list, and a stale one still appears as going cold. The agent skill now teaches `block --on you` for a question and `--upstream` before `block` for a cross-board ask.
- **The console shows grooming state and block owners** (MMR-466). Todo tasks carry a grooming chip on their page, board card, and `/tasks` row, and the task page's "Set grooming…" action sets the state (a note is required for needs answers). A blocked task's callout now reads "Blocked on you" or "Blocked on others".
- **Work page endpoints serve a project or any container's sections** (MMR-469). `GET /api/projects/:key/work` and `GET /api/nodes/:id/work` (an initiative or phase, covering its whole subtree) return what is running now, what needs you, the frontier of groomed and ungroomed work one step from startable, what shipped in the last seven days, the tasks waiting on others, the initiatives and phases that still need breaking down, and what is going cold. A task id is refused. Both routes require `?tz=`, the caller's IANA zone, to place the shipped days.
- **Work page rows act in place** (MMR-471). A runnable task has Start, a task in review has Approve and Send back…, and a task that needs answers has Answer…, which saves the answer as a note and sets the task's grooming state. The row moves to its new section after each action, and the buttons are disabled offline.
- **Seeds can be parked** (MMR-473). `mimir park KEY-sN ["reason"]` sets an untriaged seed aside, and `mimir unpark KEY-sN` returns it to the queue. A parked seed no longer counts as untriaged in `mimir overview`, `mimir triage`, or the console, which report only how many seeds are parked (`parked_seeds` in the overview's `hygiene`, `parked` in the triage report). The default `mimir seeds` queue leaves parked seeds out; `--status parked` lists them. A parked seed can still be edited, promoted, resolved, or rejected. MCP `park`/`unpark` accept a seed id, and HTTP serves `POST /api/seeds/:id/park` and `/unpark`. The console's **Later** chip is now **Park…**, a parked seed offers **Unpark**, and the seeds page folds parked seeds behind **Show parked seeds**. Opening the store applies migration `0004_seed_parked`.
- **`GET /api/review` serves the console's review page** (MMR-477). It returns the decisions grouped by project, the focus-queue order, per-project triage counts (untriaged seeds, tasks going cold, and `doctor` findings), and the project list.
- **Review page rows act in place** (MMR-479). On `/`, a task in review offers Approve and Send back…, and a task that needs answers offers Answer…, as on a work page. An untriaged seed listed under a triage row offers Promote to task…, Reject…, and Park…. When an acted-on row leaves, keyboard focus moves to the next row's first action, across project groups, or to the section heading when no row follows.
- **Work through decisions one at a time** (MMR-480). The review page head offers _Work through these_ with the decision count, opening the focus queue at `/?mode=focus`. It shows one decision at a time, verdicts first, then blocks on you, then questions, with the task's path, description, and its question, submitted work, or what the block waits on, beside the row's actions, Skip, and a link to the task page. Acting moves to the next decision and Skip moves on without acting. The list is fixed when the queue opens, and it returns to `/` when the list runs out.

### Changed

- **Schema migration 0002 adds the grooming column** (MMR-464). A SQLite store upgrades when it is opened. A Postgres store needs `mimir store upgrade`, run after every machine sharing it has the new binary, because older binaries refuse an upgraded store.
- **Store exports are transfer version 2** (MMR-464). A backup now carries each task's grooming state. Import still reads version-1 backups, defaulting every task to `not_groomed`, and an older binary refuses a version-2 backup instead of dropping the field.
- **Schema migration 0003 adds the block owner column** (MMR-465). A SQLite store upgrades when it is opened. A Postgres store needs `mimir store upgrade`, run after every machine sharing it has the new binary, because older binaries refuse an upgraded store. Existing blocks are migrated by the same rule: `others` when the task has an upstream, otherwise `you`.
- **Store exports are transfer version 3** (MMR-465). A backup now carries each blocked task's owner. Import still reads version-1 and version-2 backups, deriving the owner by the same rule, and an older binary refuses a version-3 backup instead of dropping the field.
- **`--on` is refused on verbs that cannot use it** (MMR-465). It belongs to `block`, `depend`, `undepend`, and the date filters of `list`, `next`, `artifacts`, and `seeds`; `park --on you` used to be accepted and ignored.
- **The console's Finished tasks view loads in windows** (MMR-460). It shows the 50 most recently completed tasks first and a "Show more" button loads the next 50, so the view no longer slows down as finished work piles up. `GET /api/nodes` accepts an `offset` beside `limit`.
- **A project, initiative, or phase opens as the work page** (MMR-470). `/p/KEY` and a container's own page now answer five questions in order: what is running (Now), what needs you, what is next (the Frontier, split into runnable now, next to unlock, to groom, and waiting on others), what shipped in the last 7 days, and what is going cold. The rail runs Direction, Structure, About, and Other views, with the board one link away. An initiative or phase keeps its notes under a Timeline tab, at `?tab=timeline`.
- **Returning work for changes is labelled Send back everywhere in the console** (MMR-471), on the task page, board cards, and the work page alike, replacing Request changes.
- **The console opens on a review page of what needs you** (MMR-478). `/` lists decisions grouped by project: tasks in review, blocks only you can clear, and tasks that need answers. Below them, a triage table counts each project's untriaged seeds, tasks going cold, and `doctor` findings, and a row opens to list its seeds. The rail lists every project. When nothing waits, the page names the work in progress and the last task finished. The Overview and its project cards are gone.
- **The top-bar alert counts decisions only** (MMR-478). It shows the number of decisions waiting on you, links to `/`, and is hidden at zero. Tasks going cold and `doctor` findings no longer light it.
- **`GET /api/review` names the last finished task** (MMR-478). The new `last_finished` field holds the newest done or abandoned task across active projects, with `finished_at` and `abandon_reason`, or null when nothing has finished.
- **`mimir overview` hygiene rows drop the lane word** (MMR-478). Blocked and stale rows lead with the task, and `-f json` hygiene rows no longer carry `lane`.

### Removed

- **The console's tree view is gone** (MMR-472). The work page's Structure outline replaces it. The board at `/p/KEY/board` stays as an optional view linked from the work page's rail, and it no longer has a Board | Tree toggle; an old `?view=tree` link opens the board.
- **The `attention` facet** (MMR-478). Project Lanes are retired, so `GET /api/projects` no longer sends `attention`, and `mimir get --col attention` is refused as an unknown column.
- **`leaf_counts` on the active project list** (MMR-478). Only the archived shelf reads it, so `GET /api/projects` sends it on `?status=archived` rows alone.

### Fixed

- **Keyboard focus stays on the work page after a row moves away** (MMR-474). When Start, Approve, Send back…, or Answer… moves a row out of its section, focus moves to the next row's first action, or to the section heading when no row followed it, instead of falling back to the top of the page.
- **Seed triage chips are touch-sized on a phone** (MMR-481). Below the `md` breakpoint, the Promote, Reject, Park, Unpark, and Resolve chips on `/` and on a seed page grow to a 44px touch target, matching the row actions beside them. From `md` up they keep their compact height.

## v0.23.0 - 2026-10-12

### Added

- **Every task opens as its own page** (MMR-449). A task, initiative, or phase lives at `/p/KEY/<seq>` (for example `/p/MMR/417`), the same page on desktop and phone. The page shows the path above the task as links, its status and title, the verdict block while it is under review, the full description, and a timeline with a note field. A rail holds actions, the agent context (harness, branch, external ref, and linked Scratchpads), what it depends on and blocks, artifacts, and details; on a phone the rail folds into chips that open bottom sheets. Typing a bare ID or project key (`/MMR-417`, `/mmr`) redirects to its page. The tasks browser, the tree, the attention menu, artifact links, seed promotion, and the board quick view now open the page.
- **Scratchpad list rows carry `linked_work`** (MMR-449). `GET /api/scratchpads`, MCP `scratch_list`, and `mimir scratch list` in its structured formats now return the Overview's active-Scratchpad row, which names the work each Scratchpad is anchored to.
- **Projects, initiatives, and phases open as their own pages** (MMR-450). `/p/KEY` is now the project's page: its title and status, the description, its top-level work as links, and a rail with the direction in full (with Edit), Open board, New task, settings, artifacts, and details. An initiative or phase at `/p/KEY/<seq>` shows its description, its contents as links, and its own direction in full at the head of the rail. On a phone the rail folds into chips, as on the task page. Container titles in the tree headers and the board's band spines (desktop and phone) open the container's page.
- **Search finds any record** (MMR-447). `mimir search <query>`, the MCP `search` tool, and `GET /api/search` find a task, phase, initiative, project, seed, or artifact by ID, title, or description; an ID query also returns the records linked to it.
- **A jump palette finds any record from any page** (MMR-455). ⌘K (Ctrl-K off a Mac), or the top-bar search button, opens a search across every project. Typing an ID opens that record and lists the records linked to it; other text finds records by title, then by whole words in their descriptions, grouped so the reason each record appears is visible. The arrow keys move, Enter opens, and ⌘Enter opens in a new tab. With nothing typed, it lists recently opened records and two actions: New task and File a seed. On a phone it opens full screen.
- **Seeds open as their own pages** (MMR-451). A seed lives at `/p/KEY/s<seq>`, and a bare seed ID such as `/MMR-s41` redirects there. The page reads as a request, then asks for a decision: which board asks which, the description, what came of it (the tasks promoted from the seed and the tasks on any board that name it as upstream, each linked to its page with its state), and a decision block with the verbs the seed's lane offers. The rail holds Edit (title, kind, and description, while the seed is open), Copy link, and details; on a phone it folds into chips. The jump palette opens seeds at their pages, and the seeds browser links each seed and its spawned tasks to their pages.
- **Artifacts open as their own pages** (MMR-452). An artifact lives at `/p/KEY/a<seq>`, and a bare artifact ID such as `/MMR-a219` redirects there. The page reads under the work the artifact is attached to: the path runs through that task, a card for the task sits above the frozen body, and the rail lists the task's other artifacts. An artifact attached to several records lists each in the card, and its path stops at the nearest container that holds them all. The rail holds Copy link, Download .md, and details; on a phone it folds into chips. Task pages, the jump palette, and the artifacts browser open artifacts at their pages.
- **Task list rows can carry a one-line preview** (MMR-454). `mimir list --col lede` and `col=lede` on `GET /api/nodes` add each task's stored summary, or, when it has none, the first 240 characters of its description as plain text. Seeds already derive their preview this way.
- **Artifact lists name the records each artifact is attached to** (MMR-454). Every artifact list item now carries `links`, the sorted IDs of its records.

### Changed

- **Console actions use plain labels** (MMR-446). Done is now "Mark done", Park is "Park for later", Unpark is "Resume", and Block is "Mark blocked"; the review verdict buttons read "Request changes…" instead of "Return…" or "Return with notes…"; the overflow menu on the mobile quick view reads "More actions…" instead of "Verbs…", the reason dialog is titled with the action's label rather than its raw name, and the task timeline records a resumed task as "Resumed" instead of "Unparked".
- **Console renders descriptions, notes, and seed bodies as markdown** (MMR-445). Node descriptions, notes, seed bodies, and the quick-view preview now show lists, code, links, and tables like artifacts and direction do, with a heading hierarchy and theme-aware styling in light and dark. These fields keep single line breaks, inline code is coloured monospace text, fenced code blocks keep the dark well, and images in these fields show as links rather than loading remote URLs.
- **The board moves to `/p/KEY/board`** (MMR-450). The tree lens stays at `/p/KEY/board?view=tree`. The board's title links back to the project's page, and the project picker, Overview cards, and artifact project links open the project's page.
- **Seed verbs use plain labels** (MMR-451). Promote → task… becomes Promote to task… on a new seed and Promote again… once it has been promoted, and Resolve — done becomes Resolve….
- **Updated dependencies to their current releases** (MMR-459). The binary now
  builds on Bun 1.4.3. The CLI and MCP server move to MCP SDK 1.32 and zod
  4.6.6. The console moves to the current TanStack Query and Router patch
  releases. The build and test toolchains move to vite-plus 1.1, which runs
  oxlint 1.87, oxfmt 0.72, and Vitest 5.0.3, plus Vite 8.3.4, vite-plugin-pwa 2,
  and Playwright 1.64. The sandbox moves to loom 0.10.
- **Console openers are real links** (MMR-453). Board card titles, band names, tree rows and headers, tasks-browser rows, the attention menu, the artifact reader's provenance chips, and the board's Done drill-through are now links to their pages. Cmd-click and middle-click open them in a new tab, and they can be copied as links.
- **The tasks, artifacts, and seeds browsers are grouped reading lists** (MMR-454). Each is one centred column of rows with a preview line under every title and filter chips above. Tasks group by status, or by project, with Live and Finished views. Artifacts group by day, and seeds group by lane, with settled seeds folded behind a link. Every row opens the record's own page.
- **Task search matches IDs as well as titles** (MMR-454). `mimir list -q`, the MCP list tool, and the tasks browser's search box find `MMR-45` by its ID.

### Removed

- **The artifacts browser's "back to task" link** (MMR-452). Opening an artifact from a task now goes to the artifact's page, whose links lead back to the task, so the browser no longer carries a `from` parameter.
- **The task overlay and the board quick view** (MMR-453). Every task, initiative, and phase has its own page, so the console no longer opens a record in an overlay. A board card's title goes straight to the task's page instead of opening the in-board preview panel (desktop) or bottom shelf (phone). The `?node=` parameter on the overview, board, and tasks browser is gone and gets no redirect.
- **The artifact reader and seed pane inside the browsers** (MMR-454). Artifacts and seeds open on their own pages, so `/artifacts?a=` and `/seeds?seed=` are gone and get no redirect. The artifacts browser's date and tag filters remain available through the URL.

### Fixed

- **Seed previews show plain prose** (MMR-457). The collapsed seed row in the console queue, the CLI seed queue and the triage report now render a seed's preview as plain text instead of raw markdown, so headings, emphasis, links, list markers and code fences no longer appear in it.
- **A container under review no longer offers a verdict or task actions** (MMR-449). An initiative or phase whose rollup reads under review showed Approve, Park, Block, and Abandon, which only apply to tasks.

## v0.22.1 - 2026-10-06

### Added

- **`[serve] bind` and `[serve] url`** (MMR-433). `bind` sets the IP address
  `serve` listens on, loopback by default; an address not on the machine stops
  `serve` with an error that names it. `url` is the console's public address:
  `serve`, `service install`, and `service status` show it. When
  `[serve] hosts` is set, a specific `bind` address and `url`'s host are
  answered too, so every printed console address works.

### Changed

- **`mimir serve` answers any Host unless `[serve] hosts` is set** (MMR-432).
  The Host check is now opt-in hardening against DNS rebinding: a proxy name,
  IP address, or MagicDNS name works with no configuration. Setting `hosts`
  restores the allowlist (`hosts = []` answers the loopback names only), and an
  invalid `hosts` value now fails closed to the loopback names. The
  cross-origin write check stays on in every case.
- **Every ignored `[serve]` key is reported** (MMR-433). `serve` and
  `service status` warn once per invalid key instead of only the first, and
  the `service status` JSON replaces `config_problem` with a
  `config_problems` list beside a new `console_url`.
- **A malformed `[serve]` section fails closed** (MMR-433). A section that is
  not a table, such as `[[serve]]`, now answers the loopback names only, as an
  invalid `hosts` value does, instead of answering any Host.

## v0.22.0 - 2026-10-06

### Added

- **The console's Record health panel shows the config warnings** (MMR-424).
  An unscoped `mimir doctor` warns when another user could read the config
  (when it carries `[store] url`), write it, or replace it through its owner or
  a directory above it; the panel now lists the
  same warnings under the `store` group, so it no longer reports "No findings"
  while the CLI warns. A project-scoped scan shows none, as in the CLI.

### Changed

- **Breaking: service JSON names the unit file `unit_file`, not `plist`**
  (MMR-397, MMR-428). `mimir service status` units and the `service install`
  `paths` object carry `unit_file` in place of `plist`. It holds a launchd
  plist path on macOS and a systemd unit path on Linux. Scripts that read
  `plist` must read `unit_file`.

### Fixed

- **The attention menu's `store` health line opens the findings it counts**
  (MMR-424). It opened the panel scoped to a project named `store`, which hides
  every store-level finding; it now opens the unscoped panel.

### Security

- **`mimir serve` refuses requests whose `Host` is not its own** (MMR-425). A
  web page whose domain rebinds to 127.0.0.1 is same-origin with the daemon and
  could read and write the whole board through the API. The daemon now answers
  only `localhost`, `127.0.0.1`, `[::1]`, and the hostnames listed in the new
  `[serve] hosts` config key, and refuses any other `Host` with a 403 before
  a route runs. **Upgrade step:** if a reverse proxy forwards its own hostname
  (Caddy does by default), add that name to `[serve] hosts`, for example
  `hosts = ["mimir.example.local"]`, and restart the service; until then the
  console behind the proxy is refused, and `serve` logs the refused host.
- **`mimir serve` no longer lets another web page drive the board** (MMR-426).
  It used to grant cross-origin access to any `localhost` or `127.0.0.1` page
  on any port, so another web app on the same machine could read and write the
  board through the API. `serve` now grants CORS to no origin, and refuses any
  write a browser marks as coming from another origin (`Sec-Fetch-Site`, or an
  `Origin` that does not match the request's `Host`), which also stops a page
  from writing with a plain form-style POST. The CLI, agents, and the
  console are unaffected. The console's dev loop now reaches the API through
  the `vite dev` proxy: run `mimir serve` from source and `bun run dev:ui`, and
  set `MIMIR_PORT` for both when `serve` uses a port other than its dev
  default. `VITE_API_BASE` is gone. **Upgrade note:** a reverse proxy must keep
  the browser's `Host` (Caddy does by default); one that rewrites `Host` to the
  upstream address now has its console writes refused.

## v0.21.0 - 2026-10-04

### Added

- **A SQLite local tier, the new default store** (MMR-417). A new install needs
  no external binary. Mimir keeps work state in one file, `store.sqlite`, in
  the installation's data directory, and creates and migrates it forward on
  open. A database file that holds unrelated tables is refused.
  `[store] backend` accepts `sqlite` (the default) and `postgres`, and
  `mimir doctor` runs one shared check over both. Back up SQLite with
  `mimir store export`, not by copying the live database file.
- **`mimir serve --store <file>` serves a named SQLite store** (MMR-421). The
  run opens that file instead of the installation's store. The file must be a
  Mimir store at this binary's schema version; it is never migrated. A Postgres
  installation refuses the flag.
- **`mimir doctor` reports malformed stored timestamps** (MMR-422). A new
  `malformed-timestamp` warning names every stored timestamp that is empty or
  not a canonical UTC instant, with the row's locator and column. Import copies
  record and history timestamps as they stand, so a v0.20 export's legacy empty `updated_at`
  arrives verbatim and sorts before every real instant; doctor now surfaces it.

### Changed

- **`mimir store upgrade` on SQLite opens the store and reports the migration**
  (MMR-417). Opening the file migrates it, so the command reports the versions
  it moved from and to; on Postgres it remains the one explicit schema move.
- **`/api/health` reports the store schema version** (MMR-418). Its `schema`
  field is now the SQL store's schema version instead of the vault's.
- **Record health reports `mimir doctor` findings** (MMR-420). The console's
  Record-health panel, project chip, overview card, and attention menu count
  findings instead of dropped records, and each finding shows its
  `<table>/<key>` locator and evidence instead of a file, line, and snippet.
  `GET /api/doctor` renames `dropped_total` to `finding_total`, renames each
  group's `dropped` to `finding_count`, drops the group's `path` and `readable`,
  and gives each record `locator` and `evidence` in place of `path`,
  `location`, `snippet`, `suggestion`, and `title`. Its `scope` field reports
  `matched_records` instead of `matched_documents`, and a scoped
  `mimir doctor` run that matches nothing now warns `matched 0 records`.
- **`mimir serve` parses its flags strictly** (MMR-421). An unknown or
  misspelled flag now fails with a usage error instead of being ignored. Store
  refusals at startup print the problem and its remedy instead of a stack trace.

### Removed

- **The Norn backend** (MMR-418). Mimir no longer reads or writes a Markdown
  vault and no longer needs `norn` on `PATH`. With it go the `[vault]` config
  section, `MIMIR_VAULT` and `MIMIR_NORN`, the `vault snapshot` command, the
  snapshot timer unit (`mimir service` now manages only `serve`), and
  `mimir setup`'s `--vault`, `--install-snapshot`, `--snapshot-interval`, and
  `--upstream` flags. A config with `[store] backend = "norn"` is refused, and
  a v0.20 config with no `backend` line — Norn was the v0.20 default — now
  opens an empty SQLite store and never reads the vault. To move a vault,
  export it with mimir v0.20 (`mimir store export <file>`), upgrade, remove any
  `backend = "norn"` line, then run `mimir store import <file> --apply`. A
  snapshot timer a v0.20 setup installed is no longer managed and must be
  removed by hand; `docs/guides/postgres-store.md` lists the commands.
- **`mimir doctor --fix` and `--dry-run`** (MMR-420). Doctor only reports;
  each finding is fixed by hand at the database. `--fix` is now an unknown
  flag, and `--dry-run` belongs to `mimir triage` alone: any other command
  refuses it rather than ignoring it.
- **`issueCount` on list results and `dropped` on overview hygiene**
  (MMR-420). Both counted records a document reader skipped, which the SQL
  store cannot hold. `list`, `next`, and `artifacts` no longer print the "run mimir doctor"
  stderr note, and the `overview` hygiene block carries only `untriaged`,
  `blocked`, and `stale`.

### Fixed

- **Record health names an unknown project** (MMR-420). `/doctor?project=KEY`
  for a key the store does not hold now says so, instead of reporting the
  board clean.

### Security

- **`mimir doctor` warns on a group- or world-writable config file** (MMR-400).
  Another user who can write the config can add or change `[store] url` and point
  every command at their own database. A new `config-writable` warning names the
  file and the `chmod 600` fix, whether or not the file carries a url yet.
- **`mimir doctor` warns when another user could replace the config file** (MMR-423).
  An owner-only config is still unsafe when another user owns it, or when a
  directory on its path lets others rename entries in it. Doctor now walks the
  file and every directory above it, up to your home directory (or to `/` for a
  config outside home), the way OpenSSH `StrictModes` does, and walks a
  symlinked config's real location too. It warns on a group- or world-writable
  directory without the sticky bit (`config-dir-writable`, fixed with
  `chmod go-w`) and on a file or directory owned by anyone but you or root
  (`config-foreign-owner`). Mimir now creates missing config directories
  owner-only.

## v0.20.0 - 2026-10-02

### Added

- **Project and container direction in the console** (MMR-390). The owned direction prose (the `## Next` narrative) now shows as a folded line under the project header and in the initiative and phase dossier. Expanding it opens a dialog that renders the prose as markdown, and Edit lets the operator rewrite the whole text in place.
- **`mimir service` on Linux** (MMR-54). `service` and `setup` now manage systemd
  user units (`com.dbtlr.mimir.serve.service`, and a `com.dbtlr.mimir.snapshot.timer`
  that runs a oneshot snapshot service), with the same verbs, output, and event log
  as launchd on macOS. Self-update restarts a loaded serve unit on Linux too. See
  `docs/guides/service-lifecycle.md` for linger and the systemd details.
- **`bun run sandbox service-verify`** (MMR-54). A development command that proves
  install, status, restart, kill-and-recover, stop, start, and uninstall against
  the real supervisor without touching live units: a vault sandbox under launchd
  or systemd on the host, or systemd in a disposable container installed through
  `install.sh`. A manually dispatched **Service verify** workflow runs it on macOS
  and Linux runners.
- **Codex metadata for the agent skill** (MMR-405). `mimir skill install`
  now also writes `agents/openai.yaml`, which gives Codex the skill's display
  name, short description, and default prompt.
- **`mimir projects` lists projects** (MMR-406). A flat work-plane read verb
  that lists the active projects key-ordered in the standard set formats, ignoring
  the `.mimir.toml` binding because projects are the scope dimension itself.
  `--status active|archived|all` picks the shelf (default `active`); any other
  argument or selection flag is refused rather than ignored. MCP gains
  a matching `projects` tool.

### Changed

- **New console mark: the Board** (MMR-272). The console icon is now three columns of cards with one card selected in the teal accent, replacing the pre-Meridian mark. It appears in the header beside the wordmark (themed from the Meridian tokens, so it follows dark and light), as the favicon, and as the standard and maskable PWA icons.
- **Mimir skill: scope-deferred own-board work is a task** (MMR-395). The skill now adds a motive test beside the fix test: work deferred to keep the current task in scope is a task even when its fix, or a decision inside it, is still open. Own-board seeds stay for undecided ideas that are not follow-ups of the current task. The seed tool description and `mimir seed` help state the same rule.
- **reorder's help and tool descriptions state what it does** (MMR-358).
  `mimir reorder --help`, the MCP `reorder` tool, and the HTTP route used to
  imply `reorder` ranks within a parent and accepts phases, projects, and
  artifacts. They now say that only tasks carry rank, in one order across the
  whole project, and that `--before`/`--after` take any ranked task in the
  project. The Mimir skill and planning guide teach sequencing phases with
  `mimir depend PHASE-2 --on PHASE-1`.
  `reorder --before`/`--after` now refuse a reference task from another
  project instead of silently ranking against that project's order.
- **The supervisor fence is per installation** (MMR-54). A sandbox installation
  now derives its own unit names (`com.dbtlr.mimir.sandbox-<id>.*`) and may drive
  only those; only a live installation may drive the live names, which are
  unchanged, so existing installs need no migration. `service install` also
  creates a missing unit or log directory instead of failing to start the unit.
- **The Mimir agent skill reads as stated reasons, not pressure** (MMR-405).
  The skill was revised against current Anthropic and OpenAI skill guidance.
  Emphatic gate blocks and rationalization tables are replaced by the reason
  behind each rule. Each rule lives in one place. Contributor-only design notes
  and repository-internal pointers are gone. The description is shorter and
  front-loads its triggers, including a request that names a Mimir task id.
  The root file is about a quarter smaller. New rules define what counts as
  verification before `done` and defer to a project's own completion gate, ask
  the agent to report board changes with the outcome, and let user and project
  instructions take precedence. The four long references gain a table of
  contents.
- **Updated dependencies to their current minor and patch releases** (MMR-408).
  The CLI and MCP server move to MCP SDK 1.31, `pg` 8.23.1, and zod 4.6. The
  console moves to React 19.3 and current TanStack Query, Router, and Form
  releases. The sandbox moves to loom 0.6. The build and test toolchains move
  to Vite 8.3, vite-plus 0.2.9, and Playwright 1.63. Source formatting follows
  the newer bundled formatter.
- **Moved the build and test toolchain to vite-plus 1.0** (MMR-409). Linting
  now runs oxlint 1.85, formatting runs oxfmt 0.70, and the console's tests run
  on Vitest 5.
- **The archived-project opt-in moved to `projects --status archived`**
  (MMR-406). `list --status archived` (and the MCP `list` tool's
  `status: archived`) is now an invalid status; the CLI error points at the new
  verb. `GET /api/projects?status=archived` is unchanged.

### Fixed

- **Release publication stages a draft and verifies every asset** (MMR-387).
  The release workflow no longer exposes a release before its binaries are
  complete. It creates a draft, uploads each asset with bounded retries and a
  request deadline, verifies size and SHA-256 against the built artifact, and
  publishes only the exact complete set. Exhausted retries leave the draft
  with a per-asset diagnosis, and re-running the publish job resumes from it
  without rebuilding or moving the tag. A release that is already public is
  never modified.
- **reorder on a phase or initiative refuses in its own terms** (MMR-389).
  Giving `reorder` a container id used to print the start verb's hint about
  starting a task. The refusal now says that only tasks carry rank and points
  at the ready tasks under the container, on the CLI, MCP, and HTTP surfaces
  alike.
- **Scratchpad freeze recovery** (MMR-391). Create and update reject invalid linked-work IDs before saving. Freeze validates links before staging. Pads already stuck with invalid links can clear or replace those links when no Artifact exists, preserving their Journal and Agenda.
- **Scratchpad freeze no longer scans the whole vault** (MMR-393). On a Norn vault, freeze looks up its Artifact by `source_scratch` through Norn's derived index, so a populated vault no longer prints the `scanned N documents on unindexed field(s) 'source_scratch'` warning. The vault schema advances to v11, which declares the field on the artifact rule; the next command converges a v10 vault forward (a v10 binary refuses a v11 vault).
- **`service uninstall` stops a unit whose file is gone** (MMR-54). A bare
  `mimir service uninstall` now also tears down a unit the supervisor still
  runs after its unit file was deleted, instead of reporting nothing installed
  while the daemon keeps serving.
- **`mimir update -h` lists `--kind`** (MMR-403). Seed updates have always
  accepted `-k`/`--kind`, but the `update` help omitted it; the usage line now
  also names `--name`. A new test holds every `mimir` command the agent skill
  shows to the verbs, subcommands, and flags the CLI declares, so a rename can
  no longer leave the skill teaching a dead command.
- **The console's desktop quick-view panel now slides in** (MMR-409). It had
  only faded, because its transition never covered the slide. Closing the panel
  also completes when the board refreshes during the exit animation.

### Security

- **Doctor warns on a readable config file that carries credentials** (MMR-394). `mimir doctor` now reports a warning, with a `chmod 600` hint, when `[store] url` is set and the config file grants group or world read. `mimir setup` already writes the file owner-only, so this catches hand-edited or copied configs. The warning also prints when the store cannot be reached and before `doctor --fix`. It never fails the run and never prints the URL.

## v0.19.0 - 2026-09-17

### Added

- **Store backend fence and seam export/import** (MMR-378). The `[store] backend` config key returns as a per-install fence (`norn` by default, or `postgres` for a shared database). The `Store` seam gains `export` and `import`: export produces a backend-neutral document of stored facts with its schema version, and import writes it verbatim with ids, sequences, and timestamps preserved, so a vault can be moved or backed up on the seam. Export is fail-closed: it refuses, naming the documents and pointing at `mimir doctor`, when the store holds a record the document cannot carry, so a backup is never quietly narrower than the store it came from. The Norn backend implements both, proven by a new Store-level conformance suite.
- **Postgres store backend** (MMR-379). `[store] backend = "postgres"` with a `[store] url` now runs the whole binary against a shared Postgres database, so agents on several machines write one board. Every `transact` is one serializable transaction retried whole on serialization failure, and sequence numbers are allocated by a locked increment on the project row, so concurrent writers never lose an update or hand out one id twice. The Norn-managed vault stays the default local backend; the two are held behaviorally identical by a Store-level conformance suite that runs against both.
- **`mimir store upgrade`** (MMR-379). The Postgres backend carries an explicit schema version. A binary refuses to run against a newer schema and refuses to auto-upgrade an older one; `store upgrade` applies pending migrations on purpose, on one machine, under a lock. `store` is the new backend-neutral machinery noun.
- **Postgres doctor facet** (MMR-379). `mimir doctor` and `/api/doctor` on a Postgres install report dangling parents and dependency edges, sequence counters behind stored rows, and orphan artifact links and scratchpad anchors. There is no automatic repair pass. An unreachable store fails the command. Schema mismatches stop normal commands before diagnostics run: use `mimir store upgrade` for an older schema, or update the binary for a newer schema.
- **`mimir store export` and `mimir store import`** (MMR-380). The store's
  transfer document gets its operator face. `store export <file>` writes every
  stored fact — projects with their sequence counters, nodes, edges, tags,
  annotations, artifacts with their content, seeds with their history,
  scratchpads, prose sections, and the transition log — as one backend-neutral
  JSON document with identity preserved, and refuses to overwrite an existing
  file. `store import <file>` reads that document back: a preview by default
  that runs every check and writes nothing, `--apply` to write it, and
  `--resume` to finish a partial import by skipping records already present and
  identical. Both run on either backend, so the pair is the backup on a
  Postgres install and the way a vault moves onto one.
- **Disposable Postgres development** (MMR-383). A Loom-based repository CLI provisions fixtures, restores PostgreSQL native snapshots, rehearses candidate migrations, and cleans up owned containers. Run records capture reproduction inputs and outcomes.

### Changed

- **Doctor is backend-provided** (MMR-378). The composition root exposes a backend-neutral doctor facet instead of Norn-typed plan members; the vault-shaped diagnostics and repairs move under the Norn backend as its implementation. `mimir doctor`, repair, and `/api/doctor` behave as before on a Norn install.
- **One-time installer transition for existing installations** (MMR-384). If `mimir.installation.json` is absent beside the binary, run the current `install.sh` with the existing installation directory and XDG roots. An older `self-update` can replace the binary without creating its receipt, leaving the existing board inaccessible through that binary. After installation, verify the receipt and expected board with `mimir overview`, then restart any running service. This preserves the existing configuration and board; it does not require setup or data import. Follow the [legacy upgrade procedure](../../docs/guides/install-location.md#upgrade-an-earlier-installation). Later self-updates preserve the registration.
- **Bun 1.4.0** (MMR-383). The workspace runtime pin supports the published Loom CLI packages.

### Fixed

- **`mimir mcp` released its store the moment the session connected** (MMR-379). The stdio server returned right after connecting, so the composition root closed the backend while the session was still serving tool calls. The Norn client reconnected lazily and hid it; a pooled backend failed every call with a destroyed driver. The session now holds the store until the client hangs up, and stdin ending is treated as the end of the session.
- **The global config was written with default permissions** (MMR-379). `~/.config/mimir/config.toml` now carries a Postgres connection URL, password included, so `mimir setup` and `mimir service install` write it `0600` and tighten an existing file to `0600` on every write.
- **Consistent import validation across backends** (MMR-382). Norn and Postgres reject malformed transfer records and missing references before writing. Preview, apply, and resume report the same validation errors instead of accepting invalid records or returning database constraint errors.
- **Large Norn reads in doctor and scratchpad listing** (MMR-381). Document reads and diagnostic section probes use bounded batches that split when responses exceed the transport cap. A single oversized document produces an error that names its path.

### Security

- **Installation-bound live-store access** (MMR-383). Installer receipts bind executable identity and state directories. Uninstalled builds cannot inherit live configuration, and development connections must match a launcher-owned sandbox. The arbitrary database test URL and development service override are removed.

## v0.18.0 - 2026-08-06

### Added

- **Establish Scratchpad persistence** (MMR-329). Add the validated Scratchpad, Journal, and Agenda document schema, an exact-ID storage seam, Norn-backed persistence, and doctor diagnostics for quarantined structure and recoverable anchor problems.
- **Add the canonical Scratchpad lifecycle service** (MMR-330). Centralize working mutations, staged retry-safe freeze into a self-contained Artifact with `source_scratch` provenance, and guarded discard behind one storage-neutral service for thin transport reuse.
- **Agent-facing Scratchpad workflow** (MMR-331). Added the `mimir scratch`
  command group and matching `scratch_*` MCP tools with explicit stale-write
  guards, compact mutation receipts, full resume reads, recoverable freeze and
  safe discard flows, plus active Scratchpad discovery in `mimir overview`.
- **Scratchpad HTTP resource parity** (MMR-332). Add strict collection, detail,
  checkpoint, Agenda, freeze, and discard routes over the canonical
  `ScratchpadService`, including active Scratchpads in the HTTP Overview.
- **CLI and MCP task queries now support title-substring search** (MMR-339). `list` and `next` accept a case-insensitive `q` filter, exposed as `-q`/`--query` on the CLI, matching the existing core and HTTP behavior.
- **`mimir doctor` detects non-canonical stored timestamps, and `--fix` repairs
  the ones that can be repaired** (MMR-351). Two classes, decided when the
  finding is made and never re-decided at repair time. A value that names its
  instant — an offset zone, an absent millisecond, extra precision, and the
  space-separated and colon-less-offset spellings norn and the annotation
  reader already accept — is an `error` finding (`non-canonical-timestamp`)
  that `--fix` rewrites under a compare-and-set on the observed value. A **zone-less or malformed** value
  names none: `uninterpretable-timestamp` is reported as corruption and
  deliberately skipped as `requires-explicit-correction`, since reading it as
  UTC or as the host's local time would bake a silently wrong instant in
  forever. Both classes are scanned on every timestamp field of every document
  kind doctor can see, and on the `### <ISO timestamp>` headings of `## History`
  and `## Annotations` records
  (`non-canonical-record-timestamp` / `uninterpretable-record-timestamp`), whose
  values feed the same string comparisons. A missing or nulled stamp is
  unchanged territory — it stays the `missing-updated-at` check's story. A
  Scratchpad whose stored stamp is a repairable variant now routes to the
  repairable finding rather than being pinned unreadable.

### Changed

- **Date queries now speak one caller-zoned grammar on every surface**
  (MMR-349).
  Five operators over `FIELD:VALUE` tokens — `--on`, `--before`, `--after`,
  `--at-or-before`, `--at-or-after` — are the whole date vocabulary, and they
  reach every date-bearing resource: the three node timestamps on `list`/`next`, an artifact's
  `created_at`, and — new — a seed's `created_at`. A bare `YYYY-MM-DD` is the
  **caller's** calendar day, resolved through one request-wide IANA timezone:
  `--tz` on the CLI (defaulting to the invoking machine's zone), a `tz`
  argument on MCP, a `tz` query param on HTTP, and the browser's own zone from
  the console. Day windows are half-open and carry the real 23-, 24-, or
  25-hour length a timezone's rules produce, so nothing synthesizes a
  `23:59:59.999` bound. Timestamps must carry `Z` or a numeric offset and
  normalize to canonical ISO-ms UTC. Resolution and comparison live in one core
  module — no transport does date arithmetic of its own.
- **The console's artifact date filters are no longer off by a timezone**
  (MMR-349). A day picked in the browser was sent bare and read as a UTC day
  server-side, shifting the window by the viewer's offset; the console now
  sends its detected IANA zone alongside the dates. Its URL search params are
  renamed with them: `/artifacts?since=&before=` are now
  `/artifacts?atOrAfter=&atOrBefore=`. A bookmarked or shared link using the
  old keys still opens the browser, with those two filters dropped rather than
  applied — re-pick the dates.
- **An unreadable date bound is a refusal, not an empty set** (MMR-349).
  `created_at:notadate` used to compile to a warning and zero rows, and
  `created_at:2026-02-30` silently rolled forward to March 2 — a bound nobody
  asked for. Both are now validation errors, as are zone-less timestamps and
  (on MCP and HTTP) a bare date sent with no timezone.
- **Human-facing timestamps now read in the reader's own timezone** (MMR-350). Absolute
  date-times render local wall clock and carry a visible zone label —
  `completed  2026-08-05 09:14 EDT`, or a GMT offset where the zone has no
  abbreviation — instead of the raw UTC instant they used to print. A bare
  calendar day (the artifact table's one-liner, the console's ❄ / FROZEN
  microlabels) renders as the reader's own local day, with no label to carry:
  a date is not an instant. Dense rows take relative time instead: the seed
  queue's age column, the artifact feed, the scratchpad listings, and
  `overview`'s active scratchpads now read `3h` / `6d` / `8w` / `10mo` / `3y`.
  An `overview` session window compacts to one reading with its label stated
  once (`2026-08-05 09:14 → 09:43 EDT`), keeping both dates only when the window
  crosses local midnight. `mimir service status`'s recent-events lines read local
  too, though the event log itself is unchanged.
- **`-f json` / `jsonl` / `ids`, MCP, and the HTTP API are untouched** (MMR-350).
  The machine contract, the service event log, and the vault's own markdown all
  remain canonical UTC ISO instants, byte for byte — only the styled `table` and
  `records` formats and the console changed. A Scratchpad's `updated_at` is the
  concurrency token callers echo back to `--expected-updated-at`, not a reading,
  so it stays canonical on every format too. `--tz` now names the caller's zone
  for both halves of a query — the calendar day a bare date means, and the wall
  clock the styled formats render it in — so `mimir list --on … --tz Asia/Tokyo`
  no longer reports a Tokyo-day answer in the invoking machine's zone.
- **The canonical timestamp is now an invariant of stored data, not just of
  writes** (MMR-351). Every
  timestamp frontmatter field, on every document kind, is ISO-8601 UTC with
  millisecond precision and an explicit `Z`, as are the `### <ISO timestamp>`
  headings of `## History` and `## Annotations` records — because the query
  paths, the annotation sort, and the transition feed's cursor all compare
  stored stamps as **raw strings**, and an offset form or a missing millisecond
  sorts wrongly against every canonical stamp beside it.
  Norn's `datetime` type accepts those variants, so the invariant is enforced
  above it. The vault schema advances to v9 (a v8 binary refuses a v9 vault),
  and converge rewrites the variants that state their instant across every
  document kind: node, project, seed, artifact, and Scratchpad frontmatter.
- **Updated the full dependency set** (MMR-353). Current releases now drive the CLI, MCP server, console, build, test, lint, and formatting toolchains; the shared tooling configuration uses its current plugin and test-helper APIs.
- **Scratchpad Journal timestamps now obey the canonical persisted-instant
  invariant** (MMR-352). Doctor classifies zoned variants as repairable and
  malformed or zone-less values as requiring explicit correction; `--fix`
  rewrites repairable headings under whole-document CAS without changing their
  Journal number. Vault schema 10 applies the same normalization while
  converging older Scratchpads.
- **Richer deterministic demo workspace** (MMR-373). The owned fixture generator now creates a five-project fictional portfolio with archived work, direction prose, broader Artifact coverage, and stable state for documentation screenshots.
- **Console updates are now operator-controlled and form-safe** (MMR-369).
  New app shells install in the background without reloading open tabs; each
  tab keeps its current DOM and unsaved input until its operator chooses the
  persistent refresh action. Installed consoles check on focus, reconnect,
  visibility return, and a bounded interval, while the version footer and
  standalone header route through the same update controller. The app-shell
  precache is now asserted complete and duplicate-free. The serial two-build
  Chromium harness provides local and manual release verification for cross-tab
  activation, explicit refresh, offline launch, and reconnect.

### Removed

- **The retired date spellings are gone, with no aliases** (MMR-349). This is a
  breaking change: `--not-before` / `--not-after` are now `--at-or-after` /
  `--at-or-before`, and the artifact feed's `--since` / `--before <date>` window
  is replaced by the shared `created_at` date ops. The MCP `notBefore` /
  `notAfter` / `since` arguments and the HTTP `not-before` / `not-after` /
  `since` query params go with them, as do the console's `?since=` / `?before=`
  URL search params. Every retired spelling is refused by name with the
  replacement in the hint — never silently ignored; the HTTP API refuses the
  camelCase spellings (`atOrAfter`, `atOrBefore`) the same way, since an
  unrecognized query param would otherwise return the unfiltered set.
  (`GET /api/transitions?since=` is untouched: that `since` is an opaque
  cursor, not a date filter.)

### Fixed

- **Service status now validates daemon health responses** (MMR-337). Malformed or foreign payloads at `/api/health` fail soft as no response instead of reaching version comparison through an unchecked cast.
- **HTTP artifact date filters now match CLI and MCP validation** (MMR-338). The artifact feed rejects malformed or impossible date bounds and canonicalizes accepted timestamps to UTC before filtering.
- **Runtime safety boundaries now fail closed** (MMR-341, MMR-342). Only the literal production build profile can access production defaults, and stable self-update rejects malformed release redirect tags before version comparison.
- **The console's archived-project ❄ date was a UTC slice** (MMR-350). A project
  archived at 02:00Z showed the _following_ day to any reader west of UTC; the
  shelf now renders the reader's own calendar day, like every other date in the
  console. The drawer's `created` / `updated` / `completed` rows also gained the
  zone label they were missing.
- **`create` surfaces the `--` escape hatch for a leading-dash title** (MMR-359). A title like `--weird-title` used to parse as an unknown flag with no way out; the missing-title and unknown-flag failures on `create` now hint at the already-supported `--` option terminator, and `create task --help` shows a worked example.
- **Annotation bodies were unreadable in every human view of `mimir get`** —
  the styled `records` view showed only a count (`annotations  3`), forcing
  `-f json | jq` just to read a note back (MMR-361). `mimir get KEY --col
  annotations` now expands every annotation with its timestamp and content, in
  stable chronological order — one entry per line, with any wrapped or
  multi-line body indented under it, since (unlike `--col history`'s terse
  machine tokens) annotation prose can itself contain `; ` or span multiple
  lines. The default `get` output is unchanged — it still leads with the
  compact count. Machine formats (`-f json`/`jsonl`/`ids`), MCP, and the HTTP
  API were already structured and stay byte-for-byte unchanged.
- **`list`/`next` reject create/update-owned flags instead of silently ignoring them** (MMR-360). `mimir list --parent KEY` used to exit 0 with the FULL unfiltered board — the flag is create/promote's own selector, parsed through the one shared options table but never read by `list`/`next`. The verb-owned flag guard (MMR-321/MMR-322) now covers `--parent` plus every other write-owned flag whose spelling doubles as a query field (`--title`, `--summary`, `--target`, `--ref`, `--upstream`, `--host`, `--harness`, `--session`, `--branch`): a mismatched verb exits 2 with no stdout and a hint pointing at the uniform `--eq FIELD:KEY` selector, refused before any query runs or the store opens. The guard also covers `--project` (attach/seed/seeds' board selector) and `--requester` (seeds' own filter) — neither has a `QUERY_FIELDS` counterpart, but each is a real filter on a sibling verb, and `mimir list --project KEY` used to exit 0 with the FULL cross-project board instead of the per-project one the invocation looks like; both redirect to the real selectors (`-s, --scope KEY`, `seeds`) instead of a nonexistent `--eq`.
- **The embedded agent skill now teaches the Scratchpad** (MMR-375). The skill
  shipped in the binary had no coverage of the cycle's headline feature: a new
  `references/scratchpad.md` teaches the episode lifecycle — create,
  checkpoint, Agenda, the `--expected-updated-at` token discipline, resume via
  `overview`, and the freeze/discard endings — and
  the `overview` facet lists in `SKILL.md` and `references/querying.md` now
  include **active scratchpads**, matching what the command actually prints.
  `finishing.md` reconciles the retrospective paths: a session that ran on a
  Scratchpad freezes it (`-t session_summary`) rather than attaching a
  parallel file. Two smaller teaching gaps close with it: clearing a task's
  seed pointer with the literal `--upstream none` sentinel (MMR-301), and the
  `--` terminator for a leading-dash `create` title (MMR-359).

## v0.17.0 - 2026-08-02

### Added

- **`update --upstream` can now clear the seed pointer, not just set it**
  (MMR-301). `mimir update <task> --upstream none` removes a task's
  requester-side seed pointer; the same explicit `"none"` sentinel clears it
  through the MCP `update` tool's `upstream` arg and the HTTP
  `PATCH /api/nodes/:id` body's `upstream` field — one grammar across all
  three transports. Blank or omitted `upstream` still never clears it (a
  deliberate rejection carried over from MMR-284): only the literal `none`
  token does, and it's collision-free since a real seed id is always
  `KEY-sN`.
- **`mimir doctor` detects a node or project document with a missing or nulled
  `updated_at`** (MMR-312). The read path silently tolerates both shapes — a
  task or project loads fine either way — but the write path's CAS co-write
  invariant (MMR-303) refuses every mutation against such a document, leaving
  it permanently unwritable until repaired. Doctor now surfaces it as
  an `error` finding (`missing-updated-at`) so the corruption is visible before
  the next write hits it. `--fix` repairs it deterministically: the stamp is
  seeded from the document's `created` timestamp when present, else the
  repair's own timestamp, applied through the same one-plan-plus-rediagnosis
  flow every other supported repair uses.
- **Artifacts now carry `updated_at`** (MMR-317). The artifact contract and
  frontmatter gain the `updated_at` stamp, and the vault schema advances to v5
  (a v4 binary refuses a v5 vault). The stamp is metadata-only — the frozen body
  stays append-only — and is deliberately not a required field, so legacy
  artifacts predating it stay readable and are repaired through the supported
  path rather than flagged unreadable.
- **Artifacts now carry an optional `summary` lede** (MMR-319). `attach` and
  `update` accept a `summary` on all three transports (CLI `--summary`, the MCP
  `attach`/`update` args, the HTTP artifact POST/PATCH bodies), and it surfaces
  in every artifact projection — `get KEY-aN`, the `artifacts` facet, and the
  portfolio artifact feed. It mirrors the node `summary` exactly: the same
  256-character cap and the same core normalization (newlines collapse, blank
  clears), so one refusal wording covers both. The vault schema advances to v6
  (a v5 binary refuses a v6 vault); the field is deliberately optional and not
  required frontmatter, so an artifact without a lede is a legitimate record,
  not a repair signal.
- **Tasks carry four optional in-flight execution fields — `host`, `harness`,
  `session`, `branch`** (MMR-320). They are the _resume handles_: what
  is happening, what did happen, how do I continue. `start` records them at the
  claim (CLI `--host/--harness/--session/--branch`, the same args on MCP and
  the HTTP action route), and they surface on every task projection — `get`,
  `-f json`, and the `--eq`/`--has` query surface. They are deliberately not
  telemetry: anything recoverable from the session (model, durations, token
  counts) stays out, and Mimir makes no liveness claim. The vault schema
  advances to v7 (a v6 binary refuses a v7 vault); the fields are optional
  `field_types` only, never required frontmatter, so an unclaimed task is a
  legitimate record and no doctor check reads them.
- **Projects, initiatives, and phases carry an owned `## Next` direction
  narrative** (MMR-321). What to work on next stays derived (ready ∩ rank); this is the
  non-derivable residue — the editorial statement of where a container is
  headed, as free markdown in its document body. `update` accepts it on all
  three transports (CLI `--direction`, the MCP `update` arg `next`, the HTTP
  node/project PATCH body field `next`), and it surfaces on `get KEY` /
  `get KEY-seq` and as `--col next`. Tasks, seeds, and artifacts refuse it in
  each transport's own inapplicable-field voice — direction prose is a container
  surface, and a task's prose homes are its description and annotations.

  **Replace-not-append**: a write re-authors the whole section, and a blank
  clears it (the heading goes with the prose, so an absent section and an empty
  one are the same state). There is deliberately no append mode — append grain
  is what let hand-maintained work-state sections grow monotonically. The write
  rides the ordinary CAS-guarded plan and co-stamps `updated_at`; re-authoring
  the identical text writes nothing at all, and a conflicting concurrent write
  refuses on that CAS so the writer re-reads and re-authors against the current
  board instead of replaying a stale draft. The prose is uncapped, like
  `## Task Description` — only the short `summary` lede carries a length limit.

  **A hand-duplicated `## Next` refuses the write.** norn warn-omits an
  _ambiguous_ heading from a section read exactly as it omits a _missing_ one,
  and its structured failure channel doesn't distinguish them — so "the section
  didn't resolve" can't be read as "there is no section". The write path counts
  the anchors and refuses, rather than splicing in a further copy on every run
  or reporting a clear that removed nothing. `mimir doctor` gains
  `duplicate-next-section`, naming each extra heading's line (it is not
  auto-repairable — which copy is the live narrative is a human call). A first
  write that finds no unambiguous `## History` anchor to splice above likewise
  refuses by name instead of as an opaque apply failure — and says which fault
  it hit, since "add the heading" and "delete the duplicate" are opposite
  repairs.

  `update` is the only write surface: `create` refuses `--direction` and points
  at `mimir update <id> --direction "…"`, and the HTTP create body rejects a
  stray `next` field, so the narrative is never accepted and discarded.

  This section needs no vault schema change of its own (the cycle's bump to v7
  comes from the resume handles): the generated norn rules constrain frontmatter
  only, so a new body section needs no rule and no converge.

  The CLI flag is `--direction` rather than `--next`, because `--next` is
  already `self-update`'s boolean prerelease-channel selector and one options
  table cannot carry a flag under two types. `--direction` describes what the
  section holds; the field is spelled `next` everywhere else. Since a boolean
  flag swallows no value, `mimir update <id> --next "text"` would otherwise have
  exited 0 having written nothing — `--next` on any verb but `self-update` is
  now a usage error pointing at `--direction`.
- **`mimir overview` composes recent sessions, needs-attention listings, and
  owned direction prose** (MMR-322). The orientation
  surface stops being a queue summary and becomes the whole boot picture, on the
  CLI, the MCP `overview` tool, and — new — `GET /api/projects/:key/overview`,
  all through one shared wire mapper.

  **`sessions`** is derived work state, never stored: `## History` rows grouped
  by the `session` resume handle `start` stamped (MMR-320), each group carrying
  its activity window, the tasks it touched, and its handle-echoing row count. A
  `session_summary`-tagged artifact joins on by linked-task overlap and lends its
  `summary` lede (MMR-319) — newest artifact wins a contested group, an artifact
  attaches to at most one, and a summary that overlaps no group keeps its own
  knowledge-only entry rather than vanishing. The overlap rule is a disclosed
  heuristic over the evidence today's records carry; an explicit session key
  would replace it wholesale. Rows written before the handles existed are simply
  unattributed — never bucketed as an "unknown session".

  The section reports `N shown`, deliberately not a count: unlike the other
  sections — whose populations are a filter over the working set already in hand
  — this one is composed from bounded reads, so an older session can be missing
  and summary-only entries can push the figure above the number of derived
  groups. Two attribution limits are documented rather than papered over, both
  following from MMR-320's echo policy: only `start` and the clearing verbs
  (`done`/`abandon`, `park`/`block`) echo a handle, so a review-only session
  leaves no mechanical trace; and a clearing row echoes what the task still
  carried, so a takeover that never re-stated `--session` credits its `done` to
  the session it took over from. `mimir artifacts -t session_summary` is the
  unbounded, pageable view.

  **`hygiene` gains listings** behind its counts: the first 5 blocked tasks (with
  their hold reason), stale tasks, and untriaged seeds (with the derived lede),
  each task row carrying the attention lane its status word falls in — the same
  `awaiting_you`/`live`/`needs_unsticking`/`at_rest` vocabulary the console's
  project cards speak (MMR-101), shared rather than re-spelled. The counts are
  unchanged and stay TRUE against the caps. `dropped` remains count-only: it
  counts records the tolerant reader dropped, which are by definition not tasks
  anyone can list.

  **`direction`** renders the owned `## Next` prose (MMR-321) verbatim — the
  project's, plus that of every container parenting live work (a task in flight
  or ready), deduped. A dormant container's narrative stays one `mimir get` away
  rather than turning a boot surface into a document dump. The envelope key is
  `direction` because `next` there is already the ready-queue head; the
  node-level field keeps its `next` spelling.

  Prose is read for every such container and only the rendered list caps, so the
  section's `count` is a true total and the human render names any remainder.
  Ordering it the other way — capping containers before reading, or drawing
  candidates from the CAPPED ready head rather than the whole ready set — would
  hide the one container carrying direction behind five that carry none, or hide
  it for no reason but its work's rank.

  In-flight rows now show their resume handles compactly in the human render
  (`harness@host · branch · session`), omitted entirely when unset. The JSON
  already carried them, so this is a render change only.

  Every added section is capped at 5 against a true count, and every added read
  is bounded by construction rather than by board size: `## History` for the 20
  most recently touched tasks in scope (the whole-vault transitions feed has no
  scope or `since` push-down, so it would read every other project to answer a
  question about this one), one `session_summary` artifact page, one batched seed
  description read, and `## Next` for the project plus the deduped parents of
  live work. No vault schema change — everything here is derived or reads fields
  that already exist.
- **`mimir artifacts` — the cross-project artifact feed as a flat verb**
  (MMR-322), with the matching MCP `artifacts` tool. A read-only envelope over
  the portfolio search that has backed `GET /api/artifacts` since MMR-52 —
  `-s`, `-t`, `--since`, `--before`, `-q`, `--limit`, and `--offset`, all
  AND-composed — newest-first and metadata only: id,
  project, title, tags, the `summary` lede, `created_at` (a frozen body is still
  `mimir get KEY-aN --col content`). Unlike `overview` it is a cross-project
  read: scope defaults to the binding and `-s all` widens to the portfolio.
  Archived projects' artifacts read as absent. The querying doctrine
  applies — a well-formed query matching nothing is an empty set at exit 0 with
  the reason on stderr, while a malformed `--since`/`--before`/`--offset` is a
  usage error at exit 2, decided before the store is ever opened.

### Changed

- **Help output is colorized on a TTY** (MMR-300). Root help (`mimir -h`/`--help`),
  group pages, and per-command `-h`/`--help` now style section headers (`usage:`,
  `flags:`, the `read:`/`lifecycle:`/… group headings) bold and command/flag names
  cyan; descriptions and examples stay plain. Routed through render.ts's existing
  `plain` contract (NO_COLOR / `--ascii` / non-TTY), so a piped or `--ascii` run is
  byte-for-byte identical to before — color is pure decoration, never information.
- **The Norn store adapter is consolidated under `core/store-norn/`** (MMR-307).
  The client, plan, decode, apply-report, and writer modules, plus the
  artifact/body-section/seed/transitions Norn readers, now live together
  inside the `core` layer boundary instead of a separate `norn/` directory —
  breaking the `core` ↔ `norn` directory cycle. No behavior change; the
  layer lint's standalone `norn/**` override was absorbed by the existing
  `core/**` boundary.
- **The write path enforces the CAS co-write invariant at runtime** (MMR-303).
  Every document a write plan mutates must carry at least one op guarded by a
  non-null `expected_old_value`; the writer now refuses an unguarded plan
  before it reaches `vault.apply` instead of trusting each verb's discipline
  by review alone. A refusal names its class: a document whose frontmatter
  lacks a usable `updated_at` (hand-edited or pre-mimir) is a validation
  error with the repair step, while a verb that co-wrote no guard at all is
  an internal invariant. To keep the first tag on an untagged entity guarded,
  tagging co-writes the `updated_at` stamp whenever the tag set actually
  changes — an idempotent re-tag now writes nothing at all, so it no longer
  rewrites the `tags` field and never moves `updated_at` (the stale clock and
  attention recency read it).
- **Create logic is unified behind one core `createNode` verb** (MMR-304). The
  CLI, MCP, and HTTP handlers used to each re-implement the same create
  machinery — the type dispatch, the parent token shape and kind rules, the
  priority/size enum checks, the `upstream` wire parse, and the open_ended
  container-only rule (MMR-204) — with the guard comments copied per transport
  and the error wording drifted. That machinery now lives once in
  `core/create.ts`, composing the existing per-type verbs (which keep their
  in-transact invariants); each transport is reduced to argument mapping and
  echo. Where the transports had drifted on the same check, the wording is
  unified in the core voice: an invalid priority/size reports
  `invalid priority: <x>` with the enum in the hint, and a malformed parent or
  `upstream` reads the same on every surface. Required-argument checks stay
  with each transport in its native error class, and the CLI's project-create
  confirmation gate is unchanged.
- **Attach link-resolution is unified behind one core `resolveAttachTargets`**
  (MMR-305). The CLI, MCP, and HTTP handlers used to each re-implement the same
  attach machinery — resolving the node refs, enforcing the one-project
  invariant, and reconciling an explicit `--project`/`project` against the
  links — by three different algorithms, and only HTTP deduped a link that
  repeated the anchor or another link. That resolution now lives once beside
  `attachArtifact` in `core/mutations/data.ts`, over a single working-set
  snapshot; each transport is reduced to token gathering (its positional/anchor
  plus link list, with its native required-argument error) and echo. All three
  now dedupe a repeated token or a link equal to the anchor, share the wording
  `all the links must be in one project`, and report a disagreeing explicit
  project identically as `the project disagrees with the links' project`
  (previously `--project disagrees with the links' project` on the CLI and
  `project disagrees with the links' project` on MCP). A link token that names a
  project, artifact, or seed is now named by kind (for example
  `MMR is a project, not a task, phase, or initiative`) rather than the
  misleading `doesn't exist` the transports used to return, matching the
  kind-aware parent resolution MMR-304 adopted; a genuine missing ref still
  reads `<ref> doesn't exist`. That kind-aware upgrade also changes the error
  class for a wrong-kind token from `not_found` to `validation` — on HTTP a
  `POST /api/nodes/:id/artifacts` whose anchor or link names a project,
  artifact, or seed now returns 400 (previously 404), and the machine-readable
  `error.code` reads `validation`; HTTP kind errors carry the surface's route
  pointers (including the new `seeds live at /api/seeds`).
- **Three more guard checks unify behind one declaration each** (MMR-306).
  The `invalid priority`/`invalid size` enum asserts core's create path
  already owned (MMR-304) now cover the update and seed-promote paths too —
  `core/create.ts` exports `parsePriorityValue`/`parseSizeValue`, and the
  hand-copied `isMember(…, PRIORITY_VALUES)` checks in the MCP and HTTP
  update/promote handlers are gone in favor of calling them. The per-kind
  "which update fields don't apply" lists the CLI and MCP each hand-typed for
  `update` on a project, artifact, and seed are now one table,
  `inapplicableUpdateFields` in `core/mutations/data.ts`, its field
  vocabulary a `Record` over the full key union so a new update field that
  skips the table is a compile error — each transport
  keeps its own rejection wording, flag spelling, and error class (the CLI's
  seed guard stays usage/exit-2; everything else stays `validation`), sweeping
  over the shared table instead of retyping the field set. And the query
  operator vocabulary the CLI and MCP re-typed as `OP_FLAGS`/`OP_ARGS` is now
  derived from the contract's `QUERY_OP_VALUES` — the CLI iterates it
  directly (its flags are spelled identically to the op), and MCP's op → arg
  key mapping is a `Record` keyed by the full `QueryOp` union, so a new
  contract operator is a compile error in the mapping rather than a silently
  unfiltered flag. No user-visible wording changed; the one behavioral note is
  that when a caller passes _several_ simultaneously-inapplicable update
  fields at once over the CLI or MCP, which one is named first may differ
  from before — the single most common case, one field at a time, is
  unaffected.
- **The MMR-303 degraded-document refusal now points at `mimir doctor --fix`**
  instead of a hand edit. The hint reads: "the document was hand-edited or
  predates mimir management — run 'mimir doctor --fix' to repair it".
- **The data-plane fields collapse behind one field spec** (MMR-314). Every
  updatable and/or queryable scalar fact on a work node — `summary`, the
  `lifecycle`/`hold`/`hold_reason` status axes, `priority`/`size`,
  `external_ref`/`upstream`, `target`, and `open_ended` — is now declared
  exactly once, in a field-spec table (`core/field-spec.ts`) whose entries name
  a **kind** (`string`, `seed-ref`, `bool`, `enum:priority`, …) that owns the
  parser/emitter pair and the query semantics. Both codec
  directions now derive from that one entry: the frontmatter decode
  (`store-norn/store.ts`) and emit (`vault-frontmatter.ts`) each became a
  generic loop over the spec, so a field wired for emit but not decode — the
  silent read-back bug the hand-maintained inverse pair invited — is
  structurally impossible, guarded by a round-trip property test over every
  spec'd field and node kind. The `update` applicability gates
  (`mutations/data.ts`) and the query registry (`core/query.ts`) likewise
  project from the spec rather than restating the field vocabulary in parallel
  tables, and the create/update wire parsers (`parsePriorityValue`,
  `parseSizeValue`, `parseUpstreamValue`, and the `upstream` seed-ref decode)
  moved out of `core/create.ts` into `core/field-spec.ts` alongside their
  kinds. The identity/topology plane
  (id, type, parent, rank, tags, the timestamps, transition history, body
  sections, and the always-present `title`) stays bespoke — the two-plane
  boundary is deliberate. No user-visible behavior changed; transport
  derivation from the spec (CLI flags, MCP schemas, HTTP allow-lists) is a
  later phase.
- **The field transport surfaces derive from the spec** (MMR-315). The three
  data-plane field surfaces stop hand-listing field keys and project from the
  one field spec: the
  CLI's `UPDATE_FIELD_FLAGS` becomes a view template (a default `--<kebab-key>`
  flag plus the few spellings that diverge — `--ref`, `--desc`, and
  `open_ended`'s on/off pair); the MCP `update`/`create` tool schemas compose a
  spec-derived field fragment (each arg typed by a per-kind zod fragment) with
  their bespoke identity args; and the HTTP node create and PATCH body
  allow-lists derive their data-field portion from the spec's `update` keys.
  Each transport's `update` path now also _applies_ the derived fields through a
  shared per-kind wire parser (the same `parsePriorityValue`/`parseUpstreamValue`
  bindings, so wording is byte-identical), closing the gap where a field could be
  advertised and accepted yet silently dropped; a route-level propagation suite
  drives every spec field end-to-end through all three transports — on both the
  `update` paths and the (still hand-mapped) create paths — as the pin.
  Adding a field with an existing kind is now one spec
  entry that surfaces on all three transports with no transport edit. The
  pure-fact half of the spec — field keys, kind names, and the
  `appliesTo`/`update`/`required` flags — also moved into `@mimir/contract`
  (`FIELD_FACTS`) so the console can eventually read it; the kind parser/emitter
  registry stays in the core, which composes the facts with those bindings. No
  user-visible behavior changed. The MCP tool schemas and the CLI rejection
  wording are byte-identical; the only rendered-text changes are the field
  ordering in the HTTP unknown-body-field error hint and the CLI `update`
  `changed`-echo list, both now the spec's canonical order (the field sets and
  labels are unchanged).
- **The uniform verbs derive from an operation registry** (MMR-316). The twelve
  uniform verbs (six lifecycle — start/submit/return/done/abandon/reopen, four
  hold — park/unpark/block/unblock, and archive/unarchive) stop restating the
  same few facts once per transport and derive from one registry: one
  entry owns the subject id-kind, reason policy, state transition, and canonical
  summary. The CLI's twelve switch arms and twelve echo handlers collapse to one
  generic arm; the MCP tool registrations and the HTTP action routes loop-
  generate; and all rendered text (CLI terse-help rows, per-command
  descriptors, echo signposts, and MCP tool descriptions) becomes a
  per-transport view template over the facts. Adding a uniform verb is now one
  registry entry plus one core mutation, surfacing on all three transports with
  no transport edit. The pure fact table lives in `@mimir/contract` (`OP_FACTS`)
  so the console can eventually read it; the `run` bindings stay in the core.
  The CLI echo lines are byte-identical. The CLI help and MCP descriptions are
  now derived: the terse-help rows are byte-identical except `archive` (its
  two-line entry becomes one line, reworded to "freeze + hide it and its subtree
  (reversible)"); the per-command summaries for done/park/block/archive/
  unarchive and every MCP tool description are regenerated from the canonical
  summary plus the transition and reason clauses (the richer hand-authored prose
  is replaced by the derived form — the per-verb examples stay hand-authored).
  The `POST /api/projects/:key/unarchive` route now rejects an unexpected request
  body (the empty allow-list every reason-less verb already enforced), matching
  the other reason-less routes; no URL or success-path behavior changed. The MCP
  `tools/list` registration order also changed — archive/unarchive now register
  last, following the registry's verb order (tool ordering is not a contract).
- **`summary` joins `title` as an artifact's mutable metadata** (MMR-319). The
  artifact `update` now accepts both, riding the same CAS-guarded write plan
  that co-writes the `updated_at` drift stamp (MMR-317); the body stays frozen. Transport rejections for inapplicable fields say so.
- **There is no claim verb — resume and takeover are a plain `update`**
  (MMR-320). `in_progress` already is the claim and `start`'s CAS-guarded
  `todo→in_progress` assert already makes claiming atomic, so overwriting a
  handle is an ordinary patch on all three transports (a blank clears one).
- **The lifecycle verbs clear the handles at the right boundaries** (MMR-320).
  `done`/`abandon` and `park`/`block` clear all four — settled or held work is
  not in flight, and a stale pointer is worse than an absent one — while
  `submit`/`under_review` and `return` **keep** them, since the branch and
  session stay the live pointers at the human gate. `reopen`/`unpark`/`unblock`
  restore nothing; a resuming agent re-states them with `update`.
- **`## History` rows echo the handles they move** (MMR-320). A claiming or
  clearing transition appends ` · key=value` pairs to its edge line, so the
  append-only log preserves claim succession. A row that moved no handle is
  byte-identical to one written before the field existed. To keep that log
  lossless, a handle value carrying the pair separator — a `·` **surrounded by
  spaces** — is refused at the write with a named validation error. The rule is
  exactly that narrow: a bare `a·b` is a perfectly legal handle.
- **The `overview` wire envelope gains `direction`, `sessions`, and
  `hygiene.listings`** (MMR-322). Additive on every transport — existing keys,
  including the four hygiene counts, are untouched — but a consumer asserting the
  hygiene object _exactly_ now sees the `listings` key alongside the counts.
- **`-n`/`--limit` refuses a value it used to silently truncate** (MMR-322).
  Limits were parsed with `parseInt`, which stops at the first non-digit: `-n 2x`
  and `-n 2.5` both capped at 2 and reported the result as if the caller had
  asked for that. A limit must now parse whole, as a non-negative safe integer,
  or the invocation is a usage error (exit 2). The new `--offset` shares the
  parser. Every previously-valid limit is unaffected.
- **Ordinary dev/from-source runtime commands no longer read the operator's
  global config** (MMR-325). They resolve runtime state only from explicit
  environment overrides or the isolated repo-local vault and dev port; the
  explicit `setup` administration flow and compiled production binaries
  preserve the installed config behavior.
- **Composable Mimir finishing flow** (MMR-323). The bundled skill now teaches
  transition, `## Next` grooming, and anchored session summaries as three
  standalone pieces that compose at task completion; concurrent direction edits
  now refuse for an explicit re-read and merge instead of replaying stale prose.
- **The shipped Mimir skill now reuses a project overview already supplied in
  Active Context** instead of redundantly running `mimir overview` during
  orientation (MMR-344). Direct invocation still loads the overview when it is
  absent.

### Fixed

- **norn's plan-schema-version refusal now carries an actionable hint** (MMR-298).
  A `vault.apply` refusal shaped
  `unsupported plan schema_version N; this norn build supports vM` — norn's
  plain-text response to a plan schema mismatch — used to surface as a raw
  validation passthrough with no next move, violating the
  [output-voice hint ladder](../../docs/output-voice.md#the-hint-ladder). The norn
  client seam now detects that shape and attaches a hint naming the fix in
  whichever direction applies: `N` newer than `M` points at `norn self-update`;
  `N` older than `M` points at `mimir self-update`; an unparseable variant
  names both. This doesn't fire against norn 0.48 (mimir already emits the plan
  schema it expects, MMR-297) — it's groundwork for the next plan-schema bump.
- **MCP unknown-tool calls stop leaking SDK text** (MMR-296). A CallTool
  request naming a tool that was never registered shipped the SDK's raw
  text verbatim (`MCP error -32602: Tool <name> not found`) as the
  tool-result — the same library-text class MMR-292 closed for schema
  misses, at the not-found site the guard didn't yet cover. The guard now
  intercepts this fault too and returns the structured
  `{"error":{code,message,hint}}` envelope: token as subject
  (`geet doesn't exist`), with a near-match suggestion when an edit-distance
  candidate exists among the registered tools (`did you mean 'get'?`) or a
  pointer at `tools/list` otherwise.
- **`mimir service <sub> -h` renders that subcommand's own help** (MMR-299).
  `service install`, `uninstall`, `start`, `stop`, `restart`, and `status`
  used to fall back to the six-sub group page — `service install -h` gave no
  hint of `--port` persistence, the unit defaulting to `serve`, or the
  dev-run refusal. Each subcommand now resolves its own descriptor (usage,
  arguments, flags), the same shape as every other targeted command; bare
  `service -h` still renders the group overview. Help text only — no command
  names or behavior change.
- **Seed writes on a document with a missing or nulled `updated_at` now refuse
  instead of silently writing unguarded** (MMR-313). The seed store's mutating
  verbs (`patch`, `transition`, `germinate`) co-write the `updated_at` stamp as
  their CAS drift guard, exactly like the node and project write path
  (MMR-303) — but a missing or null field emitted an unguarded null old value,
  so the write slipped through with no drift protection. All three now fail
  closed with the same degraded-document refusal, pointing the operator at
  `mimir doctor --fix`. `mimir doctor` now detects those seed documents
  (`missing-updated-at`) and `--fix` stamps them deterministically, seeded from
  the seed's `created` timestamp when present, else the repair's own timestamp.
- **Artifact metadata writes on a document with a missing or nulled `updated_at`
  now refuse instead of silently writing unguarded** (MMR-317). The artifact
  store's tag and title mutations (`tag`, `untag`, `update`) moved off the
  CAS-less write path onto CAS-guarded plans that co-write the `updated_at` stamp
  as their drift guard, exactly like the node/project (MMR-303) and seed
  (MMR-313) write paths. A missing or null field previously slipped through with
  no drift protection; all three now fail closed with the shared
  degraded-document refusal, pointing the operator at `mimir doctor --fix`.
  `mimir doctor` now detects those artifact documents (`missing-updated-at`) and
  `--fix` stamps them deterministically, seeded from the artifact's `created`
  timestamp.
- **Query verbs reject the artifact feed's flags again** (MMR-322). `--since`,
  `--offset`, and `-q`/`--query` live in the one global option table, so on their
  own they would have made `mimir list --since 2026-07-01` exit 0 with the
  UNFILTERED board — a silently-wrong answer where the invocation had previously
  been a hard unknown-flag error. They are now verb-owned by `artifacts` (the
  MMR-321 guard), and a stray one on another verb is a usage error pointing at
  the `--after created_at:…` op grammar `list`/`next` actually use.
- **Markdown-aware `## Next` ambiguity detection** (MMR-324). Direction writes
  and doctor now ignore heading-shaped text inside fenced and indented code,
  while continuing to refuse and report genuinely duplicated sections.
- **Stale doctor scopes are now visible** (MMR-326). `mimir doctor` warns when a
  named scope matches zero documents, including `--fix` runs, and `/api/doctor`
  reports scoped document-match metadata without changing diagnostic findings.
- **MCP tools now reject undeclared arguments instead of silently discarding
  them** (MMR-327). Runtime validation now matches the strict schemas returned
  by `tools/list`, with the offending argument named in Mimir's error envelope.

## v0.16.0 - 2026-07-16

### Added

- **`mimir overview` — the session-boot orientation surface** (MMR-278). A flat,
  id-free, scope-honoring read verb
  that composes one project's state into five attention-ordered sections: a header
  (id, status word, rollup distribution), in-flight tasks (`in_progress` +
  `under_review`, uncapped), the ready-queue head (`next`, top 5), dependency-gated
  tasks (`awaiting`, top 5, each carrying the upstream ids it awaits), and hygiene
  counts (untriaged seeds, blocked, stale, and the load's own dropped-record tally).
  Every section leads with its true total even when its list is capped. The core
  `overviewOf` query derives the whole surface from one working-set load plus one
  seeds read — never a `next`/`list`/`status` reload, never the doctor snapshot. It
  renders as styled sections on a TTY and one composite JSON envelope when piped
  (`-f json`); the same envelope is exposed as the MCP `overview` tool. `-s all` and
  the set formats (`table`/`jsonl`/`ids`) are rejected as usage errors that point at
  `mimir list`.

### Changed

- **The mimir skill's orientation gate is `mimir overview`** (MMR-291). The
  session-boot ritual collapses from three commands (`status KEY` → `list` →
  `next`) to one: the skill's gate now runs `mimir overview` (with
  `mimir triage` kept as the write-side sweep on owned boards), and
  `references/querying.md` teaches the composite first with
  `status`/`list`/`next` as the drill-down surfaces beneath its sections.
- **`--help` groups commands by taxonomy plane** (MMR-286). Top-level help now
  presents the work plane (flat verbs that read or mutate work state) and the
  machinery plane (installation/host/store commands) as two sections, and `skill`,
  `service`, and `self-update` gain their own command help on `-h`/`--help`
  instead of falling back to the top-level dump. Help text only — no command
  names or behavior change.
- **CLI messages reconciled to the output voice guide** (MMR-288). Not-found
  errors speak token-as-subject across every entity (`MMR-9 doesn't exist` —
  the `no project KEY` / `no seed KEY-sN` / `no artifact KEY-aN` / "the record
  was not found" family is gone); triage and seed-lane headers are lowercase;
  doctor severity tags use the tier-1 short spelling (`[err]`, never
  `[error]`); the self-update terminal line carries `[ok]`/`[err]`; help
  summaries drop their trailing periods; and
  [docs/output-voice.md](../../docs/output-voice.md) now records that the
  `note:`-only imperative rule scopes to error output — report bodies may
  carry row-bound `fact — next move` pointers. Wording only; the wire contract (envelope shape, field names, exit codes) is untouched.
- **The mimir skill teaches the settled CLI taxonomy** (MMR-287). The stale
  "no per-command help" claim is gone — every verb the skill's references
  teach has carried its own `-h`/`--help` since the COMMAND_HELP registry
  landed — replaced with the actual contract (per-command help is a flag
  reminder; the references remain the authority to drive from). The skill now carries
  the CLI grammar where it
  teaches the surface: the two-plane rule, flat lifecycle verbs with typed-id
  disambiguation, the `create <type>` creation grammar with `seed`/`attach`
  as the sanctioned exceptions, and the pre-1.0 hard-break rename policy.
- **The mimir skill teaches `reopen`** (MMR-293). The verb has existed in the
  CLI, MCP tool surface, and lifecycle grammar but was absent from
  the skill: the non-negotiables' verb enumeration and transition contract
  now name it, and `references/status-model.md` documents the transition it
  performs (a terminal task back to `in_progress`) — the deliberate
  correction path for a call that was wrong, never a substitute for filing
  new work as a new task.
- **Adopt norn 0.48: plans emit schema v2, reports read schema v3** (MMR-297).
  norn 0.48 (NRN-264) is a hard break with no compatibility shim:
  `MigrationPlan` moves to `schema_version` 2 (plans gain first-class
  `preconditions`) and `ApplyReport` moves to schema v3 (reports gain a
  precondition-results array). Every mimir write now stamps `schema_version: 2`
  on the plan it hands `vault.apply`, so mutations stop failing with
  `unsupported plan schema_version 1; this norn build supports v2`. The emitted
  plan is the minimal conformant v2 shape — an absent `preconditions` array,
  norn's own default — and mimir does **not** adopt owner-set precondition
  semantics (deferred to a follow-up decision). The apply-report decode already
  reads only `outcome` and the per-op fields, so the additive v3 report fields
  pass through untouched. norn 0.48 also retired the `.raw` structural facet, so
  `mimir doctor`'s record-health enrichment now reads exact on-disk document
  text through `vault.get { format: "markdown" }` (its output is unchanged).
  **Requires norn ≥ 0.48**; the CI norn pin moves to v0.48.0.

### Fixed

- **`self-update` respects SemVer prerelease precedence** (MMR-285). The stable
  gate parsed only the numeric triple out of a version string, so a machine
  running an `X.Y.Z-next.N` prerelease compared equal to the official `X.Y.Z`
  and `self-update` reported "already up to date" instead of installing the
  release. `compareSemver` now implements full SemVer §11 precedence — a
  release outranks a prerelease of the same triple, and shared prerelease
  identifiers compare numerically or lexically as SemVer dictates (`next.2` <
  `next.10`) — and `--next` resolves the atom feed's semver-max tag instead of
  its publish-order head, with the same downgrade guard the stable channel
  uses. `service status` inherits the comparator, so a running prerelease now
  correctly reads "restart pending" against an on-disk release of the same
  triple.
- **Status arrows render consistently through one shared helper** (MMR-288).
  Every transition/relation arrow is `old → new` (`->` under `--ascii`),
  fixing the mutation echoes that never degraded to ASCII and triage's
  reversed `<-` upstream-resolution arrow.
- **parseArgs failures speak house voice** (MMR-289). Raw `node:util` library
  text (including the verbose positional-argument advice) no longer ships in
  any output — human or JSON envelope. Every arg-parse failure on a known
  command is re-synthesized (`unknown flag '--x'`, `'--to' expects a value`,
  `'--ascii' doesn't take a value`) and carries exactly one hint per the
  [output voice guide](../../docs/output-voice.md)'s ladder: a near-match
  suggestion (`did you mean '--status'?`) when one exists, else the narrowest
  help pointer. Exit codes and envelope shape unchanged.
- **MCP/HTTP envelopes speak token-as-subject on misses** (MMR-290). The
  transport-local not-found strings — `no artifact with id KEY-aN` in the MCP
  artifact-update tool and `PATCH /api/artifacts/:id`, plus the HTTP
  catch-all route 404 (`no route /api/x` → `/api/x doesn't exist`) — join
  the token-as-subject family. The remaining transport-specific strings
  (HTTP body validation, MCP tool guards) audited conformant with the
  [output voice guide](../../docs/output-voice.md). Envelope shape and status
  codes unchanged.
- **`update … --upstream` on a project or artifact now errors instead of
  silently no-opping** (MMR-284). The flag joins the refuse-lists on both the
  CLI and the MCP update tool, like every sibling scalar flag ("doesn't apply
  to a project/artifact"), and the `update` help descriptor now documents
  `--upstream` (task only: requester-side seed pointer, reference-only). The
  patch capability itself shipped in v0.13.0 — this closes the gaps around
  it. (HTTP already rejected unlisted fields structurally.)
- **`mimir mcp -h` no longer starts the MCP server** (MMR-294). `serve`,
  `mcp`, and `version` are machinery loners
  intercepted
  ahead of CLI dispatch, so `-h`/`--help` on any of them used to be ignored:
  `mcp` hung awaiting stdio input, `serve` bound a port and converged the
  vault, and `version` printed the bare version instead of its help. All
  three now recognize `-h`/`--help` and render that command's help — the
  same descriptor-driven shape as every other verb — without touching the
  store.
- **Two envelope paths stop leaking library text** (MMR-292). The HTTP
  internal-error fallback (`respond.ts`) no longer forwards a non-domain
  exception's raw `.message` into `{error:{code:'internal',…}}`; it ships a
  synthesized house-voice fact plus a hint (`the request did not complete` +
  `run 'mimir doctor'`) and logs the raw detail — with request method/path —
  to the serve log's stderr instead. The MCP server re-voices the SDK's
  pre-handler input validation: a schema miss shipped the zod aggregation
  verbatim (`MCP error -32602: Invalid arguments for tool … [<zod issues>]`)
  as the tool-result text, so one choke point now re-validates with the SDK's
  own stored schema: on a miss it returns the same structured
  `{"error":{code,message,hint}}` envelope every tool fault uses — token as
  subject (`id must be a string`, `type is required`), one fault, one hint — and
  on a pass it writes the coalesced arguments back so the SDK's own re-validation
  sees the same value and cannot re-leak (an omitted `arguments` key otherwise
  reached the SDK as `undefined` and leaked for all-optional tools). Envelope
  shapes, status codes, and the advertised `tools/list` inputSchemas are
  unchanged; conforms to the [output voice guide](../../docs/output-voice.md).

## v0.15.0 - 2026-07-15

### Added

- **Doctor issue-count trailer on `next` / `list`** (MMR-184). When the
  tolerant reader drops or notes a record while building the working set a
  selection reads over — a duplicate stem, a dangling or cycle-closing edge, a
  missing project, an invalid lifecycle — `next` and `list` now print
  `⚠ N issues — run mimir doctor` as a stderr note, nudging an agent's boot
  orientation toward vault issues. The count is the whole-vault working-set
  tally (the shared validator's drop count over the full load, not scoped to
  `--scope` or the current selection), never a fresh `mimir doctor` pass — so
  doctor, which also runs seed and per-document checks, may report more.
  Stdout stays untouched, and a clean vault prints nothing; under `-f json` /
  `-f jsonl` the trailer is a JSON object line on stderr rather than prose,
  matching the existing warning-envelope convention. The archived-projects
  shelf (`list --status archived`) deliberately doesn't carry the trailer — a
  different, project-shelf resource path.
- **`mimir doctor` flags interior sequence gaps** (MMR-197). A new informational
  diagnostic reports a missing number below a project's max node or seed sequence
  that no surviving record or other finding accounts for — durable evidence of a
  hand deletion, since Mimir never reuses a seq (abandon is the lifecycle path) and
  Norn allocates `{{seq}}` as max+1. The check names the
  missing numbers (bounded for a pathological vault), stays non-gating, and is not
  repairable by `--fix`; recovery is `git revert` over the vault's snapshot history.
- **`mimir doctor` detects cross-directory duplicate artifact stems** (MMR-282). A new
  diagnostic reports when one artifact id (`KEY-aN`) resolves to more than one document.
  Detection only — which document survives is a human call, so `--fix` skips it.
- **The interior sequence-gap check now covers artifact sequences** (MMR-282). A missing
  artifact number below a project's max is reported the same way as node and seed gaps —
  informational, non-gating, and not repairable.

### Changed

- **Artifact and seed ids allocate through Norn's `{{seq}}` token** (MMR-196).
  Artifact and seed creates were the last sites deriving an id by client-side
  `max(seq)+1` with a create-exclusive retry loop; both now ride a single
  `create_document` plan op whose path carries the `{{seq}}` token Norn resolves
  at apply time, matching node creation. Plan-CAS is now the sole write mechanism
  for every create.

### Removed

- **Dead `NornClient` surface from the SQLite→Norn cutover retired** (MMR-195).
  `NornClient.edit()` (the set-then-edit fallback, superseded and callerless),
  `describe()` (its `vault.describe` call always passed `{}`, so the data-summary
  path it existed for was unreachable), and `count()` (callerless) are gone,
  along with their `NornToolName` union entries. `validate()` and `set()` stay —
  `doctor/snapshot.ts` and `vault/backfill.ts` still call them.
- **Fabricated `last_seq` / `last_artifact_seq` project counters dropped**
  (MMR-195). The Norn backend invented these two fields on every `Project` to
  keep the row shaped like the retired SQLite schema; nothing ever consumed
  them, and Norn allocates node ids from the project's documents directly. The
  fields are gone from the `Project` model and every write site that fabricated
  them (`store-norn.ts`, `norn/writer.ts`, `doctor/repair.ts`).
- **The `[store] backend` tolerated-ignore note** (MMR-279). A stray
  `[store] backend` (or its `artifacts` alias) key in the global config no
  longer prints a startup "ignored" note on `serve` — the `[store]` section
  now carries no declared keys, so a lingering key is a silent, ordinary
  unknown-key no-op like any other stray TOML content.

### Fixed

- **Promote-with-deps partial failure fired two toasts** (MMR-273). When a
  seed's promote succeeded but the chained `/depend` call failed, the console
  showed both the shared depend hook's raw-cause error and the promote
  sheet's honest recap for the same outcome. The hook now takes a `silent`
  option so a caller that owns its own outcome message can suppress the
  hook's toast; the promote flow uses it, so a partial failure surfaces
  exactly one message — the recap naming the spawned task. Create mode is
  unchanged: the hook still owns that toast, since nothing else narrates it.

## v0.14.0 - 2026-07-15

### Added

- **Doctor can repair deterministic structural corruption** (MMR-183). The new
  CLI-only `mimir doctor --fix [--dry-run]` normalizes CRLF bodies, restores the
  stem-owned project projection, adds provably missing canonical body headings,
  and recovers missing projects as archived containers. One Norn CAS plan applies
  once and post-image diagnostics verify each claimed fix; ambiguous or semantic
  findings remain byte-identical with stable skip reasons. Duplicate identities
  and resolver-equivalent headings are never
  rewritten, structural headings retain canonical order, HTTP enrichment uses the
  shared physical locator, and failed or indeterminate applies are rediagnosed.
  Applied machine reports partition each issue exclusively into fixed or failed;
  only dry runs retain planned outcomes.

### Changed

- **Changelog workflow: per-PR fragments compiled at the cut** (MMR-267). A PR
  now records its changelog entry as a `.changes/<slug>.md` fragment instead of
  appending to a shared `[Unreleased]` section, so parallel PRs no longer
  conflict on `CHANGELOG.md` — that file holds released sections only and is
  written by the release cut's compile step
  (`bun run changelog:compile --write --version X.Y.Z`; a bare
  `bun run changelog:compile` previews the pending section). `changelog-guard`
  now checks fragment presence and shape instead of diffing `[Unreleased]`
  bullets, retiring its false PASS/FAIL edge cases.
- **Canonical stems now carry identity end to end** (MMR-198). Existing CLI,
  MCP, HTTP, and UI ids stay unchanged while Mimir removes per-load synthetic
  integer mappings and the post-create whole-vault reload. Relocated documents
  retain identity; duplicate stems fail closed and `mimir doctor` reports every
  colliding path instead of accepting a scan-order winner.
- **Doctor diagnostics now share one whole-vault snapshot** (MMR-241). The CLI
  and HTTP record-health facet enumerate work-state documents once per run, then
  derive bodies, canonical scope, graph declarations, and section probes from
  that same document set. The snapshot also retains each path, frontmatter,
  body, and document hash for deterministic repair planning.

### Removed

- **Tag applications no longer carry a note** (MMR-270). The per-tag `note`
  affordance is retired from the entire tag surface — the CLI `mimir tag --note`
  flag, the MCP `tag` tool's `note` param, and the `note` body field on the
  HTTP `PUT /api/nodes/:id/tags/:tag` route are all gone, and the tag wire shape
  no longer emits a `note`. Tags are a plain string set (vault frontmatter has
  nowhere to hold a note), so a node/project note was already silently dropped
  and an artifact note was rejected; note-intent now routes to `annotate` (one-off
  rationale) or a tagged artifact (shared grouping metadata).

### Fixed

- **Scoped doctor diagnostics follow canonical document identity** (MMR-240).
  `mimir doctor -s KEY` and the project-scoped record-health facet now enumerate
  per-document inputs whole-vault before filtering by the authoritative stem, so
  a corrupt `project` frontmatter projection cannot hide a damaged document from
  its real project or misfile it into another project's report.
- **Norn adapter identity reads now fail closed at their final read boundary**
  (MMR-183). Targeted seed reads require `type: seed`, project-scoped seed lists
  resolve only that project's candidates, and section reads inspect successful
  records plus heading failures from one logical-stem operation. Relocated project
  diagnostics now retain the frontmatter key and exact physical path through
  repair and post-apply verification, while raw facet enrichment requires exactly
  one known logical owner.

## v0.13.0 - 2026-07-12

### Added

- **Runtime seed lede** (MMR-263). The seeds queue now shows a preview of each
  live seed's body. The list path batch-reads the `## Seed Description` section
  for the live seeds in one native section read and derives a bounded `lede`
  server-side — single-sourced so `mimir seeds`, the triage report, and the HTTP
  list wire (the console's 2-line preview) all show the same preview. Nothing is
  stored (derive, don't store): no schema field, no frontmatter projection, no
  doctor check. The full body stays the detail read; settled seeds get their
  lede on demand from it.
- **Record-health doctor surface + `/api/doctor` facet** (MMR-185). A new
  read-only `/api/doctor` REST facet over the shared validator — the same
  dropped-record diagnostics `mimir doctor` reports (one validator,
  two views) — enriched with per-project file groups (path, dropped/readable
  counts), each record's parse cause, what-it-was title, line + byte location,
  a source snippet with the offending token marked, and a nearest-legal
  suggestion over the closed vocabulary. Every read is a Norn read (the `.raw` disk representation, fetched by path so it resolves even for a
  document whose frontmatter won't parse). The console gains a Record-health
  panel (`/doctor`, mocks 15a/23b): file groups, per-record cause chip, the
  source snippet on a dark well in both themes, and Copy location (`path:line`)
  as the only affordance — strictly read-only. Damage surfaces as an amber chip
  in the project header, an amber vital on the Overview card, and a line below
  the needs-you set in the attention menu; all absent at zero findings. Amber
  throughout — the system is behaving; never red.
### Removed

- **SQLite store backend retired** (MMR-234). After the Norn-backend soak, the
  Norn-managed markdown vault is now the **sole** work-state store,
  and the SQLite rollback path is gone. Removed: the SQLite `Store`
  implementation and every per-slice arm (nodes, artifacts, body sections,
  seeds, transitions); the `db/` schema, Kysely migrations, and migrator; the
  `[store] backend` fence flag (Norn-default since MMR-232) with its
  `MIMIR_STORE_BACKEND` / `MIMIR_ARTIFACT_STORE` env overrides; the `MIMIR_DB`
  store-path override; the one-time `migrate schema` / `migrate artifacts` /
  `migrate nodes` cutover commands; and the now-unused `kysely` +
  `@meck93/kysely-bun-sqlite` dependencies. Mimir shells out to `norn` for all
  storage, so **`norn` must be on `PATH`**. Startup no longer opens
  any SQLite database (folds in the MMR-236 unused-db-open cleanup).

### Changed

- **Seed capture is one blob with a hard title cap** (MMR-263). Filing a seed
  now takes one text blob with commit-message semantics: the first line is the
  title, everything after the first newline is the `## Seed Description` body,
  split uniformly across the CLI `seed`, MCP, HTTP, and the console capture
  popover (a textarea — Enter files, Shift+Enter adds a body line). An explicit
  `--desc`/`description` still wins over the split. A first line longer than 120
  characters now **errors** with copy that teaches the split — the forcing
  function that keeps prose out of the title; `update --title` on a seed inherits
  the cap.
- **A legacy `[store] backend` config key is now ignored, not honored**
  (MMR-234). With the SQLite fence retired there is only one backend, so an
  existing config's `[store] backend` (or its pre-MMR-235 `artifacts` alias) is
  no longer interpreted — mimir prints a one-line stderr note and uses the Norn
  vault regardless. Existing configs keep working unchanged; remove the key to
  silence the note.
- **Seed filing contract sharpened to two paths** (MMR-264). The `seed` CLI
  help, MCP tool description, and the mimir + finishing-work skills (SKILL.md,
  seeds reference, review gate) now teach exactly two seed cases: an ask
  against **another** board (never file a task on a board you don't own,
  however shaped the fix), or an own-board idea/observation with no statable
  fix. Work discovered on your own board — review findings, test follow-ups —
  goes straight to `create task`; a statable fix is already triaged. Prompted
  by a 30-seed audit in which ~43% were own-board work-shaped follow-ups
  routed through the grooming queue as pure indirection.
- **Canonical mimir skill moved to `skills/mimir/`** (MMR-268), the
  `skills.sh`-installable layout (top-level `skills/<name>/SKILL.md`). A
  relative symlink at `.claude/skills/mimir` keeps Claude-harness
  project-skill discovery working; `mimir skill install` behavior is
  unchanged.

### Fixed

- **`--where upstream` reaches parity with `external_ref`** (MMR-265). The task
  `upstream` seed pointer became a readable projection field in MMR-252 but
  was never added to the field-operator registry, so `mimir list --eq
  upstream:KEY-sN` (and the `--in`/`--has`/`--missing`/etc. family) errored
  with "unknown field" — a filter-parity gap flagged at MMR-252 review time.
  `upstream` is now a queryable string field alongside `external_ref` on the
  shared core query layer, so the fix reaches the CLI, MCP, and HTTP
  transports at once.
- **`annotate` (and every other mutation echo) now reports a container's true
  rollup** (MMR-242). Annotating, updating, or otherwise mutating a container
  with children — an initiative, phase, or project — echoed `(rollup over 0
  direct children)` regardless of how many children it actually had, because
  the write-echo path requested a leaner facet set than `get` and never loaded
  the distribution the rollup count is drawn from. The CLI's node and project
  write-echoes and the MCP node and project mutation echoes (previously
  separately hardcoded facet sets) now all route through one shared
  `WRITE_ECHO_FACETS`, so every mutation echo rolls up over the same source
  `get` does.
- **norn 0.47 contract adoption** (MMR-266). Three verified contract breaks
  against norn 0.47 are absorbed. `vault.set` retired its map-shaped param
  (NRN-238): the new ordered `KEY=JSON` `field_json` tokens are now serialized
  inside the client, so `mimir tag`/`untag` and `update KEY-aN --title` persist
  again instead of silently reporting success while writing nothing. A
  `vault.get` that fails to resolve its target or every `--section` heading now
  sets `isError` while preserving its structured payload (NRN-214): the client
  hands that payload back rather than throwing norn's raw JSON blob, so `mimir
  triage` quarantines a corrupt/ambiguous `## Annotations` anchor into
  `failures[]` (and keeps reconciling the rest) instead of aborting the pass,
  and an absent-doc mutation fails loud with a clean mimir-side message. The
  doctor frontmatter check now recognizes the renamed `value-not-allowed`
  finding code (NRN-235, was `frontmatter-disallowed-value`), restoring
  coverage of foreign-`type` (untyped) documents; both codes are accepted.
- **`mimir skill install` no longer installs a stale skill** (MMR-264). The
  binary embedded its own checked-in copy of the skill
  (`packages/bin/skills/`), which had drifted several features behind the
  canonical `.claude/skills/mimir/` copy — installs shipped pre-seeds
  guidance and the retired `reopen` verb. The compile-time embed now sources
  the canonical copy directly (one source, no drift) and the installed skill
  gains the missing `references/seeds.md`.

### Added

- **Promote a seed into work** (MMR-248). Live seeds now grow a lead
  **Promote → task…** verb (untriaged, promoted, and ready lanes alike —
  promoting is repeatable while a seed is live, appending another spawned
  link each time). It opens the authoring sheet in a promote mode: the seed's
  title and description arrive carried and editable, the type is fixed to task
  (a seed germinates into one), and the home is suggested from the seed's
  project and kind — a bug lands in the project's lone standing (∞) container
  when exactly one exists, otherwise the picker falls back silently with no
  suggestion. A teal provenance strip states the contract ("the task links
  back to the seed; when it settles, the seed surfaces as ready to resolve —
  your verdict, never auto-closed"), and the seed stays in the queue as
  promoted. **Promote ↵** files it (a toast names the spawned task);
  **Promote & open** additionally routes to the new task's dossier.
- **Seeds console surface** (MMR-247). The console gains a grooming queue at
  `/seeds` (a "Seeds" nav entry beside Tasks and Artifacts) and a global
  low-ceremony capture popover. Press `s` from any surface — or "+ File a
  seed" — to open the popover: pick a kind (bug / idea / feature, tinted),
  type one title, optionally choose a project, and Enter files it (self-filed,
  so it lands untriaged as "you"). The queue groups seeds by the server's lane
  in fixed order — UNTRIAGED → READY TO RESOLVE → PROMOTED → SETTLED — with
  SETTLED folded to a bottom strip ("N · x resolved · y rejected") that
  expands to read-only terminal rows. Below the master-detail breakpoint the
  rows stack and expand in place; at and above it the queue becomes a fixed
  master list beside a reading pane (the artifacts-browser grammar) with the
  body prose, an editable description while the seed is live, and a
  requester / filed / project / spawned meta rail. Triage verbs are pinned per
  lane: **Reject…** and **Later** on untriaged rows, **Resolve — done** on the
  ready lane, each Reject/Resolve gated behind a required reason, with the
  Promote verb added in MMR-248.
- **Console version footer + stale-UI signal** (MMR-260). Every page now
  carries a quiet mono version line at the bottom of the shell, so an
  operator (or a screenshot-smoke) can tell "stale binary" from "broken
  design" at a glance instead of guessing. `/api/health` now also reports the
  running vault schema alongside its version. The line shows the daemon's
  reported version; if the loaded UI bundle was built with a different
  version than the daemon it's talking to, a subtle "· update available"
  hint appears next to it — the reload/restart call is still the operator's,
  this is only the tell.
- **New project + project lifecycle** (MMR-230). The console can now create and
  archive projects. Every "+ New project" trigger — the Overview header action
  (desktop), a dashed end-of-list row after the last lane (mobile), and a
  trailing project-picker row — opens the Meridian create-project sheet:
  autofocused TITLE, a mono KEY auto-suggested from the title (word initials,
  consonant fallback, clamped to 2–4 letters) that stays editable until create
  and is permanent after (it names every ID), an optional DESCRIPTION, and a
  footer `Create ↵` — the project lands in At rest. Duplicate/invalid keys
  toast the server's message verbatim and the sheet stays open. Project
  settings gains a **LIFECYCLE** section: the archive contract copy plus a
  slate **Archive project** button (slate in both themes — nothing is
  destroyed) with no confirm dialog; archiving closes the sheet, returns to the
  Overview, and raises an undo toast whose **Unarchive** restores the project
  — the toast holds for 10s, longer than the default, since it may
  still be the nearest recovery affordance at the moment of archive. Offline
  disables every create trigger and the Archive button. (The Overview header's
  `· {m} archived` clause and the shared undo toast are MMR-125's; this feature
  consumes them.)

- **Authoring sheet — one create surface for task / phase / initiative**
  (MMR-227). The board's create affordance now opens the Meridian authoring
  sheet (mock 19a), replacing the `TaskForm` create path (`TaskForm` remains
  the dossier's edit form). A **Task / Phase / Initiative** type selector
  governs the sheet — no status field for any type, nodes are born `new` — over
  an autofocused accent-ringed title, a project-spanning **HOME** picker whose
  legal parents follow the type (task → initiative/phase, phase → initiative,
  initiative → the bare project; open-ended parents wear ∞), an always-visible
  markdown description, a **DEPENDS ON** chip field with debounced task search,
  and a collapsed **SIGNALS · OPTIONAL** section (p0–p3 / s·m·l pills, raw-text
  tags rendered as chips). The footer carries **create another** (reset +
  refocus, sheet stays open), **Create & open** (routes to the new node's
  dossier), and the one solid **Create ↵** (slate in light). This is the first
  UI path that authors phases and initiatives. Dependencies apply post-create
  via `/depend` — accepted non-atomicity: on a depend failure the node
  survives, the error toasts, and the sheet holds a **retry-deps posture**
  pinned to the created node — the node stays visible and linked ("open it"),
  the frozen fields go dim, and resubmitting re-attaches the deps instead of
  creating a duplicate. Esc closes the innermost open popup (HOME picker, dep
  results) before the sheet, so typed form state survives a dropdown dismiss.
  Offline disables the trigger and both create buttons. Pre-fill props and a
  header slot leave the seam for the promote-seed flow (MMR-248); `recent:`
  parent chips are omitted until a recents source exists. API layer:
  `useCreateTask` generalizes to `useCreateNode` (type in the body,
  `open_ended` for containers), and new `useDepend` / `useUndepend` mutations
  wrap `/depend` & `/undepend`. The global toaster moves to the bottom-LEFT so
  error toasts never sit on (and intercept clicks meant for) the sheet rail's
  footer actions, and the kit `SegmentedControl` gains the full radiogroup
  keyboard contract (roving tabindex, arrow-key selection).

- **Tasks browser — the flat portfolio table** (MMR-228). `/tasks` is rebuilt
  on the Meridian design system as the escape hatch from every windowed view:
  every task, ever, across all projects, in one dense six-column table
  (STATUS / ID / TITLE / HOME / SIGNALS / ACTIVITY) sorted by last activity
  (rank deliberately absent). The header carries the all-time census ("{n}
  across {m} projects · {k} match") and "+ New task" (a project pick into the
  create sheet); the filter row is a labeled debounced title search, a project
  chip with picker, and a status chip-group whose `+N ▾` overflow discloses
  the rest of the task-closed vocabulary (the eight words a task can carry —
  container-only `new` is never offered) — the terminal words (Done,
  Abandoned) are first-class here. Terminal rows demote by ink tier onto the recessed well
  (never opacity), abandoned titles strike through, under-review rows carry
  the violet tint. Filters stay URL-addressable (`q`, `project`, `status`,
  `node`), deep-links restore exactly, and the footer echoes the canonical
  URL. Supporting API: `GET /api/nodes` now accepts a comma-separated
  `status` union (single values unchanged; one bad token voids the selection
  with the standard warning envelope), and list rows gain a `home` facet —
  owning project key plus parent title/open-endedness — so HOME renders
  "project › parent ∞" without per-parent fetches.

- **Archived shelf on the Overview** (MMR-125). Retired projects are visible
  again without leaving the Overview: a separate shelf below the At-rest
  lane — folded to an `ARCHIVED · n` count row ("frozen — hidden from every
  default view, picker included"), unfolding to dashed-border frozen cards
  with the greyed key, demoted title, `❄` archived date, a
  `{tasks} tasks · {artifacts} artifacts · readable, nothing writable` count
  line, and an inline **Unarchive** button. Unarchiving needs no
  confirmation — the card leaves the shelf and the project reappears in its
  live lane; the shelf is absent entirely at zero. The Overview header gains
  a `· m archived` clause, and a shared `Archived <title>` undo toast (with
  an Unarchive action) backs the archive flow — undo instead of a confirm
  dialog on either side. Offline demotes the shelf and inerts Unarchive. The
  project list wire grows an `artifact_count` facet so the frozen card can
  say what it's guarding — archived projects 404 on the detail routes, so
  the list row is the only address for it.

- **Artifacts browser rebuilt on Meridian** (MMR-229). The `/artifacts`
  master-detail browser is restyled to the settled console design. The master
  pane is a 360px column on the deep well: a labeled **title + body
  (substring)** search, active filters as removable accent-wash chips behind a
  `+ filter` unfold, **date-grouped** rows (THIS WEEK / LAST WEEK / month
  buckets, older rows demoted), a `{total} frozen` count, and a
  `newest first · windowed, scroll for more` footer. The reader carries a
  provenance-aware back-link (`← back to board · KEY-seq` when arrived from a
  node, else `← Artifacts`), a `❄ FROZEN <date> · IMMUTABLE` microlabel
  standing where an edit affordance would be (the record is append-only — there
  deliberately isn't one), the markdown body at a fixed 620px measure with
  inline code on dark machine chips **in both themes**, and a **provenance
  rail** on recessed ground: LINKED NODES (status dot + mono id + node title,
  navigable), PROJECT (navigable), and KIND · TAGS (the `kind:` tag namespace
  rendered as KIND). On mobile the rail becomes a chip row under the title
  where the **owning project is always the first chip** — an artifact with no
  linked nodes is never a dead end. Serving the rail, the HTTP artifact-detail
  wire (`GET /api/artifacts/:id` and its write echoes) now enriches `links` to
  `{id, title, status}`, resolved at read time; a dangling link degrades to its
  bare id.

- **Node dossier — deep-read detail overlay** (MMR-222). The node-detail
  surface (`?node=KEY-seq`) is rebuilt on the Meridian design system as a
  centered overlay over a dimmed board, replacing the right-anchored drawer at
  every mount (overview, tasks browser, project board/tree). One shared header
  (mono id, uppercase status pill, parent breadcrumb) sits over two columns: the
  left is the stable record — title, a violet **verdict block** shown only under
  review (a derived submitted-summary line + external-ref link over inline
  **Approve** / **Return with notes…**), full unclamped description, a
  **SIGNALS** / **BLOCKING** grid, and an **ARTIFACTS** chip row (❄ glyph); the
  right is the timeline ground on a recessed well — All / Activity / Notes tabs,
  a bounded feed with a bottom fade edge, filled status-colored dots for
  transitions versus outlined dots for notes, 3-line note clamping with expand
  in place, and a pinned append-only composer. The kebab is **retired** here:
  legal transitions surface as labeled verb chips (reason-carrying verbs open
  the shared reason dialog), alongside a **Move…** picker and **Edit**. Tags now
  render read-only in SIGNALS. The `?node=` URL contract (deep-link, Esc/✕
  close), TanStack Query data flow, invalidate-and-refetch writes, and offline
  inerting of every write affordance are preserved. Adds a reusable `pill` shape
  to the status-chip kit variant.

- **Node quick views** (MMR-223). Clicking a board card now opens a compact,
  read-only preview of that node in place — distinct from the full dossier — in
  two renderings gated on the board's existing `md:` split. On desktop it's a
  **drop panel** (6a): a full-width row inserted below the selected card's band
  row, the card marked with a ring (violet for under-review, teal otherwise) and
  a caret tying it to the panel, which shows the clamped description and signals
  on the left and, on the right, either the verdict block (**Approve** / **Return…**,
  the real `done`/`return` verbs) for under-review nodes or a status-context
  summary otherwise. On mobile it's a **shelf** (6c): a fixed bottom sheet with
  the id, status pill, title, clamped description, and three ≥44px actions — the
  primary verb, a **Verbs…** menu for the rest, and **Dossier ↗**. Esc closes the
  panel; ✕ closes either; only one is open at a time. The description and latest
  note are fetched per open (`nodeQuery`/`annotationsQuery`, mirroring the drawer)
  with a skeleton while loading; verbs run through the existing transition
  mutation and disable offline. The panel's **Full dossier ↗** and the shelf's
  **Dossier ↗** route through the existing `?node=` node-detail mechanism.

- **Mobile board** (MMR-224). The project board's phone surface
  (`/p/:key?view=board` below the `md` breakpoint) is rebuilt on the Meridian
  design system as a single-status view: one wash **status control** pill (dot +
  label + count + caret) that taps open a **nine-word bottom sheet** — a 2-column
  grid of every Status word in the canonical order with per-word counts, the
  active word carrying the wash-and-ring idiom — plus **swipe left/right** to page
  between statuses. The selected status's cards are grouped by band under inline
  band headers (name + `∞` for standing bands + hairline + per-status count),
  sourced from the shared band model, and rendered with the kebab-free board card
  at mobile touch sizing (13×14 padding, 15px title, 44px min hit target). The old
  six-tab column switcher is retired. Card taps open the node quick shelf
  (MMR-258, below); offline keeps the control and sheet browsable while card
  write affordances stay disabled. `new` and `abandoned` show their rollup
  counts in the sheet as census-only rows (the board never fetches their card
  lists — MMR-258, below).

- **Meridian wave-2 wiring** (MMR-258). Closes out the board/quick-view
  integration: the mobile board's card tap now opens the **shelf** (MMR-223)
  instead of routing straight to the dossier — its **Dossier ↗** still opens
  the full detail — and the shelf closes when the visible status page changes
  (swipe or the nine-word sheet). Under review, the shelf swaps its generic
  primary verb for the same **Approve** / **Return…** pair the desktop drop
  panel shows, with park/block/abandon still under **Verbs…**. The nine-word
  sheet's `new`/`abandoned` rows are now plain, quieter census rows — a count
  with no selection affordance — rather than disabled-looking dead buttons.
  The legacy kebab (`NodeCard`, `TransitionMenu`), unmounted since the Meridian
  rebuild, is removed.

- **Fixture vault generator** (MMR-255). A standalone dev script
  (`bun run fixtures:vault [path]`) seeds a throwaway Norn-managed vault with a
  one-of-everything set of work states — every Status word as a leaf and a
  container rollup, both open-ended-home readings, a backdated going-cold cohort
  (via a frozen clock), all four attention lanes across four plausibly-named
  projects, an orphan and an orphan-muted case, a dependency chain, tags,
  artifacts, and seeds in all four lanes — so the console's visual smokes can
  screenshot state-dependent UI treatments without pointing at a live personal
  vault. Built through the real core mutation path (no raw markdown writes); not
  wired into the release binary or CLI dispatch. Regenerates into a gitignored
  `.dev/fixture-vault` by default.
- **Board swimlanes** (MMR-221). The project board (`/p/:key?view=board`) is
  rebuilt on the Meridian design system as a band-spine × status-column grid.
  The header restyles to spec (title, key chip, status pill, rollup bar) and
  gains a **Bands** control that groups the board client-side — **Phase** (by
  nearest phase/initiative ancestor, the default), **Release** (by `release:*`
  tag, untagged trailing in *No release*), or **Off** (a flat grid) — as a new
  URL-addressable `?bands=` search param, default-stripped like `?view=`. A
  **HELD** ledge surfaces project-wide Parked / Blocked / Awaiting counts, and
  each swimlane cell carries the new card anatomy: the default live card, the
  under-review verdict card with inline **Approve** / **Return…** (the existing
  `done`/`return` verbs), the recessed Done card, and a lightweight cold marker
  on stale work. Data flow, drag-to-reorder, offline demotion, and the Done
  drill-through to `/tasks` are preserved.
- **Tree lens rebuilt as Meridian grouped panels** (MMR-225). The project tree
  lens (`/p/KEY?view=tree`) is re-cut into three flat visual levels: initiative
  (and standing-home) section headers, phase panels, and leaf rows — replacing
  the uniform nested-disclosure tree. Initiative headers carry an `INITIATIVE`
  microlabel, a derived `N done · M live · K review` leaf-count summary, and a
  rollup distribution bar over a teal child spine; standing homes read
  `STANDING` / `∞` / `OPEN FOR FILING` over a neutral spine. Phase panels always
  show a distribution bar plus an interpreted word (`in_progress` reads
  `IN MOTION`), never a bare status. Consecutive done phases fold to one recessed
  `Phases N–M` / `DONE · count` row, and a panel's parked leaves fold to a
  trailing `N parked · expand` row, both expandable in place. Under-review leaves
  gain inline Approve (`done`) / Return… (`return`, via the shared reason dialog)
  with a faint violet row wash; offline inerts them. The route, `?view=tree`
  search param, `TreeView` contract, and tree data fetch are unchanged.

- **Overview rebuilt to the Meridian console surface** (MMR-226). The `/`
  attention router is restyled to pixel-fidelity against the settled 3a mock: a
  desktop page header ("Projects" + count and the one solid "+ New project"
  action, disabled offline); four hue-keyed lanes (Awaiting you / Live / Needs
  unsticking / At rest) each led by a mono microlabel and a hairline rule that
  fades right, empty lanes omitted; project cards carrying a key/title/signal
  row, a distribution bar, and a grouped `live / ready / review / held`
  leaf-count row with per-lane treatment (violet border + glow and a
  "verdict waiting" count on Awaiting you, a red border and a blocked count on
  Needs unsticking, a live pip and a "moved …" recency tail on Live); the At-rest
  lane folds to a recessed strip of mono key chips, unfolding to the same card
  grid. The top-bar attention control becomes a calm "N for you" wash+ring pill
  (hidden at zero, never red or solid) opening a "Needs you" menu whose rows now
  render a `{status} · {ID} · {age}` meta line. Data flow, deep-links, polling,
  and offline demotion are unchanged.
- **Seed verbs across CLI, MCP, and HTTP** (MMR-245). The grooming-queue entity
  (MMR-244) gains its verb surface. `mimir seed "<title>" -k <kind> [-p KEY]
  [--desc …]` files a seed (target board and requester default from the bound
  board; filing into another board via `-p` records the bound board as the
  requester, else self-filed). `mimir seeds [-p KEY] [--requester KEY]
  [--status …] [--sort asc|desc] [--grouped]` reads the queue — live seeds
  oldest-first by default, a lane view (UNTRIAGED / READY TO RESOLVE / SETTLED)
  under `--grouped`. `mimir promote KEY-sN --parent <node> [task args]`
  germinates a seed into work via the existing create path (or `--link KEY-seq`
  records existing work), appends the spawned provenance link, and moves
  `new → promoted` on the first promote (repeatable). `mimir reject`/`resolve
  KEY-sN "<reason>"` are the terminal transitions (reason required); `mimir
  update KEY-sN` patches a live seed's title/kind/description. Tasks gain an
  `--upstream KEY-sN` flag on create/update exposing the requester-side seed
  pointer. MCP maps these 1:1 (`seed`, `seeds`, `get_seed`, `promote`, `reject`,
  `resolve`, plus `upstream` on the task tools); HTTP mirrors the artifacts
  resource — `GET`/`POST /api/seeds`, `GET`/`PATCH /api/seeds/:id`, and
  `POST /api/seeds/:id/{promote,reject,resolve}` — echoing full records. Every
  verb-facing read runs through one resolving seam that nulls an unknown
  requester and prunes a dangling `spawned` ref (and derives ready-to-resolve
  live), so a read never surfaces what the validator would drop; the `mimir
  doctor` seed/upstream severities are now truthful to that seam — dangling
  `spawned` and unknown `requester` are `error` (dropped/nulled on read), while
  a dangling `upstream` is `warn` (reference-only, surfaced for repair).
  - The seed wire carries a single-sourced `lane` (untriaged/ready/promoted/
    settled) so consumers derive nothing; `get KEY-sN` reads a seed on every
    surface; `seeds -p all` / `?project=all` reads every active board; and the
    `promote` echo carries a sibling `created` (the spawned task id) on MCP + HTTP.
    Archived-board consistency is enforced: a seed on an archived board refuses
    every mutation (no orphan task), an archived spawned board is hidden from the
    facet but counts as settled for ready-to-resolve, and an archived `requester`
    is nulled on read with a distinct `mimir doctor` `archived-requester` warn.

- **Triage pass — `mimir triage [KEY]`** (MMR-246). An explicit-run
  reconciliation over ONE board (bare `triage` uses the bound board; `triage KEY`
  targets another), self-contained — no vault-wide scans, no cross-board
  mutation. Three checks: (a) surfaces the board's new/untriaged seeds; (b) flags
  its promoted seeds whose spawned work has all settled (ready to resolve — an
  attention signal, **never** an auto-close); and (c) over the board's OWN tasks
  whose `upstream` seed went terminal (on any board), appends an idempotent
  annotation recording the resolution (`upstream KEY-sN resolved: <reason>` /
  `rejected: <reason>`, the reason pulled from the seed's `## History`) and
  suggests unblock for a blocked task. It **writes the check-(c) annotations by
  default** (running it is the intent) but **never transitions anything** —
  unblock/resolve stay operator suggestions; `--dry-run` previews with no writes.
  The annotation marker is machine-recognizable, so a re-run recognizes its own
  work and is a no-op (idempotent for serial re-runs; concurrent passes over one
  board can duplicate, so the pass is single-writer per board). Check (c) skips
  already-settled (`done`/`abandoned`) requester tasks (annotating them would
  re-activate their attention recency), and isolates each task: a per-task read
  fault or a corrupt `## Annotations` anchor (surfaced via the MMR-239
  section-resolution seam, pointing at `mimir doctor`) is recorded in the report's
  `failures` section and skipped rather than aborting the whole pass. A report,
  never a gate — it always exits 0. Surfaced on the CLI and MCP (`triage`, 1:1);
  the report is operator/agent-facing (the console's triage surface is the seeds
  queue UI, MMR-247), so HTTP is out of scope for the pass itself.

- **Seeds — the grooming-queue entity** (MMR-244). A seed is a record
  filed against a project that implies no work, only triage (`idea`/`bug`/
  `feature`), with its own `KEY-sN` id grammar and a small lifecycle
  (`new → promoted | resolved | rejected`; `promoted → resolved | rejected`,
  terminal states set only by explicit verbs). It is the artifact model's sibling
  — project-anchored, **not** a tree node — living at `KEY/seeds/KEY-sN.md` as a
  markdown doc (`## Seed Description` + `## History` + `## Annotations`) the Norn
  vault owns; a `Store.seeds` seam parallels `Store.artifacts` (**Norn-backed
  only** — the retiring SQLite backend throws). Tasks gain a nullable `upstream`
  field holding a seed id (the requester-side pointer). The shared validator
  covers all of it — a foreign seed `kind`/`lifecycle` drops the record, an
  orphaned seed is dropped, a malformed task `upstream` is nulled on read, and
  an unknown `requester`, dangling `spawned`, or dangling `upstream` is
  surfaced for repair by `mimir doctor` (referential resolution lands with the
  verb surface). The verb surface (CLI/MCP/HTTP) and triage pass follow in
  MMR-245/246.

- **Dev builds refuse to manage the real launchd** (MMR-147). Every
  supervisor-mutating verb — `service install/uninstall/start/stop/restart`,
  `setup --install-service/--install-snapshot`, and self-update's daemon
  restart — now requires a production build; a dev/from-source invocation
  fails loudly instead of writing `~/Library/LaunchAgents` or driving
  `launchctl`, so a smoke or dev run can never clobber the installed daemon's
  unit by accident (it had, three times). `service status` stays open
  (read-only), and `MIMIR_ALLOW_REAL_SERVICE=1` is the explicit opt-in for
  deliberately managing the real supervisor from source.

- **`mimir doctor` surfaces unreadable body sections** (MMR-239). Native section
  reads (`vault.get { section }`) warn-and-omit a `## History`/`## Annotations`
  heading norn cannot resolve — a hand-edited duplicate (ambiguous) or a missing
  heading — so the transitions feed and the history/annotations facets read that
  section as empty, silently. Doctor now reports
  each such document (`error`), reading norn's own `section_failures` channel so
  the check cannot drift from what the reader actually sees. Each record-bearing
  heading is queried on its own so a failure isolates to one section; a
  per-document corruption, so it honors `-s`.
- **`mimir doctor` flags a stem-vs-`project` divergence** (MMR-231). A document
  whose `project` frontmatter is present but points at a different valid key than
  its own `KEY-seq` stem misfiles under scope — it falls out of
  `mimir doctor -s <its real key>` and into `-s <the wrong key>`. The reader
  ignores the field (it derives project from the stem) and norn's required-field
  validate catches only a *missing* project, so nothing surfaced a present-but-wrong
  one. A whole-vault `warn` (a scoped read structurally cannot see the misfiled doc).
- **Work-state documents carry a required `project` frontmatter field** (MMR-170). Every node and project document now records its owning
  project as a `project` wikilink (`[[KEY]]`, self-referential on the project
  doc), mirroring the artifact seam — so Norn's frontmatter-only `vault.find` can
  scope work-state docs by project (`--eq project:KEY`), which the stem alone
  could not. Declared `project: wikilink` and **required** in the node/project
  schema rules (`VAULT_SCHEMA` 2 → 3): a scope query is only trustworthy if every
  in-scope document answers it, and the self-referential value is what makes the
  project document itself findable. The schema upgrade **backfills** the field
  onto existing documents (the value derived from each document's stem, never its
  path) before the marker advances, so a crash mid-upgrade retries; the reader
  still derives a node's project from its stem and ignores the field for
  correctness, so it is not a second source of truth. `mimir doctor -s <KEY>` now
  pushes the scope into the vault query instead of reading the whole vault and
  filtering in memory.
- **Open-ended containers** (MMR-204). A stored
  container-only boolean `open_ended` (phase/initiative) marks a purposefully
  standing home (Bugs, Polish, Ideas) that is filed against continuously and
  never rolls up to done. A derivation change, not a transition: an open-ended
  container never reduces to `done`/`abandoned` — idle or empty it reads `ready`
  ("open for filing"); when idle it drops out of its parent's rollup entirely, so
  a standing phase never strands a normal ancestor from auto-closing; the
  `orphaned` verdict is muted for tasks inside it. Authored with `create
  --open-ended` and toggled with `update --open-ended` / `--not-open-ended`
  (container-only; MCP `openEnded` and HTTP `open_ended` mirror it). Surfaced on
  reads (`open_ended` bare field) and as an "∞ open-ended" badge in the console.
  A foreign frontmatter value nulls the field on read and is reported by `mimir
  doctor` (MMR-177 tiering).
- **`mimir doctor` frontmatter parse-failed + untyped check** (MMR-191). A work-state document whose frontmatter fails to parse (YAML error,
  merge-conflict marker, truncation) or has a missing/foreign `type` is invisible
  to every reader and every other check — they all enumerate the vault by `type:`,
  so such a doc never appears. The new check reads norn's own `vault.validate`
  (the only pass that sees a doc by path, not type) and surfaces those documents,
  scoped to the three work-state path layouts (node `KEY/KEY-seq.md`, project
  `KEY/KEY.md`, artifact `KEY/artifacts/KEY-aN.md`). Informational severity,
  non-gating (doctor still exits 0); honors `-s`; a no-op on the SQLite backend.
- **`mimir doctor` CRLF hygiene check** (MMR-176). A fourth
  diagnostic: it reports a document body whose lines end in CRLF (`\r\n`). Since
  the codec reads canonical-LF (MMR-167), CRLF is cosmetic — it reads fine — so
  this is a `warn` (surfaced, never gating), carrying the count of CRLF endings.
  Per-document, so it honors `-s`, like the body-section check.
- **`mimir doctor` node → missing-project check** (MMR-178). A
  third diagnostic: it reports any node whose owning project — the `KEY` of its
  `KEY-seq` stem — has no document in the vault. Like a dangling reference, the
  Norn loader throws on it, so one such node breaks the whole vault load; the
  check is `error`, whole-vault, and vault-only (SQLite's `project_id` FK
  precludes it). Both referential checks now resolve against one raw
  `readVaultGraph` read of the vault below the loader (a single `find`), rather
  than a scan each.
- **`mimir doctor` dangling-reference check** (MMR-169). A
  second diagnostic: it reports any node whose `parent` (a `KEY-seq`) or
  `depends_on` stem resolves to no node in the vault. A dangling reference is one
  cause of a vault that will not load — the Norn working-set loader throws on the
  *first* such reference, so a single orphan breaks every command and the loader
  names only one; doctor reads the raw references below the loader and enumerates
  them all. Always an `error` (the vault is unreadable until fixed), and
  whole-vault regardless of `-s` (the failure is global). Vault-only, like the
  body-section check — SQLite's `parent_id` foreign key precludes a dangling
  parent. (Scoped to unresolved parent/prerequisite stems; other load-breakers —
  cycles, a missing project — are separate checks.)
- **`mimir doctor` — vault diagnostics** (MMR-166). A new
  command that runs a check registry over the vault and reports problems for a
  human to fix. Findings are severity-tiered: an **error** is a record the reader
  drops (a lost transition) and gates with a nonzero exit so it can gate a
  cutover; a **warn** is a heading-shaped line the reader still reads as content
  (preserved, but it looks like an intended record) — surfaced, non-gating.
  `--format json` emits a pretty findings array, `jsonl` one finding per line.
  The first check is **body-section record integrity**: it scans each
  node/project body for the malformed `## History` / `## Annotations` records the
  read path tolerate-and-skips (MMR-161) — an unknown transition kind, a missing
  or unparseable edge line, or a non-ISO annotation heading — which the writer's
  escaping never produces, so a hand edit is the only source. Scoped by `-s`
  (default: the `.mimir.toml` binding; `all` = every project). A no-op on the
  SQLite backend, where typed rows carry no malformable body sections — so it
  lights up at the Norn cutover.
- **Node `summary` — a short list lede** (MMR-162). A new
  optional, all-node field: a single-line summary (≤256 characters, embedded
  newlines stripped) surfaced in `list`/`next` rows and on the console board,
  distinct from the full `description` prose and authored rather than derived.
  `mimir create` / `mimir update` accept `--summary`; it is on the JSON/HTTP
  node contract and editable in the web UI.
- **`mimir migrate nodes` — the authoritative node/project migration** (MMR-155) — the lossless SQLite→vault projection of work state, the
  node counterpart to `migrate artifacts`. Each project and node is written at
  its existing `KEY-seq` stem with its frontmatter preserved (`created_at`
  included — timestamps are written directly, never re-stamped), and its
  `## History` / `## Annotations` sections reconstructed from the transition and
  annotation rows. Idempotent — a re-run skips documents already present by their
  `created` + `title` fingerprint — and re-runnable against a copy (point
  `MIMIR_VAULT` at a copied vault); `--dry-run` reports the inventory without
  writing. SQLite stays the source of truth until the Phase 4 cutover.
- **`mimir setup` — the configuration wizard** (MMR-145) —
  one command for the first install and every later reconfiguration. It
  prefills the current answers, converges the vault at the chosen location
  (creating a fresh path, adopting an existing Mimir vault, or refusing a
  foreign non-empty directory), writes the global config, and installs or
  updates the launchd units you opt into — all idempotent, so re-running is
  safe. It installs and updates but never *removes*: declining an
  already-installed unit leaves it running and points at `mimir service
  uninstall`. Interactive at a TTY; non-interactively it takes flags
  (`--vault`, `--port`, `--install-service`, `--install-snapshot`,
  `--snapshot-interval`, `--upstream`) and requires `-y`, so a piped `mimir
  setup` never converges a vault or schedules a daemon silently. A `~/` path is
  expanded the way `serve`/`snapshot` resolve it, and off macOS the launchd
  questions are skipped (the vault + config still land). The global-config
  writer is now section-preserving — it merges over the raw file, so writing a
  `[serve] port` no longer clobbers a `[vault] path` and a malformed config is
  refused rather than silently overwritten.
- **`mimir vault snapshot` + a scheduled snapshot unit** (MMR-146) — the vault's git commit cadence: periodic snapshots, not
  per-write commits. The command commits the vault's working tree when dirty
  (a clean tree is a silent no-op), then pushes; a rejected push reconciles
  with a diverged upstream via fetch + merge (not rebase — both sides
  preserved), aborting to a clean tree on conflict. It is quiet on success and
  loud (nonzero exit) only on a state needing a human — a missing vault, a
  failed commit, an unresolved conflict — and every git call is
  timeout-bounded against a hung `/Volumes` mount. Configured under
  `[vault.snapshot]` in the global config (`interval` seconds, `upstream`,
  `push`/`pull` toggles). Scheduling rides the `service` family via a unit
  selector — `mimir service <verb> [serve|snapshot|all]`. Snapshot is
  **opt-in**: `install` defaults to serve only, so the timer is set up
  deliberately with `service install snapshot` (or `install all`), while
  `uninstall` and the lifecycle verbs (`start`/`stop`/`restart`) sweep whatever
  is installed — a bare `uninstall` never orphans the timer, and a bare
  lifecycle verb never fails on a unit that was never set up. The
  snapshot unit is a `StartInterval` launchd unit (default 900s, the atlas
  precedent); `service status` reports both units.
- **Artifacts can be stored in the Norn vault** (MMR-143).
  A backend flag selects where artifacts live — SQLite (default) or the
  Norn-managed markdown vault. (MMR-235 later unified this into the whole-store
  selector `[store] backend` / `MIMIR_STORE_BACKEND`, keeping `[store] artifacts` /
  `MIMIR_ARTIFACT_STORE` as deprecated aliases.) Under the Norn backend
  an artifact is a real file at `KEY/artifacts/KEY-aN.md`: the stem is the id,
  frontmatter the queryable record (`title`, `project`, `anchor`, `tags`,
  `created`), the body the frozen content. All artifact operations —
  attach/get/update-title, the node and project artifact facets, the
  cross-project feed — route through a backend-neutral `ArtifactStore` seam
  keyed by external identity (`KEY-aN`), never a numeric id. Nodes stay in
  SQLite during Phase 2a, so an artifact's `anchor` is a wikilink that dangles
  in the vault but resolves cross-store in Mimir. Two intentional, documented
  deltas under the Norn backend: search (`q`) matches the title only (not
  content), and a tag carries no note. A backend-parametrized conformance
  suite holds both implementations to the same contract.
- **`mimir migrate-artifacts`** — copy existing SQLite artifacts into the Norn
  vault (MMR-144), the cutover step that makes the vault
  backend usable on real data. Each artifact is written at its existing
  identity, so the `KEY-aN` stem, `created` timestamp, anchor/project links,
  and tag values are all preserved; the frozen content becomes the file body.
  (A tag's *note* is dropped — vault frontmatter tags are plain, as under any
  Norn-backed tagging.) The
  run is **non-destructive** (SQLite is read-only and stays the default
  backend) and **idempotent** — an already-migrated artifact is skipped via the
  vault's create-exclusive write, so a re-run makes no duplicates. `--dry-run`
  reports what would move without writing. A cutover-only command, removed once
  the vault is the sole backend.
  — archive a project to make it and its whole subtree *go away*, reversibly.
  Archiving both **freezes** (no mutation is permitted on the project or any
  descendant — every lifecycle/hold/structure/data/create/tag/attach verb is
  rejected with a `conflict`) and **hides** (the project, its subtree, and its
  artifacts drop out of every default read — `next`, `list`, `tree`, `get`,
  `status`, and the Overview / `GET /api/projects`; `get`/`status`/`tree` on an
  archived target read as `not_found`). The sole opt-in is **`mimir list
  --status archived`**, which lists the archived projects (the door for
  recovery). `unarchive` reverses both; both transitions are reason-bearing and
  logged. Archive/unarchive and the door are available on every transport — CLI,
  HTTP (`POST /api/projects/:key/archive`|`/unarchive`,
  `GET /api/projects?status=archived`), and MCP (`archive`/`unarchive` tools,
  `list` with `status: "archived"`); the project resource carries `archived_at`.
  Schema: `project.archived_at`, and the `transition_log` generalizes from
  node-keyed to entity-keyed (a nullable `project_id`, XOR with `node_id`,
  `kind` gains `archive`).

- **Archiving a project releases the live work that depended on it** (MMR-124). A node in an archived project now counts as *settled*
  for dependency gating — the same release an `abandoned` prerequisite triggers
  — so a task in another project that depended into it stops `awaiting` and
  becomes `ready`, instead of stalling forever on a frozen, hidden prerequisite.
  The edge is preserved (derived live), so `unarchive` re-gates it. `archive`
  warns, naming the out-of-project dependents it released
  (`released N dependent(s): …`).

- **Per-command help: `mimir <cmd> -h` / `--help`** (MMR-118). Each verb now
  prints its own usage, arguments, and flags instead of the generic top-level
  help — so a forgotten flag is recoverable in-CLI rather than by grepping the
  source. The two tiers follow the output contract: `-h` is terse (usage +
  args + flags), `--help` adds worked examples. `create <type> --help` (e.g.
  `create task --help`) shows that type's own flags; a verb without a dedicated
  descriptor falls back to the top-level help.

- **Vault bootstrap groundwork** (MMR-142).
  The Norn-vault foundation, not yet reachable from any command — the Norn
  backend work wires it in. Vault path resolution mirrors `MIMIR_DB`
  (`MIMIR_VAULT` env > `[vault] path` in the global config > the
  build-profile default: `$XDG_DATA_HOME/mimir/vault` in production, the
  repo-local `.dev/vault` from source). Bootstrap is one idempotent
  convergence with three outcomes: **created** (empty/absent dir — scaffold
  the `.mimir-vault.toml` identity marker + generated `.norn/config.yaml`
  rules, `git init`, initial commit), **converged** (recognized vault —
  regenerate drifted rules, bump an older schema forward, re-init missing
  git; no-op when current), **refused** (a non-empty non-vault directory is
  never adopted; a marker schema newer than the binary is the downgrade
  guard). Mount-safety: only the derived default path may auto-create — an
  explicitly configured path that is absent is a fail-fast error, so a
  daemon on a late-mounted volume retries instead of scaffolding a fresh
  vault at the mountpoint.

- **Persistent Norn MCP client** (MMR-141). The transport
  half of the Norn backend, not yet wired to any command: one `norn mcp`
  subprocess per vault over stdio (lazy spawn, warm cache), with tool calls
  **serialized structurally** (norn's await-each-response contract enforced
  by an internal queue, so mutation ordering holds by construction). A died
  subprocess is respawned lazily on the next call; an in-flight death
  retries a read once transparently but **never replays a mutation** (an
  ambiguous `confirm: true` failure must not double-apply). Typed wrappers
  cover the tools the artifact path drives (`find`/`count`/`get`/`new`/
  `set`/`edit`/`validate`/`describe`), unwrapping `structuredContent` and
  raising norn `isError` results as typed validation errors. Verified
  against a live `norn mcp` (v0.41.0): dry-run-by-default mutations,
  create→find→get round-trip, and stored-wikilink field matching.

- **Meridian design-system foundation for the console** (MMR-219). The operator
  console (`packages/ui`) is re-based on the Meridian token system: the `@theme`
  block is remapped hex-for-hex in both themes to flat wells (the body grid +
  vignette atmosphere is gone — depth is carried by tone and hairlines alone),
  paired status tokens (`--color-status-<word>` + `-foreground`) across the
  closed nine-word vocabulary, and new `action`, `attention`/`attention-solid`,
  `accent-foreground`, `ink-ghost`, and `well-recessed` roles. The type base
  drops to `100%` so a semantic rem scale (`--text-page` → `--text-micro`)
  renders spec-true px at the 16px browser default; the legacy `--text-3xs/2xs/md`
  steps and the `--color-well-700` step are retired and their call sites
  re-classed. Instrument Sans (self-hosted) replaces Archivo. A CVA primitive kit
  lands in `components/ui` — status chips (the wash + inset-ring idiom, nine
  literal variants), `StatusDot`, `ActionButton` (action / attention / outline),
  `SegmentedControl`, and `Card` (recessed + status-left-border variants, a
  light-only lift) — with status-chip treatments moved out of the `lib/status.ts`
  string soup into the variants. Loading skeletons are now static recessed blocks
  (off the motion budget). A dev-only `/kit` showcase renders the whole
  foundation over both themes for regression-at-a-glance; it is gated on
  `import.meta.env.DEV` and dropped from the production bundle.

### Changed

- **Theme page-ground color, single-sourced** (MMR-254). The well-900 hex
  (`#0d1219` dark / `#e9eff3` light) was hardcoded independently across the UI
  package — `styles.css`, `lib/theme.ts`, `index.html`'s meta theme-color,
  `vite.config.ts`'s PWA manifest, and both icon SVGs — so a palette tweak
  meant hand-editing seven sites in lockstep (MMR-219 initially missed the
  icons). `lib/theme-colors.ts` is now the one source: `lib/theme.ts` and
  `vite.config.ts` import it directly; `index.html`'s meta tag carries a
  placeholder a small `transformIndexHtml` plugin fills at build/dev time
  (the tag is a pre-hydration fallback — `useTheme` reconciles it from React
  on mount). `styles.css` and the icon SVGs can't import JS, so a new test
  (`theme-colors.test.ts`) asserts they still agree with the constant,
  turning a future desync into a failing test instead of a silent miss. The
  project-settings archive button's `#31485e` is a distinct slate, not this
  page-ground color, and is left alone.
- **Fixture vault enrichment — descriptions, annotations, submit metadata**
  (MMR-256). The fixture vault generator (MMR-255) previously seeded every task
  with a null description, zero annotations, and no external ref, leaving the
  console's description clamp/expand, the timeline's expand-in-place note, and
  the verdict block's summary/ref line unscreenshotable. A representative subset
  of the Aurora tasks now carries realistic descriptions (one long
  multi-paragraph, several short), a few 1-2 short-note annotations plus one
  3+ line note (the expand-in-place case), and — on the under-review leaf — a
  submit summary and a GH-style `external_ref`, so both verdict-block surfaces
  (the dossier's derived post-submit annotation and the quick view's `summary`
  field) render. All content lands through the same core mutations the product
  uses (`annotate`, `updateNode`); the declarative zoo rows simply grew optional
  `description`/`notes`/`review` fields.
- **Task tags edit from the dossier's Edit form** (MMR-257). A task's tags are
  no longer read-only outside creation: the dossier's Edit form (previously
  scalar fields only) now carries the same comma-separated tags input the
  create form uses, pre-populated from the node's current tags. Saving diffs
  the submitted names against the node's tags — added names fire `tag`,
  removed names fire `untag`, unchanged names fire neither (re-issuing `tag`
  on an existing name would silently drop any note it carries) — running
  alongside the scalar update with editing only closing once every fired
  mutation settles. The SIGNALS section's read-only tag chips are unchanged.
  The standalone `TagEditor` component (the retired drawer's tag-edit idiom,
  unmounted since the Meridian dossier rebuild) is removed; `useTag`/`useUntag`
  carry over as the dossier's diff mutations.
- **Body-section reads go through native `norn get --section`** (MMR-187, NRN-102/
  NRN-173). The Norn read path — a node's `## Task Description` / `## History` /
  `## Annotations` facets and the cross-node transitions feed — now asks norn for
  the exact sections via `vault.get { section }`, instead of fetching the whole
  `.body` and slicing it client-side. Section boundaries are norn's (the same
  semantics a section *write* uses), so a read mirrors a write by construction and
  the client-side slicer is retired. Behavior-preserving; no change to facet
  output. (The `mimir doctor` body-section lint still reads the whole body — it
  reports whole-document line numbers across sections.)
- **Node write path adopts norn 0.45 structured-apply capabilities** (MMR-199,
  MMR-201). `vault.apply { parents: true }` (NRN-174) now mints a
  new project's `KEY/` directory during the create, retiring the pre-apply local
  `mkdirSync` — Mimir issues **no direct filesystem writes**, so the invariant (Mimir talks only to Norn) holds with no exception, and the stray
  empty directory a failed-validation plan used to leave behind is gone. The
  create-sequence resolution now reads each report op's structured `op_id` and
  resolved `stem` fields (NRN-175) instead of regex-parsing norn's human summary
  text, so a reworded summary can no longer break id allocation; a create that
  cannot resolve an applied stem still fails the whole transact rather than
  leaking a provisional id. Create semantics are unchanged; the one behavioral
  difference is that a create whose plan fails validation no longer leaves an
  empty `KEY/` directory behind.
- **CLI guess-tolerance: `--col` CSV, `--size` prefixes, clearer column errors**
  (MMR-212, mined from a real-session corpus). `--col` now accepts a
  comma-separated list (`--col history,annotations`) in addition to the repeated
  form — previously the whole `"history,annotations"` string was tested as one
  column and rejected. `--size` now accepts any unambiguous prefix
  (`--size m` → `medium`, `s`/`l` likewise), honoring the `--size <s|m|l>` the
  help already advertised. And naming a base (always-shown) column — the
  21-occurrence `--col id,type,status` miss, which treats `--col` as a projection
  — now gets a tailored hint (`--col adds optional columns; 'id' is always shown`)
  instead of a bare `unknown column`. (Per-command help — the third item mined —
  already shipped in MMR-211.)
  The store composition root now switches nodes *and* artifacts together behind a single
  `[store] backend = "sqlite" | "norn"` key (env override `MIMIR_STORE_BACKEND`), replacing
  the transitional artifact-only `[store] artifacts` key / `MIMIR_ARTIFACT_STORE`. The Norn
  branch returns the complete Norn store (`createNornWriteStore` — nodes, artifacts, body
  sections, transitions), so the node backend is no longer pinned to SQLite; the retired
  artifact-only `withArtifactStore` shim is removed. **The default is unchanged (`sqlite`)** —
  this only makes the Norn node backend selectable; the cutover flip is a separate step
  (MMR-232). The old `[store] artifacts` key and `MIMIR_ARTIFACT_STORE` env are honored as
  deprecated aliases for one release, so an existing config never silently falls back to the
  sqlite default; both are removed at the cutover.
- **Adopt norn 0.45: the `vault.apply` tool rename and its in-band refusal signal**
  (MMR-207, subsumes MMR-202). norn 0.45 renames the MCP plan-apply tool
  `vault.apply_plan` → `vault.apply` (NRN-185) and, more consequentially, reports a
  precondition refusal (a CAS drift) **in-band** — `isError: false`, a report whose
  `outcome` is `refused`/`failed` with a structured `error.code` — instead of the
  pre-0.45 thrown MCP error. The node write path's optimistic-concurrency retry
  therefore no longer detects drift by catching a throw and prose-matching
  `stale repair plan for`; it classifies the returned report by `outcome`, replaying
  only a `refused` whose failed ops all carry a CAS-drift code
  (`expected-old-value-mismatch` / `stale-document-hash`), and treating any other
  refusal or a partial `failed` apply as terminal (never a blind replay). Without
  this, a lost update under 0.45 would be silently swallowed as success with nothing
  written. Same-commit with the binary adoption; live parity verified against norn
  0.45. Restart any persistent `norn mcp` client after upgrading (tool contract +
  cache schema change). A norn-side follow-up to also set `isError` on a not-applied
  outcome is tracked upstream.
- **Dependency bumps** (dependabot reconcile). `vite` 8.0.16→8.1.3, `tailwindcss`
  and `@tailwindcss/vite` 4.3.0→4.3.2, `@tanstack/react-router` 1.170.15→1.170.17,
  and the `actions/checkout` CI action v6→v7. The `vite` bump moved the root
  `dependencies` pin and the workspace `overrides` pin together (both were pinning
  the resolution), so the whole workspace still resolves a single vite. Lint,
  format, and type check, the bin/helpers and UI test suites, and the UI production
  build all pass on the new versions. (The `oxlint` 1.70→1.72 bump is held back — it
  enables new `node/no-sync` and `unicorn/max-nested-calls` rules that fire 235× on
  the existing tree; that is a lint-policy decision, tracked separately.)
- **The Norn transitions feed excludes validator-dropped nodes** (MMR-189). The cross-node feed fanned `## History` out of every parseable-stem
  document, so a node the working-set reader drops (missing project, invalid
  `lifecycle`/`hold`, absent/unparseable frontmatter) still surfaced its
  transitions — diverging from the FK-backed SQLite feed and violating the
  show-correctly-or-drop bar. The feed now classifies a document against the
  shared validator's survivor set (`validate(vaultGraphFromDocs(docs))`), derived
  from the feed's own single vault read, so a node's transitions appear iff the
  reader shows the node. A cycle drop is edge-only — the node survives, so its
  transitions still appear. No effect on the SQLite backend.
- **`mimir doctor` is a non-gating diagnostic; the referential checks share one
  validator pass** (MMR-182). Doctor now always exits `0` on a
  successful run regardless of findings — surfacing issues _is_ its job — so a
  nonzero exit is reserved for doctor itself failing (the vault read throws). The
  per-finding `error`/`warn` severity becomes an informational triage label, no
  longer an exit gate (superseding the MMR-166 behavior where an `error` gated
  with exit 1). Internally, the four checks that render the validator's `dropped[]`
  (dangling references, missing project, acyclicity, field validity) now read one
  shared `validate()` result the command computes once, instead of each recomputing
  a whole validator pass. No effect on the SQLite backend (doctor no-ops there).
- **The shared validator vets node fields; the reader tolerates malformed ones**
  (MMR-177). `validate()` gains a field-validity pass, tiered by whether
  a field is load-bearing: a task whose `lifecycle` is missing or foreign, or whose
  `hold` is a foreign value, is **dropped** (the field drives status derivation, so
  there is no truthful way to show the node) — like a missing container, it hides
  and its inbound edges cascade; a foreign `priority`/`size` drops only the
  **field** (null is a truthful "unset") and the node survives. So `loadNornSnapshot`
  no longer throws on any field-level corruption — the last reader throw class is
  retired — and `mimir doctor` reports every dropped node and field. The tiering
  rule lives only in the validator; the reader nulls a foreign `priority`/`size`
  over the same `@mimir/contract` vocabulary. A field-clean vault is unaffected
  (byte-identical to SQLite). No effect on the SQLite backend.
- **The shared validator breaks relational cycles; the reader tolerates them**
  (MMR-174). `validate()` gains an acyclicity rule: it detects `parent`
  and `depends_on` cycles (the two relations independently) over the surviving
  subgraph and drops each cycle's closing (back) edge — the one found by a DFS in
  the loader's canonical `(key, seq)` order — yielding a DAG. A dropped
  `cycle-parent` edge floats the node to its project root; a dropped
  `cycle-depends-on` edge is pruned. A self-dependency is the degenerate length-1
  cycle, so the Norn reader no longer throws on it (`loadNornSnapshot`): a cyclic
  hand edit degrades the read to a valid acyclic subgraph instead of a wrong or
  failed load. `mimir doctor` reports every dropped cycle edge. A cycle-free vault
  is unaffected (byte-identical to SQLite). No effect on the SQLite backend.
- **The Norn vault reader is data-tolerant of referential corruption** (MMR-181). `loadNornSnapshot` now routes the raw relational graph through the
  shared validator and builds only over the valid subgraph, so a dangling
  `parent`/`depends_on` or a node whose project has no document degrades the read
  to a valid closed subgraph — the edge is dropped (a dangling parent floats the
  node to its project root) or the node is hidden — instead of throwing and taking
  the whole load down. A clean vault drops nothing and stays byte-identical to
  SQLite (proven by the backend-parity harness). Field-level corruption (a task
  missing its `lifecycle`, a foreign enum value) and a self-dependency still throw
  loud, pending their own validator rules (MMR-177, MMR-174); until those land the
  reader is tolerant of referential corruption only. No effect on the SQLite
  backend, which remains the active read path until the Phase-4 cutover.
- **`mimir doctor`'s referential checks derive from one shared validator**
  (MMR-180). A new `validate(rawGraph) → { valid subgraph, dropped[] }`
  module is the single source of truth for what is invalid in a Norn-backed
  vault: it drops nodes whose owning project is absent (missing container) and
  edges whose `parent`/`depends_on` resolves to no *surviving* node (dangling).
  The dangling-reference (MMR-169) and missing-project (MMR-178) checks are now
  thin adapters that render its drops, so there is exactly one detector — the
  tolerant reader (forthcoming) will drop the same edges doctor reports, with no
  risk of drift. Resolving edges against the *surviving* set (not the raw set)
  makes the cascade correct: a `depends_on`/`parent` pointing at a node hidden by
  a missing project is now itself reported as dangling — a case the two separate
  detectors could not see. No change on the SQLite backend (doctor no-ops there).
- **The core is the sole stamper of a transition's `at` and an annotation's
  `created_at`** (MMR-173). These two timestamps were the last
  the SQLite backend left to its column default (its own DB clock) while the Norn
  backend stamped them in the write path; the mutation layer now stamps both
  through the single `now()` clock, so the two backends persist an identical
  value for a transition's `at` and an annotation's `created_at`. (Node/project
  creation timestamps still take the SQLite column default — a separate, known
  backend divergence the conformance harness normalizes.) Format and precision
  are unchanged (ISO-8601, UTC, millisecond). This closes the last divergence
  blocking body-section **write** parity, so
  the A/B conformance harness now diffs `## History` / `## Annotations` /
  `## Task Description` after every write verb across both backends.
- **The cross-node transition feed is a backend-neutral seam; the last SQLite
  read-path dependency is gone** (MMR-160). `GET
  /api/transitions` now routes through a `TransitionsFeed` seam — the SQLite
  backend reads the append-only `transition_log` (unchanged behavior), the Norn
  backend fans every node/project `## History` section out of the vault and
  merges them into one chronologically ordered stream. Every transport's token
  resolution and write-echo moves off the raw `db` executor onto the working-set
  snapshot both backends produce, and the transitional `store.db` member leaves
  the `Store` interface entirely. The production SQLite path is unchanged; this
  is the groundwork that lets the Norn backend become selectable at cutover.
- **Node `description` is body-authoritative** (MMR-162).
  The full prose now lives only in the `## Task Description` body section — read
  on a detail `get` (as the `description` facet) and no longer carried in bulk
  `list`/`next` rows, and no longer a frontmatter field. This preserves
  paragraph breaks that frontmatter YAML serialization dropped and spares bulk
  views the cost of reading prose; the short `summary` (above) is the new list
  lede. Existing stores migrate losslessly via `mimir migrate nodes`.
- **Per-node body-section facets read through a backend-neutral seam** (MMR-154). A node's `## History` and `## Annotations` facets now route
  through a `BodySectionStore` seam — the SQLite backend reads the
  `transition_log` / `annotation` tables (unchanged behavior), the Norn backend
  slices the sections out of the document body and parses them through the shared
  record codec. `annotate` gains a real Norn write path (`append_to_section`),
  and the codec is extended to the `## Annotations` record grammar. Groundwork
  for the vault backend; the production SQLite path is unchanged.
- **Migration commands unified under `mimir migrate <sub>`** (MMR-159). The
  schema migrator moves from `mimir migrate [status]` to `mimir migrate schema
  [status]`, and the artifact cutover from `mimir migrate-artifacts` to `mimir
  migrate artifacts` — both behave exactly as before, only the invocation
  changed. A bare `mimir migrate` now lists the subcommands. This is a namespace
  for forthcoming migrations (the authoritative node/project migration lands
  here as `migrate nodes`).
- **`next` and `list` order across projects by project key, not creation order**
  (MMR-151). Cross-project ordering previously keyed on an internal surrogate id
  (effectively the order projects were created); it now keys on the project key,
  so ordering is deterministic and stable. Only unscoped, multi-project `next`/
  `list` output is affected — a single project, or a `--scope`d query, is
  unchanged. (Surfaced by the Phase 2b read-path parity harness, which requires
  identical output across storage backends.)
- **Vault schema bumped to 2 — node/project rules** (MMR-149). The generated `.norn/config.yaml` now carries validation rules for
  `project` and the node types (`task`/`phase`/`initiative`) alongside the
  artifact rule; an existing vault regenerates its rules through the converge
  upgrade path on next open. Groundwork for reading node work-state from the
  vault — the Norn node read path (`loadWorkingSetOverNorn`) lands behind the
  test harness and is not yet wired into any runtime backend selection.
- **Read-path facets derive from the working-set snapshot** (MMR-148) — `get`/`tree`/`status` facet assembly, project tags, and
  `KEY-seq` token resolution now project off the same in-memory working set as
  status derivation instead of firing per-read SQLite queries, and that
  snapshot loads inside one read transaction for a consistent view. Behavior-
  preserving, with one visible refinement: tag lists (`--col tags`) now render
  in a stable order — `created_at`, then tag name — so tags stamped in the same
  instant no longer sort arbitrarily.
- **`mimir service status` / lifecycle JSON envelopes are now multi-unit**
  (MMR-146). With serve and snapshot both managed under `service`, the
  structured output carries a unit array rather than a single daemon's fields:
  `service status --format json` emits `{ config, recent_events, units: [...] }`
  (per-unit `loaded`/`running`/`pid`/`plist`/`log`, plus serve's
  `port`/`health` and snapshot's `interval_seconds`), and `service <verb>
  --format json` emits `{ actions: [...] }` (one entry per unit acted on). A
  script that read the old top-level `service status` fields must reach into
  `units[]`.
- **Status derivation is computed in-memory over one snapshot** (MMR-133/134). Every read view — `next`, `list`, `get`, `status`, `tree`,
  and the Overview — now loads the work state as one bulk projection and
  derives status words, rollups, and predicates in memory, instead of firing a
  cascade of per-node queries. A scoped `list --status all` drops from ~1,200
  queries to 4; a whole project tree is 5; the full Overview is 15. Output is
  unchanged (verified byte-identical against the previous binary across the
  read surface). One pathological shape improves: a derivation cycle closed
  through container dependencies — which previously hung forever — now fails
  fast with a diagnosable `invariant` error.

- **A dependency on a container now gates its descendant tasks.** A task's
  effective prerequisites are its own edges plus any inherited from an ancestor
  (phase/initiative/project), so a descendant reads `awaiting` — and drops out
  of `ready`/`next` — until the prerequisite settles. Previously a
  container-level edge only marked the prerequisite `blocking` and gated nothing
  on the dependent side. The gate is advisory (a manual `start` is still
  allowed) and todo-only (an already-started descendant is unaffected). The
  `deps` facet gains `awaitingOn` (wire `awaiting_on`) — the unsettled effective
  prerequisites, each tagged with the ancestor it is inherited `via` — and the
  CLI record + console drawer show an "awaiting on … (via …)" line. `depend`
  and `move` now reject a configuration that would put a dependency edge in an
  ancestor/descendant lineage (inheritance would otherwise deadlock it).
- **HTTP and MCP now validate `priority`/`size` against the allowed values**
  instead of casting raw request input — an invalid value returns a graceful
  validation error rather than reaching the store.
- **Adopted `@dbtlr/tooling`** (shared Vite+ lint/format/type config) and added a
  dependency-free **`@mimir/helpers`** package (typed `parseJson` + `isMember`).
  The strict ruleset is enabled; conformance is largely complete, with a few
  rules still disabled pending follow-up (react-perf, `no-await-in-loop`, and
  per-response API-client schema validation).
- **Renamed the Overview's project classifier from "attention band" to `Lane`.**
  The classifier borrowed the top-bar alert's word; the four highest-wins
  standings a project resolves to are now **Lanes**, and **Attention** names the
  top-bar alert only. Lane values (`awaiting_you`/`live`/`needs_unsticking`/
  `at_rest`) and the going-cold modifier are unchanged. The projects read facet's
  field is renamed on the wire: `attention.band` → `attention.lane`.
- **The attention alert surfaces stale-only items as "going cold"** instead of
  their status word. A stale `in_progress`/`ready` task pulled into the alert by
  the stale arm showed a misleading healthy status dot; it now reads as a
  going-cold nudge (the alert still keeps it — a rotted started task needs you).
- **Running from source now targets an isolated dev store and port, never
  production** (MMR-117). `bun run mimir …` and tests default to a gitignored,
  repo-local `.dev/mimir.db` on port **64747**, so a from-source run can no
  longer read or mutate the installed daemon's work-state or collide with its
  port (both previously resolved the same `~/.local/share/mimir/mimir.db` and
  64647 — a from-source `serve` alongside the daemon spun on the shared SQLite
  lock and hung). A build profile drives the default: release binaries bake
  `MIMIR_BUILD_PROFILE=production` via `bun build --define` (the same idiom as
  the version stamp) to target the user-global store and port 64647; an
  uncompiled run stays in dev. Production defaults and the `MIMIR_DB` override
  are unchanged, and `serve` gains a `MIMIR_PORT` env override (precedence:
  `--port` > `MIMIR_PORT` > config > default) mirroring `MIMIR_DB`.

### Fixed

- **Dossier and quick-view verdict summaries can no longer disagree** (MMR-262).
  The dossier's verdict block derived its "what's awaiting a verdict" line from
  the latest annotation authored at/after the submit-into-review transition,
  while the quick-view verdict block read the wire's generic `summary` field
  instead — an unrelated board-card lede (MMR-162) a task can carry regardless
  of review state, so the two could show different text for the same
  under-review task, or one could show text the other omitted. Both now call a
  single `verdictSummary` helper; the quick-view drop panel no longer reads
  `summary` for this line.
- **`promote -f ids` echoes the spawned/linked work id, not the seed**
  (MMR-259). The compose pattern `ID=$(mimir promote KEY-sN --parent … -f ids);
  mimir update $ID …` was capturing the seed id (`KEY-sN`) instead of the task
  a composer just made, so a follow-up `update`/`reorder` silently targeted the
  live seed rather than the spawned or linked work. `ids` output now echoes the
  created task id in `--parent` (create) mode and the linked id in `--link`
  mode; a repeated promote echoes the newly spawned id each time. The
  default/records and `json` echoes are unchanged (still the seed view, with
  its `spawned`/`created` fields); other seed verbs (`resolve`, `reject`,
  `seed`, `update KEY-sN`) still echo the seed id under `-f ids`.
- **`upstream` is now readable, not just writable** (MMR-252). A task's
  `upstream` seed pointer (`mimir update <id> --upstream KEY-sN`, MCP, HTTP) is
  consumed by the triage pass's check (c) but was write-only on every read
  surface — `mimir get KEY-seq` never rendered it and the node wire projection
  (`nodeToWire` / `GET /api/nodes/:id`) never emitted it, so a requester had no
  way to see the pointer it had set. `get` now shows an `upstream` detail row
  next to `external ref` when the field is set, and `nodeToWire` projects
  `upstream` (task-only: set or `null` on tasks, absent on other node types —
  the `external_ref` convention) so it rides the JSON/JSONL wire and the HTTP
  node payload.
  Console UI is deferred to the dossier consuming it (MMR-222).
- **Dossier Blocking section no longer double-chips a dependency in both
  `depends_on` and `awaiting_on`** (MMR-261). A task's still-unsettled own
  prerequisite appears in both `deps.depends_on` and `deps.awaiting_on`, and
  the dossier rendered each facet's refs as its own chip row with no dedup, so
  the same related node showed up twice in Blocking. The three facets are now
  folded into one list deduped by node id, giving each related node a single
  chip at its first-seen position.
- **The write path no longer silently erases a pruned dangling `depends_on`**
  (MMR-186). The data-tolerant reader drops a dangling or cycle-broken
  `depends_on` edge on load, so the in-memory working set omits it; a later
  `transact` that rewrote `depends_on` regenerated the field from survivors alone
  and, because the compare-and-set baseline was taken from the raw on-disk value,
  quietly deleted the ref from the document — auto-repairing corruption that
  `mimir doctor` is meant to keep surfacing, with no `## History` audit. The
  write path now re-merges the validator's pruned `depends_on` refs into the
  rewritten field, so the reference survives the write and `doctor` keeps
  reporting it. Preservation only — repair stays the deliberate `doctor --fix`
  decision (MMR-183). A `parent` edge is unaffected: it is single-valued and only
  a `move_node` rewrites it, so the overwrite is the operator's explicit intent.
- **`mimir doctor` no longer false-cleans a section whose heading has trailing
  whitespace** (MMR-171). The body-section scan located a `## History`/
  `## Annotations` section with an exact match, missing a heading carrying trailing
  spaces or tabs (`## History `) — silently skipping the malformed-record scan for a
  section norn's native resolver reads fine. The anchor now tolerates trailing
  whitespace (exact-equality, so `## History Extra` is still a different section);
  CRLF was already handled (MMR-167), and duplicate/shadowed headings are reported
  by the new section-resolution check (MMR-239). A guard (MMR-209) also makes the
  doctor drop→check partition total, so a new validator drop rule is a compile error
  until it is routed to a check rather than silently rendering in none.
- **Web UI restored on the Norn backend** (MMR-233). Post-cutover,
  the pinned SQLite-era `serve` binary busy-spun at 100% CPU on the live store and
  the UI was down by choice (MMR-147 occurrence). The `serve` launchd unit now
  bakes the resolved **absolute** `norn` binary path as `MIMIR_NORN` at
  `service install` time, with an install-time preflight that fails loudly when
  `norn` is not on `PATH`. launchd hands the daemon only a minimal `PATH` with no
  `~`/`$VAR` expansion, and the daemon shells out to `norn`, so a bare
  `norn` would install a unit that boots green and then fails every request;
  baking the absolute makes the daemon hermetic. An **explicit** `[vault] path`
  (env or config) is likewise required to exist and baked as `MIMIR_VAULT`; the
  **auto-creatable default** vault is deliberately left unbaked so the daemon's
  first-boot `converge` still materializes it (baking it would flip
  `resolveVault`'s `allowCreate` off and strand a fresh install). The SQLite
  backend still carries only `MIMIR_DB`. Verified end-to-end: the console loads,
  reads live work-state from the Norn vault, and idles at 0% CPU.
- **`service install` no longer loses the launchd bootstrap race** (MMR-233).
  `install` boots out any loaded unit before bootstrapping the refreshed plist,
  but `launchctl bootout` returns before launchd has finished the teardown, so the
  immediate `bootstrap` intermittently failed with error 5 ("Input/output error")
  and left nothing loaded. Bootstrap now retries a bounded number of times on
  exactly that race code, waiting for the teardown to settle between attempts; any
  other exit surfaces at once, and a race that outlives the budget still surfaces
  as the usual load error. `service start` shares the retry (a `stop`→`start` hits
  the same race).
- **Node write path replays a concurrent-write drift again under norn 0.45.1**
  (MMR-237). norn 0.45.1 (NRN-219) flipped a not-applied `vault.apply` to
  `isError: true` while preserving the structured report — but MMR-207's drift
  handling was written for 0.45.0's `isError: false`, so the client threw the report
  away on `isError` and a CAS drift became a hard failure instead of a transparent
  reload-and-replay (invisible to the suite, which only exercised the happy path).
  `applyPlan` now tolerates the `isError` signal and returns the structured report for
  the write path to classify by `outcome` (a genuine tool error carrying no report
  still throws), restoring the optimistic-concurrency retry. Guarded by a live
  integration test that drives a real CAS refusal against the installed norn.
- **Node migration re-run stays idempotent across CRLF line endings** (MMR-172). `migrate nodes` judged whether a doc was already migrated by
  a raw byte compare of the on-disk body against the freshly reconstructed one,
  trimming only the trailing edge. A prior migration's doc re-saved with CRLF (a
  Windows editor, git `autocrlf`) kept interior `\r`, so the compare diverged and
  the create-exclusive re-run rethrew a path-collision instead of reporting
  `skipped` — breaking the documented "re-run is idempotent" guarantee. Both
  sides are now normalized to the codec's canonical LF before comparison (the
  same MMR-167 line-ending rule the read path applies), exported as a single
  shared `toCanonicalLf` so the two can't drift.
- **Unknown verbs and flags hard-error instead of dumping help** (MMR-211). An
  unknown verb (`mimir add`, `mimir edit`) — even with `-h`/`--help` — printed the
  full top-level help and exited `0`, which an agent could read as task data and
  then act on stale context. An unknown flag exited `2` but dumped the entire
  144-line help body to stderr. Both are now a hard usage error: exit `2`, a
  concise one-line message, and a `did-you-mean` suggestion (nearest verb / flag
  by edit distance) plus a pointer to the relevant help — never the help body.
  Real verbs without a help descriptor (`service`, `skill`, `self-update`) still
  fall back to the top-level help on `-h`. `-f`/`--format` already behave
  identically (verified); a `COMMANDS` set is the single authority for what counts
  as a real verb.
- **Aliased wikilinks in relational frontmatter** (MMR-190). The
  `collapse` decoder stripped a wikilink's `[[ ]]` brackets but not its `|alias`
  display segment, so `[[MMR-2|Some Title]]` decoded to the literal
  `MMR-2|Some Title`. An aliased `parent` then failed to parse and floated the
  node silently to root with no drop and no doctor finding (the "silently wrong"
  class); an aliased `depends_on` dangled with a misleading ref string. `collapse`
  now drops the alias segment and trims, so an aliased ref resolves through the
  normal valid/dangling path. Because `collapse` is the single shared decode seam,
  the fix applies uniformly to node `parent`/`depends_on` refs and artifact
  anchors. No effect on the SQLite backend.
- **CRLF line endings in body-section reads** (MMR-167). A
  vault file saved with `\r\n` — a Windows editor, or git `autocrlf` — left a
  trailing `\r` on every line that the `$`-anchored `## History` / `## Annotations`
  record grammar never matched, so every record in that section silently vanished
  on read (and `mimir doctor` reported a false clean). Body reads now normalize
  line endings, so CRLF-saved records read back identically to LF. Pre-existing
  (not an MMR-161 regression); surfaced by the MMR-161 review.
- **Body-section reads are hardened against hand-edited vault content**
  (MMR-161). The `## History` / `## Annotations` record
  split now anchors on the record grammar — `### <at> — <kind>` for history,
  `### <ISO createdAt>` for annotations — rather than any `### ` line. A
  heading-shaped line a hand edit leaves inside a reason or annotation (Mimir's
  own writes escape these) no longer splits one record into two and silently
  sheds the orphaned tail; it stays content of its record. Reads stay tolerant
  and never throw — a malformed record is skipped, consistent with the
  frontmatter read path. Actively reporting malformed records is deferred to a vault-lint surface
  (MMR-166).
- **`depend` and `move` reject a write that would close a derivation cycle
  through container rollups** (MMR-140). A verb-constructible shape — a task in
  initiative A depending on container C, while a task in C depends back on A —
  closes a loop that the same-lineage and raw dependency-cycle guards cannot
  see; reads on that shape failed with a diagnosable `invariant` (and, before
  the in-memory derivation, recursed forever). The verbs now simulate the
  candidate edge or re-parent over the working-set snapshot and reuse the
  runtime cycle detection to reject it up front (`validation`), so the broken
  shape can no longer be written. The guard checks only the written node
  against a before/after baseline — a cycle already present in legacy data
  never rejects an unrelated write — and treats archived projects as live, so
  a loop threaded through an archived container (dormant at read time, live
  again on unarchive) is refused at the write that would create it.

## v0.12.0 - 2026-06-28

The attention-router release. The `/` page (renamed from "fleet" to **Overview**)
becomes a cross-project attention-router, project cards show per-state vitals, and
the global alert surfaces work awaiting you — plus the **`reopen`** verb for
exiting a terminal state.

### Added

- **`reopen` — exit a terminal state (`done`/`abandoned`) → `in_progress`**
  (MMR-104). The deliberate correction path for a task closed too early: re-ranks
  at the bottom, clears `completed_at`, optional reason, append-only (the original
  terminal transition survives). Across the CLI (`mimir reopen`), MCP, HTTP
  (`POST /api/nodes/:id/reopen`), and the console (a **Reopen** action on the
  previously dead-end terminal cards).
- **The Overview page is a cross-project attention-router** (MMR-100/101/102).
  The `/` page groups every project into four highest-wins attention-bands —
  **Awaiting you** (a review awaits) → **Live** (work in motion) → **Needs
  unsticking** (blocked/awaiting) → **At rest** — recency-ordered within each,
  At-rest folded to an expandable strip. Ordered by how much your action moves
  each project. Backed by a derived `attention` facet on the projects read.
- **Project card vitals** (MMR-105/106). Each card shows the five actionable-state
  leaf counts — review · in prog · ready · await · blocked — as a proportion bar
  plus a count legend, with a **going cold** marker for stale projects. Backed by
  a new per-project `leafCounts` facet on the projects read.
- **`under_review` joins the global attention alert** (MMR-103). The top-bar
  alert now surfaces "Awaiting you" reviews alongside blocked + stale, ordered by
  how much your action moves it.

### Changed

- **The `/` page is renamed "fleet" → "Overview"** and the project card component
  `FleetCard` → `ProjectCard` (MMR-108) — the nautical metaphor never told you
  what the page was.
- **Console design-system consolidation** (MMR-107): a named type scale replaces
  scattered bespoke sizes, dark secondary-text contrast now clears WCAG AA, chip
  radii are unified, and cards are crisp opaque panels (the prior blur and
  translucency dropped).
- **The project card replaces its single ready-count hero and full distribution
  bar with the vitals panel** (MMR-106).

## v0.11.1 - 2026-06-23

A mobile legibility fast-follow to v0.11.0 (board, tree, fleet, and top-nav
menus), plus a fix for the card status-color border that had been rendering grey.

### Fixed

- **The card status-colored left edge rendered grey on every card** — a runtime
  `.replace()` built a `border-l-status-*` class Tailwind never compiled, so the
  board cards (and the switcher trigger accent) lost their status color signal.
  Now driven by literal classes. (MMR-99)

### Changed

- **Mobile legibility pass — board, tree, fleet, and top-nav menus** (MMR-99). A
  mobile-only type scale (desktop's dense scale is unchanged): board card and
  tree titles win at a readable size; the tree gains visible hierarchy connectors,
  a container/task size step, an SVG expand caret with a real tap target, two-line
  task titles, and per-row status letters; fleet cards get a status-colored left
  rule and a single ready-count hero; the project-picker and attention menus move
  to 44px touch rows with higher-contrast popups, the attention rows surface the
  block reason, and the top-bar triggers grow to a comfortable tap size.

## v0.11.0 - 2026-06-22

The review & mobile release: an optional `under_review` ship-readiness gate
between `in_progress` and `done`, and a mobile board legibility pass.

### Added

- **`under_review` status** — an optional ship-readiness gate between
  `in_progress` and `done`. New `submit` and `return` verbs (CLI, MCP, and
  `POST /api/nodes/:id/submit|return`) drive it; the web console gains an Under
  Review board column. Approval reuses `done`; `stale` chases a review left too
  long. Migration 0006 widens the lifecycle CHECK. (MMR-84)

### Changed

- **Mobile board legibility pass** — the per-status tab row becomes a
  column-header dropdown that shows the current column and jumps to any other; the
  card title wins by weight; the drag-grip is desktop-only; `+ New task` is an
  icon button and the secondary nav folds into an overflow menu on mobile; and the
  header, toolbar, switcher, and cards share one consistent margin. (MMR-86)

## v0.10.0 - 2026-06-21

The ergonomics & orientation release: responses that orient you and point
onward, describable and renamable projects, and a new tree view.

### Added

- **Project descriptions and rename.** A project can carry a description and be
  renamed: `mimir create project "Name" --key KEY --desc "…"`,
  `mimir update KEY --desc "…"` / `--name "…"`, surfaced and editable in the web
  console. New `PATCH /api/projects/:key` (MMR-88, MMR-89).
- **`mimir tree <id>`** — a compact, recursive view of the hierarchy under any
  node, rooted at a project, initiative, or phase (MMR-90).
- **Self-orienting reads.** `get` / `status` now signpost when a status word is a
  rollup over a node's direct children and point onward (to `mimir tree` and the
  ready-task queue); node references carry titles. Hints render only in styled
  terminal output — `json` / `jsonl` / `ids` stay a clean machine contract
  (MMR-90).
- **Actionable error hints.** A lifecycle verb aimed at a container (e.g. `start`
  on a phase) names a ready task to start instead; referencing a project that
  doesn't exist tells you how to create it — consistently across the CLI, MCP,
  and HTTP surfaces (MMR-91).
- **Empty-result clarity.** `next` / `list` with no matches print a clear
  "No ready tasks" / "No tasks" line in the terminal, removing the
  blank-versus-failed ambiguity (MMR-95).

### Changed

- **Type filtering** uses the query operator family — `--eq type:phase`,
  `--in type:phase,task` — taught in `-h` / `--help` and the agent skill
  (MMR-94, MMR-92).
- **Agent skill** gained a bound-but-missing-project bootstrap recipe and
  clearer teaching of rollup-versus-leaf, the "what is this?" idiom
  (`get <id>`), container lifecycle, and the `-s` scope convention
  (MMR-92, MMR-96).

### Removed

- The non-functional `--type` flag (it was silently ignored). Use `--eq type:`
  / `--in type:` instead (MMR-94).

## v0.9.0 - 2026-06-17

The web-console polish release: a light theme, a rebuilt top bar (project
picker, global attention alert, "Mimir" rename), a denser board that
foregrounds the actionable set, a portfolio `/tasks` browser, and a batch of
ergonomic fixes.

### Added

- **Light mode.** The console gains a light theme alongside dark — it follows
  the OS preference by default, remembers an explicit pick, and toggles from the
  header. Faint text on dark cards is also more legible (MMR-74, MMR-77).
- **Project picker** in the top bar — switch between project boards from
  anywhere via a dropdown of projects (status + ready count), without returning
  to the fleet (MMR-79).
- **Global attention alert** in the top bar — the cross-project stuck set
  (blocked + stale) as a count badge + menu, on every route; selecting an item
  opens it on its board (MMR-80).
- **Reparent a task from the drawer** — the edit view gains a parent picker
  (the grouped initiative→phase list) that moves the task; reparenting is the
  `move` verb, kept distinct from the dumb field update (MMR-73).
- **`/tasks` browser** — a portfolio task list (sibling of `/artifacts`):
  filter by project and status universe, search titles, and open any task in
  the node drawer. Backed by a new `q` case-insensitive title substring on the
  node listing (`GET /api/nodes?q=`, core `listNodes`; LIKE, FTS5 deferred)
  (MMR-78).
- **Swipe between board columns on mobile** — a horizontal swipe moves to the
  previous/next column tab (MMR-70).

### Changed

- **The board foregrounds the actionable set** — Ready and In progress stay
  full columns; Parked, Blocked, and Awaiting collapse to count strips that
  expand on click; Done is windowed to recent completions with a "view all →"
  drill into `/tasks`. (MMR-76)
- **Renamed the console to "Mimir"** (from "Operator Console") (MMR-80).
- **Fleet cards lead with the ready count** — the actionable number — in place
  of the in-flight/stale/blocked triplet (stuck work now lives in the attention
  alert) (MMR-82).
- **Console type scale is rem-relative.** Font sizes now derive from a single
  `html` base (bumped slightly) instead of hardcoded pixels, so the whole UI
  scales from one knob and honors the browser's font-size preference (MMR-71).
- **Task form shows the description up front** — no longer hidden behind the
  "More details" disclosure (MMR-75).

### Fixed

- **Buttons show a pointer cursor again** — Tailwind v4's preflight had reset
  enabled controls to the default cursor (MMR-69).
- **The artifacts list and reader scroll independently** — the console is now a
  fixed-height app shell, so panes scroll internally instead of the whole page
  (MMR-81).

## v0.8.0 - 2026-06-17

The authoring release: the operator console grows a full write/authoring surface,
and the node drawer gains a transition-history timeline.

### Added

- **Task authoring on the console** — create work from the board (a `+ New task`
  button opens a sheet with a grouped initiative→phase parent picker), edit a
  task's mutable fields inline in the drawer (title, description, priority, size,
  external ref), add freeform annotations from a composer, and add or remove tags
  inline. Status is never edited here — lifecycle stays the explicit transition
  verbs (MMR-64, MMR-65, MMR-66).
- **Task timeline** — the node drawer shows how a task reached its current state:
  its transition history (started / completed / parked / blocked / reparented /
  dependency changes, with reasons) merged with annotations into one
  chronological feed, split across All / Activity / Notes tabs. Backed by a new
  `history` facet on `GET /api/nodes/:id` (MMR-60).
- **Board card ancestry** — each task card shows its `initiative › phase`
  breadcrumb, not just the drawer (MMR-67).

### Changed

- **Board column order** is now Parked → Blocked → Awaiting → Ready → In Progress
  → Done (MMR-68).
- **Artifacts search** is controlled and debounced — typing no longer issues a
  query round-trip per keystroke, and the box re-syncs when the query changes
  from outside, e.g. Back/Forward (MMR-63).
- **Prerelease pruning** now runs at an official cut: cutting a release deletes
  prereleases from cycles older than the previous official (lag-by-one
  retention), where it previously only logged what it would delete (MMR-58).
- Toolchain: Vite 7→8 and `@vitejs/plugin-react` 5→6 (MMR-61); Vitest 4, jsdom 29,
  oxlint 1.70.

## v0.7.0 - 2026-06-16

The console release: the read-only operator console grows a write surface, and a
portfolio-wide artifacts browser for reading the work's frozen record.

### Added

- **Console intervention (write surface)** — drive task lifecycle and hold verbs
  from the board and the node drawer (`start` / `done` / `park` / `block` /
  `abandon` / `unpark` / `unblock`) via a per-card kebab menu that offers only the
  legal transitions, and reorder the ready queue by dragging a card's grip handle.
  `park` / `block` / `abandon` capture an optional reason; offline disables every
  write (no write queue) (MMR-51).
- **Portfolio artifacts browser** — a new `/artifacts` view searches and filters
  frozen artifacts (specs, plans, session logs) across every project by project,
  tag, date, and full text, and renders their markdown bodies with linked-node
  backlinks. A task's drawer links straight to its artifacts (MMR-52).
- `mimir service status` now supports structured output (`-f json` / `-f jsonl`)
  — a machine-readable report (loaded / running / pid / port / health /
  versions / recent events / paths) for scripts and health-checks (MMR-59).

### Changed

- `service` and `self-update` output now follows the standard CLI format
  contract. **Behavior change:** when stdout is not a TTY (piped, cron, CI),
  these commands now default to JSON instead of human prose — pass `-f records`
  for the prose form (MMR-59).

## v0.6.0 - 2026-06-14

The operations release: run `mimir serve` as a supervised service, keep it
current with in-place self-update, and pull pre-release builds from a continuous
channel for testing.

### Added

- **Continuous prerelease delivery** — every build-affecting merge to `main`
  publishes an installable `vX.Y.Z-next.N` prerelease (docs/vault-only merges
  produce nothing). `mimir --version` reports the exact tag the binary was built
  from. Install/update the prerelease channel with `MIMIR_NEXT=1 sh install.sh`,
  `mimir self-update --next`, or pin an exact build with `mimir self-update
--tag v0.6.0-next.5`. Default `install`/`self-update` stay on official
  releases. See CONTRIBUTING for the release procedure.
- **`serve` hunts for a free port** — when the requested (or default) port is
  taken, `serve` walks upward up to 20 ports and binds the first free one,
  always printing the actual bound URL (with a note when it differs from the
  request). Past the hunt span it fails with the normal error. A dev
  convenience: supervised deployments still pin the port and the proxy points
  at it. Port precedence: `--port` flag > config `[serve] port` >
  default 64647; `--no-hunt` disables the walk and fails loudly on a taken
  port (required for supervised/launchd operation).
- **`mimir service`** (macOS): supervise `mimir serve` under launchd —
  `install [--port <n>] · uninstall · start · stop · restart · status`. The
  daemon runs on a declared port from the new global config
  (`~/.config/mimir/config.toml`, `[serve] port`; `service install --port`
  writes it) with `--no-hunt`, so a taken port fails loudly and launchd's
  KeepAlive retries until it frees — the proxy's target can never drift. Every
  lifecycle action is logged to `~/Library/Logs/mimir/service-events.jsonl`;
  `service status` reports pid, port health, running vs on-disk version
  ("restart pending"), and the recent events.
- **`mimir self-update`**: resolve the latest release, verify the platform
  binary against `SHA256SUMS`, atomically replace this binary, and restart the
  service if one is loaded.
- **`GET /api/health`** — `{status, version}`; no database touch, suitable
  as a proxy health check.

## v0.5.0 - 2026-06-12

The console release, part two: the binary now ships the web UI. This is also
the first release from the Bun-workspace monorepo.

### Added

- **The operator console** — a read-only web UI embedded in the binary and
  served by `mimir serve` alongside the API. `/` is the fleet view
  (per-project status cards plus a cross-project attention strip of in-flight
  and stuck work); `/p/KEY` is the project surface — a kanban board whose
  columns are the status vocabulary (Ready in rank order _is_ the queue) with
  a tree lens one toggle away; any node opens a URL-addressable detail drawer
  (record, signals, dependencies, tags, annotations, artifact titles). The
  console is an installable PWA: works on desktop and mobile, polls while
  visible, and when the server is unreachable shows the last-synced board
  behind an explicit offline banner. No write affordances in this first cut.

### Changed

- **The repo is a Bun workspace**: `packages/bin`
  (`@mimir/bin`, the binary) and `packages/contract` (`@mimir/contract`, the
  dependency-free wire-type leaf, now also carrying the error-envelope and
  `{items}` collection types), plus `packages/ui` (`@mimir/ui`). Installing
  from source is now clone-and-build; the `curl|sh` binary install is
  unchanged.

### Fixed

- The MCP tool schemas for `priority` and `size` now derive from the
  contract's value tuples instead of hand-inlined copies.

## v0.4.0 - 2026-06-11

The console release: the HTTP API ships in the binary, and the architecture
docs ship in the repo. After upgrading, re-run `mimir skill install` to
refresh installed copies of the embedded skill.

### Fixed

- Blank required tokens (`--to ''`, `--on ''`, `--before ''`/`--after ''`, a
  blank positional id, or a blank entry in a `--on` list) are now usage
  errors (exit 2) instead of resolving to `not_found` (exit 1) — a blank
  where an id belongs is a malformed invocation, not a lookup miss.
- **The throwaway in-memory database is gone** — the CLI acquires the store
  lazily, only when a verb actually touches data. Previously `main` kept a
  hand-maintained verb list to decide who got the real database; a verb
  missing from it silently ran against a throwaway in-memory store (the
  v0.2.0 `tag`/`untag` write-loss bug class). There is no list to forget
  anymore, `createDb` requires an explicit path (in-memory is test-only),
  and bare `mimir`/`--help`/unknown commands still never create a file.

### Changed

- **`update` accepts artifact ids** (`mimir update KEY-aN --title "…"`,
  `PATCH /api/artifacts/:id`, and the MCP `update` tool): title is an
  artifact's one mutable field, so a mistitled `attach` is no longer
  permanent. Content stays frozen; node-only fields on an
  artifact id are a validation error. Re-tagging with `--note` already
  replaced the stored note (tag is an upsert) — now documented in the skill.
- The embedded skill teaches the `--col verdicts` read (the Phase-4 derived
  flags) alongside the `--is` filters; re-run `mimir skill install` after
  upgrading to refresh installed copies.
- Node-token rejection ("`X` is a project, not a task") is one core
  implementation behind the CLI, MCP, and HTTP guards instead of three
  transport-edge copies.

### Added

- **Architecture docs in-repo** (`docs/`): twelve architecture records plus the two maintained engineering references —
  `docs/schema-reference.md` and `docs/output-contract-reference.md` — moved
  out of the maintainer's private workspace so code-comment citations resolve
  for every reader.
- **The HTTP API** (`mimir serve`): the resource envelope for the
  operator-console UI — conventional REST over the core on native `Bun.serve`.
  Reads: `GET /api/projects` (+ per-project rollups), `GET /api/projects/:key`,
  `GET /api/projects/:key/tree` (the full nested hierarchy in board order),
  `GET /api/nodes` (flat, cross-project, the whole filter dialect as query
  params), `GET /api/nodes/:id`, annotations and artifacts as sub-resources,
  and `GET /api/transitions?since=<cursor>` (the polling feed). Writes are the
  core verbs as action sub-routes (`POST /api/nodes/:id/start` …); `PATCH
/api/nodes/:id` is exactly the dumb `update`. Every write echoes the full
  updated record; errors are the existing envelope plus a status code
  (`not_found` 404, `validation` 400, `conflict`/`invariant` 409). Collections
  return `{items: […]}` envelope objects (cursor room reserved; no pagination
  yet). Binds `127.0.0.1` only, `--port` defaults to `64647`; TLS/exposure
  belong to the proxy in front (auth deliberately open).
- **`verdicts`** — the non-status derived predicates (`stale`, `blocking`,
  `orphaned`) as one read: always-on in API records, and available everywhere
  as a `--col verdicts` column on the CLI/MCP `get`.
- **Core resource reads** behind the API (transport-agnostic like everything
  else): `listProjects`, `projectTree`, `listTransitions`.

## v0.3.0 - 2026-06-11

The adoption release: the agent skill ships in the binary, and a working copy
binds to its project with a checked-in file. Pre-release: the breaking change
below ships without a deprecation shim — there are no external consumers.

> Upgrade note: the first run of v0.3.0 migrates the store (`0004`); after
> that, a v0.2.0 binary's `create project` will fail against it. Upgrade,
> don't mix.

### Added

- **The agent skill** (`mimir skill install`): the skill that teaches agents to
  drive Mimir — session-start orientation, the transition contract, the id
  grammar, the query gallery, tags, and setup — ships **embedded in the
  binary** (it can never skew from the surface the binary speaks) and installs
  with `mimir skill install [--global|--local] [--agent claude|codex]`
  (claude → `.claude/skills/mimir`, codex → `.agents/skills/mimir`; re-run
  after an upgrade to refresh).
- **Project Binding**: `mimir bind <KEY>` writes a checked-in
  `.mimir.toml` (`project = "KEY"`) binding a working copy to its project.
  Every command resolves the nearest binding file (walking up from cwd) as
  the default `--scope`; an explicit `-s` overrides, and the literal
  `-s all` queries every project. The MCP server honors the same binding,
  resolved from its spawn cwd.
- `create project` now confirms the immutable key: interactive sessions get
  a prompt; non-interactive callers must pass `-y`/`--yes` (usage error,
  exit 2, otherwise).

### Removed

- **Breaking:** the `project.repo` / `project.path` columns and the
  `--repo`/`--path` flags on `create project` (migration `0004`). A stored
  filesystem path pins a project to one machine; the repo→project binding
  lives repo-side in `.mimir.toml` now. Both columns were
  write-only — never rendered by any read surface.

## v0.2.0 - 2026-06-10

The first release carrying the **write surface** (v0.1.0 was read-only), plus
the contract revision groomed out of the first dogfood. Pre-release: the
breaking changes below ship without deprecation shims — there are no external
consumers.

### Added

- **The write surface** — all mutation/create verbs over both CLI and MCP:
  lifecycle (`start` · `done` · `abandon`), holds (`park`/`unpark` ·
  `block`/`unblock`), dependency edges (`depend`/`undepend --on`), structure
  (`move --to`, `reorder --top|--bottom|--before|--after`), data (`update`,
  `annotate`), `create project|initiative|phase|task`, and `attach`. Every
  mutation echoes the affected node; errors render as a structured
  `{"error":{code,message,hint?}}` envelope (machine formats) or a `✗` +
  `note:` line (human formats), with coarse `0`/`1`/`2` exit codes.
- **The identity grammar** — one rendered id per entity, spoken by every
  surface: project `KEY`, node `KEY-seq`, artifact `KEY-aN` (per-project
  sequence; migration backfills existing artifacts). Any id position accepts
  the full grammar; the verb rejects types it can't act on (`done MMR` →
  "MMR is a project, not a task"). `get KEY` / `status KEY` render the
  whole-project view and rollup.
- **The tag write surface** — `tag <ids> <tag>… [--note]` / `untag <ids>
<tag>…` reaching projects, nodes, and artifacts; repeatable `--tag` on
  every `create` and on `attach`. Vocabulary stays free-text; `untag` is a
  plain row delete, deliberately not transition-logged.
- **Query surface v2** — `--status` picks the selection universe (the closed
  status words plus `live` (default) / `terminal` / `all`; terminal orders by
  `completed_at` desc), `--is`/`--not-is` select the derived verdicts
  (`stale` · `blocking` · `orphaned`), and field operators filter within it:
  `--eq`/`--not-eq`, `--in`/`--not-in`, `--has`/`--missing`, and the date ops
  `--before`/`--on`/`--after`/`--not-before`/`--not-after` over the
  projection's bare fields (`tag` is a multi-valued pseudo-field). All
  AND-composed. A value fault (enum miss, bad date) warns and returns an
  empty set — exit 0, structured `{"warning":…}` envelope with zod-style
  `expected` info (folded into the payload over MCP); a structural fault
  (unknown field, wrong-type operator) is a usage error.
- **Artifact title + readback** — `title` is a required artifact column
  (CLI defaults it from the `--file` basename; existing rows backfill from
  the content's first markdown heading). `get KEY-aN` returns metadata +
  links + tags, and the frozen body via the opt-in `content` column.
- `create project` accepts a positional name like every other create type.

### Changed (breaking)

- The projected field `state` is renamed **`status`** on every surface —
  DTO/wire, table/records labels, MCP schemas. The `mimir status` verb is
  unchanged.
- `--predicate` is replaced by `--status` + `--is` + the field operators.
- The `--col` vocabulary is **flat** — the dot prefix (`--col .deps`) is
  dropped; `--col deps`. A dotted column is now a usage error.
- The artifact echo `#N` is replaced by the `KEY-aN` rendered id everywhere
  (echoes, facets, JSON/MCP); internal integer ids no longer cross the
  surface.
- `attach` requires a title (explicit over MCP; basename default on the CLI).

## v0.1.0 - 2026-06-05

The first pre-release: a usable read slice over a complete, storage-committed
core. Mimir holds work state in SQLite — the `project → initiative → phase →
task` tree with two-axis task status — and answers "what's next?" over both a
CLI and an MCP server, with every rollup and predicate derived live, never
stored. Write verbs exist in the core; exposing them on the transports is the
next slice.

### Added

- **The work model + schema.** A typed adjacency tree (`initiative | phase |
task`) under a `project`, with two stored status axes on tasks — `lifecycle`
  (todo → in_progress → done / abandoned) and a `hold` overlay (none / blocked /
  parked) — plus dependency edges, annotations, frozen artifacts, polymorphic
  tags, and an append-only transition log. Row-local CHECK constraints make
  structurally-illegal rows unrepresentable; the core owns the behavioral
  invariants the DB can't express.
- **Live derivation, never stored.** The single **State word** per node, the
  `interpret` rollup cascade over a node's children, and the predicates
  `ready` · `awaiting` · `blocked` · `blocking` · `stale` · `orphaned`.
- **Rank** — one relative order per project that wins over priority; priority
  and size are orthogonal filtering/advisory signals. Reorder (top / bottom /
  before / after) with an idempotent re-spread when integer gaps run out.
- **The read commands**, one intent layer rendered two ways:
  - `mimir next` — ready tasks in rank order, scope/priority/size filters.
  - `mimir list --predicate <p>` — broad selection (all / ready / awaiting /
    blocked / stale / blocking / orphaned).
  - `mimir get <KEY-seq>` — full record with cheap facets (`.history` opt-in).
  - `mimir status <KEY-seq>` — a node's rollup distribution + state.
- **Output formats** — styled `table` / `records` for a TTY, structural
  `ids` / `json` / `jsonl` for pipes (a versioned wire contract, never styled).
  The default follows the destination; `--format` overrides. Identity selection
  exits non-zero on a missing id; predicate selection exits 0 on empty.
- **MCP server** (`mimir mcp`) — the same intent layer as `next` / `get` /
  `list` / `status` tools over stdio, via the official MCP SDK.
- **Database location** — a single user-global store at
  `$XDG_DATA_HOME/mimir/mimir.db` (default `~/.local/share/mimir/mimir.db`);
  `MIMIR_DB` overrides. Migrations apply automatically on startup;
  `mimir migrate [status]` is also explicit.
- **Tooling** — `mimir --version`; the zero-warning quality gate (oxfmt +
  oxlint + type-aware typecheck) and a `bun:test` suite on in-memory SQLite;
  CI on every push/PR; this release pipeline (standalone binaries + a shell
  installer).
