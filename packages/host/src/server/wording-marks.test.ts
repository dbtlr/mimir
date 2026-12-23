import { describe, expect, test } from 'bun:test';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { changedPassage, remarkWordMarks, wordingChange } from '../lib/wording-marks';
import type { WordMarkOptions } from '../lib/wording-marks';

/*
 * The changed-word marks over the console's own Markdown renderer. Each case
 * reads as the rendered text: `{+added+}`, `{-removed-}`, `{!edited after the
 * check!}`, with the tags kept where a case is about them.
 */

const CLASSES = { added: 'a', late: 'l', removed: 'r' };

function html(text: string, options: Omit<WordMarkOptions, 'classes'>): string {
  return renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { remarkPlugins: [remarkGfm, () => remarkWordMarks({ ...options, classes: CLASSES })] },
      text,
    ),
  );
}

const SPOKEN = /<span class="sr-only select-none">[^<]*<\/span>/gu;

/** The marks as brackets; the words only a screen reader gets are left out. */
const marked = (markup: string) =>
  markup
    .replaceAll(SPOKEN, '')
    .replaceAll(/<ins class="a" data-mark="added">(.*?)<\/ins>/gsu, '{+$1+}')
    .replaceAll(/<ins class="l" data-mark="late">(.*?)<\/ins>/gsu, '{!$1!}')
    .replaceAll(/<del class="r" data-mark="removed">(.*?)<\/del>/gsu, '{-$1-}');

const lines = (markup: string) =>
  marked(markup)
    .replaceAll(/<\/(?:p|li|h\d|pre)>/gu, '\n')
    .replaceAll(/<[^>]+>/gu, '')
    .replaceAll(/\n+/gu, '\n')
    .trim();

const added = (before: string, after: string, more: Partial<WordMarkOptions> = {}) =>
  lines(html(after, { against: before, show: 'added', ...more }));
const removed = (before: string, after: string, more: Partial<WordMarkOptions> = {}) =>
  lines(html(before, { against: after, show: 'removed', ...more }));
const both = (before: string, after: string) =>
  lines(html(after, { against: before, show: 'both' }));

const WAS =
  'Keep work rules in the Engine and its core implementation. The CLI, MCP tools and console can offer different views, but the same action must produce the same result and refusals. A direct client write to a hosted store would bypass the host’s checks. Each store has one owner, either a local installation or a host. Only the host opens PostgreSQL within Mimir.\n\nFor a contract change, check compatibility with clients already in use.';
const IS =
  'Keep work rules in the Engine and its core implementation. The CLI, MCP tools and console can offer different views, but the same action must produce the same result and refusals. A direct client write to a store would bypass the host’s checks. Each store has one owner, the host that runs it. Within Mimir, only the host opens SQLite or PostgreSQL. The CLI and its stdio MCP server are clients. They never open or create a store, and they refuse when they have no host to reach.\n\nFor a contract change, check compatibility with clients already in use.';

