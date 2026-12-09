/**
 * Migration `0028_split_comma_tags` (MMR-951) — a tag never holds a comma.
 *
 * Every write now refuses a comma in a tag, because the `in` filter splits its
 * value on commas and so could never match one. A store written before that
 * can hold such a tag, on a node, project, or artifact. This splits each into
 * separate tags: parts are trimmed, an empty part is dropped, and a part the
 * entity already holds (or that another part of the same tag repeats) is
 * absorbed by the primary key. Then the comma tag rows themselves go.
 *
 * No CHECK constraint backs the rule: SQLite could not take the same one
 * without rebuilding the table. The Engine contract (`tagText`) and transfer
 * import (`parseTransferDocument`) are the two gates.
 */
export const statements: readonly string[] = [
  `INSERT INTO tag (entity_type, entity_id, tag)
 SELECT t.entity_type, t.entity_id, btrim(part, ' ' || chr(9) || chr(10) || chr(13))
 FROM tag t CROSS JOIN LATERAL regexp_split_to_table(t.tag, ',') AS part
 WHERE position(',' in t.tag) > 0
 AND btrim(part, ' ' || chr(9) || chr(10) || chr(13)) <> ''
 ON CONFLICT DO NOTHING`,
  `DELETE FROM tag WHERE position(',' in tag) > 0`,
];
