/**
 * Migration `0027_brief_schedule` (MMR-871) — the daily brief's schedule.
 *
 * One row per day the morning's pass ran, keyed by the operator's local date
 * (`YYYY-MM-DD`). The pass inserts its day's row before it starts any run,
 * so the insert is its claim: a host that restarts later that day, or a
 * second host, finds the row and runs no second pass. Like `runs`, this is
 * host transport data and never enters the work-state transfer document.
 */
export const statements: readonly string[] = [
  `CREATE TABLE brief_schedule_pass (
 day text PRIMARY KEY, runner text NOT NULL, claimed_at text NOT NULL
 ) STRICT`,
];
