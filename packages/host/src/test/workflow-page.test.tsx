import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { t3Catalog } from '../api/fns/t3';
import { saveWorkflow } from '../api/fns/workflow';
import { createQueryClient } from '../api/query-client';
import { workflowHistoryQuery, workflowQuery } from '../api/workflow-queries';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { fill } from './user-session';
import {
  endWorkflowPage,
  judge,
  newest,
  openWorkflow,
  preview,
  push,
  saveButton,
  serveWorkflowPage,
  sheet,
  sheetGone,
  step,
  switchButton,
  switchTo,
} from './workflow-page-fixtures';

/*
 * `/p/KEY/workflow`: reading and editing a project's workflow as one draft. Saving
 * it is in workflow-save-page.test.tsx; layout, focus, and the keyboard are proved
 * in e2e/workflow.test.ts, and the draft's own rules in the workflow-* model tests.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/workflow');
vi.mock('../api/fns/t3');

const provider = (displayName: string) => ({
  displayName,
  models: [{ id: 'claude-opus-5-6', label: 'Opus', options: [] }],
  providerInstanceId: displayName,
  runtimeModes: [],
});

// Details is a lazy route: load it here rather than inside a test's wait.
beforeAll(async () => {
  await import('../routes/project');
});

beforeEach(serveWorkflowPage);
afterEach(endWorkflowPage);

/** The two layouts the preview compares, spaces and lines as they are. */
const layouts = () =>
  ['Saved', 'Your draft'].map(
    (label) => within(sheet()).getByText(label).nextElementSibling?.textContent,
  );

/** The console's own client over a snapshot saved seconds before the last write, as a reload restores it. */
function restoredClient() {
  const client = createQueryClient();
  const old = switchTo(true);
  client.setQueryData(workflowQuery('MMR').queryKey, old);
  client.setQueryData(workflowHistoryQuery('MMR').queryKey, {
    ...old,
    history: [
      { revision: 2, saved_at: new Date() },
      { revision: 1, saved_at: new Date() },
    ],
  });
  switchTo(false);
  push(newest().settings);
  return client;
}

describe('a console reloaded onto a snapshot from before the last write', () => {
  it('asks the host at once whether the workflow is on, and which revision is saved', async () => {
    const { user } = await openWorkflow({ client: restoredClient() });
    await waitFor(() => {
      expect(switchButton()).toHaveTextContent('Turn on…');
    });
    expect(screen.getByText(/^Revision 3, saved/u)).toBeDefined();
    await user.click(screen.getByText('Earlier revisions'));
    await expect(screen.findByText('Revision 3 is the saved one.')).resolves.toBeDefined();
  });

  it('asks from Details too', async () => {
    await openWorkflow({ at: '/p/MMR?tab=details', client: restoredClient() });
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Workflow' })).toHaveTextContent(/Off\./u);
    });
  });

  it('still shows the snapshot offline', async () => {
    const client = restoredClient();
    onlineManager.setOnline(false);
    await openWorkflow({ client });
    expect(switchButton()).toHaveTextContent('Turn off…');
    expect(switchButton()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(/^Revision 2, saved/u)).toBeDefined();
  });
});

