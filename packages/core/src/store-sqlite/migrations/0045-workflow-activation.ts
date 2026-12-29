/**
 * Whether agents follow a project's workflow on this host: one row per project it was ever
 * turned on for, counting each switch. A project without a row is off, at generation 0, and
 * this adds none. The table never enters the transfer document.
 */
export const statements: readonly string[] = [
  `CREATE TABLE workflow_activation (
 project_key text PRIMARY KEY NOT NULL REFERENCES project(key),
 enabled integer NOT NULL CHECK (enabled IN (0, 1)),
 generation integer NOT NULL CHECK (generation > 0)
 ) STRICT`,
];
