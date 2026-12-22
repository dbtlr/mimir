/** Access grants for remote clients; host credentials, so they never enter the transfer document. */
export const statements: readonly string[] = [
  `CREATE TABLE access_grant (
 name text PRIMARY KEY,
 projects text NOT NULL,
 access text NOT NULL CHECK (access IN ('read', 'write')),
 token_hash text NOT NULL UNIQUE,
 created_at text NOT NULL,
 expires_at text,
 last_used_at text,
 revoked_at text
 ) STRICT`,
];
