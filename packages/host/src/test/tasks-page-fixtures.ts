import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen } from '@testing-library/react';

import { tasksRoute } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTask } from './node-fixtures';
import { renderRoute } from './router';

/** A home facet under project MMR; `open` marks the parent as a standing home. */
export function home(parentTitle: string, open = false): NonNullable<EngineNode['home']> {
  return {
    parentId: 'MMR-1',
    parentOpenEnded: open ? true : null,
    parentTitle,
    projectKey: 'MMR',
  };
}

/** Five tasks across two projects, deliberately NOT in activity order. */
export const rows: EngineNode[] = [
  engineTask({
    home: home('Wire hardening'),
    id: 'MMR-10',
    lede: 'Make the wire honest.',
    status: 'ready',
    title: 'Doctor the wire',
    updatedAt: new Date('2026-06-11T10:00:00.000Z'),
  }),
  engineTask({
    home: home('Storage cutover', true),
    id: 'MMR-12',
    status: 'done',
    summary: 'The schema landed.',
    title: 'Land the schema',
    updatedAt: new Date('2026-06-10T12:00:00.000Z'),
  }),
  engineTask({
    home: home('Storage cutover', true),
    id: 'MMR-11',
    lede: 'The lede wins.',
    status: 'under_review',
    summary: 'The summary loses.',
    title: 'Review the cutover',
    updatedAt: new Date('2026-06-11T11:00:00.000Z'),
  }),
  engineTask({
    home: home('Wire hardening'),
    id: 'MMR-13',
    status: 'abandoned',
    title: 'Old dead end',
    updatedAt: new Date('2026-06-05T12:00:00.000Z'),
  }),
  engineTask({
    home: { ...home('Layer 4'), projectKey: 'NRN' },
    id: 'NRN-4',
    status: 'ready',
    title: 'Hoist the lookup',
    updatedAt: new Date('2026-06-11T12:00:00.000Z'),
  }),
];

export function mockApi() {
  serveBrowse({ tasks: rows });
}

export const quietClient = () =>
  new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  });

export async function renderTasks(initial = '/p/MMR/tasks', client = quietClient()) {
  const { router } = await renderRoute([tasksRoute], initial, client);
  return router;
}

/** The desktop inspector, a non-modal region named by its task. */
export const inspector = (title: string) => screen.findByRole('complementary', { name: title });

export const search = (r: Awaited<ReturnType<typeof renderTasks>>): Record<string, unknown> => {
  const raw: unknown = r.state.location.search;
  return typeof raw === 'object' && raw !== null ? Object.fromEntries(Object.entries(raw)) : {};
};

/** The group headings on the page, in order (e.g. `Ready 2`). */
export const groupHeadings = () =>
  screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
