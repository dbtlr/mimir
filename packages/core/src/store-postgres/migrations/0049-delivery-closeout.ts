/** Last project answer visible at landing. Old history has no reliable cutoff. */
export const statements: readonly string[] = [
  `ALTER TABLE delivery_history ADD COLUMN agreement_through integer
 CHECK (agreement_through IS NULL OR (agreement_through > 0 AND kind = 'lifecycle' AND to_value IS NOT NULL AND to_value = 'landed'))`,
];
