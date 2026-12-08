import { describe, expect, test } from 'bun:test';

import { deriveLede, SEED_LEDE_BUDGET, SEED_LEDE_SENTENCE_FLOOR } from './lede';

/**
 * The seed lede derivation (MMR-263) — a pure, bounded read-time projection of a
 * seed's `## Seed Description` prose. Nothing here touches the vault.
 */
/** `n` capitalized words, so a sentence end before them is not read as an abbreviation. */
const filler = (n: number) => Array.from({ length: n }, () => 'Word').join(' ');

describe('deriveLede', () => {
  test('null / empty / whitespace-only description → no lede', () => {
    expect(deriveLede(null)).toBeNull();
    expect(deriveLede('')).toBeNull();
    expect(deriveLede('   \n\t  ')).toBeNull();
  });

  test('short prose is returned verbatim (whitespace normalized)', () => {
    expect(deriveLede('a rough idea')).toBe('a rough idea');
    // Newlines and runs collapse to single spaces — the body flows into one lede.
    expect(deriveLede('first line\n\nsecond   paragraph')).toBe('first line second paragraph');
  });

  test('prose at the budget is not truncated', () => {
    const exact = 'x'.repeat(SEED_LEDE_BUDGET);
    expect(deriveLede(exact)).toBe(exact);
  });

  test('over-budget prose truncates at a word boundary with an ellipsis', () => {
    const word = 'lorem ';
    const long = word.repeat(60).trim(); // 360 chars, all word-boundaried
    const lede = deriveLede(long);
    expect(lede).not.toBeNull();
    const value = lede ?? '';
    expect(value.endsWith('…')).toBe(true);
    // The RETURNED lede — ellipsis included — stays within the budget, cut on a word.
    expect(value.length).toBeLessThanOrEqual(SEED_LEDE_BUDGET);
    const text = value.slice(0, -1);
    expect(text.endsWith(' ')).toBe(false);
    expect(long.startsWith(text)).toBe(true);
  });

  test('a single over-budget unbroken token is hard-cut (no word boundary to keep)', () => {
    const blob = 'y'.repeat(SEED_LEDE_BUDGET + 50);
    const lede = deriveLede(blob) ?? '';
    expect(lede.endsWith('…')).toBe(true);
    // The RETURNED lede is exactly the budget: budget-1 content + the ellipsis.
    expect(lede.length).toBe(SEED_LEDE_BUDGET);
  });

  test('the hard cut never splits a surrogate pair (astral-heavy space-free body)', () => {
    // A space-free body of astral code points: a UTF-16 code-unit cut can land
    // mid-pair, leaving a lone high surrogate at the boundary — which is not a
    // valid string (encodeURIComponent throws on it). Both parities: one of the
    // two bodies puts the cut mid-pair whatever the (odd/even) budget cut-off is.
    for (const blob of ['😀'.repeat(200), `x${'😀'.repeat(200)}`]) {
      const lede = deriveLede(blob) ?? '';
      expect(() => encodeURIComponent(lede)).not.toThrow();
      // The cut backs off at most one unit — within (and near) the budget.
      expect(lede.length).toBeLessThanOrEqual(SEED_LEDE_BUDGET);
      expect(lede.length).toBeGreaterThanOrEqual(SEED_LEDE_BUDGET - 1);
    }
  });

  // Seed bodies are markdown (MMR-457): the lede is plain prose, never raw markup.
  // Each row packs the constructs that share a branch of the projection.
  test.each([
    [
      'headings, lists, task lists, and quotes lose their markers and never glue blocks together',
      '# Title\nParagraph one.\n\n- one\n- [x] done\n- [ ] todo\n\n1. first\n\n> quote',
      'Title Paragraph one. one done todo first quote',
    ],
    [
      'emphasis and inline code lose their markers, and hard breaks become a space',
      'some **bold** and *italic* and __strong__ and _em_ run `bun test`  \nnext\\\nlast',
      'some bold and italic and strong and em run bun test next last',
    ],
    [
      'links, autolinks, and images give their text',
      'see [the docs](https://example.com/docs) and <https://example.com> and ![a diagram](https://example.com/d.png)',
      'see the docs and https://example.com and a diagram',
    ],
    [
      'fenced and indented code, block html in the body, a quote, or a list item, and thematic breaks are dropped',
      'intro\n\n```ts\nconst x = 1;\n```\n\n    indented code\n\n<div>raw</div>\n\n> kept\n>\n> <div>quoted</div>\n\n---\n\noutro\n\n- item\n\n  <div>listed</div>',
      'intro kept outro item',
    ],
    [
      'html comments are dropped inline and as blocks',
      'before <!-- note --> mid\n\n<!-- block -->\n\nafter',
      'before mid after',
    ],
    [
      'inline angle-bracket placeholders keep their literal text',
      'run mimir get <id> first, waiting on <KEY-s3>\n\n# see <id>',
      'run mimir get <id> first, waiting on <KEY-s3> see <id>',
    ],
    ['a code-only body has no prose, so no lede', '```\nconst x = 1;\n```', null],
  ])('%s', (_name, markdown, lede) => {
    expect(deriveLede(markdown)).toBe(lede);
  });

  test('a long markdown body still respects the budget, word boundary and ellipsis', () => {
    const body = `# Heading\n\n${'**lorem** [ipsum](https://example.com) `dolor` '.repeat(40)}`;
    const value = deriveLede(body) ?? '';
    expect(value.endsWith('…')).toBe(true);
    expect(value.length).toBeLessThanOrEqual(SEED_LEDE_BUDGET);
    expect(value).not.toMatch(/[*`[\]#(]/);
    const text = value.slice(0, -1);
    expect(text.endsWith(' ')).toBe(false);
    // Cut on a whole word: the next character of the plain text is a space.
    const plain = `Heading ${'lorem ipsum dolor '.repeat(40)}`.trim();
    expect(plain.startsWith(text)).toBe(true);
    expect(plain[text.length]).toBe(' ');
    // The markup is projected away before the cut, so the prose fills the budget to within a word.
    expect(text.length).toBeGreaterThan(SEED_LEDE_BUDGET - 1 - 'lorem '.length);
  });

  // MMR-935: a lede the Engine cuts ends at a sentence's end (ADR 0019's MMR-935
  // refinement), with no ellipsis, when that keeps at least the floor; otherwise
  // the word cut, with its ellipsis, fills the budget.
  describe('cut at a sentence end', () => {
    // One whole sentence a little past the floor, so each case below turns on
    // what follows it.
    const opening = `${Array.from({ length: 31 }, () => 'Word').join(' ')}.`;

    test('the opening sentence clears the floor and leaves room in the budget', () => {
      expect(opening.length).toBeGreaterThanOrEqual(SEED_LEDE_SENTENCE_FLOOR);
      expect(opening.length).toBeLessThan(SEED_LEDE_BUDGET - 60);
    });

    test.each([
      ['a second whole sentence within the budget', 'Second one here.'],
      ['a question mark and an exclamation mark', 'Why now? Because it is ready!'],
      ['a closing quote or bracket with its sentence end', 'He said "stop." Then (we agreed.)'],
      ['a period after an ordinary word, whatever follows', 'deriveLede returns text.'],
      ['a dotted initialism before a capital', 'Released in the U.S.'],
      ['a unit before a capital', 'The lock wait takes about 40 ms.'],
      ['a question mark after a counting abbreviation', 'Is it no?'],
    ])('%s ends the lede', (_name, sentences) => {
      expect(deriveLede(`${opening} ${sentences} ${filler(80)}`)).toBe(`${opening} ${sentences}`);
    });

    // Each of these reads as mid-sentence, so the end is refused and the lede
    // falls back to the sentence before it.
    test.each([
      [
        'a URL, a path, a decimal and a version number',
        'See https://example.com/a.b and src/a.ts at v1.2.3 or 3.5',
      ],
      ['an ellipsis inside the text', 'And then... maybe more'],
      [
        'an abbreviation before a lowercase word or a digit',
        'Use a cache, e.g. redis, etc. and 2 more, approx. 5 of them',
      ],
      ['a title abbreviation before a capital', 'Ask Dr. Smith and Mr. Jones about it'],
      ['an abbreviation after an opening bracket', 'Use a cache (e.g. Redis) for the hot path'],
      ['an abbreviation after an opening quote', 'Ask "Dr. Smith" about the plan'],
      ['a dotted initialism before a lowercase word', 'Meet at 3.30 p.m. tomorrow in the room'],
      ['a numbered step', 'Steps: 1. Build it 2. Ship it'],
      ['a question mark the text continues after', 'It might work (maybe?) but needs proof'],
      ['an exclamation mark the text continues after', 'Yahoo! and friends agree on this'],
      ['initials', 'The book by J. R. R. Tolkien is long'],
      [
        'a quoted sentence inside a longer one',
        "The bar reads 'Confirming changes nothing.' with the ids in sans",
      ],
    ])('%s is not a sentence end', (_name, middle) => {
      expect(deriveLede(`${opening} ${middle} ${filler(80)}`)).toBe(opening);
    });

    // An end inside a quotation or bracket that is still open closes a sentence
    // of the quoted text, not the sentence that holds it.
    test.each([
      [
        'a quotation of two sentences inside a longer one',
        "The bar reads 'Confirming changes nothing. MMR-3 stays as built.' with the ids in sans",
      ],
      [
        'a quotation that holds an apostrophe',
        "The note says 'The PR's panel seats two. They rate it.' and more follows",
      ],
      [
        'a second quotation after a closed one',
        "It says 'Cases run.' and 'State lives under .dev/sandboxes/<id>. Each has one.' there",
      ],
      ['a curly quotation', 'The label reads “Nothing changes. It stays.” in the bar'],
      ['a curly single quotation', 'The label reads ‘Nothing changes. It stays.’ in the bar'],
      ['a guillemet quotation', 'The label reads «Nothing changes. It stays.» in the bar'],
      ['an open bracket', 'The seat found it (the cue is faint. The head has none) in dark'],
      ['an open square bracket', 'The seat found it [the cue is faint. The head has none] in dark'],
    ])('%s holds no sentence end', (_name, middle) => {
      expect(deriveLede(`${opening} ${middle} ${filler(80)}`)).toBe(opening);
    });

    test.each([
      ['a sentence after a closed bracket', '(We agreed. Then left.) More came.'],
      ['an apostrophe and a plural possessive', "The PR's head moved. The seats' rule held."],
      ['an apostrophe with no quote mark after it', "The PR's head moved. It held."],
      ['an inch mark', 'A 5" screen fits. It works.'],
    ])('%s still ends the lede', (_name, sentences) => {
      expect(deriveLede(`${opening} ${sentences} ${filler(80)}`)).toBe(`${opening} ${sentences}`);
    });

    test.each(['mr', 'mrs', 'dr', 'prof', 'st', 'vs', 'e.g', 'i.e', 'cf'])(
      'the abbreviation %s. never ends a sentence',
      (abbreviation) => {
        expect(deriveLede(`${opening} See ${abbreviation}. Smith on it ${filler(80)}`)).toBe(
          opening,
        );
      },
    );

    test.each(['etc', 'approx', 'fig', 'no', 'inc', 'ltd'])(
      'the abbreviation %s. does not end a sentence before a digit or a lowercase word',
      (abbreviation) => {
        expect(deriveLede(`${opening} Count ${abbreviation}. 5 of them ${filler(80)}`)).toBe(
          opening,
        );
        expect(deriveLede(`${opening} Count ${abbreviation}. and more ${filler(80)}`)).toBe(
          opening,
        );
        expect(deriveLede(`${opening} Count ${abbreviation}. Then stop. ${filler(80)}`)).toBe(
          `${opening} Count ${abbreviation}. Then stop.`,
        );
      },
    );

    test.each([')', ']', '"', "'", '”', '’', '»'])(
      'the closer %s stays with the sentence end before it',
      (closer) => {
        expect(deriveLede(`${opening} He left.${closer} ${filler(80)}`)).toBe(
          `${opening} He left.${closer}`,
        );
      },
    );

    test('a sentence end below the floor gives way to the word cut, which fills the budget', () => {
      const lede = deriveLede(`Found by the review. ${filler(80)}`) ?? '';
      expect(lede.endsWith('…')).toBe(true);
      expect(lede.startsWith('Found by the review. Word')).toBe(true);
      expect(lede.length).toBeGreaterThan(SEED_LEDE_BUDGET - 'Word '.length - 1);
      expect(lede.length).toBeLessThanOrEqual(SEED_LEDE_BUDGET);
    });

    test('a sentence end exactly at the floor is kept, and one character short of it is not', () => {
      const atFloor = `${'a'.repeat(SEED_LEDE_SENTENCE_FLOOR - 1)}.`;
      expect(deriveLede(`${atFloor} ${filler(80)}`)).toBe(atFloor);
      const short = `${'a'.repeat(SEED_LEDE_SENTENCE_FLOOR - 2)}.`;
      expect((deriveLede(`${short} ${filler(80)}`) ?? '').endsWith('…')).toBe(true);
    });

    test('an authored ellipsis within the budget is unchanged', () => {
      const authored = 'Maybe revisit the retry budget once the queue settles…';
      expect(deriveLede(authored)).toBe(authored);
    });

    test('text within the budget is unchanged, even with several sentences', () => {
      const text = 'One. Two? Three! And a trailing fragment';
      expect(deriveLede(text)).toBe(text);
    });

    test('a sentence ending exactly at the budget is kept whole', () => {
      const first = `${'a'.repeat(SEED_LEDE_BUDGET - 1)}.`;
      expect(deriveLede(`${first} next`)).toBe(first);
    });

    test('a sentence ending one character past the budget does not fit', () => {
      const first = `${'a'.repeat(SEED_LEDE_BUDGET)}.`;
      const lede = deriveLede(`${first} next`) ?? '';
      expect(lede.endsWith('…')).toBe(true);
      expect(lede.length).toBeLessThanOrEqual(SEED_LEDE_BUDGET);
    });

    test('a period at the budget edge with no whitespace after it is not a sentence end', () => {
      const text = `${'a'.repeat(SEED_LEDE_BUDGET - 1)}.b more`;
      expect((deriveLede(text) ?? '').endsWith('…')).toBe(true);
    });

    test('with no whole sentence in the budget it falls back to the word cut with an ellipsis', () => {
      const lede = deriveLede(`${filler(80)}. Tail sentence.`) ?? '';
      expect(lede.endsWith('…')).toBe(true);
      expect(lede.length).toBeLessThanOrEqual(SEED_LEDE_BUDGET);
    });
  });
});
