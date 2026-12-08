import { describe, expect, it } from 'vitest';

import { plainText, previewEntries, splitDescription } from '../lib/preview-text';
import type { FeedItem } from '../lib/timeline';

/*
 * The text a feed card's preview shows (ADR 0019, MMR-720 and MMR-873
 * refinements): which notes lead or become update rows, where a description's
 * opening ends, and an update row's one line of text.
 */

describe('splitDescription', () => {
  it('has nothing for an empty or a whitespace-only description', () => {
    expect(splitDescription(null)).toStrictEqual({});
    expect(splitDescription('')).toStrictEqual({});
    expect(splitDescription('  \n\t\n ')).toStrictEqual({});
  });

  it('opens on the first paragraph and keeps the rest for the disclosure', () => {
    expect(splitDescription('The first one.\nStill it.\n\nThe second.\n\n- a list')).toStrictEqual({
      opening: 'The first one.\nStill it.',
      rest: 'The second.\n\n- a list',
    });
  });

  it('has no rest when the description is one paragraph', () => {
    expect(splitDescription('\n\nOnly this.\n')).toStrictEqual({ opening: 'Only this.' });
  });

  it('shows a long first paragraph whole', () => {
    const long = 'A sentence that runs on. '.repeat(60).trim();
    expect(splitDescription(`${long}\n\nAfter.`)).toStrictEqual({ opening: long, rest: 'After.' });
  });

  it('reads a lone ~, *, or _ as text', () => {
    const paragraph = 'Copy it to ~/.config/mimir, where 2 * 3 is six_ish. Then run it.';
    expect(splitDescription(`${paragraph}\n\nAfter.`)).toStrictEqual({
      opening: paragraph,
      rest: 'After.',
    });
  });

  it('opens on a paragraph before a heading and keeps what follows, a setext heading included', () => {
    expect(splitDescription('First.\n# Next\nDetails.\n---\n\nLater.')).toStrictEqual({
      opening: 'First.',
      rest: '# Next\nDetails.\n---\n\nLater.',
    });
  });

  it('opens past a leading heading and keeps the heading in the rest', () => {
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
    expect(splitDescription('Objective\n=========\n\nShip the drawer.')).toStrictEqual({
      opening: 'Ship the drawer.',
      rest: 'Objective\n=========',
    });
  });

  it('opens on a fenced block whole, a blank line and a ~~~ line in its code included', () => {
    const fence = '```ts\nconst banner = `\n~~~\n\nwelcome. Then more.\n`;\n```';
    expect(splitDescription(`${fence}\n\nAfter.`)).toStrictEqual({
      opening: fence,
      rest: 'After.',
    });
  });

  it('opens on a first block that is a list or a quote', () => {
    expect(splitDescription('## Steps\n\n- Ship it.\n\n- Measure it.\n\nAfter.')).toStrictEqual({
      opening: '- Ship it.\n\n- Measure it.',
      rest: '## Steps\n\nAfter.',
    });
    expect(splitDescription('> Quoted first.\n\nAfter.')).toStrictEqual({
      opening: '> Quoted first.',
      rest: 'After.',
    });
  });

  it('opens on the whole description, with no rest, when it is headings alone', () => {
    expect(splitDescription('## Objective\n\n---\n')).toStrictEqual({
      opening: '## Objective\n\n---',
    });
  });

  it('shows a description that holds a definition whole, with no rest', () => {
    for (const description of [
      'Ship [it][d].\n\nThen measure.\n\n[d]: https://x.test',
      'Ship it.[^1]\n\nThen measure.\n\n[^1]: A note.',
      '[g]: /guide\n\n~~~txt\nhello',
      '> Ship [it].\n>\n> [it]: /nested\n\nThen measure.',
      '# Plan\n\nShip it.\n\n- Step.[^s]\n\n  [^s]: In a list.',
      '    code\n\nText.[^1]\n\n[^1]: A note.',
    ]) {
      expect(splitDescription(`\n${description}\n`)).toStrictEqual({ opening: description });
    }
  });

  it('has nothing for a description of definitions alone, which renders nothing', () => {
    expect(splitDescription('[guide]: https://example.test')).toStrictEqual({});
    expect(splitDescription('[guide]: /g\n\n[^1]: A note.\n')).toStrictEqual({});
  });

  it('has nothing for definitions alone inside a quote or a list, which render an empty bar or bullet', () => {
    for (const description of [
      '> [g]: /x',
      '> [^1]: note',
      '- [g]: /x',
      '> - [g]: /x\n\n[^1]: A.',
    ]) {
      expect(splitDescription(description)).toStrictEqual({});
    }
  });

  it('splits a description whose definition-like text sits in code', () => {
    expect(
      splitDescription('Ship it.\n\n```md\n[d]: https://x.test\n[^1]: A note.\n```'),
    ).toStrictEqual({
      opening: 'Ship it.',
      rest: '```md\n[d]: https://x.test\n[^1]: A note.\n```',
    });
    expect(splitDescription('Ship it.\n\n    [d]: https://x.test')).toStrictEqual({
      opening: 'Ship it.',
      rest: '    [d]: https://x.test',
    });
  });

  it('strips only whole blank lines, Windows ones included, from the front of the rest', () => {
    expect(splitDescription('Opening.\r\n\r\n    code\r\n')).toStrictEqual({
      opening: 'Opening.',
      rest: '    code',
    });
  });

  it('reads 40,000 unclosed links in under a second', () => {
    for (const source of ['[a '.repeat(40_000), '[a]('.repeat(40_000)]) {
      const started = performance.now();
      splitDescription(source);
      expect(performance.now() - started).toBeLessThan(1000);
    }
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

  it('keeps a link’s text whole, brackets in it included, and drops its URL', () => {
    expect(plainText('[see [1]](https://example.test)')).toBe('see [1]');
  });

  it('keeps a lone ~, *, or _ and an underscore inside a word', () => {
    expect(plainText('Copy ~/.config/mimir, 2 * 3, and set node_macos as _required_')).toBe(
      'Copy ~/.config/mimir, 2 * 3, and set node_macos as required',
    );
  });

  it('keeps a hard line break as a space', () => {
    expect(plainText('First line\\\nsecond line')).toBe('First line second line');
  });

  it('reads a GFM table as its cells’ text, a space apart', () => {
    expect(plainText('| A | B |\n| --- | --- |\n| C | D |')).toBe('A B C D');
  });

  it('reads struck text without its tildes', () => {
    expect(plainText('~~old~~ and new')).toBe('old and new');
  });

  it('reads a task-list item without its checkbox', () => {
    expect(plainText('- [x] first\n- [ ] second')).toBe('first second');
  });

  it('reads an image and a reference image as their alt text', () => {
    expect(plainText('![Alternate text](https://example.test/image.png)')).toBe('Alternate text');
    expect(plainText('![Alternate text][pic]\n\n[pic]: https://example.test/image.png')).toBe(
      'Alternate text',
    );
  });

  it('keeps angle-bracketed text, which the rendered note shows as written', () => {
    expect(plainText('Blocked: needs Option<String> handling')).toBe(
      'Blocked: needs Option<String> handling',
    );
    expect(plainText('line one<br>line two')).toBe('line one<br>line two');
    expect(plainText('<span title="Waiting > 5m">Restart</span>')).toBe(
      '<span title="Waiting > 5m">Restart</span>',
    );
  });

  it('reads a long run of unclosed tags in well under a second', () => {
    const started = performance.now();
    plainText(`<div>\n${'<'.repeat(40_000)}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('drops a footnote reference', () => {
    expect(plainText('See this[^1].\n\n[^1]: Supporting detail.')).toBe(
      'See this. Supporting detail.',
    );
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
