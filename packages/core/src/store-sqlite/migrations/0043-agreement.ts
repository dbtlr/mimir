/** Each answer preserves the exact terms and the ordered task versions it covered. */
export const statements: readonly string[] = [
  `CREATE TABLE agreement (
 project text NOT NULL REFERENCES project(key), number integer NOT NULL CHECK (number > 0),
 at text NOT NULL, caller text NOT NULL CHECK (caller = 'console' OR substr(caller,1,7) = 'device:' AND length(caller) > 7),
 action text NOT NULL CHECK (action IN ('approve','authorize','delegate','revoke')),
 reply text NOT NULL, summary text, terms text NOT NULL, target text NOT NULL,
 method text NOT NULL CHECK (method IN ('squash','rebase','merge','fast-forward')),
 merge_by text NOT NULL CHECK (merge_by IN ('operator','agent')),
 delivery text REFERENCES delivery(id), time_cap_minutes integer CHECK (time_cap_minutes > 0),
 PRIMARY KEY(project, number)
 ) STRICT`,
  `CREATE INDEX idx_agreement_delivery ON agreement(delivery, number)`,
  `CREATE TABLE agreement_member (
 project text NOT NULL, number integer NOT NULL, position integer NOT NULL CHECK (position > 0),
 id text NOT NULL REFERENCES node(id), title text NOT NULL, description text, authorized integer NOT NULL CHECK (authorized IN (0,1)),
 PRIMARY KEY(project, number, position), UNIQUE(id, number),
 FOREIGN KEY(project, number) REFERENCES agreement(project, number)
 ) STRICT`,
];
