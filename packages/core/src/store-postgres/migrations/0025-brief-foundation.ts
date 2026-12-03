/**
 * Migration `0025_brief_foundation` (MMR-862) — the daily brief's store
 * changes.
 *
 * 1. `runs` takes another kind and may belong to no task (ADR 0041, MMR-862
 *    refinement). `kind` admits `brief` beside `groom`; `task` drops its NOT
 *    NULL, so a brief run names only its project; and a `groom` run still
 *    requires a task. One `ALTER TABLE` drops the old kind check and adds both
 *    new checks, with no `NOT VALID` split: the host migrates before it serves.
 *    Existing rows are untouched.
 * 2. `project` gains the brief switch (MMR-863), `briefed`: whether the host
 *    writes daily briefs for the project. Every existing project reads off
 *    (`false`).
 */
export const statements: readonly string[] = [
  `ALTER TABLE runs
     ALTER COLUMN task DROP NOT NULL,
     DROP CONSTRAINT runs_kind_check,
     ADD CONSTRAINT runs_kind_check CHECK (kind IN ('groom', 'brief')),
     ADD CONSTRAINT runs_groom_task_check CHECK (kind <> 'groom' OR task IS NOT NULL)`,
  `ALTER TABLE project ADD COLUMN briefed boolean NOT NULL DEFAULT false`,
];