describe('the workflow page', () => {
  it('lists the nine steps in order under their stages, off, with what the project sets', async () => {
    await openWorkflow();
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Plan',
      'Build',
      'Close',
    ]);
    const names = [
      'Triage',
      'Shape',
      'Work together',
      'Groom',
      'Pick up',
      'Implement',
      'Review',
      'Deliver',
      'Close',
    ];
    const steps = [...document.querySelectorAll('h3')].map((each) => each.textContent);
    expect(steps.map((text) => names.find((name) => text.startsWith(name)))).toEqual(names);
    expect(screen.getByText('Off')).toBeDefined();
    expect(screen.getByText('Revision 2, saved 22 December')).toBeDefined();
    expect(screen.getByText('3 set by this project')).toBeDefined();
    expect(within(step('Triage')).getByText('Default')).toBeDefined();
    expect(within(step('Review')).getByText('Set by project')).toBeDefined();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('Preview', { selector: 'button' })).toBeNull();
  });

  it('keeps an edit while steps close and open, and the instructions while the method switches', async () => {
    const { user } = await openWorkflow();
    await user.click(step('Review'));
    await user.click(screen.getByText('Replacement', { selector: '[role="radio"] *' }));
    await fill(
      user,
      screen.getByLabelText('Replacement skill', { selector: 'input, textarea' }),
      'console-review',
    );
    await user.click(screen.getByText('Default', { selector: '[role="radio"] *' }));
    expect(
      screen.getByLabelText(/^Extra instructions/u, { selector: 'input, textarea' }),
    ).toHaveValue('Check a phone.');
    await user.click(screen.getByText('Replacement', { selector: '[role="radio"] *' }));
    await user.click(step('Review'));
    await user.click(step('Review'));
    expect(screen.getByLabelText('Replacement skill', { selector: 'input, textarea' })).toHaveValue(
      'console-review',
    );
    expect(screen.getByText('1 change')).toBeDefined();
    expect(saveWorkflow).not.toHaveBeenCalled();
  });

  it('puts one change back and clears an override to its default', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'gpt-6.2-sol');
    await user.click(step('Deliver'));
    await user.click(screen.getByRole('button', { name: 'Use the default for who merges' }));
    await preview(user);
    expect(within(sheet()).getByRole('radio', { name: 'Changes 2' })).toBeDefined();
    await user.click(within(sheet()).getByRole('button', { name: 'Put back Review, Judge model' }));
    await user.click(saveButton());
    await waitFor(() => {
      expect(saveWorkflow).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(saveWorkflow).mock.calls[0]?.[0].data.settings.fields).toMatchObject({
      judge_model: 'gpt-6.1-sol',
      merge_owner: null,
    });
  });

  it('shows both layouts, and no marks, when only the layout of the instructions changed', async () => {
    const { user } = await openWorkflow();
    await user.click(step('Review'));
    const field = screen.getByLabelText(/^Extra instructions/u, { selector: 'input, textarea' });
    await user.clear(field);
    await fill(user, field, 'Check a\n\nphone.');
    expect(screen.queryByRole('list', { name: 'Marks' })).toBeNull();
    await preview(user);
    expect(layouts()).toEqual(['Check a phone.', 'Check a\n\nphone.']);
    expect(within(sheet()).getByText(/^Only the layout changed\./u)).toBeDefined();
    expect(sheet().querySelector('ins, del')).toBeNull();
    expect(within(sheet()).queryByRole('list', { name: 'Marks' })).toBeNull();
    await user.click(within(sheet()).getByRole('radio', { name: 'Whole workflow' }));
    expect(layouts()).toEqual(['Check a phone.', 'Check a\n\nphone.']);

    // Beside a change of words, the key is back for those marks.
    await user.keyboard('{Escape}');
    await sheetGone();
    await judge(user, 'gpt-6.2-sol');
    await preview(user);
    expect(within(sheet()).getByRole('list', { name: 'Marks' })).toBeDefined();
  });

  it('returns focus to Preview after the bar has led to a fault', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'gpt 6');
    await user.click(screen.getByText('Open Review'));
    expect(step('Review')).toHaveFocus();
    await preview(user);
    await user.keyboard('{Escape}');
    await sheetGone();
    expect(screen.getByText('Preview', { selector: 'button' })).toHaveFocus();
  });

  it('offers one Undo at a time, for the last thing done to the draft', async () => {
    const { user } = await openWorkflow();
    await user.click(screen.getByText('Use all defaults'));
    await user.click(await screen.findByText('Cancel'));
    await screen.findByText('Draft discarded. Nothing was saved.');
    await waitFor(() => {
      expect(screen.getAllByText('Undo')).toHaveLength(1);
    });
    await user.click(screen.getByText('Undo'));
    await expect(screen.findByText('3 changes')).resolves.toBeDefined();
  });

  it('cancels without a write, and Undo brings the draft back', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'gpt-6.2-sol');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Preview', { selector: 'button' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await expect(screen.findByText('1 change')).resolves.toBeDefined();
    expect(saveWorkflow).not.toHaveBeenCalled();
  });

  it('holds the save on a model ID no provider could give, and leads to it', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'gpt 6');
    await preview(user);
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
    await user.click(saveButton());
    expect(saveWorkflow).not.toHaveBeenCalled();
    await user.click(within(sheet()).getByRole('button', { name: 'Open Review' }));
    await sheetGone();
    expect(screen.getByLabelText(/^Judge model/u, { selector: 'input, textarea' })).toBeInvalid();
  });

  it('suggests each T3 model once with its providers, and keeps an ID T3 does not list', async () => {
    vi.mocked(t3Catalog).mockResolvedValue(
      connectedCatalog([reachableSystem({ providers: [provider('Claude'), provider('Bare')] })]),
    );
    const { user } = await openWorkflow();
    await user.click(step('Review'));
    const field = await screen.findByRole('combobox', { name: /^Judge model/u });
    expect(field).toHaveValue('gpt-6.1-sol');
    expect(screen.getByText('T3 doesn’t list this ID now. It saves as typed.')).toBeDefined();
    await user.click(
      screen.getAllByRole('button', { name: 'Show models T3 lists' })[1] as HTMLElement,
    );
    const options = await screen.findAllByRole('option');
    expect(options.map((each) => each.textContent)).toEqual(['claude-opus-5-6Claude, Bare']);
    await user.click(options[0] as HTMLElement);
    expect(field).toHaveValue('claude-opus-5-6');
    await user.clear(field);
    await user.type(field, 'my-own-model');
    await user.tab();
    expect(field).toHaveValue('my-own-model');
  });

  it('keeps the draft while the operator is on Details, which says what is saved', async () => {
    const { user, view } = await openWorkflow();
    await judge(user, 'mine');
    await user.click(screen.getByRole('link', { name: '← Details' }));
    const section = await screen.findByRole('region', { name: 'Workflow' });
    expect(section).toHaveTextContent('Off. This project sets 3 choices. The rest are defaults.');
    await user.click(within(section).getByRole('link', { name: 'Open workflow' }));
    await expect(screen.findByText('1 change')).resolves.toBeDefined();
    expect(view.router.state.location.pathname).toBe('/p/MMR/workflow');
  });
});
