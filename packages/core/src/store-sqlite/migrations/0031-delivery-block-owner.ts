/** Every earlier stop required the operator, including stops already cleared. */
export const statements: readonly string[] = [
  `ALTER TABLE delivery ADD COLUMN block_owner text CHECK (block_owner IN ('you', 'others'))`,
  `ALTER TABLE delivery_history ADD COLUMN block_owner text CHECK (block_owner IN ('you', 'others'))`,
  `UPDATE delivery SET block_owner = 'you' WHERE hold = 'stopped'`,
  `UPDATE delivery_history SET block_owner = 'you'
   WHERE kind = 'hold' AND (from_value = 'stopped' OR to_value = 'stopped')`,
];
