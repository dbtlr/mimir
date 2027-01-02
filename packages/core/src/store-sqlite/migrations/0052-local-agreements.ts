/** Rebuild both sides of the foreign key with enforcement on. Keep every existing answer. */
export const statements: readonly string[] = [
  `CREATE TABLE agreement_next (
 project text NOT NULL REFERENCES project(key), number integer NOT NULL CHECK (number > 0),
 at text NOT NULL, caller text NOT NULL CHECK (caller = 'console' OR substr(caller,1,7) = 'device:' AND length(caller) > 7),
 action text NOT NULL CHECK (action IN ('approve','authorize','delegate','revoke')),
 reply text NOT NULL, summary text, terms text NOT NULL, target text,
 method text CHECK (method IN ('squash','rebase','merge','fast-forward')),
 merge_by text CHECK (merge_by IN ('operator','agent')),
 delivery text REFERENCES delivery(id), time_cap_minutes integer CHECK (time_cap_minutes > 0),
 member_only text REFERENCES node(id) CHECK (member_only IS NULL OR merge_by = 'operator'),
 CHECK ((target IS NULL AND method IS NULL AND merge_by IS NULL)
     OR (target IS NOT NULL AND merge_by IS NOT NULL AND (merge_by = 'operator' OR method IS NOT NULL))),
 CHECK (method IS NOT NULL OR (delivery IS NULL AND time_cap_minutes IS NULL AND member_only IS NULL)),
 PRIMARY KEY(project, number)
 ) STRICT`,
  `INSERT INTO agreement_next SELECT project, number, at, caller, action, reply, summary, terms,
 target, method, merge_by, delivery, time_cap_minutes, member_only FROM agreement`,
  `CREATE TABLE agreement_member_next (
 project text NOT NULL, number integer NOT NULL, position integer NOT NULL CHECK (position > 0),
 id text NOT NULL REFERENCES node(id), title text NOT NULL, description text, authorized integer NOT NULL CHECK (authorized IN (0,1)),
 superseded integer NOT NULL DEFAULT 0 CHECK (superseded IN (0,1)),
 PRIMARY KEY(project, number, position), UNIQUE(id, number),
 FOREIGN KEY(project, number) REFERENCES agreement_next(project, number)
 ) STRICT`,
  `INSERT INTO agreement_member_next SELECT project, number, position, id, title, description, authorized, superseded FROM agreement_member`,
  'DROP TABLE agreement_member',
  'DROP TABLE agreement',
  'ALTER TABLE agreement_next RENAME TO agreement',
  'ALTER TABLE agreement_member_next RENAME TO agreement_member',
  'CREATE INDEX idx_agreement_delivery ON agreement(delivery, number)',
];
