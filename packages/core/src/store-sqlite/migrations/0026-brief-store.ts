/**
 * Migration `0026_brief_store` (MMR-864) — the daily brief's own record.
 *
 * `project` gains the brief sequence counter, and the `brief` table holds one
 * row per saved brief (ADR 0048). `pieces` is a JSON array, written once with
 * the row; `read_at` is the only column that changes afterwards.
 */
export const statements: readonly string[] = [
  `ALTER TABLE project ADD COLUMN last_brief_seq integer NOT NULL DEFAULT 0`,
  `CREATE TABLE brief (
 id text PRIMARY KEY, project_key text NOT NULL REFERENCES project(key),
 seq integer NOT NULL CHECK (seq BETWEEN 1 AND 2147483647),
 model text NOT NULL CHECK (trim(model) <> ''),
 page_read_at text NOT NULL, saved_at text NOT NULL, read_at text, pieces text NOT NULL,
 UNIQUE(project_key, seq)
 ) STRICT`,
];
