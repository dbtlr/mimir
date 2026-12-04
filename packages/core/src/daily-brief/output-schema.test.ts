import { describe, expect, test } from 'bun:test';

import { z } from 'zod';

import { briefOutputSchema } from './output-schema';

/*
 * The writer's structured output schema (MMR-865). Claude Code validates the
 * writer's answer against it with a full JSON Schema validator; zod's reading
 * of the same document stands in for it here.
 */

const accepts = (value: unknown) => z.fromJSONSchema(briefOutputSchema('AUR')).safeParse(value);

const piece = {
  action_prompt: 'Start work on AUR-12.',
  action_statement: 'Start the export',
  brief: 'Three of its five parts are done.',
  related_records: ['AUR-12', 'AUR-s3', 'AUR-a4', 'AUR-d1', 'AUR-q2'],
  theme: 'forgotten',
  title: 'The export was half built, then parked.',
};

describe('briefOutputSchema', () => {
  test('accepts a brief in the checks’ shape, an empty one included', () => {
    expect(accepts({ pieces: [piece], project: 'AUR' }).success).toBe(true);
    expect(accepts({ pieces: [], project: 'AUR' }).success).toBe(true);
    const attention = { ...piece, action_prompt: null, action_statement: null };
    expect(accepts({ pieces: [attention], project: 'AUR' }).success).toBe(true);
  });

  test.each([
    ['another project', { pieces: [piece], project: 'OTH' }],
    ['five pieces', { pieces: [piece, piece, piece, piece, piece], project: 'AUR' }],
    ['an unknown theme', { pieces: [{ ...piece, theme: 'gossip' }], project: 'AUR' }],
    ['a field it does not name', { pieces: [{ ...piece, extra: 1 }], project: 'AUR' }],
    [
      'a missing action field',
      { pieces: [{ ...piece, action_prompt: undefined }], project: 'AUR' },
    ],
    ['a blank title', { pieces: [{ ...piece, title: '   ' }], project: 'AUR' }],
    ['a title over 90', { pieces: [{ ...piece, title: 'x'.repeat(91) }], project: 'AUR' }],
    ['a brief over 800', { pieces: [{ ...piece, brief: 'x'.repeat(801) }], project: 'AUR' }],
    [
      'an action statement over 60',
      { pieces: [{ ...piece, action_statement: 'x'.repeat(61) }], project: 'AUR' },
    ],
    [
      'an action prompt over 1200',
      { pieces: [{ ...piece, action_prompt: 'x'.repeat(1201) }], project: 'AUR' },
    ],
    ['no citation', { pieces: [{ ...piece, related_records: [] }], project: 'AUR' }],
    [
      '21 citations',
      {
        pieces: [
          { ...piece, related_records: Array.from({ length: 21 }, (_, i) => `AUR-${i + 1}`) },
        ],
        project: 'AUR',
      },
    ],
    [
      'a citation twice',
      { pieces: [{ ...piece, related_records: ['AUR-1', 'AUR-1'] }], project: 'AUR' },
    ],
    ['a bare project key', { pieces: [{ ...piece, related_records: ['AUR'] }], project: 'AUR' }],
    ['a brief id', { pieces: [{ ...piece, related_records: ['AUR-b1'] }], project: 'AUR' }],
  ])('refuses %s', (_name, value) => {
    expect(accepts(value).success).toBe(false);
  });

  test('counts length in code points, as the checks do', () => {
    const astral = '😀'.repeat(90);
    expect(accepts({ pieces: [{ ...piece, title: astral }], project: 'AUR' }).success).toBe(true);
  });
});
