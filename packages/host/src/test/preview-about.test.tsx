import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { MarkdownBody } from '../components/markdown-body';
import { aboutOf } from '../components/task-preview-record';
import { trimBlankLines } from '../lib/preview-text';

/*
 * A preview's About this task (ADR 0019, MMR-873 refinement; DESIGN.md,
 * Preview panel) splits a description into its opening and the rest. Read in
 * order, the two parts render what the whole description renders: a
 * description that holds a definition is not split, so its references
 * resolve and its footnotes number once, across the whole text.
 */

/** The links, footnote references, code blocks, and tables in rendered HTML, in order. */
function parts(html: string): string[] {
  return (
    html.match(/<a [^>]*>.*?<\/a>|<sup>.*?<\/sup>|<pre>.*?<\/pre>|<table>.*?<\/table>/gsu) ?? []
  );
}

/** The description rendered whole, as the task page's Work tab renders it. */
function whole(description: string): string {
  return renderToStaticMarkup(<MarkdownBody breaks>{trimBlankLines(description)}</MarkdownBody>);
}

/** The preview's opening, then its rest, rendered. */
function split(description: string): { opening: string; rest: string } {
  const about = aboutOf({ description, summary: null });
  return {
    opening: renderToStaticMarkup(<>{about.opening?.('body')}</>),
    rest: renderToStaticMarkup(<>{about.rest}</>),
  };
}

describe('aboutOf renders a description’s opening and rest as the whole renders it', () => {
  it.each([
    [
      'a reference link whose definition is in the rest',
      'Ship [the drawer][d] first.\n\nThen measure.\n\n[d]: https://example.test/drawer',
    ],
    [
      'a footnote reference whose definition is in the rest',
      'Ship the drawer first.[^1]\n\nThen measure.\n\n[^1]: It covers the page.',
    ],
    [
      'a reference in the rest whose definition leads',
      '[guide]: https://example.test\n\nShip the drawer.\n\nRead the [guide].',
    ],
    ['an indented code block right after the opening', 'Opening.\n\n    const a = 1;'],
    ['a table whose last row is ===', 'A | B\n--- | ---\nC | D\n===\n\nAfter.'],
    [
      'Windows line endings',
      'Ship [it][g].\r\n\r\n    const a = 1;\r\n\r\n| A | B |\r\n| - | - |\r\n| 1 | 2 |\r\n\r\nSee it.[^n]\r\n\r\n[g]: https://example.test/g\r\n[^n]: A note.\r\n',
    ],
  ])('%s', (_, description) => {
    const { opening, rest } = split(description);
    expect(parts(opening + rest)).toStrictEqual(parts(whole(description)));
    expect(parts(whole(description))).not.toStrictEqual([]);
  });

  it('opens on the paragraph after a leading definition, not the definition', () => {
    const { opening, rest } = split('[docs]: https://x.test\n\nShip the drawer.');
    expect(opening).toContain('<p>Ship the drawer.</p>');
    expect(rest).toBe('');
  });

  it('opens on a GFM table whose last row is ===, not past it as a setext heading', () => {
    const { opening } = split('A | B\n--- | ---\nC | D\n===\n\nAfter.');
    expect(opening).toContain('<table>');
    expect(opening).not.toContain('After.');
  });

  it('resolves a label by its first definition, as the whole description does', () => {
    const description = '> See the [guide].\n>\n> [guide]: /first\n\nMore.\n\n[guide]: /second';
    expect(whole(description)).toContain('href="/first"');
    const { opening } = split(description);
    expect(opening).toContain('href="/first"');
    expect(opening).not.toContain('/second');
  });

  it('shows an indented code opening as code when a footnote definition follows it', () => {
    const { opening } = split('    code\n\nText.[^1]\n\n[^1]: A note.');
    expect(opening).toContain('<pre');
    expect(opening).toContain('code');
  });

  it('keeps no rest when what follows the opening is definitions alone', () => {
    const { opening, rest } = split('Read the [guide].\n\n[guide]: https://example.test');
    expect(opening).toContain('<a href="https://example.test"');
    expect(rest).toBe('');
  });
});

/** Every element id in rendered HTML, in order. */
function ids(html: string): string[] {
  return [...html.matchAll(/ id="([^"]*)"/gu)].map(([, id]) => id ?? '');
}

describe('aboutOf shows a description that holds a definition whole (MMR-914)', () => {
  it('numbers two footnotes 1 and 2, as the whole description does', () => {
    const description =
      'Ship the drawer.[^ship]\n\nThen measure it.[^measure]\n\n[^ship]: Follow the plan.\n[^measure]: Check the dashboard.';
    const { opening, rest } = split(description);
    expect(rest).toBe('');
    expect(parts(opening)).toStrictEqual(parts(whole(description)));
    expect(
      opening.match(/<sup>.*?<\/sup>/gsu)?.map((sup) => sup.replace(/<[^>]*>/gu, '')),
    ).toStrictEqual(['1', '2']);
    expect(opening.match(/class="footnotes"/gu)).toHaveLength(1);
  });

  it('renders a footnote shared by two paragraphs once, with unique ids', () => {
    const description =
      'Ship the drawer.[^plan]\n\nThen measure it.[^plan]\n\n[^plan]: Follow the plan.';
    const { opening, rest } = split(description);
    expect(rest).toBe('');
    expect(opening.match(/Follow the plan\./gu)).toHaveLength(1);
    expect(ids(opening)).toStrictEqual(ids(whole(description)));
    expect(new Set(ids(opening)).size).toBe(ids(opening).length);
    expect(ids(opening)).toContain('footnote-label');
  });

  it('leaves About out for a description of definitions alone, which renders nothing', () => {
    expect(aboutOf({ description: '[guide]: https://example.test', summary: null })).toStrictEqual(
      {},
    );
    expect(
      aboutOf({ description: '[guide]: https://example.test', summary: 'The drawer.' }),
    ).toStrictEqual({ summary: 'The drawer.' });
    for (const description of ['> [g]: /x', '> [^1]: note', '- [g]: /x']) {
      expect(aboutOf({ description, summary: null })).toStrictEqual({});
    }
  });

  it('still splits a description with no definition into its opening and the rest', () => {
    const { opening, rest } = split('Ship the drawer.\n\n## Then\n\nMeasure it.');
    expect(opening).toContain('<p>Ship the drawer.</p>');
    expect(opening).not.toContain('Measure it.');
    expect(rest).toContain('>Then</h');
    expect(rest).toContain('<p>Measure it.</p>');
  });
});
