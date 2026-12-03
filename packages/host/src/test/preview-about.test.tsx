import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { MarkdownBody } from '../components/markdown-body';
import { aboutOf } from '../components/task-preview-record';

/*
 * A preview's About this task (ADR 0019, MMR-873 refinement; DESIGN.md,
 * Preview panel) splits a description into its opening and the rest. Read in
 * order, the two parts render what the whole description renders: each part
 * carries the description's definitions, so a reference resolves in either.
 */

/** The links, footnote references, code blocks, and tables in rendered HTML, in order. */
function parts(html: string): string[] {
  return (
    html.match(/<a [^>]*>.*?<\/a>|<sup>.*?<\/sup>|<pre>.*?<\/pre>|<table>.*?<\/table>/gsu) ?? []
  );
}

/** The description rendered whole, as the task page's Work tab renders it. */
function whole(description: string): string {
  return renderToStaticMarkup(<MarkdownBody breaks>{description.trim()}</MarkdownBody>);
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
