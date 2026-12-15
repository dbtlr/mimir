import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LinkifiedText } from '../components/linkified-text';
import { MarkdownBody } from '../components/markdown-body';

/*
 * Which links in rendered prose are standalone (DESIGN.md, Sizes; MMR-1007):
 * a link that is the whole of its paragraph, list item, or table cell takes a
 * phone's 44 target, and a link inside a sentence stays inline. The target's
 * size is a layout claim, proved in Chromium (e2e/standalone-links.test.ts);
 * here, only which links carry it.
 */

const standalone = (name: string) =>
  screen.getByRole('link', { name }).hasAttribute('data-standalone');

describe('standalone links in a Markdown body', () => {
  it('marks a link that is the whole of its paragraph, list item, or table cell, emphasis included', () => {
    render(
      <MarkdownBody breaks>
        {[
          '[Notes](https://example.com/notes)',
          '',
          '- [Item](https://example.com/item)',
          '',
          '1. Loose item, first paragraph',
          '',
          '   [Loose](https://example.com/loose)',
          '',
          '| A | B |',
          '| --- | --- |',
          '| x | [Cell](https://example.com/cell) |',
          '',
          'https://example.com/bare',
          '',
          '- **[Bold](https://example.com/bold)**',
        ].join('\n')}
      </MarkdownBody>,
    );
    for (const name of ['Notes', 'Item', 'Loose', 'Cell', 'https://example.com/bare', 'Bold']) {
      expect.soft(standalone(name) ? name : undefined).toBe(name);
    }
  });

  it('marks a tight list item that is one link over its nested list', () => {
    render(
      <MarkdownBody breaks>
        {[
          '- [Tight parent](https://example.com/tp)',
          '  - [Tight child](https://example.com/tc)',
          '- Words [then a link](https://example.com/w)',
          '  - nested',
        ].join('\n')}
      </MarkdownBody>,
    );
    expect(standalone('Tight parent')).toBe(true);
    expect(standalone('Tight child')).toBe(true);
    expect(standalone('then a link')).toBe(false);
  });

  it('leaves a link with words, another link, a line break, or a checkbox beside it inline', () => {
    render(
      <MarkdownBody breaks>
        {[
          'Read the [guide](https://example.com/guide) first.',
          '',
          '[One](https://example.com/1) [Two](https://example.com/2)',
          '',
          '[Broken](https://example.com/b)\nthen words',
          '',
          '- [x] [Task](https://example.com/task)',
        ].join('\n')}
      </MarkdownBody>,
    );
    for (const name of ['guide', 'One', 'Two', 'Broken', 'Task']) {
      expect.soft(standalone(name) ? name : undefined).toBeUndefined();
    }
  });
});

describe('standalone links in a reason', () => {
  it('marks a reason that is only a URL, when it is the whole of its block', () => {
    render(
      <p>
        <LinkifiedText block>{' https://example.com/hold '}</LinkifiedText>
      </p>,
    );
    expect(standalone('https://example.com/hold')).toBe(true);
  });

  it('leaves a URL inside a sentence, or inside a line the caller builds, inline', () => {
    render(
      <>
        <p>
          <LinkifiedText block>Waiting on https://example.com/a to land</LinkifiedText>
        </p>
        <p>
          Blocked — <LinkifiedText>https://example.com/b</LinkifiedText>
        </p>
      </>,
    );
    expect(standalone('https://example.com/a')).toBe(false);
    expect(standalone('https://example.com/b')).toBe(false);
  });
});
