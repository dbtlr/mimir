/**
 * The checks of a guidance change with their findings, and the number each
 * approval takes. An import could leave changes approved before the numbers
 * existed, so those are numbered in the order they were approved. SQLite
 * cannot alter a `CHECK`, so each table whose vocabulary grows is rebuilt with
 * every row and id it holds, and the ids it has used.
 */
export const statements: readonly string[] = [
  `CREATE TABLE guidance_check (
 change_id text NOT NULL REFERENCES guidance_change(id), number integer NOT NULL CHECK (number > 0),
 revision integer NOT NULL CHECK (revision > 0), guidance_number integer NOT NULL CHECK (guidance_number >= 0),
 snapshot text NOT NULL, session text NOT NULL, caller text,
 started_at text NOT NULL, finished_at text, cases text,
 PRIMARY KEY(change_id, number), CHECK ((finished_at IS NULL) = (cases IS NULL))
 ) STRICT`,
  `CREATE TABLE guidance_finding (
 change_id text NOT NULL, check_number integer NOT NULL, number integer NOT NULL CHECK (number > 0),
 text text NOT NULL, answer text CHECK (answer IN ('fixed','left_open')),
 answer_reason text, answer_session text, answer_caller text, answered_at text,
 PRIMARY KEY(change_id, check_number, number),
 FOREIGN KEY(change_id, check_number) REFERENCES guidance_check(change_id, number),
 CHECK ((answer IS NULL) = (answered_at IS NULL)),
 CHECK (answer IS NOT NULL OR (answer_reason IS NULL AND answer_session IS NULL AND answer_caller IS NULL)),
 CHECK (answer <> 'left_open' OR answer_reason IS NOT NULL)
 ) STRICT`,
  `ALTER TABLE project ADD COLUMN guidance_number integer NOT NULL DEFAULT 0`,
  `ALTER TABLE guidance_change ADD COLUMN guidance_number integer
 CHECK (guidance_number IS NULL OR (guidance_number > 0 AND lifecycle = 'approved'))`,
  `UPDATE guidance_change SET guidance_number = (
   SELECT count(*) FROM guidance_change AS beside
   WHERE beside.project_key = guidance_change.project_key AND beside.lifecycle = 'approved'
     AND (beside.updated_at < guidance_change.updated_at
       OR (beside.updated_at = guidance_change.updated_at AND beside.seq <= guidance_change.seq)))
   WHERE lifecycle = 'approved'`,
  `UPDATE project SET guidance_number = (
   SELECT count(*) FROM guidance_change
   WHERE guidance_change.project_key = project.key AND guidance_change.lifecycle = 'approved')`,
  `CREATE UNIQUE INDEX idx_guidance_change_number ON guidance_change(project_key, guidance_number)`,
  `CREATE TABLE guidance_history_next (
 id integer PRIMARY KEY AUTOINCREMENT, change_id text REFERENCES guidance_change(id), rule_id text REFERENCES guidance_rule(id),
 kind text NOT NULL CHECK (kind IN ('lifecycle','member','draft','field','sent_back')), from_value text, to_value text,
 reason text, session text, caller text, at text NOT NULL
 ) STRICT`,
  `INSERT INTO guidance_history_next
    (id, change_id, rule_id, kind, from_value, to_value, reason, session, caller, at)
   SELECT id, change_id, rule_id, kind, from_value, to_value, reason, session, caller, at
   FROM guidance_history`,
  `DELETE FROM sqlite_sequence WHERE name = 'guidance_history_next'`,
  `INSERT INTO sqlite_sequence (name, seq) SELECT 'guidance_history_next', seq FROM sqlite_sequence WHERE name = 'guidance_history'`,
  `DROP TABLE guidance_history`,
  `ALTER TABLE guidance_history_next RENAME TO guidance_history`,
  `CREATE INDEX idx_guidance_history_change ON guidance_history(change_id, id)`,
  `CREATE INDEX idx_guidance_history_rule ON guidance_history(rule_id, id)`,
  `CREATE TABLE inbox_entry_next (
 id integer PRIMARY KEY AUTOINCREMENT, project_key text NOT NULL REFERENCES project(key),
 subject text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('blocked_holding', 'blocked', 'delivery_stopped', 'decisions_milestone', 'decisions', 'guidance_change', 'needs_answers', 'brief')),
 started_at text NOT NULL, read_at text, dismissed_at text, ended_at text
 ) STRICT`,
  `INSERT INTO inbox_entry_next
    (id, project_key, subject, kind, started_at, read_at, dismissed_at, ended_at)
   SELECT id, project_key, subject, kind, started_at, read_at, dismissed_at, ended_at
   FROM inbox_entry`,
  `DELETE FROM sqlite_sequence WHERE name = 'inbox_entry_next'`,
  `INSERT INTO sqlite_sequence (name, seq) SELECT 'inbox_entry_next', seq FROM sqlite_sequence WHERE name = 'inbox_entry'`,
  `DROP TABLE inbox_entry`,
  `ALTER TABLE inbox_entry_next RENAME TO inbox_entry`,
  `CREATE UNIQUE INDEX idx_inbox_entry_open ON inbox_entry(subject, kind) WHERE ended_at IS NULL`,
  `CREATE TABLE inbox_kind_setting_next (
 kind text PRIMARY KEY CHECK (kind IN ('blocked_holding', 'blocked', 'delivery_stopped', 'decisions_milestone', 'decisions', 'guidance_change', 'needs_answers', 'brief')),
 badge integer CHECK (badge IN (0, 1)),
 push integer CHECK (push IN (0, 1))
 ) STRICT`,
  `INSERT INTO inbox_kind_setting_next (kind, badge, push) SELECT kind, badge, push FROM inbox_kind_setting`,
  `DROP TABLE inbox_kind_setting`,
  `ALTER TABLE inbox_kind_setting_next RENAME TO inbox_kind_setting`,
];
