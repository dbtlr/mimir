import { MimirError } from '@mimir/contract';
import type { EngineNode, EngineTree } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { create } from '../api/fns/shell';
import type { PromotedSeed } from '../api/seed-mutations';
import { AuthoringSheet } from '../components/authoring-sheet';
import type { AuthoringSheetProps } from '../components/authoring-sheet';
import { engineSeed } from './browse-fixtures';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderInRouter } from './router';
import { serveShell } from './shell-fns';

export { fill } from './user-session';

/** A tree node (homeOptions reads id/title/type/open_ended/children). */
export function treeNode(
  id: string,
  title: string,
  type: 'initiative' | 'phase' | 'project',
  children: EngineTree[] = [],
  openEnded = false,
): EngineTree {
  return engineTree(
    { id, status: 'in_progress', title, type, ...(openEnded ? { open_ended: true } : {}) },
    children,
  );
}

export const mmrTree = treeNode('MMR', 'Mimir', 'project', [
  treeNode('MMR-1', 'build', 'initiative', [
    treeNode('MMR-7', 'Phase 5 — UI', 'phase'),
    treeNode('MMR-2', 'Phase 0', 'phase'),
  ]),
  treeNode('MMR-9', 'Polish', 'initiative', [], true),
]);

export const webTree = treeNode('WEB', 'Website', 'project', [
  treeNode('WEB-1', 'launch', 'initiative'),
]);

export const depRows = [
  engineTask({ id: 'MMR-40', status: 'ready', title: 'auth tokens' }),
  engineTask({ id: 'MMR-41', lifecycle: 'in_progress', status: 'in_progress', title: 'auth UI' }),
];

/** A promote's echo: the seed, now promoted, and the task it spawned. */
export const promotion: PromotedSeed = {
  created: 'MMR-42',
  seed: engineSeed({ id: 'MMR-s1', lifecycle: 'promoted', spawned: ['MMR-42'] }),
  spawnedId: 'MMR-42',
};

/** The node the Engine answers a create with. */
export const created = (id: string) => engineTask({ id, status: 'ready' });

/** The Engine's refusal of a dependency write: a definite no, so nothing attached. */
export const cycleRefusal = () =>
  new MimirError('validation', 'dependency would create a cycle (MMR-99 → MMR-40)');

/** A dependency write whose answer never arrived: it may or may not have landed. */
export const lostResponse = () => new TypeError('Failed to fetch');

/**
 * The saved tasks a Retry deps reads back, each holding the dependencies the
 * host has (`landed`), as a lost answer can leave them.
 */
export function savedTasks(landed: Record<string, string[]> = {}): EngineNode[] {
  return ['MMR-99', 'MMR-42'].map((id) =>
    engineTask({
      deps: {
        awaitingOn: [],
        blocking: [],
        dependsOn: (landed[id] ?? []).map((on) => ({ id: on, status: 'ready' as const })),
      },
      id,
      status: 'ready',
    }),
  );
}

/** The desktop layout, where the Form sheet's footer holds Cancel (DESIGN.md, Form sheet). */
export function desktop() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => false,
    matches: query === '(min-width: 768px)',
    media: query,
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  }));
}

export function mockReads() {
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'WEB', title: 'Website' }),
    ],
    trees: { MMR: mmrTree, WEB: webTree },
  });
  serveNodes({ nodes: savedTasks() });
  vi.mocked(create).mockResolvedValue(created('MMR-99'));
}

export async function renderSheet(props: Partial<AuthoringSheetProps> = {}) {
  mockReads();
  const onOpenChange = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  });
  const sheet = (extra: Partial<AuthoringSheetProps>) => (
    <AuthoringSheet open onOpenChange={onOpenChange} projectKey="MMR" {...props} {...extra} />
  );
  const { rerender: rerenderSheet, router } = await renderInRouter(sheet({}), client);
  const rerender = (extra: Partial<AuthoringSheetProps>) => {
    rerenderSheet(sheet(extra));
  };
  return { client, onOpenChange, rerender, router };
}

/**
 * The dialog focuses the title on the next animation frame after it opens, so
 * a test that clicks another field and types first can see its keystrokes land
 * in the title instead.
 */
export async function titleFocused() {
  await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus());
}

/** The Form sheet's footer: its note, desktop Cancel or Close, and the commits. */
export const sheetFooter = () =>
  document.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;

/** The Depends on search box: "Depends on" in New task, "Tasks" under Promote's Depends on fold. */
export const depsBox = () => screen.getByRole('combobox', { name: /^(Depends on|Tasks)/ });

/** The Parent picker's button, named by its label and the parent it shows. */
export const homeButton = () => screen.getByRole('button', { name: /^Parent/ });

/** The sheet is interactable once the tree resolved into Home and the title took focus. */
export async function sheetReady() {
  await waitFor(() => expect(homeButton()).toHaveAccessibleName(/build/));
  await titleFocused();
}

/** Promote submit is enabled once the tree resolved a legal (effective) home and the title took focus. */
export async function promoteReady() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Promote' })).toBeEnabled());
  await titleFocused();
}
