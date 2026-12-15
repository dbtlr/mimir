import { MARKDOWN_DEFINITION_LIMIT, MARKDOWN_NESTING_LIMIT } from '@mimir/helpers';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MarkdownBody } from '../components/markdown-body';
import { plainText, splitDescription } from '../lib/preview-text';

/*
 * A text over the Markdown budget (MMR-993), stored before writes checked it
 * or typed into a draft's Preview, shows its source as plain text with a line
 * saying why, so opening it never runs the parser that MMR-s215 found slow.
 * Every shape is just past a limit: the guard never parses, so a small
 * fixture proves the fallback as well as a large one.
 */

const NESTED = `Intro\n\n${'> '.repeat(MARKDOWN_NESTING_LIMIT + 1)}deep`;
const NESTED_LIST = `${'- '.repeat(MARKDOWN_NESTING_LIMIT + 1)}x`;
const DEFINITIONS = '[a]: https://example.com\n'.repeat(MARKDOWN_DEFINITION_LIMIT + 1);

describe('MarkdownBody over the Markdown budget', () => {
  it('shows the source whole, as text, and says why', () => {
    render(<MarkdownBody breaks>{NESTED}</MarkdownBody>);
    const article = screen.getByRole('article');
    expect(article.querySelector('blockquote')).toBeNull();
    expect(screen.getByText(/deep$/u).textContent).toBe(NESTED);
    expect(
      screen.getByText(
        'Shown as plain text: it nests quotes, lists, or footnotes more than 32 levels deep on line 3.',
      ),
    ).toBeVisible();
  });

  it('says when definitions are what is over', () => {
    render(<MarkdownBody>{DEFINITIONS}</MarkdownBody>);
    expect(
      screen.getByText(
        'Shown as plain text: it holds 1,001 link and footnote definitions, more than 1,000.',
      ),
    ).toBeVisible();
  });

  it('renders Markdown within the budget as before', () => {
    render(<MarkdownBody breaks>{'> quoted\n\n- item\n  - nested'}</MarkdownBody>);
    expect(screen.getByRole('article').querySelector('blockquote')).not.toBeNull();
    expect(screen.getAllByRole('list')).toHaveLength(2);
    expect(screen.queryByText(/^Shown as plain text/u)).toBeNull();
  });
});

describe('preview text over the Markdown budget', () => {
  it('splits nothing: the whole description is the opening', () => {
    expect(splitDescription(NESTED_LIST)).toEqual({ opening: NESTED_LIST });
    expect(splitDescription(`\n\n${NESTED}\n`)).toEqual({ opening: NESTED });
  });

  it("a note's one line is its source with whitespace collapsed", () => {
    expect(plainText(NESTED)).toBe(`Intro ${'> '.repeat(MARKDOWN_NESTING_LIMIT + 1)}deep`);
  });
});
