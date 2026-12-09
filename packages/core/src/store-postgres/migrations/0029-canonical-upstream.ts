/**
 * Migration `0029_canonical_upstream` (MMR-949) — a stored upstream is a
 * canonical seed id.
 *
 * Binaries before MMR-949 accepted a leading zero in `--upstream` and stored
 * it as typed (`XYZ-s01`), so the seed grammar, which now reads only canonical
 * ids, no longer recognized the task's upstream: triage skipped it and import
 * refused the store's own export. This rewrites each such upstream to its
 * canonical form (`XYZ-s1`, `XYZ-s00` to `XYZ-s0`), keeping the key. Any other
 * value is left alone, and so is `updated_at`, because no one edited the task.
 */
export const statements: readonly string[] = [
  `UPDATE node
     SET upstream = regexp_replace(upstream, '^([A-Z]{2,4}-s)0+([0-9])', '\\1\\2')
     WHERE upstream ~ '^[A-Z]{2,4}-s0[0-9]+$'`,
];
