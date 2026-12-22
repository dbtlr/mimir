/** The operator's inbox kind settings: one row per kind changed; a null setting takes its default. */
export const statements: readonly string[] = [
  `CREATE TABLE inbox_kind_setting (
 kind text PRIMARY KEY CHECK (kind IN ('blocked_holding', 'blocked', 'delivery_stopped', 'decisions_milestone', 'decisions', 'needs_answers', 'brief')),
 badge boolean,
 push boolean
 )`,
];
