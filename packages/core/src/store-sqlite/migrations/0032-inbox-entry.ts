/** The inbox's stored facts: one row per episode of a record in a kind, with its marks. */
export const statements: readonly string[] = [
  `CREATE TABLE inbox_entry (
 id integer PRIMARY KEY AUTOINCREMENT, project_key text NOT NULL REFERENCES project(key),
 subject text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('blocked_holding', 'blocked', 'delivery_stopped', 'decisions_milestone', 'decisions', 'needs_answers', 'brief')),
 started_at text NOT NULL, read_at text, dismissed_at text, ended_at text
 ) STRICT`,
  `CREATE UNIQUE INDEX idx_inbox_entry_open ON inbox_entry(subject, kind) WHERE ended_at IS NULL`,
];
