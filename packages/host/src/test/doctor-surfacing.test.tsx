import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { doctor } from '../api/fns/browse';
import type { RecordHealth } from '../api/fns/browse';
import { projectRoute } from '../router';
import { recordHealth } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveViews();
});

/** A facet with `n` findings on project MMR — surfacing only needs the count. */
function facet(n: number): RecordHealth {
  return recordHealth({
    finding_total: n,
    groups: n === 0 ? [] : [{ finding_count: n, project: 'MMR', records: [] }],
  });
}

/** Project MMR, with nothing on its Work tab but the spare-minute rows. */
function serveOneProject() {
  serveShell({
    projects: [engineProject({ id: 'MMR', title: 'Mimir' })],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }),
    },
  });
  serveNodes({
    nodes: [engineProject({ distribution: { ready: 1 }, id: 'MMR', title: 'Mimir' })],
  });
}

/**
 * Waits for the project read, then the Work read. The row needs both and the
 * doctor read, so one wait for the row spans the page's whole first render;
 * a loaded runner overran that once (MMR-1006). Each wait here covers one read,
 * and the row's own wait is left with the doctor read.
 */
async function pageReady() {
  await screen.findByRole('heading', { level: 1, name: 'Mimir' });
  await screen.findByText('Nothing is running, ready to start, or waiting on you.');
}

describe('record-health surfacing (MMR-185, MMR-727)', () => {
  it('counts the findings among the Work tab’s spare-minute rows, linking to the panel', async () => {
    serveOneProject();
    serveBrowse({ health: facet(2) });
    await renderRoute([projectRoute], '/p/MMR');

    await pageReady();
    const row = await screen.findByRole('link', { name: 'Record health findings 2' });
    expect(row).toHaveAttribute('href', '/doctor?project=MMR');
    expect(doctor).toHaveBeenCalledWith({ data: { project: 'MMR' } });
  });

  it('holds the row until the doctor read answers', async () => {
    serveOneProject();
    serveBrowse({ health: facet(2) });
    const answer = Promise.withResolvers<RecordHealth>();
    vi.mocked(doctor).mockReturnValue(answer.promise);
    await renderRoute([projectRoute], '/p/MMR');

    await pageReady();
    expect(screen.queryByRole('link', { name: /^Record health findings/ })).toBeNull();
    answer.resolve(facet(2));
    await expect(
      screen.findByRole('link', { name: 'Record health findings 2' }),
    ).resolves.toHaveAttribute('href', '/doctor?project=MMR');
  });
});
