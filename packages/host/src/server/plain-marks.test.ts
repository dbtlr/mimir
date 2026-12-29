import { describe, expect, it } from 'bun:test';

import { plainMarks } from '../lib/plain-marks';

const read = (before: string, after: string) =>
  plainMarks(before, after)
    .map(({ mark, text }) => {
      if (mark === undefined) {
        return text;
      }
      return mark === 'added' ? `[+${text}]` : `[-${text}]`;
    })
    .join('');

describe('plainMarks', () => {
  it.each([
    [
      'Ask about rollout first.',
      'Ask about rollout and recovery first.',
      'Ask about rollout [+and recovery] first.',
    ],
    ['Check a phone.', 'Check a tablet.', 'Check a [-phone.] [+tablet.]'],
    ['Check a phone and a tablet.', 'Check a tablet.', 'Check a [-phone and a] tablet.'],
    ['Run it. Then stop.', 'Run it.', 'Run it. [-Then stop.]'],
    ['One line.', 'One line.\n\nAnother line.', 'One line.\n\n[+Another line.]'],
  ])('marks “%s” against “%s”', (before, after, marked) => {
    expect(read(before, after)).toBe(marked);
  });
});
