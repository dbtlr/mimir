import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveWorkflow, workflow } from '../api/fns/workflow';
import { workflowSettings, workflowView } from './workflow-fixtures';
import {
  endWorkflowPage,
  judge,
  newest,
  openWorkflow,
  preview,
  push,
  restoreTo,
  revisionAt,
  saveButton,
  serveWorkflowPage,
  sheet,
  sheetGone,
  step,
} from './workflow-page-fixtures';

/*
 * `/p/KEY/workflow`: the preview's one save, and what the page does when it does
 * not land. The save's own rules are in workflow-save.test.ts.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/workflow');
vi.mock('../api/fns/t3');

beforeEach(serveWorkflowPage);
afterEach(endWorkflowPage);

describe('saving a workflow', () => {
  it('previews without a write, then saves the whole draft once and reads it back', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'gpt-6.2-sol');
    await user.click(screen.getByLabelText('Clear extra instructions for Review'));
    await preview(user);
    expect(within(sheet()).getByText('Revision 3. The workflow stays off.')).toBeDefined();
    expect(within(sheet()).getByText('gpt-6.2-sol', { selector: 'ins *' })).toBeDefined();
    expect(saveWorkflow).not.toHaveBeenCalled();

    vi.mocked(workflow).mockClear();
    await user.click(saveButton());
    await sheetGone();
    expect(vi.mocked(saveWorkflow).mock.calls).toEqual([
      [
        {
          data: {
            project: 'MMR',
            revision: 2,
            settings: workflowSettings({
              fields: { judge_model: 'gpt-6.2-sol', merge_owner: 'agent' },
            }),
            version: 'v2',
          },
        },
      ],
    ]);
    expect(workflow).toHaveBeenCalledWith({ data: { project: 'MMR', revision: 3 } });
    await expect(screen.findByText(/^Revision 3, saved/u)).resolves.toBeDefined();
    expect(screen.queryByText('Preview', { selector: 'button' })).toBeNull();
  });

  it('keeps the draft over a newer save, asks which of two values to keep, and saves over the newer one', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    push(workflowSettings({ fields: { group_merge_method: 'merge', judge_model: 'theirs' } }));
    await preview(user);
    await user.click(saveButton());
    const banner = await within(sheet()).findByRole('region', {
      name: 'Revision 3 was saved while you were editing',
    });
    expect(banner).toHaveTextContent(/Group: Merge commit/u);
    expect(saveWorkflow).toHaveBeenCalledTimes(1);
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');

    await user.click(within(banner).getByRole('radio', { name: 'mine' }));
    await user.click(saveButton());
    await sheetGone();
    const second = vi.mocked(saveWorkflow).mock.calls[1]?.[0].data;
    expect(second).toMatchObject({ revision: 3, version: 'v3' });
    expect(second?.settings.fields).toMatchObject({
      group_merge_method: 'merge',
      judge_model: 'mine',
    });
  });

  it('holds every change to the draft while a save is out, and shows what was sent once it lands', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    const answer = Promise.withResolvers<undefined>();
    vi.mocked(saveWorkflow).mockImplementationOnce(async ({ data }) => {
      await answer.promise;
      return push(data.settings);
    });
    await user.click(saveButton());
    await screen.findByText('Saving…');
    const putBack = within(sheet()).getByRole('button', { name: 'Put back Review, Judge model' });
    expect(putBack).toBeDisabled();
    await user.click(putBack);
    expect(within(sheet()).getByText('mine', { selector: 'ins *' })).toBeDefined();

    answer.resolve(undefined);
    await sheetGone();
    expect(newest().settings.fields.judge_model).toBe('mine');
    await user.click(step('Review'));
    expect(screen.getByLabelText(/^Judge model/u, { selector: 'input, textarea' })).toHaveValue(
      'mine',
    );
    expect(screen.queryByText('Preview', { selector: 'button' })).toBeNull();
  });

  it('holds the choice between two versions while a save is out, and gives it back when the save fails', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    push(workflowSettings({ fields: { judge_model: 'theirs' } }));
    await preview(user);
    await user.click(saveButton());
    await user.click(await within(sheet()).findByRole('radio', { name: 'mine' }));
    const answer = Promise.withResolvers<never>();
    vi.mocked(saveWorkflow).mockImplementationOnce(async () => answer.promise);
    await user.click(saveButton());
    await screen.findByText('Saving…');
    const theirs = within(sheet()).getByRole('radio', { name: 'theirs' });
    await user.click(theirs);
    expect(theirs).not.toBeChecked();
    expect(within(sheet()).getByRole('radio', { name: 'mine' })).toBeChecked();

    answer.reject(new TypeError('Failed to fetch'));
    await within(sheet()).findByText(/^Not saved\. The host didn’t answer/u);
    await waitFor(() => {
      expect(
        within(sheet()).getByRole('button', { name: 'Put back Review, Judge model' }),
      ).toBeEnabled();
    });
    await user.click(theirs);
    expect(theirs).toBeChecked();
    expect(within(sheet()).getByText('Nothing has changed.')).toBeDefined();
  });

  it('withdraws the Undo of the draft it is saving', async () => {
    const { user } = await openWorkflow();
    await user.click(screen.getByText('Use all defaults'));
    await screen.findByText('Undo');
    await preview(user);
    const answer = Promise.withResolvers<undefined>();
    vi.mocked(saveWorkflow).mockImplementationOnce(async ({ data }) => {
      await answer.promise;
      return push(data.settings);
    });
    await user.click(saveButton());
    await screen.findByText('Saving…');
    await waitFor(() => {
      expect(screen.queryByText('Undo')).toBeNull();
    });
    answer.resolve(undefined);
    await sheetGone();
    expect(newest().settings).toEqual(workflowSettings());
  });

  it.each([
    ['Operator (default)', null],
    ['Operator (project)', 'operator'],
  ])(
    'tells the default from the same choice set by the project, and keeps “%s”',
    async (name, kept) => {
      const { user } = await openWorkflow();
      await judge(user, 'mine');
      await user.click(step('Deliver'));
      await user.click(screen.getByRole('button', { name: 'Use the default for who merges' }));
      const { fields, steps } = newest().settings;
      push({ fields: { ...fields, merge_owner: 'operator' }, steps });
      await preview(user);
      await user.click(saveButton());
      const choice = await within(sheet()).findByRole('radiogroup', {
        name: 'Which Deliver, Merges to keep',
      });
      expect(
        within(choice)
          .getAllByRole('radio')
          .map((radio) => radio.closest('label')?.textContent),
      ).toEqual(['Operator (default)Your draft', 'Operator (project)Revision 3']);
      const change = within(sheet()).getByRole('region', { name: 'Deliver' });
      expect(change.querySelector('del')).toHaveTextContent('Operator (project)');
      expect(change.querySelector('ins')).toHaveTextContent('Operator (default)');

      await user.click(within(choice).getByRole('radio', { name }));
      await user.click(saveButton());
      await sheetGone();
      expect(newest().revision).toBe(4);
      expect(newest().settings.fields.merge_owner).toBe(kept);
    },
  );

  it('says a restored board is not a newer save', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    restoreTo([workflowView(2, workflowSettings(), { version: 'restored' })]);
    await preview(user);
    await user.click(saveButton());
    await expect(
      within(sheet()).findByRole('region', {
        name: 'Revision 2 is not the one you opened',
      }),
    ).resolves.toBeDefined();
  });

  it('keeps the draft when no answer comes, and sends again only on the next press', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    vi.mocked(saveWorkflow).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(saveButton());
    await expect(
      within(sheet()).findByText(/^Not saved\. The host didn’t answer/u),
    ).resolves.toBeDefined();
    expect(saveWorkflow).toHaveBeenCalledTimes(1);
    await user.click(saveButton());
    await sheetGone();
    expect(newest().settings.fields.judge_model).toBe('mine');
  });

  it('holds the save offline and never replays it on reconnect', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(within(sheet()).getByText(/^You’re offline\./u)).toBeDefined();
    await user.click(saveButton());
    act(() => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => {
      expect(saveButton()).not.toHaveAttribute('aria-disabled');
    });
    expect(saveWorkflow).not.toHaveBeenCalled();
  });

  it('puts an earlier revision in the draft over the newest one', async () => {
    const { user } = await openWorkflow();
    await user.click(screen.getByRole('button', { name: 'Earlier revisions' }));
    const earlier = await screen.findByRole('dialog', { name: 'Earlier revisions' });
    await user.click(
      await within(earlier).findByRole('button', { name: 'Put revision 1 in the draft' }),
    );
    await screen.findByText('Preview', { selector: 'h2' });
    await user.click(saveButton());
    await waitFor(() => {
      expect(saveWorkflow).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(saveWorkflow).mock.calls[0]?.[0].data).toEqual({
      project: 'MMR',
      revision: 2,
      settings: revisionAt(0)?.settings,
      version: 'v2',
    });
  });
});
