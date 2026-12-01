import { expect, test } from 'bun:test';

import { DIRECTION_LEAD_CAP, directionLead, leadDirection } from './direction-lead';

const pointer = (id: string): string =>
  `(opening only — run 'mimir get ${id}' for the full direction)`;

test('a one-paragraph narrative within the cap reads unchanged', () => {
  expect(directionLead('Ship the parser, then the migration.', 'MMR-4')).toBe(
    'Ship the parser, then the migration.',
  );
});

test('a narrative of several paragraphs keeps its first and names the get command', () => {
  const text = 'Where it stands now.\n\nWhat shipped last week.\n\nOlder history.';
  expect(directionLead(text, 'MMR-4')).toBe(`Where it stands now.\n\n${pointer('MMR-4')}`);
});

test('a paragraph break with stray whitespace on the blank line still splits', () => {
  expect(directionLead('Lead line.\n  \t\nMore.', 'MMR')).toBe(`Lead line.\n\n${pointer('MMR')}`);
});

test('a single line break stays inside the lead paragraph', () => {
  const text = 'Line one\nline two.\n\nNext paragraph.';
  expect(directionLead(text, 'MMR-4')).toBe(`Line one\nline two.\n\n${pointer('MMR-4')}`);
});

test('a lead paragraph past the cap is cut at a word boundary with an ellipsis', () => {
  const word = 'direction ';
  const text = word.repeat(Math.ceil((DIRECTION_LEAD_CAP * 2) / word.length)).trim();
  const lead = directionLead(text, 'MMR-4');
  const [cut, rest] = lead.split('\n\n');
  expect(rest).toBe(pointer('MMR-4'));
  expect(cut?.endsWith('direction…')).toBe(true);
  expect((cut ?? '').length).toBeLessThanOrEqual(DIRECTION_LEAD_CAP + 1);
});

test('a lead paragraph with no space before the cap is cut at the cap', () => {
  const text = 'x'.repeat(DIRECTION_LEAD_CAP + 50);
  expect(directionLead(text, 'MMR-4')).toBe(
    `${'x'.repeat(DIRECTION_LEAD_CAP)}…\n\n${pointer('MMR-4')}`,
  );
});

test('leading blank lines do not make an empty lead', () => {
  expect(directionLead('\n\nThe lead.\n\nMore.', 'MMR-4')).toBe(`The lead.\n\n${pointer('MMR-4')}`);
});

test('leadDirection trims the project narrative and every container, keeping count', () => {
  const direction = leadDirection(
    {
      containers: [
        { id: 'MMR-2', next: 'Short.', title: 'Parser' },
        { id: 'MMR-3', next: 'Lead.\n\nTail.', title: 'Store' },
      ],
      count: 7,
      project: 'Project lead.\n\nProject tail.',
    },
    'MMR',
  );
  expect(direction).toEqual({
    containers: [
      { id: 'MMR-2', next: 'Short.', title: 'Parser' },
      { id: 'MMR-3', next: `Lead.\n\n${pointer('MMR-3')}`, title: 'Store' },
    ],
    count: 7,
    project: `Project lead.\n\n${pointer('MMR')}`,
  });
});

test('leadDirection leaves an absent project narrative absent', () => {
  expect(leadDirection({ containers: [], count: 0, project: null }, 'MMR').project).toBeNull();
});
