import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { AttentionAlert } from '../components/attention-alert';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import { renderInRouter } from './router';

vi.mock('../api/fns/attention');

const setAppBadge = vi.fn(async (_count: number) => {});
const clearAppBadge = vi.fn(async () => {});

beforeEach(() => {
  // jsdom has no Badging API; give its navigator one for the test.
  Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: setAppBadge });
  Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: clearAppBadge });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'setAppBadge');
  Reflect.deleteProperty(navigator, 'clearAppBadge');
  vi.clearAllMocks();
});

test('shows the number on the badge, leads to the inbox, and puts it on the app icon', async () => {
  serveInbox();
  await renderInRouter(<AttentionAlert />);
  const pill = await screen.findByRole('link', { name: 'Inbox, 5 on your badge' });
  expect(pill).toHaveAttribute('href', '/inbox');
  expect(pill).toHaveTextContent('Inbox 5');
  await waitFor(() => {
    expect(setAppBadge).toHaveBeenCalledWith(5);
  });
});

test('is absent while no entry is on the badge, and clears the icon', async () => {
  serveInbox({ rows: INBOX_ROWS.filter((row) => !row.badge) });
  await renderInRouter(<AttentionAlert />);
  await waitFor(() => {
    expect(clearAppBadge).toHaveBeenCalledOnce();
  });
  expect(screen.queryByRole('link')).toBeNull();
});
