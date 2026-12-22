import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { badgeCount } from '../api/fns/attention';
import { AttentionAlert } from '../components/attention-alert';
import { renderInRouter } from './router';

vi.mock('../api/fns/attention');

const setAppBadge = vi.fn(async (_count: number) => {});

beforeEach(() => {
  // jsdom has no Badging API; give its navigator one for the test.
  Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: setAppBadge });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'setAppBadge');
  vi.clearAllMocks();
});

test('shows the badge count on the pill and puts it on the app icon', async () => {
  vi.mocked(badgeCount).mockResolvedValue(3);
  await renderInRouter(<AttentionAlert />);
  const pill = await screen.findByRole('link', { name: '3 need you' });
  expect(pill).toHaveAttribute('href', '/needs-you');
  await waitFor(() => {
    expect(setAppBadge).toHaveBeenCalledWith(3);
  });
});
