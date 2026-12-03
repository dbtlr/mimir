/**
 * Migration `0025_brief_foundation` (MMR-862) — the daily brief's store
 * changes.
 *
 * 1. `runs` takes another kind and may belong to no task (ADR 0041, MMR-862
 *    refinement). `kind` admits `brief` beside `groom`; `task` drops its NOT
 *    NULL, so a brief run names only its project; and a `groom` run still
 *    requires a task. SQLite cannot alter a `CHECK` or drop `NOT NULL`, so the
 *    table is rebuilt the way `0004_seed_parked` rebuilds `seed`: a `_next`
 *    copy keeps every row and column, the original is dropped, the copy is
 *    renamed into place, and the one-running index is created again. `runs`
 *    has no foreign keys and nothing references it.
 * 2. `project` gains the brief switch (MMR-863), `briefed`: whether the host
 *    writes daily briefs for the project. A boolean is an `integer` checked to
 *    0 or 1, as `pinned` is, and `ADD COLUMN` takes the `NOT NULL DEFAULT` and
 *    `CHECK` on a STRICT table, so no rebuild is needed. Every existing project
 *    reads off (0).
 */
export const statements: readonly string[] = [
  `CREATE TABLE runs_next (
    id text PRIMARY KEY,
    project text NOT NULL,
    task text,
    kind text NOT NULL CHECK (kind IN ('groom', 'brief')),
    trigger text NOT NULL CHECK (trigger IN ('console', 'schedule')),
    state text NOT NULL CHECK (state IN ('running', 'succeeded', 'failed', 'cancelled', 'interrupted')),
    runner text NOT NULL,
    heartbeat_at text NOT NULL,
    model text NOT NULL,
    reserved_tokens integer NOT NULL CHECK (reserved_tokens >= 0),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    cache_read_tokens integer NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
    cache_write_tokens integer NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_estimate_usd real,
    usage_settled integer NOT NULL DEFAULT 0 CHECK (usage_settled IN (0, 1)),
    started_at text NOT NULL,
    ended_at text,
    outcome text,
    CHECK (kind <> 'groom' OR task IS NOT NULL)
  ) STRICT`,
  `INSERT INTO runs_next
    (id, project, task, kind, trigger, state, runner, heartbeat_at, model, reserved_tokens,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_estimate_usd,
     usage_settled, started_at, ended_at, outcome)
   SELECT id, project, task, kind, trigger, state, runner, heartbeat_at, model, reserved_tokens,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_estimate_usd,
     usage_settled, started_at, ended_at, outcome
   FROM runs`,
  `DROP TABLE runs`,
  `ALTER TABLE runs_next RENAME TO runs`,
  `CREATE UNIQUE INDEX runs_one_running ON runs (state) WHERE state = 'running'`,
  `ALTER TABLE project ADD COLUMN briefed integer NOT NULL DEFAULT 0
     CHECK (briefed IN (0, 1))`,
];
