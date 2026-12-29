/**
 * A project's workflow settings: one row per save, holding the whole of what the
 * operator chose. A project without a row has every default, and no row turns the
 * workflow on.
 */
export const statements: readonly string[] = [
  `CREATE TABLE workflow_revision (
 project_key text NOT NULL REFERENCES project(key), revision integer NOT NULL CHECK (revision > 0),
 saved_at text NOT NULL, settings text NOT NULL CHECK (json_valid(settings)),
 PRIMARY KEY(project_key, revision)
 ) STRICT`,
];
