/** The work a guidance change calls for, and where each check of it ran. */
export const statements: readonly string[] = [
  `CREATE TABLE guidance_follow_up (
 change_id text NOT NULL REFERENCES guidance_change(id), task text REFERENCES node(id), seed text REFERENCES seed(id),
 UNIQUE(change_id, task), UNIQUE(change_id, seed), CHECK ((task IS NULL) <> (seed IS NULL))
 ) STRICT`,
  `ALTER TABLE guidance_check ADD COLUMN harness text`,
  `ALTER TABLE guidance_check ADD COLUMN host text`,
];
