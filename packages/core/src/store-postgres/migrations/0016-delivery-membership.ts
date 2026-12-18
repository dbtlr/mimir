/** Tasks alone carry the delivery reference. */
export const statements = [
  "ALTER TABLE node ADD COLUMN delivery TEXT REFERENCES delivery(id) CHECK (delivery IS NULL OR type = 'task')",
] as const;
