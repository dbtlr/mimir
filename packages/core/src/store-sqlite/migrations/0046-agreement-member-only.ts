/** A console approval of one member retains the shared terms and leaves the merge with the operator. */
export const statements: readonly string[] = [
  `ALTER TABLE agreement ADD COLUMN member_only text REFERENCES node(id) CHECK (member_only IS NULL OR merge_by = 'operator')`,
  `ALTER TABLE agreement_member ADD COLUMN superseded integer NOT NULL DEFAULT 0 CHECK (superseded IN (0,1))`,
  // One host-local receipt per task. A retry after restart can tell its own thread.
  `CREATE TABLE pickup_reservation (
 task text PRIMARY KEY NOT NULL REFERENCES node(id),
 request_key text NOT NULL, thread_id text NOT NULL, label text NOT NULL
 ) STRICT`,
];
