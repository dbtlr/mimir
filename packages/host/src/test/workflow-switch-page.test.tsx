import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveWorkflow, setWorkflowEnabled, workflow } from '../api/fns/workflow';
import { workflowSettings, workflowView } from './workflow-fixtures';
import {
  commitButton,
  endWorkflowPage,
  judge,
  newest,
  openWorkflow,
  preview,
  push,
  restoreTo,
  review,
  reviewGone,
  reviewSheet,
  saveButton,
  serveWorkflowPage,
  sheet,
  sheetGone,
  switchButton,
  switchTo,
} from './workflow-page-fixtures';

/*
 * `/p/KEY/workflow`: turning the workflow on and off after reading what that
 * does. What one press can end as is in workflow-switch.test.ts; layout, focus
 * and a real host are proved in e2e/workflow-switch.test.ts.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/workflow');
vi.mock('../api/fns/t3');
// The pause after a stale answer is a clock's; only the case about it keeps it.
const pause = vi.hoisted(() => ({ ms: 0 }));
vi.mock('../components/patterns/feed/double-press', async (load) => ({
  ...(await load<object>()),
  get DOUBLE_PRESS_MS() {
    return pause.ms;
  },
}));

beforeEach(serveWorkflowPage);
afterEach(() => {
  pause.ms = 0;
  endWorkflowPage();
});

/** What each step of the review's settings says, by its name. */
const facts = (within_: HTMLElement) =>
  Object.fromEntries(
    [...within_.querySelectorAll('dt')].map((term) => [
      term.textContent,
      [...(term.nextElementSibling?.children ?? [])].map((line) => line.textContent),
    ]),
  );
const effects = () =>
  within(reviewSheet())
    .getAllByRole('listitem')
    .map((each) => each.textContent.replaceAll(/\s/gu, ' '));

describe('turning the workflow on', () => {
  it('shows what the saved revision sets and does, then switches once and keeps the draft', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    const shown = await review(user);
    expect(shown).toHaveAccessibleDescription('Revision 2, saved 22 December.');
    expect(within(shown).getByRole('region', { name: 'What revision 2 sets' })).toBeDefined();
    expect(facts(shown)).toEqual({
      Deliver: ['Merges: Agent, when green'],
      Review: ['Instructions: Check a phone.', 'Judge model: gpt-6.1-sol'],
    });
    expect(effects()).toEqual([
      'Agents use revision 2 for each step they start from now on. A step already under way finishes as it began.',
      'A task needs your approval and your go-ahead before an agent starts it. Turning this on gives neither.',
      'Review pauses if no authorized provider offers gpt-6.1-sol.',
      'The agent merges only where you agree to that.',
      'A later save applies to steps that haven’t started.',
    ]);
    expect(within(shown).getByText('Your unsaved change stays in the draft.')).toBeDefined();
    expect(setWorkflowEnabled).not.toHaveBeenCalled();

    await user.click(within(shown).getByRole('button', { name: 'Turn on with revision 2' }));
    await reviewGone();
    expect(vi.mocked(setWorkflowEnabled).mock.calls).toEqual([
      [{ data: { enabled: true, generation: 0, project: 'MMR', revision: 2, version: 'v2' } }],
    ]);
    expect(screen.getByText('On')).toBeDefined();
    expect(switchButton()).toHaveTextContent('Turn off…');
    expect(screen.getByText('1 change')).toBeDefined();
    expect(screen.getByText('Agents still use revision 2.')).toBeDefined();
    expect(saveWorkflow).not.toHaveBeenCalled();
  });

  it('turns on the defaults before anything is saved', async () => {
    restoreTo([]);
    const { user } = await openWorkflow();
    const shown = await review(user);
    expect(shown).toHaveAccessibleDescription('Nothing saved yet. Every choice is a default.');
    expect(within(shown).queryByRole('region', { name: /^What/u })).toBeNull();
    expect(effects()[0]).toMatch(/^Agents use the defaults for each step/u);
    await user.click(within(shown).getByRole('button', { name: 'Turn on with the defaults' }));
    await reviewGone();
    expect(newest()).toMatchObject({ enabled: true, revision: 0 });
  });

  it('names each skill and model a step would wait for', async () => {
    push(
      workflowSettings({
        fields: { judge_model: 'judge-1', reviewer_model: 'reviewer-2' },
        steps: { implement: { skill: 'build-it' }, review: { skill: 'review-it' } },
      }),
    );
    const { user } = await openWorkflow();
    await review(user);
    expect(effects()).toEqual(
      expect.arrayContaining([
        'Implement pauses if an agent can’t find build-it.',
        'Review pauses if an agent can’t find review-it or no authorized provider offers reviewer-2 for the reviewer or judge-1 for the Judge.',
      ]),
    );
    expect(effects()).not.toContain('The agent merges only where you agree to that.');
  });
});

