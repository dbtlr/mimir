import { describe, expect, it } from 'vitest';

/*
 * Text follows the browser's text size (DESIGN.md, Type), so no component sets a
 * type size or a line height with a px class, `text-[NNpx]` or `leading-[NNpx]`. A px line height beside rem text overlaps
 * its own wrapped lines once the text grows. A px floor inside `max()` is not
 * a fixed size, and stays.
 */

const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!./**'], {
  eager: true,
  import: 'default',
  query: '?raw',
});

const FIXED = /\b(?:text|leading)-\[(?:length:)?[\d.]+px\]/gu;

describe('text sizes in the console', () => {
  it('sets no type size or line height in fixed px', () => {
    const found = Object.entries(sources).flatMap(([file, text]) =>
      [...text.matchAll(FIXED)].map(([size]) => `${file}: ${size}`),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(found).toEqual([]);
  });
});
