import { QueryClient } from '@tanstack/react-query';
import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readInboxEntry, inboxPage } from '../api/fns/attention';
import { POLL_MS } from '../api/queries';
import { createQueryClient } from '../api/query-client';
import { changeRoute, consoleRoutes, ruleRoute } from '../router';
import { change, check } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { GUIDANCE_CHANGE_ROW } from './inbox-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';

vi.mock('../api/fns/guidance');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/t3');

beforeEach(() => {
  // The page names its project from the project list.
  serveShell();
  serveT3Launch(connectedCatalog([]), undefined, null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a guidance change’s address', () => {
  it('shows a check that finishes elsewhere on the next poll: Being checked turns into Your call', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const running = check({ finished_at: null });
    serveGuidance({ changes: [change({ checks: [running], state: 'being_checked' })] });
    await renderRoute([changeRoute], '/p/MMR/c1', createQueryClient());
    await expect(screen.findByText('Being checked')).resolves.toBeInTheDocument();

    serveGuidance({ changes: [change({ checks: [check()], state: 'awaiting_operator' })] });
    await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));

    expect(screen.getByText('Your call')).toBeInTheDocument();
    expect(screen.queryByText('Being checked')).toBeNull();
  });

  it('marks the change’s inbox entry read', async () => {
    vi.mocked(inboxPage).mockResolvedValue([GUIDANCE_CHANGE_ROW]);
    serveGuidance({ changes: [change({ checks: [check()], state: 'awaiting_operator' })] });
    await renderRoute([changeRoute], '/p/MMR/c1');
    await vi.waitFor(() => {
      expect(readInboxEntry).toHaveBeenCalledWith({ data: { id: 'MMR-c1' } });
    });
  });
});

describe('an address that names no guidance', () => {
  it.each([
    ['/p/MMR/c9', 'No record MMR-c9.'],
    ['/p/MMR/g9', 'No record MMR-g9.'],
  ])('%s says so', async (path, words) => {
    serveGuidance();
    await renderRoute(
      [changeRoute, ruleRoute],
      path,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await expect(screen.findByText(words)).resolves.toBeInTheDocument();
  });

  it('is not found without a lookup when it is off the grammar', async () => {
    serveGuidance();
    await renderRoute(consoleRoutes, '/p/MMR/g7x');
    await expect(screen.findByRole('heading', { name: 'Not found' })).resolves.toBeInTheDocument();
  });
});
