import { describe, expect, test } from 'bun:test';

import { projectOneLine, renderBriefPrompt } from './prompt';
import { validateDailyBrief } from './validate';

const input = {
  date: '2026-12-03',
  oneLine: 'A ledger for small shops',
  packedPage: '# Board\n\nReady: AUR-1',
  project: 'AUR',
};

describe('renderBriefPrompt', () => {
  const prompt = renderBriefPrompt(input);

  test('fills every placeholder and leaves none behind', () => {
    expect(prompt).toContain("write today's project brief for AUR");
    expect(prompt).toContain('Today is 2026-12-03.');
    expect(prompt).toContain('AUR (A ledger for small shops)');
    expect(prompt).toContain('"project": "AUR"');
    expect(prompt).toContain('"related_records": ["AUR-1"]');
    expect(prompt).not.toMatch(
      /<KEY>|<date>|<one line on the project>|<the packed page of the board>/,
    );
  });

  test('puts the packed page whole after the input heading', () => {
    expect(prompt).toContain(`## Your input\n\n${input.packedPage}\n\n## Output`);
  });

  test('a page that holds placeholder text comes through unchanged', () => {
    const page = 'Notes: <KEY> and <date> and <one line on the project> and $& and $1';
    const rendered = renderBriefPrompt({ ...input, packedPage: page });
    expect(rendered).toContain(`## Your input\n\n${page}\n\n## Output`);
    expect(rendered).toContain('Today is 2026-12-03.');
  });

  test('asks for up to four pieces and states the limits', () => {
    expect(prompt).toContain(
      'A brief is **up to four pieces**, and on most days it is two or three.',
    );
    expect(prompt).not.toContain('one to four pieces');
    expect(prompt).toContain('At most 800 characters');
    expect(prompt).toContain('At most 60 characters');
    expect(prompt).toContain('At most 1,200 characters');
    expect(prompt).toContain('Every piece cites at least one record');
  });

  test('asks the writer to check the board before it claims, after the fair hearing', () => {
    const fairHearing = prompt.indexOf('## Give what has been left behind a fair hearing');
    const check = prompt.indexOf('## Check before you claim');
    const yourInput = prompt.indexOf('## Your input');
    expect(fairHearing).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(fairHearing);
    expect(yourInput).toBeGreaterThan(check);
    const section = prompt.slice(check, yourInput);
    expect(section).toContain('You can only read');
    expect(section).toContain('stale, forgotten, duplicated, or already done');
    expect(section).toContain('"only", "last", "fully", and "nobody"');
    expect(section).not.toMatch(/`/);
  });
});

test("the prompt's example piece passes the checks once its made-up ids are real", () => {
  const example = /## An example of the form[^]*?```json\n([^]*?)```/.exec(
    renderBriefPrompt(input),
  );
  const real = (example?.[1] ?? '')
    .replaceAll('LDG-212', 'AUR-1')
    .replaceAll('LDG-s31', 'AUR-s2')
    .replaceAll('LDG-s44', 'AUR-s3');
  expect(real).not.toContain('LDG');
  const result = validateDailyBrief(
    { pieces: [JSON.parse(real)], project: 'AUR' },
    {
      project: 'AUR',
      projectKeys: new Set(['AUR']),
      resolvable: new Set(['AUR-1', 'AUR-s2', 'AUR-s3']),
    },
  );
  expect(result.ok ? [] : result.failures).toEqual([]);
});

describe('projectOneLine', () => {
  test("is the description's first non-blank line, trimmed", () => {
    expect(
      projectOneLine({ description: '\n  A ledger for small shops  \nMore.', name: 'Aur' }),
    ).toBe('A ledger for small shops');
  });

  test('is the name when the description is missing or blank', () => {
    expect(projectOneLine({ description: null, name: 'Aurora' })).toBe('Aurora');
    expect(projectOneLine({ description: ' \n ', name: 'Aurora' })).toBe('Aurora');
  });
});
