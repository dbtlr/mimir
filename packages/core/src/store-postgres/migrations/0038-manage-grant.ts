/**
 * A third access level, `manage`, which covers every project and so stores no
 * list: `projects` is null for it and for no other level.
 */
export const statements: readonly string[] = [
  `ALTER TABLE access_grant
 ALTER COLUMN projects DROP NOT NULL,
 DROP CONSTRAINT access_grant_access_check,
 ADD CONSTRAINT access_grant_access_check CHECK (access IN ('read', 'write', 'manage')),
 ADD CONSTRAINT access_grant_projects_check CHECK ((access = 'manage') = (projects IS NULL))`,
];
