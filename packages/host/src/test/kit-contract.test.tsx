import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RECORD_TITLE_CLASS } from '../components/patterns/record-header';
import { PatternsKit } from '../kit/patterns';
import { KitPage } from '../routes/kit';
import { renderInRouter } from './router';

/*
 * The dev-only kit shows the contract it demonstrates (MMR-1022): the Type
 * scale's record title specimen steps as a record page's title does, with a
 * caption that says so (DESIGN.md, Type), and the Notice banner's offline
 * example is the console's own offline banner, after the solid red diamond
 * (DESIGN.md, State marks).
 */

describe('the kit', () => {
  it("draws the record title specimen with the record page's own title class and names both widths", async () => {
    await renderInRouter(<KitPage />);
    const caption = screen.getByText(/record title/);
    expect(caption.textContent).toBe('17 / 24 on a phone · 21 / 28 from 768 · record title · 700');
    const specimen = caption.previousElementSibling;
    expect(specimen?.className.split(' ')).toEqual(
      expect.arrayContaining(RECORD_TITLE_CLASS.split(' ')),
    );
  });

  it('shows the offline banner after the Error mark, the solid red diamond', async () => {
    await renderInRouter(<PatternsKit />);
    const offline = screen
      .getAllByRole('status')
      .find((banner) => banner.textContent.includes('Offline — last synced'));
    const mark = offline?.querySelector('[data-slot="state-mark"]');
    expect(mark?.getAttribute('data-shape')).toBe('diamond');
    expect(mark?.getAttribute('data-family')).toBe('red');
    expect(offline?.textContent).toContain('3m ago');
  });
});
