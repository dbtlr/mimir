import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pairedDevices, pendingPairings, unpairDevice } from '../api/fns/devices';
import { consoleRoutes } from '../router';
import { failDeviceReads, serveDevices } from './devices-fns';
import { renderRoute } from './router';
import { serveT3 } from './t3-fns';
import { serveViews } from './views-fns';

vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');
vi.mock('../api/fns/devices');
vi.mock('../api/fns/t3');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ NoticeHost: () => null, toast }));

const MINUTE = 60_000;

/** A read that never answers, so a list stays loading. */
// oxlint-disable-next-line promise/avoid-new -- a read that never answers
const never = () => new Promise<never>(() => undefined);

beforeEach(() => {
  serveViews();
  serveT3();
});

afterEach(() => {
  vi.clearAllMocks();
});

function filedAgo(minutes: number) {
  const now = Date.now();
  return {
    created_at: new Date(now - minutes * MINUTE).toISOString(),
    expires_at: new Date(now + (9.5 - minutes) * MINUTE).toISOString(),
  };
}

describe('devices page (MMR-585)', () => {
  it('lists waiting requests and paired devices', async () => {
    serveDevices({
      paired: [
        {
          created_at: '2026-09-30T15:00:00.000Z',
          device: 'valhalla',
          last_used_at: new Date(Date.now() - 2 * MINUTE).toISOString(),
        },
        { created_at: '2026-09-30T15:00:00.000Z', device: 'old-ipad', last_used_at: null },
      ],
      pending: [{ device: 'drews-macbook', ...filedAgo(1) }],
    });
    await renderRoute(consoleRoutes, '/settings/devices');

    // The subtitle is prose, so it takes the sans voice; mono is for machine vocabulary.
    const subtitle = await screen.findByText('Clients paired with this host');
    expect(subtitle).not.toHaveClass('font-mono');
    expect(subtitle).toHaveClass('text-meta', 'text-ink-dim');
    const waiting = await screen.findByRole('region', { name: 'Waiting' });
    expect(within(waiting).getByText('drews-macbook')).toBeDefined();
    expect(within(waiting).getByText('filed 1m ago')).toBeDefined();
    expect(within(waiting).getByText('expires in 8m')).toBeDefined();
    const paired = screen.getByRole('region', { name: 'Paired' });
    expect(within(paired).getByText('valhalla')).toBeDefined();
    expect(within(paired).getByText(/used 2m ago/)).toBeDefined();
    expect(within(paired).getByText('old-ipad')).toBeDefined();
    expect(within(paired).getByText(/never used/)).toBeDefined();
    expect(screen.getByRole('link', { name: 'Enter a code' })).toHaveAttribute('href', '/pair');
  });

  it('stands line Skeletons shaped like a device row in each list while it loads (MMR-912)', async () => {
    serveDevices();
    vi.mocked(pendingPairings).mockImplementation(never);
    vi.mocked(pairedDevices).mockImplementation(never);
    await renderRoute(consoleRoutes, '/settings/devices');

    // A status dot's stand-in, then the device's name and its line of detail;
    // a paired row also stands in for its Unpair action.
    for (const [name, count] of [
      ['Waiting', 3],
      ['Paired', 4],
    ] as const) {
      const list = await screen.findByRole('region', { name });
      const loading = within(list).getByRole('status');
      expect(loading).toHaveTextContent(`Loading the ${name.toLowerCase()} devices.`);
      const lines = loading.querySelectorAll('[data-slot="skeleton"]');
      expect([...lines].map((line) => line.getAttribute('data-variant'))).toStrictEqual(
        Array.from({ length: count }, () => 'line'),
      );
    }
  });

  it('says so when nothing waits and nothing is paired', async () => {
    serveDevices();
    await renderRoute(consoleRoutes, '/settings/devices');

    await expect(screen.findByText('No devices are waiting.')).resolves.toBeDefined();
    expect(screen.getByText('No devices are paired.')).toBeDefined();
  });

  it('asks to confirm before unpairing, and Cancel or Escape returns focus to Unpair without calling', async () => {
    serveDevices({
      paired: [{ created_at: '2026-09-30T15:00:00.000Z', device: 'valhalla', last_used_at: null }],
    });
    await renderRoute(consoleRoutes, '/settings/devices');

    const row = (await screen.findByText('valhalla')).closest('li');
    expect(row).not.toBeNull();
    const inRow = within(row as HTMLElement);
    await userEvent.click(inRow.getByRole('button', { name: 'Unpair' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Unpair valhalla?' });
    expect(
      within(dialog).getByText(
        'Its token stops working now, and any waiting request is discarded.',
      ),
    ).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(unpairDevice).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(inRow.getByRole('button', { name: 'Unpair' })).toHaveFocus();
    expect(unpairDevice).not.toHaveBeenCalled();

    await userEvent.click(inRow.getByRole('button', { name: 'Unpair' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Unpair' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Unpair valhalla' })).toBeNull();
    expect(unpairDevice).not.toHaveBeenCalled();
  });

  it('unpairs the device once confirmed, and the list refreshes', async () => {
    const world = serveDevices({
      paired: [{ created_at: '2026-09-30T15:00:00.000Z', device: 'valhalla', last_used_at: null }],
    });
    vi.mocked(unpairDevice).mockImplementation(async () => {
      world.paired = [];
      return { requests: 0, tokens: 1 };
    });
    await renderRoute(consoleRoutes, '/settings/devices');

    await userEvent.click(await screen.findByRole('button', { name: 'Unpair' }));
    await userEvent.click(screen.getByRole('button', { name: 'Unpair valhalla' }));

    expect(unpairDevice).toHaveBeenCalledWith({ data: { device: 'valhalla' } });
    await expect(screen.findByText('No devices are paired.')).resolves.toBeDefined();
  });

  it('toasts a refused unpair and keeps the device listed', async () => {
    serveDevices({
      paired: [{ created_at: '2026-09-30T15:00:00.000Z', device: 'valhalla', last_used_at: null }],
    });
    vi.mocked(unpairDevice).mockRejectedValueOnce(new Error('the request did not complete'));
    await renderRoute(consoleRoutes, '/settings/devices');

    await userEvent.click(await screen.findByRole('button', { name: 'Unpair' }));
    await userEvent.click(screen.getByRole('button', { name: 'Unpair valhalla' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('the request did not complete');
    });
    expect(screen.getByText('valhalla')).toBeDefined();
  });

  it('shows the offline banner when the host cannot be reached', async () => {
    serveDevices();
    failDeviceReads();
    await renderRoute(
      consoleRoutes,
      '/settings/devices',
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );

    await expect(screen.findByText(/Offline — last synced/)).resolves.toBeDefined();
    expect(pendingPairings).toHaveBeenCalled();
    expect(pairedDevices).toHaveBeenCalled();
  });
});
