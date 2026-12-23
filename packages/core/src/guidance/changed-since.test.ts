import { expect, test } from 'bun:test';

import { changedSince } from './changed-since';
import type { ChangeLogRow } from './changed-since';

/** What moved a change on from an earlier revision, read out of its log. */

const row = (kind: ChangeLogRow['kind'], more: Partial<ChangeLogRow> = {}): ChangeLogRow => ({
  from_value: null,
  kind,
  rule_id: null,
  to_value: null,
  ...more,
});
const joined = (rule_id: string) => row('member', { rule_id, to_value: 'added' });
const left = (rule_id: string) => row('member', { rule_id, to_value: 'removed' });
const saved = (rule_id: string) => row('draft', { from_value: '1', rule_id, to_value: '2' });
const retitled = row('field', { from_value: '{"title":"a"}', to_value: '{"title":"b"}' });
const reworded = row('field', {
  from_value: '{"reason":"a","title":"b"}',
  to_value: '{"reason":"b","title":"c"}',
});

const linked = row('field', {
  from_value: '{"follow_ups":[]}',
  to_value: '{"follow_ups":["GDN-3"]}',
});

/** A change that opened with g1 and g2 at revision 1; each row after those is one revision. */
const log = [
  joined('GDN-g1'),
  joined('GDN-g2'),
  saved('GDN-g1'), // 2
  joined('GDN-g3'), // 3
  row('sent_back', { to_value: '1' }), // no revision
  saved('GDN-g3'), // 4
  left('GDN-g2'), // 5
  retitled, // 6
];

test('a link to follow-up work is no edit, however many follow one', () => {
  const edited = [joined('GDN-g1'), saved('GDN-g1'), linked, linked];
  expect(changedSince(edited, { named: 1, revision: 2 })).toEqual(['GDN-g1 edited']);
  const between = [joined('GDN-g1'), linked, retitled, linked, saved('GDN-g1'), linked];
  expect(changedSince(between, { named: 1, revision: 3 })).toEqual([
    'GDN-g1 edited',
    'title edited',
  ]);
});

test.each<[number, string[]]>([
  [1, ['GDN-g1 edited', 'GDN-g3 added', 'GDN-g2 removed', 'title edited']],
  [3, ['GDN-g3 edited', 'GDN-g2 removed', 'title edited']],
  [5, ['title edited']],
  [6, []],
  // A revision the change never had.
  [9, []],
])('since revision %i, each rule and field is named once', (named, changes) => {
  expect(changedSince(log, { named, revision: 6 })).toEqual(changes);
});

test('a rule that came and went, or went and came back, says what it comes to', () => {
  const since = (rows: ChangeLogRow[]) =>
    changedSince([joined('GDN-g1'), joined('GDN-g2'), ...rows], {
      named: 1,
      revision: 1 + rows.length,
    });
  expect(since([joined('GDN-g3'), saved('GDN-g3'), left('GDN-g3')])).toEqual([
    'GDN-g3 added and removed again',
  ]);
  expect(since([left('GDN-g1'), joined('GDN-g1')])).toEqual(['GDN-g1 edited']);
  expect(since([retitled, reworded])).toEqual(['reason edited', 'title edited']);
});
