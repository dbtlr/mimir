import type { EngineTree } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArtifactRecord } from '../api/browse-queries';
import { getArtifact } from '../api/fns/browse';
import { tree } from '../api/fns/shell';
import { consoleRoutes } from '../router';
import { engineArtifactRecord } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

const PROJECTS = [engineProject({ id: 'MMR', title: 'Mimir' })];

function tn(
  id: string,
  type: EngineTree['type'],
  title: string,
  children: EngineTree[] = [],
  status: EngineTree['status'] = 'ready',
): EngineTree {
  return engineTree({ id, status, title, type }, children);
}

const TREE = tn('MMR', 'project', 'Mimir', [
  tn('MMR-2', 'initiative', 'Maintenance & releases', [
    tn('MMR-432', 'task', 'serve answers any Host'),
  ]),
  tn('MMR-437', 'phase', 'Console phase 1', [
    tn('MMR-448', 'task', 'Mock the palette', [], 'done'),
    tn('MMR-451', 'task', 'Seed pages', [], 'under_review'),
    tn('MMR-452', 'task', 'Artifact pages', [], 'in_progress'),
  ]),
]);

const spec = engineArtifactRecord({
  content: '## The decision\n\nServe becomes **run it and reach it** by default.',
  createdAt: new Date('2026-10-06T16:07:41.112Z'),
  id: 'MMR-a232',
  links: ['MMR-432'],
  summary: 'v0.22.1 design-of-record for the network modes.',
  tags: ['spec', 'kind:shaping'],
  title: 'Shaping: optional serve hardening and network modes',
});

const picks = engineArtifactRecord({
  content: 'Chosen variants.',
  createdAt: new Date('2026-10-10T22:16:00.000Z'),
  id: 'MMR-a239',
  links: ['MMR-448', 'MMR-451', 'MMR-452'],
  tags: ['session_summary'],
  title: 'Session summary: phase 1 mocks chosen',
});

const loose = engineArtifactRecord({
  content: 'A note with no record.',
  createdAt: new Date('2026-10-01T09:00:00.000Z'),
  id: 'MMR-a9',
  tags: ['note'],
  title: 'Loose note',
});

/** Serve one artifact (beforeEach serves the project list and tree). */
function serve(record: ArtifactRecord) {
  serveBrowse({ records: { [record.id]: record } });
  serveNodes({ nodes: [] });
}

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const open = async (path: string) => renderRoute(consoleRoutes, path, quietClient());

/** The header's trail, as the hrefs of its steps once `expected` has landed. */
async function expectTrail(expected: string[]) {
  const trail = await screen.findByRole('navigation', { name: 'Ancestors' });
  await waitFor(() => {
    expect(
      within(trail)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toStrictEqual(expected);
  });
  return trail;
}

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Record views' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent.replaceAll(/\s+/g, ' ').trim());

const openMore = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^More/ }));
};