describe('turning the workflow off', () => {
  it('says what stays, and keeps the revision and the draft', async () => {
    switchTo(true);
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    const shown = await review(user);
    expect(shown).toHaveAccessibleDescription('Agents use revision 2 now.');
    expect(within(shown).queryByRole('region', { name: /^What/u })).toBeNull();
    expect(effects()).toEqual([
      'A step under way finishes with the settings it started with, even if another agent takes it over. Later steps follow the project’s ordinary process.',
      'Mimir stops requiring your approval and go-ahead before a task starts.',
      'Approvals, holds and merge limits you’ve already set still stand. Nothing is merged or restarted.',
      'Revision 2 stays saved, and your draft stays as it is.',
    ]);
    await user.click(within(shown).getByRole('button', { name: 'Turn off' }));
    await reviewGone();
    expect(newest()).toMatchObject({ enabled: false, revision: 2 });
    expect(screen.getByText('Off')).toBeDefined();
    expect(screen.getByText('1 change')).toBeDefined();
  });

  it('refuses a stale press too, and shows what changed', async () => {
    switchTo(true);
    const { user } = await openWorkflow();
    await review(user);
    push(workflowSettings({ fields: { merge_owner: 'agent', task_merge_method: 'rebase' } }));
    await user.click(commitButton());
    const banner = await within(reviewSheet()).findByRole('region', {
      name: 'Revision 3 was saved while you were reading',
    });
    expect(banner).toHaveTextContent(
      'Nothing was switched. The workflow is still on. Revision 3 changes 3 choices.',
    );
    expect(facts(banner)).toEqual({
      Deliver: ['One task: Rebase'],
      Review: ['Instructions: None', 'Judge model: The agent picks'],
    });
    expect(newest().enabled).toBe(true);
  });
});

describe('a press that does not switch', () => {
  it('shows a newer revision, takes no second press meant for the old one, and then switches over the new', async () => {
    const { user } = await openWorkflow();
    await review(user);
    push(workflowSettings({ fields: { merge_owner: 'agent', task_merge_method: 'rebase' } }));
    pause.ms = 60_000;
    await user.click(commitButton());
    await within(reviewSheet()).findByRole('region', { name: /^Revision 3 was saved/u });
    expect(within(reviewSheet()).getByText('What revision 3 sets')).toBeDefined();
    await waitFor(() => {
      expect(commitButton()).toHaveTextContent('Turn on with revision 3');
    });
    await user.click(commitButton());
    expect(setWorkflowEnabled).toHaveBeenCalledTimes(1);

    pause.ms = 0;
    await user.click(commitButton());
    await reviewGone();
    expect(vi.mocked(setWorkflowEnabled).mock.calls[1]?.[0].data).toMatchObject({
      revision: 3,
      version: 'v3',
    });
    expect(newest().enabled).toBe(true);
  });

  it('keeps what is being read while the page reads a newer revision behind it', async () => {
    const { client, user } = await openWorkflow();
    await review(user);
    push(workflowSettings());
    await act(() => client.invalidateQueries({ queryKey: ['workflow', 'MMR'] }));
    await screen.findByText(/^Revision 3, saved/u);
    expect(within(reviewSheet()).getByText('What revision 2 sets')).toBeDefined();
    await user.click(commitButton());
    await within(reviewSheet()).findByRole('region', { name: /^Revision 3 was saved/u });
    expect(newest().enabled).toBe(false);
  });

  it('tells a restored board, and a switch there and back, from a newer save', async () => {
    const { user } = await openWorkflow();
    await review(user);
    restoreTo([workflowView(2, workflowSettings(), { version: 'restored' })]);
    await user.click(commitButton());
    await within(reviewSheet()).findByRole('region', {
      name: 'Revision 2 is not the one you opened',
    });
    switchTo(true);
    switchTo(false);
    await user.click(commitButton());
    const banner = await within(reviewSheet()).findByRole('region', {
      name: 'The workflow was switched while you were reading',
    });
    expect(banner).toHaveTextContent(
      'It was turned on and off again. Your press switched nothing.',
    );
  });

  it('says a switch another window had made was already made', async () => {
    const { user } = await openWorkflow();
    await review(user);
    switchTo(true);
    await user.click(commitButton());
    await reviewGone();
    expect(screen.getByText(/^The workflow was already/u)).toHaveTextContent(
      'The workflow was already on.',
    );
    expect(switchButton()).toHaveTextContent('Turn off…');
  });

  it('holds the sheet while the press is out, and says so', async () => {
    const { user } = await openWorkflow();
    await review(user);
    const answer = Promise.withResolvers<undefined>();
    vi.mocked(setWorkflowEnabled).mockImplementationOnce(async () => {
      await answer.promise;
      return switchTo(true);
    });
    await user.click(commitButton());
    await within(reviewSheet()).findByText('Turning on with revision 2.');
    expect(commitButton()).toHaveTextContent('Turning on…');
    await user.keyboard('{Escape}');
    expect(reviewSheet()).toBeDefined();
    answer.resolve(undefined);
    await reviewGone();
    expect(setWorkflowEnabled).toHaveBeenCalledTimes(1);
  });

  it('reads the host after a lost answer: still off, then landed', async () => {
    const { user } = await openWorkflow();
    await review(user);
    vi.mocked(setWorkflowEnabled).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(commitButton());
    await within(reviewSheet()).findByText(
      'The host didn’t answer. A new read shows the workflow is still off. You can try again.',
    );
    expect(setWorkflowEnabled).toHaveBeenCalledTimes(1);

    vi.mocked(setWorkflowEnabled).mockImplementationOnce(async () => {
      switchTo(true);
      throw new TypeError('Failed to fetch');
    });
    await user.click(commitButton());
    await reviewGone();
    expect(setWorkflowEnabled).toHaveBeenCalledTimes(2);
    expect(screen.getByText('On')).toBeDefined();
  });

  it('keeps saying the workflow may be on when the connection drops under a press', async () => {
    const { user } = await openWorkflow();
    await review(user);
    vi.mocked(setWorkflowEnabled).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.mocked(workflow).mockRejectedValue(new TypeError('Failed to fetch'));
    await user.click(commitButton());
    await within(reviewSheet()).findByText(/so the workflow may be on\./u);
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(within(reviewSheet()).getByRole('status')).toHaveTextContent(
      'You’re offline. The host didn’t answer your last press, so the workflow may be on. Nothing will be sent when you reconnect.',
    );
  });

  it('sends nothing offline, in the sheet or from the page, and nothing on reconnect', async () => {
    const { user } = await openWorkflow();
    await review(user);
    act(() => {
      onlineManager.setOnline(false);
    });
    const note =
      'You’re offline. The workflow was off at the last sync. Nothing will be sent when you reconnect.';
    expect(within(reviewSheet()).getByRole('status')).toHaveTextContent(note);
    await user.click(commitButton());
    await user.keyboard('{Escape}');
    await reviewGone();
    expect(switchButton()).toHaveAttribute('aria-disabled', 'true');
    expect(switchButton()).toHaveAccessibleDescription(note);
    await user.click(switchButton());
    expect(screen.queryByText('Turn on the workflow')).toBeNull();
    act(() => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => {
      expect(switchButton()).not.toHaveAttribute('aria-disabled');
    });
    expect(setWorkflowEnabled).not.toHaveBeenCalled();
  });
});

