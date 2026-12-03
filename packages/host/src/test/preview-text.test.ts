import { describe, expect, it } from 'vitest';

import {
  cutAtSentence,
  plainText,
  previewEntries,
  splitDescription,
  wholeSentences,
} from '../lib/preview-text';
import type { FeedItem } from '../lib/timeline';

/*
 * The text a feed card's preview shows (ADR 0019, MMR-720 and MMR-873
 * refinements): which notes lead or become update rows, where a description's
 * first paragraph is cut, and where a seed's lede ends.
 */

/** A sentence of `length` characters of text, its full stop included. */
function sentence(length: number, letter = 'a'): string {
  return `${letter.toUpperCase()}${letter.repeat(length - 2)}.`;
}

describe('cutAtSentence', () => {
  it('shows a paragraph of 600 characters or fewer whole', () => {
    const paragraph = [sentence(300), sentence(299)].join(' ');
    expect(paragraph).toHaveLength(600);
    expect(cutAtSentence(paragraph)).toStrictEqual({ shown: paragraph });
  });

  it('past 600, shows the whole sentences up to the last that ends within 600', () => {
    const sentences = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((letter) => sentence(100, letter));
    const paragraph = sentences.join(' ');
    expect(cutAtSentence(paragraph)).toStrictEqual({
      rest: sentences.slice(5).join(' '),
      shown: sentences.slice(0, 5).join(' '),
    });
  });

  it('keeps a sentence that ends exactly at 600', () => {
    const sentences = [sentence(300, 'a'), sentence(299, 'b'), sentence(50, 'c')];
    expect(cutAtSentence(sentences.join(' '))).toStrictEqual({
      rest: sentences[2],
      shown: sentences.slice(0, 2).join(' '),
    });
  });

  it('shows a first sentence longer than 600 whole', () => {
    const long = sentence(700);
    expect(cutAtSentence(`${long} ${sentence(40, 'b')}`)).toStrictEqual({
      rest: sentence(40, 'b'),
      shown: long,
    });
  });

  it('ends a sentence at ! or ? before a space, as firstSentence splits one', () => {
    const asks = `${'Why'.padEnd(399, 'y')}?`;
    const says = `${'Yes'.padEnd(149, 's')}!`;
    const more = sentence(200);
    expect(cutAtSentence(`${asks} ${says} ${more}`)).toStrictEqual({
      rest: more,
      shown: `${asks} ${says}`,
    });
  });

  it('shows the paragraph whole when the cut would leave an emphasis open', () => {
    const paragraph = `**${[sentence(300), sentence(299), sentence(100, 'b')].join(' ')}** After.`;
    expect(cutAtSentence(paragraph)).toStrictEqual({ shown: paragraph });
  });

  it('still cuts after an emphasis that closes before the cut', () => {
    const sentences = [`*${sentence(300)}*`, sentence(250, 'b'), sentence(100, 'c')];
    expect(cutAtSentence(sentences.join(' '))).toStrictEqual({
      rest: sentences[2],
      shown: sentences.slice(0, 2).join(' '),
    });
  });

  it('shows a long paragraph with no sentence end whole', () => {
    const run = 'word '.repeat(150).trim();
    expect(cutAtSentence(run)).toStrictEqual({ shown: run });
  });

  it('counts the text without its markup', () => {
    const url = `https://example.com/${'x'.repeat(300)}`;
    const paragraph = `${sentence(400)} See [the log](${url}) and **${sentence(100, 'b')}**`;
    expect(cutAtSentence(paragraph)).toStrictEqual({ shown: paragraph });
  });

  it('never cuts inside inline code', () => {
    // The code's ". " runs past 600 and its sentence ends past 600, so the cut falls before it.
    const code = `\`${'x. '.repeat(100)}\``;
    const paragraph = `${sentence(300)} Run ${code} now. ${sentence(200, 'b')}`;
    expect(cutAtSentence(paragraph)).toStrictEqual({
      rest: `Run ${code} now. ${sentence(200, 'b')}`,
      shown: sentence(300),
    });
  });
});

