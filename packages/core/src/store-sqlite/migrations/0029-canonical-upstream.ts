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
 * SQLite has no regular expressions, so the match is spelled with GLOB: a key
 * of two to four capitals, then `-s`, then digits that start with a zero.
 */
export const statements: readonly string[] = [
  `UPDATE node
     SET upstream = substr(upstream, 1, instr(upstream, '-s') + 1)
       || coalesce(nullif(ltrim(substr(upstream, instr(upstream, '-s') + 2), '0'), ''), '0')
     WHERE upstream GLOB '*-s0[0-9]*'
       AND substr(upstream, instr(upstream, '-s') + 2) NOT GLOB '*[^0-9]*'
       AND substr(upstream, 1, instr(upstream, '-s') - 1) NOT GLOB '*[^A-Z]*'
       AND instr(upstream, '-s') BETWEEN 3 AND 5`,
];
