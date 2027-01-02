# Database migrations and diagnostics

[Schema reference](../schema-reference.md) · [Documentation](../README.md)

## Schema version and migrations

`schema_version` holds `(version, applied_at)`, one row per applied migration. The store's version is the highest `version` present. A fresh database has no `schema_version` table.

The [migration registry](../../packages/core/src/store-sql/migrations.ts)
is append-only. Each backend supplies the SQL for every step. Each step
runs in its own transaction. A failure rolls back that step and leaves
previously applied steps in place.

- **Newer schema than the binary.** Every normal command refuses it, on both backends. A newer schema is never downgraded; update the binary.
- **SQLite migrates on open.** The store is one file, `store.sqlite`, in the installation's data directory. Opening creates it when absent, runs it in WAL mode with foreign keys enforced, and applies every pending migration. A file that holds tables but no schema version is refused as not a Mimir store, and the file is left as found.
- **The host migrates its own store at startup,** on SQLite or PostgreSQL. A failed migration prevents serving, and a schema newer than the host supports refuses startup. The upgrade runs under a lock so two host processes (an overlapping restart) serialize, and it re-reads the version inside the lock so the loser applies nothing. The CLI never opens a store, and `mimir store upgrade` no longer exists. See [Upgrade the host](../guides/host-maintenance.md#upgrade-the-host-and-its-paired-clis).

The host's `/health` reports `schema` as the schema version it expects. A schema that differs from the build never reaches a doctor run: the host migrates its store when it starts, and `mimir-host` refuses a store whose schema differs from its build before it runs. A paired CLI's `mimir doctor` never reads the host's database: it checks the host configuration, credentials, `/health`, the version window, and the device token, and points record health to `mimir-host doctor`. The host migrates its store when it starts, so a schema behind the host's build resolves with a host restart.

## Constraints and diagnostics

The database checks identities, foreign keys, and allowed column values.
Some references have no foreign key, including `tag.entity_id`,
`scratchpad.anchors`, `seed.spawned`, `seed.requester`,
`artifact.source_scratch`, `artifact.delivery`, and `scratchpad.delivery`.

[Doctor](../output/diagnostics.md) reports inconsistencies such as a
missing parent, a dangling dependency, a counter behind its records, or
an invalid timestamp. It makes no repairs. Legacy imports can contain
noncanonical timestamps, including an empty `updated_at` that sorts before
every real instant.

## Migration history

- `0001_init` creates the initial tables.
- `0002_grooming` adds the task-only `node.grooming` column with its `CHECK` and sets every existing task to `not_groomed`.

- `0003_block_owner` adds the nullable `node.block_owner` column with its `CHECK` and backfills each blocked task (`others` when it has an `upstream`, else `you`); parked and unheld tasks stay null.

- `0004_seed_parked` widens the `seed.lifecycle` `CHECK` to admit `parked`; Postgres replaces the constraint, and SQLite, which cannot alter a `CHECK`, rebuilds `seed` and `seed_history` with every row and history id kept.

- `0005_project_pinned` adds the `project.pinned` boolean, not null and false for every existing project (SQLite stores it as an integer checked to 0 or 1).

- `0006_project_remote` adds the nullable `project.remote` text column.

- `0007_task_queued` widens the task lifecycle to include queued reservations.

- `0008_main_worker` adds nullable worker identity and node assignment-history support, preserving every old row and log counter.

- `0009_device_tokens` adds the host's device-token and pairing-code tables, which hold transport credentials and never enter the transfer document.

- `0010_pairing_requests` replaces the pairing codes with client-requested, host-approved pairing requests.

- `0011_terminal_hold` releases the hold on every done or abandoned task, setting `hold` to `none` and clearing `hold_reason` and `block_owner`; it leaves `updated_at` alone, because no one edited the task.

- `0012_host_secrets` adds the host's `host_secrets` table, one row per secret `name` (the primary key) with its sealed `ciphertext`, `created_at`, and `updated_at`. The value is sealed with AES-256-GCM under a key kept outside the store, and like device tokens the table never enters the transfer document: export skips it, and import leaves the target host's rows intact.

- `0013_runs` adds the host's `runs` table, one row per agent run: its record (`project`, `task`), `kind`, `trigger`, `state`, owning `runner`, `heartbeat_at`, `model`, token reservation and usage (non-negative counts, `bigint` on Postgres), `usage_settled` (true only when the usage is the settled total from the run's result, which replaces the reservation; otherwise it is streamed usage and an interrupted or failed run counts the larger of reservation and usage), `cost_estimate_usd`, `started_at`, `ended_at`, and `outcome`. A partial unique index on `state = 'running'` admits one running row, and the table never enters the transfer document.

