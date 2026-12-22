/**
 * A third access level, `manage`, which covers every project and so stores no
 * list: `projects` is null for it and for no other level. SQLite cannot alter a
 * `CHECK` or drop `NOT NULL`, so the table is rebuilt with every row it holds.
 */
export const statements: readonly string[] = [
  `CREATE TABLE access_grant_next (
 name text PRIMARY KEY,
 projects text,
 access text NOT NULL CHECK (access IN ('read', 'write', 'manage')),
 token_hash text NOT NULL UNIQUE,
 created_at text NOT NULL,
 expires_at text,
 last_used_at text,
 revoked_at text,
 CHECK ((access = 'manage') = (projects IS NULL))
 ) STRICT`,
  `INSERT INTO access_grant_next
    (name, projects, access, token_hash, created_at, expires_at, last_used_at, revoked_at)
   SELECT name, projects, access, token_hash, created_at, expires_at, last_used_at, revoked_at
   FROM access_grant`,
  `DROP TABLE access_grant`,
  `ALTER TABLE access_grant_next RENAME TO access_grant`,
];