describe('the words that changed', () => {
  test('are the accepted design’s: a rewrite reads as one passage, and a quotation keeps the sentences around it', () => {
    expect(removed(WAS, IS, { cut: true })).toBe(
      '… A direct client write to a {-hosted-} store would bypass the host’s checks. Each store has one owner, {-either a local installation or a host. Only the host opens PostgreSQL within Mimir.-} …',
    );
    expect(added(WAS, IS, { cut: true })).toBe(
      '… A direct client write to a store would bypass the host’s checks. Each store has one owner, {+the host that runs it. Within Mimir, only the host opens SQLite or PostgreSQL. The CLI and its stdio MCP server are clients. They never open or create a store, and they refuse when they have no host to reach.+} …',
    );
  });

  test('two edits with more unchanged words between them than changed stay apart', () => {
    expect(added('One two three four five.', 'One 2 three four 5.')).toBe(
      'One {+2+} three four {+5.+}',
    );
  });

  test('an unchanged sentence between two rewrites is never swallowed', () => {
    expect(
      added(
        'Alpha beta gamma delta epsilon. Stop. Zeta eta theta iota kappa.',
        'One two three four five. Stop. Six seven eight nine ten.',
      ),
    ).toBe('{+One two three four five.+} Stop. {+Six seven eight nine ten.+}');
  });

  test('the same text has no marks, and is not cut', () => {
    expect(added(WAS, WAS, { cut: true })).toBe(WAS.replace('\n\n', '\n'));
    expect(wordingChange(WAS, WAS)).toEqual({ added: 0, removed: 0 });
  });

  test('a word edited after the check takes its own mark, inside the words the change adds', () => {
    const now = IS.replace('refuse', 'wait');
    const text = added(WAS, now, { checked: IS, cut: true });
    expect(text).toContain('and they+} {!wait!} {+when they have no host to reach.+}');
    // What the check read: the late edit alone, against the text as it now is.
    expect(removed(IS, now, { cut: true })).toBe(
      '… They never open or create a store, and they {-refuse-} when they have no host to reach. …',
    );
    expect(wordingChange(IS, now)).toEqual({ added: 1, removed: 1 });
  });

  test('a late edit back to the words in force is still marked', () => {
    expect(added('It waits.', 'It waits.', { checked: 'It refuses.' })).toBe('It {!waits.!}');
  });
});

const list = (last: string) =>
  `1. The first item says one thing plainly.\n2. The second item says another thing plainly.\n3. The third ${last}.`;

const table = (cell: string) =>
  `| Where | What |\n| --- | --- |\n| One long enough cell | stays as it is |\n| Two | ${cell} |`;

describe('marks never break the Markdown', () => {
  test('a run across bold, code, and a link marks each part inside its own tag', () => {
    const markup = marked(
      html('Use **the host** and `mimir mcp` from [the guide](https://x.test/b).', {
        against: 'Use nothing.',
        show: 'added',
      }),
    );
    expect(markup).toBe(
      '<p>Use <strong>{+the host+}</strong>{+ and +}{+<code>mimir mcp</code>+}{+ from +}<a href="https://x.test/b">{+the guide+}</a>{+.+}</p>',
    );
  });

  test('formatting that changed is a change: emphasis, a heading’s level, a link’s address', () => {
    expect(wordingChange('Never do it.', 'Never **do** it.')).toEqual({ added: 1, removed: 1 });
    expect(wordingChange('# Scope', '## Scope')).toEqual({ added: 1, removed: 1 });
    expect(wordingChange('[The guide](https://a.test)', '[The guide](https://b.test)')).toEqual({
      added: 2,
      removed: 2,
    });
    expect(
      wordingChange('[Guide][g]\n\n[g]: https://a.test', '[Guide][g]\n\n[g]: https://b.test'),
    ).toEqual({ added: 1, removed: 1 });
  });

  test('a code block keeps its indentation, and shows whole in a quotation', () => {
    const before = 'Run it.\n\n```sh\nif ok; then\n    stop\nfi\n```';
    const markup = marked(
      html(before.replace('stop', 'start'), { against: before, cut: true, show: 'added' }),
    );
    expect(markup).toContain('if ok; then\n    {+start+}\nfi');
    expect(markup).toContain('<pre><code class="language-sh">');
  });

  test('text that looks like HTML stays text', () => {
    expect(marked(html('Say <b>now</b>.', { against: 'Say then.', show: 'added' }))).not.toContain(
      '<b>',
    );
  });

  test('a cut list keeps each item’s own number', () => {
    expect(html(list('changed'), { against: list('stayed'), cut: true, show: 'added' })).toContain(
      '<li value="3">',
    );
  });

  test('a table shows whole when one of its words changed', () => {
    expect(added(table('old'), table('new'), { cut: true }).includes('One long enough cell')).toBe(
      true,
    );
  });
});

