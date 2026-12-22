/** The client that made each change. A row written before this has none. */
export const statements: readonly string[] = [
  'ALTER TABLE transition_log ADD COLUMN caller text',
  'ALTER TABLE seed_history ADD COLUMN caller text',
  'ALTER TABLE decision_history ADD COLUMN caller text',
  'ALTER TABLE delivery_history ADD COLUMN caller text',
];
