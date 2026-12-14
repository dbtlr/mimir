import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { doctor } from '../api/fns/browse';
import type { RecordHealth } from '../api/fns/browse';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { renderRoute } from './router';
import { serveViews } from './views-fns';

vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
// The panel fires toast.success/error — stub both so the copy-outcome assertions
// read the mock, not the DOM.
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ NoticeHost: () => null, toast }));

beforeEach(() => {
  serveViews();
});

afterEach(() => {
  vi.clearAllMocks();
});

/** Record health answers `health`. */
function serveDoctor(health: RecordHealth) {
  serveBrowse({ health });
}

/** A facet with one finding: a node whose parent names no row. */
function damagedFacet(): RecordHealth {
  return {
    finding_total: 1,
    groups: [
      {
        finding_count: 1,
        project: 'MMR',
        records: [
          {
            cause: 'dangling parent',
            evidence: { parent_id: 'MMR-404' },
            field: 'parent_id',
            id: 'MMR-97',
            locator: 'node/MMR-97',
            note: 'MMR-97 names parent MMR-404, which no node row holds',
            severity: 'error',
            value: 'MMR-404',
          },
        ],
      },
    ],
    scanned_at: new Date().toISOString(),
    scope: null,
  };
}

describe('doctorPage record-health panel (MMR-185)', () => {
  it('renders a finding with its cause, row locator, and evidence', async () => {
    serveDoctor(damagedFacet());
    await renderRoute(consoleRoutes, '/doctor?project=MMR');

    await expect(screen.findByText('Record health')).resolves.toBeDefined();
    expect(doctor).toHaveBeenCalledWith({ data: { project: 'MMR' } });
    // Scoped header names the project.
    expect(screen.getByText('MMR · mimir doctor')).toBeDefined();
    // The amber summary banner and the project's group both count it (await the facet first).
    await vi.waitFor(() => {
      expect(screen.getAllByText('1 finding')).toHaveLength(2);
    });
    // The banner defers the fix to each finding: a config warning is no database row.
    expect(screen.getByText('— each one names what is wrong and how to fix it.')).toBeDefined();
    expect(screen.queryByText(/at the database/)).toBeNull();
    expect(screen.getByText('dangling parent')).toBeDefined();
    // The row's table and key, and the finding's evidence, are what reach it.
    expect(screen.getByText('node/MMR-97')).toBeDefined();
    expect(screen.getByText('MMR-97 names parent MMR-404, which no node row holds')).toBeDefined();
    const evidence = screen.getByLabelText('Evidence');
    expect(within(evidence).getByText('parent_id')).toBeDefined();
    expect(within(evidence).getAllByText('MMR-404')).toHaveLength(1);
    // No file, line, or snippet survives on a SQL store.
    expect(screen.queryByText(/line \d+ · byte/)).toBeNull();
    expect(screen.queryByText(/in the file/)).toBeNull();
    // Copy location is the ONLY affordance — read-only.
    expect(screen.getByRole('button', { name: 'Copy location' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /fix|repair|edit/i })).toBeNull();
  });

  it('copy location writes the row locator and toasts success only after the write resolves', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    serveDoctor(damagedFacet());
    await renderRoute(consoleRoutes, '/doctor?project=MMR');

    await userEvent.click(await screen.findByRole('button', { name: 'Copy location' }));
    expect(writeText).toHaveBeenCalledWith('node/MMR-97');
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Copied node/MMR-97');
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('copy location toasts an error (never success) when the clipboard write rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.assign(navigator, { clipboard: { writeText } });
    serveDoctor(damagedFacet());
    await renderRoute(consoleRoutes, '/doctor?project=MMR');

    await userEvent.click(await screen.findByRole('button', { name: 'Copy location' }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('node/MMR-97'));
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('copy location toasts an error when the clipboard API is absent (insecure context)', async () => {
    Object.assign(navigator, { clipboard: undefined });
    serveDoctor(damagedFacet());
    await renderRoute(consoleRoutes, '/doctor?project=MMR');

    await userEvent.click(await screen.findByRole('button', { name: 'Copy location' }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('node/MMR-97'));
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('renders two same-cause findings on one node without duplicate keys', async () => {
    // Two dangling dependencies on one node: same id, same cause — the row
    // key must still be unique or React logs a duplicate-key error.
    const record = {
      cause: 'dangling dependency',
      field: 'depends_on_node_id',
      id: 'MMR-7',
      locator: 'dependency/MMR-7',
      note: 'the dependency names a node no row holds',
      severity: 'error' as const,
      value: null,
    };
    const twin: RecordHealth = {
      finding_total: 2,
      groups: [
        {
          finding_count: 2,
          project: 'MMR',
          records: [
            { ...record, evidence: { absent: ['MMR-90'] } },
            { ...record, evidence: { absent: ['MMR-91'] } },
          ],
        },
      ],
      scanned_at: new Date().toISOString(),
      scope: null,
    };
    serveDoctor(twin);
    const consoleError = vi.spyOn(console, 'error');
    await renderRoute(consoleRoutes, '/doctor?project=MMR');

    await expect(screen.findAllByText('dangling dependency')).resolves.toHaveLength(2);
    expect(
      consoleError.mock.calls.filter((args) => String(args[0]).includes('same key')),
    ).toHaveLength(0);
    consoleError.mockRestore();
  });

  it('shows the zero state when the store has no findings', async () => {
    serveDoctor({
      finding_total: 0,
      groups: [],
      scanned_at: new Date().toISOString(),
      scope: null,
    });
    await renderRoute(consoleRoutes, '/doctor');

    await expect(screen.findByText('No findings')).resolves.toBeDefined();
    expect(doctor).toHaveBeenCalledWith({ data: {} });
    // An unscoped scan also checked the config, so its clean state says so.
    expect(
      screen.getByText(/Every record is consistent and nothing in the config needs attention\./),
    ).toBeDefined();
    expect(screen.queryByText(/each one names/)).toBeNull();
  });

  it('names no colour for a finding in the zero state', async () => {
    serveDoctor({
      finding_total: 0,
      groups: [],
      scanned_at: new Date().toISOString(),
      scope: null,
    });
    await renderRoute(consoleRoutes, '/doctor');

    await expect(
      screen.findByText(/A finding would surface here; there is none\./),
    ).resolves.toBeDefined();
  });

  it('claims nothing about the config in a project-scoped zero state', async () => {
    serveDoctor({
      finding_total: 0,
      groups: [],
      scanned_at: new Date().toISOString(),
      scope: { key: 'MMR', matched_records: 4 },
    });
    await renderRoute(consoleRoutes, '/doctor?project=MMR');

    await expect(screen.findByText('No findings')).resolves.toBeDefined();
    expect(screen.getByText(/Every record is consistent in MMR\./)).toBeDefined();
    expect(screen.queryByText(/config/)).toBeNull();
  });

  it('names an unknown project scope instead of reporting it clean', async () => {
    serveDoctor({
      finding_total: 0,
      groups: [],
      scanned_at: new Date().toISOString(),
      scope: { key: 'ZZZ', matched_records: 0 },
    });
    await renderRoute(consoleRoutes, '/doctor?project=ZZZ');

    await expect(screen.findByText('No project ZZZ')).resolves.toBeDefined();
    expect(screen.queryByText('No findings')).toBeNull();
  });
});
