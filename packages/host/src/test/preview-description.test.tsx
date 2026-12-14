import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { aboutOf } from '../components/task-preview-record';

/*
 * A preview's description (DESIGN.md, Preview panel, Description headings;
 * MMR-943): past its opening paragraph the text is 14 / 23 `ink`, and every
 * heading level is that text at 600, so none rivals the 17 / 600 title. jsdom
 * computes no type, so these read the rule the article carries; the sizes are
 * proved in Chromium (e2e/scroll-cue-and-preview-headings).
 */

const FLAT_HEADINGS = [
  '[&_:is(h3,h4,h5,h6)]:text-body',
  '[&_:is(h3,h4,h5,h6)]:font-semibold',
  '[&_:is(h3,h4,h5,h6)]:text-ink',
  '[&_:is(h3,h4,h5,h6)]:mt-5',
];

/** The Work tab's ladder, which a preview's description leaves for the record pages. */
const LADDER_STEP = '[&_h3]:text-[1.2em]';

describe('a preview sets a description’s headings at the text they head', () => {
  it('the opened rest flattens every heading level to 14 / 23, 600, ink', () => {
    const { rest } = aboutOf({
      description:
        'Read the last good feed from disk.\n\n# Acceptance\n\n- A cold start.\n\n### Out of scope\n\nImages.',
      summary: null,
    });
    render(<>{rest}</>);

    const article = screen.getByRole('article');
    expect(screen.getByRole('heading', { name: 'Acceptance' }).tagName).toBe('H3');
    expect(screen.getByRole('heading', { name: 'Out of scope' }).tagName).toBe('H5');
    expect(article).toHaveClass(...FLAT_HEADINGS);
    expect(article).not.toHaveClass(LADDER_STEP);
  });

  it('a description shown whole sets everything after its opening at 14 / 23 ink', () => {
    const { opening, rest } = aboutOf({
      description:
        'Map each path to its screen.[^1]\n\n## Acceptance\n\nEvery path opens.\n\n[^1]: The spec.',
      summary: null,
    });
    expect(rest).toBeUndefined();
    render(<>{opening?.('lead')}</>);

    const article = screen.getByRole('article');
    expect(article).toHaveClass(
      ...FLAT_HEADINGS,
      '[&>:not(p:first-child,:is(h3,h4,h5,h6):first-child+p,pre)]:text-body',
      '[&>:not(p:first-child,:is(h3,h4,h5,h6):first-child+p,pre)]:text-ink',
    );
    expect(article).not.toHaveClass(LADDER_STEP);
  });
});
