import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MarkdownBody } from '../components/markdown-body';
import { aboutOf } from '../components/task-preview-record';

/*
 * Every Markdown body anchors its own footnotes (MMR-1008): a task preview
 * renders its leading note and its description as two bodies, and when both
 * cite `[^1]`, each reference, back-reference, and label reference resolves
 * inside its own body. Following them, focus included, is proved in Chromium
 * (e2e/footnote-targets.test.ts).
 */

const NOTE = 'Checked the cold start.[^1]\n\n[^1]: The note’s footnote.';
const DESCRIPTION = 'Map each path to its screen.[^1]\n\n[^1]: The description’s footnote.';

/** The element an in-document link or an IDREF names, looked up in the whole page. */
function resolve(idref: string): HTMLElement | null {
  return document.getElementById(decodeURIComponent(idref.replace(/^#/, '')));
}

function renderNoteAndDescription() {
  const { opening } = aboutOf({ description: DESCRIPTION, summary: null });
  render(
    <>
      <MarkdownBody breaks size="lead">
        {NOTE}
      </MarkdownBody>
      {opening?.('lead')}
    </>,
  );
  const [note, description] = screen.getAllByRole('article');
  if (note === undefined || description === undefined) {
    throw new Error('expected a note and a description');
  }
  return { description, note };
}

describe('footnote targets stay inside their own Markdown body', () => {
  it('gives the note and the description distinct ids', () => {
    renderNoteAndDescription();
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('points each reference, back-reference, and label at its own body', () => {
    const { note, description } = renderNoteAndDescription();
    for (const [body, text] of [
      [note, 'The note’s footnote.'],
      [description, 'The description’s footnote.'],
    ] as const) {
      const reference = body.querySelector<HTMLAnchorElement>('a[data-footnote-ref]');
      const backReference = body.querySelector<HTMLAnchorElement>('a[data-footnote-backref]');
      if (reference === null || backReference === null) {
        throw new Error('expected a footnote reference and its back-reference');
      }
      const item = resolve(reference.getAttribute('href') ?? '');
      expect.soft(body.contains(item)).toBe(true);
      expect.soft(item?.textContent).toContain(text);
      const returned = resolve(backReference.getAttribute('href') ?? '');
      expect.soft(returned).toBe(reference);
      const label = resolve(reference.getAttribute('aria-describedby') ?? '');
      expect.soft(body.contains(label)).toBe(true);
      expect.soft(label?.textContent).toBe('Footnotes');
    }
  });

  it('keeps the accessible names of references and back-references', () => {
    renderNoteAndDescription();
    expect(screen.getAllByRole('link', { name: '1' })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Back to reference 1' })).toHaveLength(2);
    expect(screen.getAllByRole('heading', { name: 'Footnotes' })).toHaveLength(2);
  });
});