describe('editing while the workflow is on', () => {
  it('says when a save reaches agents, and a save leaves the workflow on', async () => {
    switchTo(true);
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    expect(
      within(sheet()).getByText('Revision 3. Agents use it for steps they start after you save.'),
    ).toBeDefined();
    expect(within(sheet()).getByRole('heading', { name: 'Once you save this' })).toBeDefined();
    await user.click(saveButton());
    await sheetGone();
    expect(
      screen.getByText(/Agents use it for steps they start from now on\.$/u),
    ).toHaveTextContent('Revision 3 saved.');
    expect(newest()).toMatchObject({ enabled: true, generation: 1, revision: 3 });
    expect(setWorkflowEnabled).not.toHaveBeenCalled();
  });

  it('saves a draft opened before the switch, over the same revision', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await review(user);
    await user.click(commitButton());
    await reviewGone();
    await preview(user);
    await user.click(saveButton());
    await sheetGone();
    // The draft was opened over generation 0; this preview showed generation 1.
    expect(vi.mocked(saveWorkflow).mock.calls[0]?.[0].data).toMatchObject({
      generation: 1,
      revision: 2,
      version: 'v2',
    });
    expect(newest()).toMatchObject({ enabled: true, revision: 3 });
  });
});

/** The generation each save named, in order. */
const generationsSaved = () =>
  vi.mocked(saveWorkflow).mock.calls.map(([{ data }]) => data.generation);
const bannerNamed = (name: string) => within(sheet()).findByRole('region', { name });
const held = 'Read what changed above, then continue.';

