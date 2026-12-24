import { expect, test } from 'bun:test';

import { groupTags } from './working-set';

test('one record’s tags group in time that grows with their count (MMR-1152)', () => {
  // Copying the list for each row takes about 2 billion steps here, past the test limit.
  const tags = Array.from({ length: 60_000 }, (_, index) => `t${String(index)}`);
  const rows = [
    ...tags.map((tag) => ({ entity_id: 'MMR-1', tag })),
    { entity_id: 'MMR-2', tag: 'one' },
    { entity_id: 'MMR-3', tag: 'no such record' },
  ];
  const grouped = groupTags(
    rows,
    new Map([
      ['MMR-1', '2026-12-01T00:00:00.000Z'],
      ['MMR-2', '2026-12-02T00:00:00.000Z'],
    ]),
  );
  expect(grouped.get('MMR-1')?.map(({ tag }) => tag)).toEqual(tags);
  expect(grouped.get('MMR-2')).toEqual([{ created_at: '2026-12-02T00:00:00.000Z', tag: 'one' }]);
  expect(grouped.has('MMR-3')).toBe(false);
});