describe('splitDescription', () => {
  it('has nothing for an empty description', () => {
    expect(splitDescription(null)).toStrictEqual({});
    expect(splitDescription('  \n ')).toStrictEqual({});
  });

  it('opens on the first paragraph and keeps the rest for the disclosure', () => {
    expect(splitDescription('The first one.\nStill it.\n\nThe second.\n\n- a list')).toStrictEqual({
      opening: 'The first one.\nStill it.',
      rest: 'The second.\n\n- a list',
    });
  });

  it('has no rest when the description is one short paragraph', () => {
    expect(splitDescription('\n\nOnly this.\n')).toStrictEqual({ opening: 'Only this.' });
  });

  it('puts a long first paragraph’s cut sentences before the paragraphs after it', () => {
    const sentences = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((letter) => sentence(100, letter));
    expect(splitDescription(`${sentences.join(' ')}\n\nAfter.`)).toStrictEqual({
      opening: sentences.slice(0, 5).join(' '),
      rest: `${sentences.slice(5).join(' ')}\n\nAfter.`,
    });
  });

  it('keeps a fenced block with a blank line in it as one block', () => {
    const fence = '```\nline one\n\nline two\n```';
    expect(splitDescription(`${fence}\n\nAfter.`)).toStrictEqual({
      opening: fence,
      rest: 'After.',
    });
  });

  it('opens past a leading heading on the first paragraph, and keeps the heading in the rest', () => {
    expect(splitDescription('## Objective\n\nShip the drawer. It covers the page.')).toStrictEqual({
      opening: 'Ship the drawer. It covers the page.',
      rest: '## Objective',
    });
  });

  it('skips leading headings and thematic breaks, whether or not a blank line follows them', () => {
    expect(
      splitDescription('# Plan\n## Objective\n***\nShip the drawer.\n\n## Acceptance\n\n- Done.'),
    ).toStrictEqual({
      opening: 'Ship the drawer.',
      rest: '# Plan\n## Objective\n***\n\n## Acceptance\n\n- Done.',
    });
  });

  it('skips a leading setext heading', () => {
    expect(splitDescription('Objective\n---------\n\nShip the drawer.')).toStrictEqual({
      opening: 'Ship the drawer.',
      rest: 'Objective\n---------',
    });
  });

  it('opens on a first block that is a list or a quote', () => {
    expect(splitDescription('## Steps\n\n- Ship it.\n- Measure it.')).toStrictEqual({
      opening: '- Ship it.\n- Measure it.',
      rest: '## Steps',
    });
    expect(splitDescription('> Quoted first.\n\nAfter.')).toStrictEqual({
      opening: '> Quoted first.',
      rest: 'After.',
    });
  });

  it('has no opening when the description is headings alone', () => {
    expect(splitDescription('## Objective\n\n---')).toStrictEqual({
      rest: '## Objective\n\n---',
    });
  });

  it('never cuts inside a ~~~ fence, as inside a backtick fence', () => {
    const body = `${sentence(400)} ${sentence(400, 'b')}`;
    for (const mark of ['```', '~~~']) {
      const fence = `${mark}\n${body}\n${mark}`;
      expect(splitDescription(`${fence}\n\nAfter.`)).toStrictEqual({
        opening: fence,
        rest: 'After.',
      });
    }
  });

  it('reads 40,000 unclosed brackets in well under a second', () => {
    for (const source of ['[a '.repeat(40_000), `${'['.repeat(40_000)}]`]) {
      const started = performance.now();
      splitDescription(source);
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});

/** A lede the Engine cut at its 240 budget: `whole`, then an unfinished sentence, then "…". */
function cutLede(whole: string): string {
  return `${`${whole} ${'and then more '.repeat(30)}`.slice(0, 239)}…`;
}

describe('wholeSentences', () => {
  it('keeps a lede that was not cut', () => {
    expect(wholeSentences('One sentence. And a fragment')).toBe('One sentence. And a fragment');
  });

  it('keeps a short lede its author ended with an ellipsis', () => {
    expect(wholeSentences('Maybe revisit the retry budget once the queue settles…')).toBe(
      'Maybe revisit the retry budget once the queue settles…',
    );
    expect(wholeSentences('Ship the cache. Then measure whether it helps…')).toBe(
      'Ship the cache. Then measure whether it helps…',
    );
  });

  it('ends a lede cut at the budget at its last whole sentence', () => {
    const lede = cutLede('First one. Second one!');
    expect(lede).toHaveLength(240);
    expect(wholeSentences(lede)).toBe('First one. Second one!');
  });

  it('ends a lede the Engine cut a word short of the budget at its last whole sentence', () => {
    const lede = `${cutLede('First one. Second one!').slice(0, 228).trimEnd()}…`;
    expect(wholeSentences(lede)).toBe('First one. Second one!');
  });

  it('has nothing when a cut lede has no whole sentence', () => {
    expect(wholeSentences(cutLede('One long sentence'))).toBeUndefined();
  });
});

describe('plainText', () => {
  it('reads a note’s text without its markup, on one line', () => {
    expect(
      plainText(
        '## Plan\n\n- **Ship** the _fix_ in [MMR-5](https://x.test)\n- run `bun test`\n\n```sh\nbun run check\n```',
      ),
    ).toBe('Plan Ship the fix in MMR-5 run bun test bun run check');
  });

  it('keeps an underscore inside a word', () => {
    expect(plainText('set node_macos as _required_')).toBe('set node_macos as required');
  });
});

const at = (minute: number) => new Date(Date.UTC(2026, 11, 3, 9, minute));
const created: FeedItem = { at: at(0), sort: at(0).getTime(), variant: 'created' };
const note = (minute: number, content: string): FeedItem => ({
  at: at(minute),
  content,
  sort: at(minute).getTime(),
  variant: 'annotation',
});
const started = (minute: number): FeedItem => ({
  at: at(minute),
  entry: { at: at(minute), from: 'todo', kind: 'lifecycle', reason: null, to: 'in_progress' },
  sort: at(minute).getTime(),
  variant: 'transition',
});

describe('previewEntries', () => {
  it('leads with the newest note when no reason leads, and leaves it out of the updates', () => {
    const items = [created, note(1, 'older'), started(2), note(3, 'newest'), started(4)];
    expect(previewEntries(items, { reasonLeads: false })).toStrictEqual({
      note: items[3],
      updates: [items[4], items[2], items[1], items[0]],
    });
  });

  it('makes every note an update row when a reason leads, the newest too', () => {
    const items = [created, note(1, 'older'), started(2), note(3, 'newest')];
    expect(previewEntries(items, { reasonLeads: true })).toStrictEqual({
      updates: [items[3], items[2], items[1], items[0]],
    });
  });

  it('shows four updates at most, newest first', () => {
    const items = [created, started(1), started(2), started(3), started(4), started(5)];
    expect(previewEntries(items, { reasonLeads: false })).toStrictEqual({
      updates: [items[5], items[4], items[3], items[2]],
    });
  });

  it('has no note when the task has none', () => {
    expect(previewEntries([created], { reasonLeads: false })).toStrictEqual({
      updates: [created],
    });
  });
});
