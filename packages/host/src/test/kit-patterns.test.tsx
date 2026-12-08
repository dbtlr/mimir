import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PatternsKit } from '../kit/patterns';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';

/*
 * The /kit patterns show every state a pattern draws (packages/host/CLAUDE.md),
 * so a Notice banner's action shows held as well as live (MMR-936).
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the kit patterns', () => {
  it("shows a Notice banner's action live and held", async () => {
    stubViewport('desktop');
    await renderInRouter(<PatternsKit />);
    const actions = screen.getAllByRole('button', { name: 'Refresh now' });
    expect(actions.map((action) => action.hasAttribute('disabled'))).toStrictEqual([false, true]);
  });
});