describe('a workflow switched while its preview is open', () => {
  it.each([
    [
      'on',
      false,
      'Agents use revision 3 for steps they start after you save.',
      'Revision 3. Agents use it for steps they start after you save.',
    ],
    [
      'off',
      true,
      'If you save now, the workflow stays off.',
      'Revision 3. The workflow stays off.',
    ],
  ])(
    'refuses a save that would land with it turned %s, keeps the draft, and saves once the operator continues',
    async (word, before, says, context) => {
      switchTo(before);
      const { user } = await openWorkflow();
      await judge(user, 'mine');
      await preview(user);
      switchTo(!before);
      await user.click(saveButton());
      const banner = await bannerNamed(`The workflow was turned ${word} while you were reading`);
      expect(banner).toHaveTextContent(
        `Nothing you did was saved, and your draft is still here. ${says}`,
      );
      await waitFor(() => {
        expect(banner).toHaveFocus();
      });
      expect(sheet()).toHaveAccessibleDescription(context);
      expect(newest().revision).toBe(2);
      expect(within(sheet()).getByRole('status')).toHaveTextContent(held);
      await user.click(saveButton());
      expect(saveWorkflow).toHaveBeenCalledTimes(1);

      await user.click(
        within(banner).getByRole('button', { name: `Continue with the workflow ${word}` }),
      );
      expect(banner).toHaveFocus();
      expect(within(banner).queryByRole('button')).toBeNull();
      expect(saveWorkflow).toHaveBeenCalledTimes(1);
      await user.click(saveButton());
      await sheetGone();
      const { generation } = newest();
      expect(generationsSaved()).toEqual([generation - 1, generation]);
      expect(newest()).toMatchObject({ enabled: !before, revision: 3 });
      expect(newest().settings.fields.judge_model).toBe('mine');
    },
  );

  it('holds the save when a poll brings the switch in, and again when it is switched back', async () => {
    const { client, user } = await openWorkflow();
    const poll = () => act(() => client.invalidateQueries({ queryKey: ['workflow', 'MMR'] }));
    await judge(user, 'mine');
    await preview(user);
    vi.mocked(saveWorkflow).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(saveButton());
    await within(sheet()).findByText(/^Not saved\. The host didn’t answer/u);
    vi.mocked(saveWorkflow).mockClear();
    switchTo(true);
    await poll();
    const on = await bannerNamed('The workflow was turned on while you were reading');
    expect(on).not.toHaveFocus();
    await user.click(saveButton());
    expect(saveWorkflow).not.toHaveBeenCalled();
    await user.click(within(on).getByRole('button', { name: 'Continue with the workflow on' }));
    switchTo(false);
    await poll();
    const off = await bannerNamed('The workflow was turned off while you were reading');
    await user.click(saveButton());
    expect(saveWorkflow).not.toHaveBeenCalled();
    await user.click(within(off).getByRole('button', { name: 'Continue with the workflow off' }));
    await user.click(saveButton());
    await sheetGone();
    expect(generationsSaved()).toEqual([2]);
    expect(newest()).toMatchObject({ enabled: false, revision: 3 });
  });

  it('asks again after a switch there and back, though the effect is the same', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    switchTo(true);
    switchTo(false);
    await user.click(saveButton());
    await expect(
      bannerNamed('The workflow was switched while you were reading'),
    ).resolves.toHaveTextContent('It was turned on and off again.');
    expect(newest().revision).toBe(2);
    expect(within(sheet()).getByRole('status')).toHaveTextContent(held);
  });

  it('takes no press meant for what stood where Continue appears', async () => {
    pause.ms = 60_000;
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    switchTo(true);
    await user.click(saveButton());
    await user.click(
      await within(sheet()).findByRole('button', { name: 'Continue with the workflow on' }),
    );
    expect(within(sheet()).getByRole('status')).toHaveTextContent(held);
  });

  it('asks for both when newer settings were saved as well', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    push(workflowSettings({ fields: { judge_model: 'theirs' } }));
    switchTo(true);
    await user.click(saveButton());
    const newer = await bannerNamed('Revision 3 was saved while you were editing');
    await user.click(within(newer).getByRole('radio', { name: 'mine' }));
    expect(within(sheet()).getByRole('status')).toHaveTextContent(held);
    await user.click(
      within(sheet()).getByRole('button', { name: 'Continue with the workflow on' }),
    );
    await user.click(saveButton());
    await sheetGone();
    expect(generationsSaved()).toEqual([0, 1]);
    expect(newest()).toMatchObject({ enabled: true, revision: 4 });
  });

  it('takes a preview opened again as a reading of what stands now', async () => {
    const { user } = await openWorkflow();
    await judge(user, 'mine');
    await preview(user);
    switchTo(true);
    await user.click(saveButton());
    await bannerNamed('The workflow was turned on while you were reading');
    await user.keyboard('{Escape}');
    await sheetGone();
    expect(screen.getByText('1 change')).toBeDefined();
    await preview(user);
    expect(sheet()).toHaveAccessibleDescription(
      'Revision 3. Agents use it for steps they start after you save.',
    );
    expect(within(sheet()).queryByRole('region', { name: /^The workflow was/u })).toBeNull();
    await user.click(saveButton());
    await sheetGone();
    expect(generationsSaved()).toEqual([0, 1]);
    expect(newest().revision).toBe(3);
  });
});