- `0014_task_staged` widens the task lifecycle to include `staged`.

- `0015_delivery` adds `project.last_delivery_seq` (default 0) and the `delivery` and `delivery_history` tables.

- `0016_delivery_membership` links tasks to deliveries and records membership changes.

- `0017_decision` adds decisions, task links, history, and the project counter.

- `0018_checklist_item` records numbered steps within tasks.

- `0019_delivery_finding` stores limitations and declined findings.

- `0020_delivery_since_indexes` indexes changes for incremental delivery reads.

- `0021_delivery_follow_up` links follow-up tasks and seeds to deliveries.

- `0022_decision_option_details` adds optional context to decision options.

- `0023_push_subscriptions` stores browser subscriptions on the host.

- `0024_push_subscription_muted_kinds` stores each subscription’s muted kinds.

- `0025_brief_foundation` holds the daily brief's store changes. It adds the `project.briefed` boolean, the brief switch, not null and false for every existing project (SQLite stores it as an integer checked to 0 or 1). It also widens `runs`: `kind` admits `brief` beside `groom`, `task` is nullable so a brief run names only its `project` (which stays required), and the table requires a task only for a `groom` run. Admission refuses a `groom` run with no task and a `brief` run with one. Postgres alters the table in place; SQLite, which cannot drop `NOT NULL` or alter a `CHECK`, rebuilds `runs` with every row kept and recreates the one-running index.

- `0026_brief_store` adds `project.last_brief_seq` (default 0) and the `brief` table.

- `0027_brief_schedule` adds the host's `brief_schedule_pass` table, one row per day the morning's brief pass ran: the operator's local date `day` (the primary key, `YYYY-MM-DD`), the `runner` that claimed it, and `claimed_at` from the database clock. The pass inserts its day's row before it starts a run, so the insert is its claim; like `runs`, the table never enters the transfer document.

- `0028_split_comma_tags` creates no schema object: it splits each existing comma tag on its commas, trims each part (space, tab, CR, LF), drops empty parts and parts the entity already holds, deletes the comma tag, and leaves `updated_at` alone.

- `0029_canonical_upstream` creates no schema object: it rewrites each `node.upstream` that an earlier release stored as a seed id with a leading zero in its sequence (`XYZ-s01`) to its canonical form (`XYZ-s1`), keeps the key, leaves every other value and `updated_at` alone, and import reads such an upstream in a transfer document the same way.

- `0030_rankable_rank` creates no schema object: it clears `node.rank` on every task outside the rankable set (a lifecycle other than `todo`, `queued`, or `in_progress`, or a hold other than `none`), keeps every other rank, and leaves `updated_at` alone.

- `0031_delivery_block_owner` adds `block_owner` to `delivery` and
  `delivery_history` on both backends. It assigns `you` to existing stopped
  deliveries and hold rows entering or leaving a stop. Every other owner is
  null. This preserves Needs you membership, history order and timestamps.

- `0032_inbox_entry` adds the `inbox_entry` table on both backends: one row per
  episode of a record in an inbox kind, with its start, the operator's read and
  dismissed marks, and its end. It backfills nothing; the first inbox check opens
  an entry for each current member. A partial unique index allows one open entry
  for each subject and kind. The table never enters the transfer document.

- `0033_inbox_kind_setting` adds the `inbox_kind_setting` table on both
  backends: one row per inbox kind the operator has changed. It backfills
  nothing, so every kind keeps its default. The table never enters the transfer
  document.

- `0034_push_muted_inbox_kinds` creates no schema object: it rewrites each
  `push_subscriptions.muted_kinds` from the old device switches to inbox kinds.
  `task_blocked` becomes `blocked_holding` and `blocked`, `decisions` becomes
  `decisions_milestone` and `decisions`, `task_needs_answers` becomes
  `needs_answers`, `briefs` becomes `brief`, and `delivery_stopped` stays. The
  match is text, so a value that is not JSON stays as it was and never stops
  the upgrade.

