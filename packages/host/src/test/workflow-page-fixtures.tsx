import { MimirError } from '@mimir/contract';
import type { WorkflowSettings } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';

import { t3Catalog } from '../api/fns/t3';
import { saveWorkflow, setWorkflowEnabled, workflow } from '../api/fns/workflow';
import { NoticeHost, toast } from '../components/patterns/notice';
import type { WorkflowView } from '../lib/workflow-save';
import { projectRoute, workflowRoute } from '../router';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { fill, setupUser } from './user-session';
import { stubViewport } from './viewport';
import { workflowSettings, workflowView } from './workflow-fixtures';

/*
 * The workflow page over a host that keeps revisions as the Engine does. A test
 * file mocks the modules first (`nodes`, `shell`, `browse`, `views`, `workflow`,
 * `t3`), then calls `serveWorkflowPage` before each test and `endWorkflowPage` after.
 */

const SAVED = workflowSettings({
  fields: { judge_model: 'gpt-6.1-sol', merge_owner: 'agent' },
  steps: { review: { instructions: 'Check a phone.' } },
});

/** The host's revisions, oldest first, which a save adds to. */
let revisions: WorkflowView[] = [];
/** Whether the workflow is on, apart from the revisions, and how often that has changed. */
let activation = { enabled: false, generation: 0 };

/** The host's revisions from now on, as a restore puts them back. */
export function restoreTo(views: WorkflowView[]): void {
  revisions = views;
}
export const newest = (): WorkflowView => ({
  ...(revisions.at(-1) ?? workflowView(0)),
  ...activation,
});
/** Switches the workflow, as another window does, or a host that takes this page's press. */
export function switchTo(enabled: boolean): WorkflowView {
  if (activation.enabled !== enabled) {
    activation = { enabled, generation: activation.generation + 1 };
  }
  return newest();
}
export const revisionAt = (index: number): WorkflowView | undefined => revisions[index];
/** Saves one more revision, as this page or another does. */
export function push(settings: WorkflowSettings): WorkflowView {
  const view = workflowView(newest().revision + 1, settings);
  revisions.push(view);
  return newest();
}

export function serveWorkflowPage(): void {
  stubViewport('desktop');
  revisions = [];
  activation = { enabled: false, generation: 0 };
  push(workflowSettings({ fields: { merge_owner: 'agent' } }));
  push(SAVED);
  serveBrowse();
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  serveNodes({ nodes: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  vi.mocked(workflow).mockImplementation(async ({ data }) => {
    const shown = revisions.find((each) => each.revision === data.revision) ?? newest();
    return {
      ...shown,
      ...activation,
      latest_revision: newest().revision,
      ...(data.history === true && {
        history: revisions
          .map(({ revision, saved_at }) => ({ revision, saved_at: saved_at ?? new Date(0) }))
          .toReversed(),
      }),
    };
  });
  vi.mocked(saveWorkflow).mockImplementation(async ({ data }) => {
    if (data.version !== newest().version || data.generation !== newest().generation) {
      throw new MimirError('conflict', 'the settings moved on');
    }
    return push(data.settings);
  });
  vi.mocked(setWorkflowEnabled).mockImplementation(async ({ data }) => {
    const { generation, revision, version } = newest();
    if (data.generation !== generation || data.revision !== revision || data.version !== version) {
      throw new MimirError('conflict', 'the workflow changed before the switch');
    }
    return switchTo(data.enabled);
  });
  vi.mocked(t3Catalog).mockResolvedValue({ state: 'unconfigured' });
}

export function endWorkflowPage(): void {
  act(() => {
    toast.dismiss();
    onlineManager.setOnline(true);
  });
  vi.unstubAllGlobals();
}

export async function openWorkflow({
  at = '/p/MMR/workflow',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
}: { at?: string; client?: QueryClient } = {}) {
  const user = setupUser();
  const view = await renderRoute([workflowRoute, projectRoute], at, client, ({ children }) => (
    <>
      {children}
      <NoticeHost />
    </>
  ));
  await screen.findByText('Workflow', { selector: 'h1, h2' });
  return { client, user, view };
}

/** A step's head, by its name. */
export function step(name: string): HTMLElement {
  const head = screen.getByText(name, { selector: 'h3 span' }).closest('button');
  if (head === null) {
    throw new Error(`${name} has no head`);
  }
  return head;
}

/** The page's own switch, which opens the review. */
export const switchButton = () => screen.getByText(/^Turn (?:on|off)…$/u, { selector: 'button' });
/** Opens the review of turning the workflow on or off, whichever it is not. */
export async function review(user: ReturnType<typeof setupUser>): Promise<HTMLElement> {
  await user.click(switchButton());
  await screen.findByText(/^Turn (?:on|off) the workflow$/u);
  return reviewSheet();
}
export function reviewSheet(): HTMLElement {
  const open = screen
    .getByText(/^Turn (?:on|off) the workflow$/u, { selector: 'h2' })
    .closest<HTMLElement>('[role="dialog"]');
  if (open === null) {
    throw new Error('the review is not a dialog');
  }
  return open;
}
/** The review's one button that switches, whatever it reads now. */
export function commitButton(): HTMLElement {
  const button = reviewSheet().querySelector<HTMLElement>('button[type="submit"]');
  if (button === null) {
    throw new Error('the review has no commit');
  }
  return button;
}
export const reviewGone = () =>
  waitFor(() => {
    expect(screen.queryByText(/^Turn (?:on|off) the workflow$/u, { selector: 'h2' })).toBeNull();
  });

/** The open preview, or null: found by its title, since a role query reads the whole page. */
export const openSheet = () =>
  screen.queryByText('Preview', { selector: 'h2' })?.closest<HTMLElement>('[role="dialog"]') ??
  null;
export function sheet(): HTMLElement {
  const open = openSheet();
  if (open === null) {
    throw new Error('the preview is not open');
  }
  return open;
}
export const saveButton = () => within(sheet()).getByText(/^Sav(?:e revision|ing)/u);
/** Waits for a save that landed, which closes the preview. */
export const sheetGone = () =>
  waitFor(() => {
    expect(openSheet()).toBeNull();
  });

/** Opens Review and types a Judge model, the draft most cases need. */
export async function judge(user: ReturnType<typeof setupUser>, model: string) {
  if (step('Review').getAttribute('aria-expanded') === 'false') {
    await user.click(step('Review'));
  }
  const field = await screen.findByLabelText(/^Judge model/u);
  await user.clear(field);
  await fill(user, field, model);
}

export async function preview(user: ReturnType<typeof setupUser>) {
  await user.click(screen.getByText('Preview', { selector: 'button' }));
  await screen.findByText('Preview', { selector: 'h2' });
}
