/** A discard keeps its Scratchpad: when it was discarded, and why. */
export const statements: readonly string[] = [
  'ALTER TABLE scratchpad ADD COLUMN discarded_at text',
  'ALTER TABLE scratchpad ADD COLUMN discard_reason text',
];
