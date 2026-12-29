/**
 * The progress of a task or a delivery through its workflow steps: one row per entry, never
 * changed. Exactly one of `task` and `delivery` names what the row is about. No stored work
 * gets a row, because notes and journals do not say which settings a step used.
 */
export const statements: readonly string[] = [
  `CREATE TABLE workflow_progress (
 project text NOT NULL REFERENCES project(key), task text REFERENCES node(id), delivery text REFERENCES delivery(id),
 number integer NOT NULL CHECK (number > 0), caller text NOT NULL, at text NOT NULL,
 request_id text NOT NULL, request_digest text NOT NULL,
 step text NOT NULL CHECK (step IN ('triage','shape','work_together','groom','pick_up','implement','review','deliver','close')),
 role text CHECK (role IN ('reviewer','judge')),
 state text NOT NULL CHECK (state IN ('waiting','started','interrupted','uncertain','completed')),
 work_revision text NOT NULL, settings_revision integer NOT NULL CHECK (settings_revision >= 0),
 skill text, instructions text, model text, provider text, attempt text, result text, reason text, next text NOT NULL,
 UNIQUE(task, number), UNIQUE(delivery, number), UNIQUE(task, request_id), UNIQUE(delivery, request_id),
 CHECK ((task IS NULL) <> (delivery IS NULL))
 ) STRICT`,
];
