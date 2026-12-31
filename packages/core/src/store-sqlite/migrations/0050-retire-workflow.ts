/** The pre-upgrade store backup keeps retired settings and attempts. Agreements remain live. */
export const statements: readonly string[] = [
  'DROP TABLE workflow_progress',
  'DROP TABLE workflow_activation',
  'DROP TABLE workflow_revision',
];