const shown = (after: string, against: string) => marked(html(after, { against, show: 'both' }));

describe('both texts in one', () => {
  test('removed words stand before the ones that took their place', () => {
    expect(both('Write to a hosted store now.', 'Write to a store later.')).toBe(
      'Write to a {-hosted-} store {-now.-} {+later.+}',
    );
  });

  test('a paragraph that went is struck as a paragraph of its own, in its place', () => {
    expect(both('First.\n\nGone from here.\n\nLast.', 'First.\n\nLast.')).toBe(
      'First.\n{-Gone from here.-}\nLast.',
    );
    expect(both('Gone from here.\n\nLast.', 'Last.')).toBe('{-Gone from here.-}\nLast.');
    expect(both('First.\n\nGone from here.', 'First.')).toBe('First.\n{-Gone from here.-}');
  });

  test('a list item that went stays an item of its list', () => {
    const markup = marked(
      html('- One stays.\n- Three stays.', {
        against: '- One stays.\n- Two goes.\n- Three stays.',
        show: 'both',
      }),
    );
    expect(markup.replaceAll('\n', '')).toBe(
      '<ul><li>One stays.</li><li>{-Two goes.-}</li><li>Three stays.</li></ul>',
    );
  });

  test('words taken out of a code block are struck where they stood', () => {
    expect(
      both(
        '```sh\nmimir import --dry-run --all store.json\n```',
        '```sh\nmimir import store.json\n```',
      ),
    ).toBe('mimir import {---dry-run --all-} store.json');
    // A flag at the end of a line stays on it, and a whole line keeps its own.
    expect(both('```\none --a\ntwo\nthree\nfour\n```', '```\none\ntwo\nfour\n```')).toBe(
      'one {---a-}\ntwo\n{-three-}\nfour',
    );
  });

  test('blocks removed together keep their order', () => {
    expect(both('First.\n\nOne.\n\nTwo.\n\nLast.', 'First.\n\nLast.')).toBe(
      'First.\n{-One.-}\n{-Two.-}\nLast.',
    );
    expect(both('First.\n\nOne.\n\nTwo.', 'First.')).toBe('First.\n{-One.-}\n{-Two.-}');
    expect(both('One.\n\nTwo.', '')).toBe('{-One.-}\n{-Two.-}');
    expect(shown('- A\n- D', '- A\n- B\n- C\n- D')).toMatch(/A.*\{-B-\}.*\{-C-\}.*D/su);
  });

  test('a reference to another footnote is a change, and shows both notes', () => {
    const NOTES = 'Now.[^c]\n\n[^a]: Only today.\n\n[^b]: Every week.\n\n[^c]: Or later.';
    const [first, second] = [`Do it.[^a] ${NOTES}`, `Do it.[^b] ${NOTES}`];
    expect(wordingChange(first, second)).toEqual({ added: 1, removed: 1 });
    const markup = shown(second, first);
    expect(markup).toMatch(/Do it\..*\{-<sup>.*<\/sup>-\}.*\{\+<sup>.*<\/sup>\+\} Now\./su);
    expect(markup).toContain('Only today.');
    expect(markup).toContain('Every week.');
  });

  test('a footnote written anew shows what it said and what it says', () => {
    expect(both('Do it.[^a]\n\n[^a]: Only today.', 'Do it.[^a]\n\n[^a]: Every week.')).toContain(
      '{-Only today.-}\n{+Every week.+}',
    );
  });

  test('a removed link is plain words, with its old address where that is what changed', () => {
    expect(
      shown(
        'Read [the guide][g].\n\n[g]: https://b.test',
        'Read [the guide][g].\n\n[g]: https://a.test',
      ),
    ).toBe(
      '<p>Read {-the guide (https://a.test)-} <a href="https://b.test">{+the guide+}</a>.</p>',
    );
    expect(
      shown('Read [the new guide](https://a.test).', 'Read [the old guide](https://a.test).'),
    ).toBe('<p>Read <a href="https://a.test">the {-old-} {+new+} guide</a>.</p>');
    expect(
      shown('[a](https://b.test) [b](https://a.test)', '[a](https://a.test) [b](https://b.test)'),
    ).toContain('{-a (https://a.test)-}');
    expect(
      shown('See [it](https://a.test).', 'See ![art](https://i.test) [it](https://a.test).'),
    ).toBe('<p>See {-Image: art (https://i.test)-} <a href="https://a.test">it</a>.</p>');
  });

  test('words removed beside a link stand outside it, so they never look like its label', () => {
    expect(
      shown('Read [the guide](https://a.test)', 'Read [the guide](https://a.test) first'),
    ).toBe('<p>Read <a href="https://a.test">the guide</a> {-first-}</p>');
    expect(
      shown(
        'Read **[the guide](https://b.test)** now.',
        'Read **[the guide](https://a.test)** now.',
      ),
    ).toContain(' <a href="https://b.test">{+the guide+}</a></strong>');
    const long = 'One two three four five six seven eight nine ten eleven twelve';
    expect(
      marked(
        html(`${long} [guide](https://b.test) ${long}.`, {
          against: `${long} [guide](https://a.test) ${long}.`,
          cut: true,
          show: 'both',
        }),
      ),
    ).toMatch(
      / \{-guide \(https:\/\/a\.test\)-\} <a href="https:\/\/b\.test">\{\+guide\+\}<\/a> /u,
    );
  });

  test('a list item that is one link keeps its old address when only that changed', () => {
    expect(
      both('- [The guide][g]\n\n[g]: https://a.test', '- [The guide][g]\n\n[g]: https://b.test'),
    ).toBe('{-The guide (https://a.test)-}\n{+The guide+}');
  });
});