- `0035_history_caller` adds a nullable `caller` to `transition_log`,
  `seed_history`, `decision_history`, and `delivery_history`: the client that
  made each change. Earlier rows keep null.

- `0036_access_grant` adds the `access_grant` table on both backends: one row
  per access grant ever created, with its projects, level, and token hash. The
  table never enters the transfer document.

- `0037_discarded_scratchpad` adds nullable `discarded_at` and
  `discard_reason` to `scratchpad` on both backends. Stored pads stay live.

- `0038_manage_grant` admits a third `access_grant.access`, `manage`, and lets
  `projects` be null. A `CHECK` holds the two together: `projects` is null exactly
  when the level is `manage`. SQLite rebuilds the table. Every stored grant keeps
  its name, projects, level, token, and dates.

- `0039_guidance` adds `project.last_guidance_rule_seq` and
  `project.last_guidance_change_seq` (default 0) and the eight `guidance_` tables on
  both backends. A partial unique index lets one open change hold a rule. It changes
  no existing row.

- `0040_guidance_check` adds `guidance_check` and `guidance_finding`,
  `project.guidance_number` (default 0), and nullable
  `guidance_change.guidance_number`, and numbers any approved change an import left, by
  `updated_at` and then by sequence. It admits the `sent_back` kind in
  `guidance_history` and the `guidance_change` kind in `inbox_entry` and
  `inbox_kind_setting`. SQLite rebuilds those three tables, and every stored row keeps
  its ID and values.

- `0041_guidance_follow_up` adds the `guidance_follow_up` table, and `harness` and `host`
  to `guidance_check`, on both backends. It backfills nothing, so each existing check has
  null for both.

- `0042_task_check` adds `task_check` and `task_check_rule` on both backends. It backfills
  nothing, so every existing task reads as never checked once its project has a rule in force.

- `0043_agreement` adds `agreement` and `agreement_member` on both backends.
  Each answer has a project number and an ordered list of task snapshots.
  Indexes on task and delivery IDs let readers reach an answer from either.
  Existing projects start with no agreements.

- `0044_workflow_settings` adds `workflow_revision` on both backends. It backfills nothing,
  so every project starts at revision 0 with the defaults, and the workflow off.

- `0045_workflow_activation` adds `workflow_activation` on both backends: whether a project's
  workflow is on, in `enabled`, and a positive `generation` that counts each switch. It
  backfills nothing, and a project without a row is off at generation 0. The state belongs to
  the host, so the table never enters the transfer document.

- `0046_agreement_member_only` adds `agreement.member_only` on both backends.
  It names the task approved separately within a group. A row with this
  reference keeps the merge with the operator. Existing rows have null.
  The same migration adds `pickup_reservation` for the latest confirmed T3
  reservation per task on this host. A fresh import has no launch receipts.

- `0047_workflow_progress` adds `workflow_progress` on both backends. It backfills nothing,
  so every existing task and delivery starts with no recorded progress.

- `0048_delivery_approval` adds a nullable `agreement_number` to
  `delivery_history` in both stores. Only a readiness milestone can name
  an answer. Older rows stay empty because the task may have received
  other answers since the delivery finished.

- `0049_delivery_closeout` adds a nullable `agreement_through` to
  `delivery_history` in both stores. Landing records the last project
  answer visible in that transaction. This keeps later decisions out of
  the delivery even if they share its timestamp. Older rows stay empty.

- `0050_retire_workflow` drops `workflow_progress`, `workflow_activation`
  and `workflow_revision` on both backends. [Verify a full backup before
  the upgrade](../guides/host-maintenance.md#retiring-workflow-management).
  The agreement tables, milestone links and T3 reservation receipts remain.

- `0051_launch_receipts` keys T3 reservations by task and request so a
  subsequent launch cannot overwrite evidence of a cancelled reservation.
  Earlier rows have no pending prompt because those threads opened with
  their first message.

- `0052_local_agreements` allows a local task without a merge plan and a
  PR whose operator has yet to choose a method. SQLite rebuilds both
  agreement tables together. PostgreSQL relaxes the three required fields
  and checks the plan. Existing answers keep all values, including any
  placeholder terms.