beforeEach(() => {
  serveViews();
  serveShell({ projects: PROJECTS, trees: { MMR: TREE } });
  stubViewport('desktop');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('artifact page header (MMR-815)', () => {
  it('heads the page with the record header: title, Frozen, the type and ID, the summary, and the kind', async () => {
    serve(spec);
    await open('/p/MMR/a232');

    const title = await screen.findByRole('heading', { level: 1, name: spec.title });
    const header = title.closest('header') as HTMLElement;
    expect(header).toHaveTextContent(/Frozen\s*Artifact\s*MMR-a232/);
    expect(within(header).getByText('Frozen')).toHaveClass('text-ink-bright');
    expect(within(header).getByText(spec.summary ?? '')).toBeInTheDocument();
    const kind = within(header).getByText('Shaping');
    expect(kind).toHaveClass('font-sans');
    expect(within(header).queryByText('spec')).toBeNull();
  });

  it('shows no kind chip for an artifact with no kind', async () => {
    serve(loose);
    await open('/p/MMR/a9');

    const title = await screen.findByRole('heading', { level: 1, name: loose.title });
    const header = title.closest('header') as HTMLElement;
    expect(within(header).queryByText('Note')).toBeNull();
    expect(within(header).queryByText('note')).toBeNull();
  });

  it('offers no main action, only More', async () => {
    serve(spec);
    await open('/p/MMR/a232');

    await screen.findByRole('heading', { level: 1, name: spec.title });
    const actions = document.querySelector('[data-slot="record-actions"]') as HTMLElement;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toStrictEqual([expect.stringMatching(/^More/)]);
  });

  describe('trail', () => {
    // From 1024 the sidebar's ring stands in for the trail (MMR-980); 768 to 1023 keeps it.
    beforeEach(() => {
      stubViewport('tablet');
    });

    it('attached to nothing: the project alone', async () => {
      serve(loose);
      await open('/p/MMR/a9');
      const trail = await expectTrail(['/p/MMR']);
      expect(trail).toHaveTextContent(/^Mimir$/);
    });

    it('attached to one record: runs through that record, which ends it', async () => {
      serve(spec);
      await open('/p/MMR/a232');
      const trail = await expectTrail(['/p/MMR', '/p/MMR/2', '/p/MMR/432']);
      expect(trail).toHaveTextContent(
        /Mimir\s*\/\s*Maintenance & releases\s*\/\s*serve answers any Host/,
      );
    });

    it('attached to several records: ends at the nearest container holding them all', async () => {
      serve(picks);
      await open('/p/MMR/a239');
      const trail = await expectTrail(['/p/MMR', '/p/MMR/437']);
      expect(trail).toHaveTextContent(/Mimir\s*\/\s*Console phase 1/);
    });

    it('attached to one record the tree cannot read: still ends at that record', async () => {
      serve(spec);
      vi.mocked(tree).mockRejectedValue(new Error('tree unreachable'));
      await open('/p/MMR/a232');
      const trail = await expectTrail(['/p/MMR', '/p/MMR/432']);
      expect(trail).toHaveTextContent(/Mimir\s*\/\s*MMR-432/);
    });

    it('attached to several records the tree cannot read: the project alone', async () => {
      serve(picks);
      vi.mocked(tree).mockRejectedValue(new Error('tree unreachable'));
      await open('/p/MMR/a239');
      await screen.findByRole('heading', { level: 1, name: picks.title });
      await waitFor(() => {
        expect(vi.mocked(tree)).toHaveBeenCalled();
      });
      const trail = await expectTrail(['/p/MMR']);
      expect(trail).toHaveTextContent(/^Mimir$/);
    });
  });
});

describe('artifact page tabs (MMR-815)', () => {
  // Below 1024 the page keeps its tabs and More's Download .md; from 1024 it reads as one page (artifacts-desktop.test.tsx).
  beforeEach(() => {
    stubViewport('tablet');
  });

  it('opens on Content, the whole body at the prose measure', async () => {
    serve(spec);
    await open('/p/MMR/a232');

    const tab = await screen.findByRole('tab', { name: 'Content' });
    expect(tab).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByText('run it and reach it').tagName).toBe('STRONG');
    expect(within(panel).getByText('The decision')).toBeInTheDocument();
    expect(getArtifact).toHaveBeenCalledWith({ data: { content: true, id: 'MMR-a232' } });
  });

  it('steps the body’s headings down on a phone', async () => {
    serve(spec);
    await open('/p/MMR/a232');

    await screen.findByRole('tab', { name: 'Content' });
    expect(within(screen.getByRole('tabpanel')).getByRole('article')).toHaveClass(
      'max-md:[&_h3]:text-[16px]',
    );
  });

  it('keeps a body that opens on an indented code block as code', async () => {
    serve({ ...spec, content: '    alpha()\n    beta()\n' });
    await open('/p/MMR/a232');

    await screen.findByRole('tab', { name: 'Content' });
    const code = screen.getByRole('tabpanel').querySelector('pre code');
    expect(code).toHaveTextContent(/alpha\(\)\s*beta\(\)/);
  });

  it('counts the attached records on Attached to', async () => {
    serve(picks);
    await open('/p/MMR/a239');

    await screen.findByRole('tab', { name: /Content/ });
    expect(tabNames()).toStrictEqual(['Content', 'Attached to 3', 'Details']);
  });

  it('hides Attached to for an artifact attached to nothing', async () => {
    serve(loose);
    await open('/p/MMR/a9');

    await screen.findByRole('tab', { name: /Content/ });
    expect(tabNames()).toStrictEqual(['Content', 'Details']);
  });

  it('opens Content when the URL asks for a hidden Attached to', async () => {
    serve(loose);
    await open('/p/MMR/a9?tab=attached');

    await expect(screen.findByRole('tab', { name: 'Content' })).resolves.toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('lists the attached records as stacked relation rows in number order, each with its status', async () => {
    serveShell({
      projects: PROJECTS,
      trees: {
        MMR: tn('MMR', 'project', 'Mimir', [
          tn('MMR-9', 'task', 'Nine', [], 'done'),
          tn('MMR-10', 'task', 'Ten', [], 'under_review'),
        ]),
      },
    });
    serve({ ...picks, links: ['MMR-10', 'MMR-9'] });
    const { router: testRouter } = await open('/p/MMR/a239');

    await userEvent.click(await screen.findByRole('tab', { name: /Attached to/ }));
    expect(testRouter.state.location.searchStr).toBe('?tab=attached');
    const panel = screen.getByRole('tabpanel');
    const rows = within(panel).getAllByRole('link');
    expect(rows.map((a) => a.getAttribute('href'))).toStrictEqual(['/p/MMR/9', '/p/MMR/10']);
    expect(rows[0]).toHaveTextContent(/Nine\s*MMR-9\s*·\s*Done/);
    expect(rows[1]).toHaveTextContent(/Ten\s*MMR-10\s*·\s*Under review/i);
  });

  it('lists a record the tree cannot place by its id', async () => {
    serve({ ...picks, links: ['MMR-999'] });
    await open('/p/MMR/a239?tab=attached');

    const panel = await screen.findByRole('tabpanel');
    await waitFor(() => {
      expect(within(panel).getByRole('link')).toHaveAttribute('href', '/p/MMR/999');
    });
    expect(within(panel).getByRole('link')).toHaveAccessibleName('MMR-999');
  });

  it('holds the facts on Details: the kind, the project, when it froze, and the tags without the kind', async () => {
    serve({ ...spec, tags: ['spec', 'kind:shaping', 'sidebar'] });
    await open('/p/MMR/a232?tab=details');

    const panel = await screen.findByRole('tabpanel');
    const terms = within(panel)
      .getAllByRole('term')
      .map((term) => term.textContent);
    expect(terms).toStrictEqual(['Kind', 'Project', 'Frozen', 'Tags']);
    const values = within(panel).getAllByRole('definition');
    expect(values[0]).toHaveTextContent('Shaping');
    expect(within(values[1] as HTMLElement).getByRole('link', { name: 'Mimir' })).toHaveAttribute(
      'href',
      '/p/MMR',
    );
    // In the timeline's voice, the full zoned time in its title.
    expect(values[2]).toHaveTextContent(/October/);
    expect(within(values[2] as HTMLElement).getByText(/October/)).toHaveAttribute('title');
    expect(values[3]).toHaveTextContent(/spec\s*sidebar/);
    expect(values[3]).not.toHaveTextContent('shaping');
  });

  it('leaves out Kind and Tags on Details when the artifact has neither', async () => {
    serve({ ...loose, tags: [] });
    await open('/p/MMR/a9?tab=details');

    const panel = await screen.findByRole('tabpanel');
    expect(
      within(panel)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toStrictEqual(['Project', 'Frozen']);
  });

  it('keeps no sibling list: the host record’s Artifacts tab lists them', async () => {
    serve(spec);
    await open('/p/MMR/a232');

    await screen.findByRole('heading', { level: 1, name: spec.title });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByText(/'s artifacts/)).toBeNull();
  });
});

describe('artifact page More (MMR-815)', () => {
  // Below 1024 the page keeps its tabs and More's Download .md; from 1024 it reads as one page (artifacts-desktop.test.tsx).
  beforeEach(() => {
    stubViewport('tablet');
  });

  it('copies the page link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    serve(spec);
    await open('/p/MMR/a232');

    await openMore();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${globalThis.location.origin}/p/MMR/a232`);
  });

  it('downloads the frozen body as markdown named for the artifact', async () => {
    serve(spec);
    await open('/p/MMR/a232');

    await openMore();
    const download = await screen.findByRole('menuitem', { name: 'Download .md' });
    expect(download).toHaveAttribute('download', 'MMR-a232.md');
    expect(download.getAttribute('href')).toMatch(/^data:text\/markdown/);
    expect(decodeURIComponent(download.getAttribute('href') ?? '')).toContain(
      'Serve becomes **run it and reach it** by default.',
    );
  });
});

describe('artifact page addressing', () => {
  it('moves any other spelling to the canonical path', async () => {
    serve(spec);
    const { router: testRouter } = await open('/p/mmr/A0232');

    await screen.findByRole('heading', { level: 1, name: spec.title });
    expect(testRouter.state.location.pathname).toBe('/p/MMR/a232');
  });

  it('owns the not-found state when no artifact has the id', async () => {
    serve(spec);
    await open('/p/MMR/a999');

    await expect(screen.findByText('No record MMR-a999.')).resolves.toBeInTheDocument();
  });

  it('shows not-found without a lookup for a suffix off the grammar', async () => {
    serve(spec);
    await open('/p/MMR/a2x');

    await expect(screen.findByText('No record at /p/MMR/a2x.')).resolves.toBeInTheDocument();
    expect(getArtifact).not.toHaveBeenCalled();
  });
});
