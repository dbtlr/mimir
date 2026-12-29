/** Older milestones cannot identify an answer by number. Leave them as recorded. */
export const statements: readonly string[] = [
  `ALTER TABLE delivery_history ADD COLUMN agreement_number integer
 CHECK (agreement_number IS NULL OR (agreement_number > 0 AND kind = 'lifecycle' AND to_value IS NOT NULL AND to_value = 'milestone'))`,
];