describe('what a screen reader hears', () => {
  test('each run is named at its start and end, in every paragraph it crosses', () => {
    const markup = html('Keep it.\n\nNew one.\n\nNew two.', { against: 'Keep it.', show: 'added' });
    const heard = markup.replaceAll(/<[^>]+>/gu, '').replaceAll('\n', '|');
    expect(heard).toBe('Keep it.|added New one. end of added|added New two. end of added');
  });

  test('a removal and a late edit have words of their own', () => {
    expect(html('Now this.', { against: 'Now that.', show: 'removed' })).toContain('removed ');
    const late = html('Now this.', { against: 'Now.', checked: 'Now that.', show: 'added' });
    expect(late).toContain('edited after the check ');
    expect(late).toContain(' end of edit');
  });
});

describe('a passage for a sentence', () => {
  test('quotes both texts from where they part to the end of the sentence', () => {
    expect(changedPassage(IS, IS.replace('refuse', 'wait'))).toEqual({
      after: 'wait when they have no host to reach.',
      before: 'refuse when they have no host to reach.',
    });
    expect(changedPassage(IS, IS)).toBeUndefined();
    const notes = '\n\n[^a]: Only today.\n\n[^b]: Every week.';
    expect(changedPassage(`Do it.[^a]${notes}`, `Do it.[^b]${notes}`)).toEqual({
      after: '[^b]',
      before: '[^a]',
    });
  });
});

const longText = (word: string) =>
  Array.from({ length: 20_000 }, (_, at) => `${word}${String(at)}`).join(' ');

describe('cost', () => {
  // The full comparison would fill 400 million cells, and fail the lane's time budget.
  test('two long texts with nothing in common read as replaced', () => {
    expect(wordingChange(longText('a'), longText('b'))).toEqual({ added: 20_000, removed: 20_000 });
  });

  test('one edit in a long text is still found', () => {
    const text = Array.from({ length: 4000 }, (_, at) => `Rule ${String(at)} holds.`).join(' ');
    expect(wordingChange(text, text.replace('Rule 2000 holds.', 'Rule 2000 ends.'))).toEqual({
      added: 1,
      removed: 1,
    });
  });
});
