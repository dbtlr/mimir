import { render, screen } from '@testing-library/react';
import { describe, expect } from 'vitest';

import { OfflineBanner } from '../components/offline-banner';
import { connectivity } from '../lib/connectivity';
import { shouldPersistQuery } from '../lib/persist';

describe('connectivity', () => {
  it('any errored query means offline; lastSync is the freshest read', () => {
    const conn = connectivity([
      { dataUpdatedAt: 1_000, isError: false },
      { dataUpdatedAt: 5_000, isError: true },
      { dataUpdatedAt: 3_000, isError: false },
    ]);
    expect(conn.offline).toBe(true);
    expect(conn.lastSync).toBe(5_000);
  });

  it('all queries healthy means online', () => {
    const conn = connectivity([{ dataUpdatedAt: 1_000, isError: false }]);
    expect(conn.offline).toBe(false);
  });

  it('never-synced has a null lastSync', () => {
    const conn = connectivity([{ dataUpdatedAt: 0, isError: true }]);
    expect(conn).toStrictEqual({ lastSync: null, offline: true });
  });
});

describe('shouldPersistQuery', () => {
  it('a failed poll over last-known data stays in the snapshot', () => {
    // v5 flips status to "error" on a failed refetch while keeping data —
    // the status-based default would erase the offline cache as the server dies
    expect(shouldPersistQuery({ queryKey: ['projects'], state: { data: { items: [] } } })).toBe(
      true,
    );
  });

  it('a search is a passing question, never persisted (MMR-455)', () => {
    expect(
      shouldPersistQuery({ queryKey: ['search', 'all', 'sqlite'], state: { data: { items: [] } } }),
    ).toBe(false);
  });

  it('pairing codes, paired devices, and access grants are never persisted (MMR-585, MMR-1131)', () => {
    for (const key of [
      ['devices', 'lookup', 'K7QM-2XRD'],
      ['devices', 'paired'],
      ['access-grants'],
    ]) {
      expect(shouldPersistQuery({ queryKey: key, state: { data: [] } })).toBe(false);
    }
  });

  it("T3 Code's answers are never persisted", () => {
    for (const key of [
      ['t3', 'status'],
      ['t3', 'catalog', 'MMR'],
    ]) {
      expect(shouldPersistQuery({ queryKey: key, state: { data: { state: 'connected' } } })).toBe(
        false,
      );
    }
  });

  it('a query that never got data is not persisted', () => {
    expect(shouldPersistQuery({ queryKey: ['projects'], state: { data: undefined } })).toBe(false);
  });
});

describe('offlineBanner', () => {
  it('renders the persistent banner when queries error over cached data', () => {
    render(<OfflineBanner offline lastSync={Date.now() - 5 * 60_000} />);
    const banner = screen.getByRole('status');
    expect(banner.textContent).toContain('Offline — last synced');
    expect(banner.textContent).toContain('5m ago');
  });

  it('names the never-synced case', () => {
    render(<OfflineBanner offline lastSync={null} />);
    expect(screen.getByRole('status').textContent).toContain('never');
  });

  it('renders nothing while the server answers', () => {
    render(<OfflineBanner offline={false} lastSync={Date.now()} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
