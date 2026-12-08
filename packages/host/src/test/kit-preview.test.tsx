import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PreviewKit } from '../kit/preview';
import { SEED_LANE_LABEL } from '../lib/seed-lanes';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';

/*
 * The /kit preview names a seed's lane in the Seeds list's words (MMR-725), so
 * the kit shows the console as it reads.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the kit preview', () => {
  it('names the untriaged lane as the Seeds list does', async () => {
    stubViewport('desktop');
    await renderInRouter(<PreviewKit />);
    expect(screen.getAllByText(SEED_LANE_LABEL.untriaged).length).toBeGreaterThan(0);
    expect(screen.queryByText('Untriaged')).toBeNull();
  });
});
