/** A retry must still recognize its cancelled launch after a newer reservation. */
export const statements: readonly string[] = [
  'ALTER TABLE pickup_reservation RENAME TO prior_pickup',
  `CREATE TABLE pickup_reservation (
    task text NOT NULL REFERENCES node(id),
    request_key text NOT NULL, thread_id text NOT NULL, label text NOT NULL,
    prompt text,
    PRIMARY KEY (task, request_key)
  ) STRICT`,
  `INSERT INTO pickup_reservation (task, request_key, thread_id, label)
   SELECT task, request_key, thread_id, label FROM prior_pickup`,
  'DROP TABLE prior_pickup',
];
