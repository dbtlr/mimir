/**
 * The checks of a guidance change with their findings, and the number each
 * approval takes. An import could leave changes approved before the numbers
 * existed, so those are numbered in the order they were approved.
 */
export const statements: readonly string[] = [
  `CREATE TABLE guidance_check (
 change_id text NOT NULL REFERENCES guidance_change(id), number integer NOT NULL CHECK (number > 0),
 revision integer NOT NULL CHECK (revision > 0), guidance_number integer NOT NULL CHECK (guidance_number >= 0),
 snapshot jsonb NOT NULL, session text NOT NULL, caller text,
 started_at text NOT NULL, finished_at text, cases jsonb,
 PRIMARY KEY(change_id, number), CHECK ((finished_at IS NULL) = (cases IS NULL))
 )`,
  `CREATE TABLE guidance_finding (
 change_id text NOT NULL, check_number integer NOT NULL, number integer NOT NULL CHECK (number > 0),
 text text NOT NULL, answer text CHECK (answer IN ('fixed','left_open')),
 answer_reason text, answer_session text, answer_caller text, answered_at text,
 PRIMARY KEY(change_id, check_number, number),
 FOREIGN KEY(change_id, check_number) REFERENCES guidance_check(change_id, number),
 CHECK ((answer IS NULL) = (answered_at IS NULL)),
 CHECK (answer IS NOT NULL OR (answer_reason IS NULL AND answer_session IS NULL AND answer_caller IS NULL)),
 CHECK (answer <> 'left_open' OR answer_reason IS NOT NULL)
 )`,
  `ALTER TABLE project ADD COLUMN guidance_number integer NOT NULL DEFAULT 0`,
  `ALTER TABLE guidance_change ADD COLUMN guidance_number integer
 CHECK (guidance_number IS NULL OR (guidance_number > 0 AND lifecycle = 'approved'))`,
  `UPDATE guidance_change SET guidance_number = (
   SELECT count(*) FROM guidance_change AS beside
   WHERE beside.project_key = guidance_change.project_key AND beside.lifecycle = 'approved'
     AND (beside.updated_at COLLATE "C" < guidance_change.updated_at COLLATE "C"
       OR (beside.updated_at = guidance_change.updated_at AND beside.seq <= guidance_change.seq)))
   WHERE lifecycle = 'approved'`,
  `UPDATE project SET guidance_number = (
   SELECT count(*) FROM guidance_change
   WHERE guidance_change.project_key = project.key AND guidance_change.lifecycle = 'approved')`,
  `CREATE UNIQUE INDEX idx_guidance_change_number ON guidance_change(project_key, guidance_number)`,
  `ALTER TABLE guidance_history
 DROP CONSTRAINT guidance_history_kind_check,
 ADD CONSTRAINT guidance_history_kind_check CHECK (kind IN ('lifecycle','member','draft','field','sent_back'))`,
  `ALTER TABLE inbox_entry
 DROP CONSTRAINT inbox_entry_kind_check,
 ADD CONSTRAINT inbox_entry_kind_check CHECK (kind IN ('blocked_holding', 'blocked', 'delivery_stopped', 'decisions_milestone', 'decisions', 'guidance_change', 'needs_answers', 'brief'))`,
  `ALTER TABLE inbox_kind_setting
 DROP CONSTRAINT inbox_kind_setting_kind_check,
 ADD CONSTRAINT inbox_kind_setting_kind_check CHECK (kind IN ('blocked_holding', 'blocked', 'delivery_stopped', 'decisions_milestone', 'decisions', 'guidance_change', 'needs_answers', 'brief'))`,
];
