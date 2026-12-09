/**
 * Migration `0028_split_comma_tags` (MMR-951) — a tag never holds a comma.
 *
 * Every write now refuses a comma in a tag, because the `in` filter splits its
 * value on commas and so could never match one. A store written before that
 * can hold such a tag, on a node, project, or artifact. This splits each into
 * separate tags: parts are trimmed, an empty part is dropped, and a part the
 * entity already holds (or that another part of the same tag repeats) is
 * absorbed by the primary key. Then the comma tag rows themselves go.
 */
export const statements: readonly string[] = [
  `INSERT OR IGNORE INTO tag (entity_type, entity_id, tag)
 WITH RECURSIVE split(entity_type, entity_id, part, rest) AS (
 SELECT entity_type, entity_id, '', tag || ',' FROM tag WHERE instr(tag, ',') > 0
 UNION ALL
 SELECT entity_type, entity_id, substr(rest, 1, instr(rest, ',') - 1), substr(rest, instr(rest, ',') + 1)
 FROM split WHERE rest <> ''
 )
 SELECT entity_type, entity_id, trim(part, ' ' || char(9) || char(10) || char(13)) AS tag
 FROM split WHERE tag <> ''`,
  `DELETE FROM tag WHERE instr(tag, ',') > 0`,
];
