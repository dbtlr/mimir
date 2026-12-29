import { MimirError } from '@mimir/contract';
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { depend, getNode, undepend } from '../api/fns/nodes';
import { create } from '../api/fns/shell';
import {
  cycleRefusal,
  depRows,
  depsBox,
  fill,
  lostResponse,
  renderSheet,
  savedTasks,
  sheetReady,
} from './authoring-sheet-fixtures';
import { serveBrowse } from './browse-fns';
import { serveNodes } from './node-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

beforeEach(() => {
  serveBrowse({ tasks: depRows });
});

afterEach(() => {
  vi.clearAllMocks();
});

const retryButton = () => screen.findByRole('button', { name: 'Retry deps' });

async function choose(user: UserEvent, id: string) {
  await fill(user, depsBox(), 'auth');
  await user.click(await screen.findByRole('option', { name: new RegExp(id) }));
}

/**
 * New task saved as MMR-99, its write of MMR-40 failed with `failure`, the host
 * now holding `held`, and the MMR-40 chip taken off before any retry.
 */
async function droppedAfter(user: UserEvent, failure: Error, held: string[]) {
  const { onOpenChange } = await renderSheet();
  vi.mocked(depend).mockRejectedValueOnce(failure);
  await sheetReady();
  await fill(user, screen.getByLabelText('Title'), 'Wire auth');
  await choose(user, 'MMR-40');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await retryButton();
  serveNodes({ nodes: savedTasks({ 'MMR-99': held }) });
  await user.click(screen.getByRole('button', { name: 'Remove MMR-40' }));
  vi.mocked(depend).mockClear();
  vi.mocked(getNode).mockClear();
  toast.error.mockClear();
  return onOpenChange;
}

describe('Retry deps after a dependency is taken off (MMR-1043)', () => {
  it('removes the one this sheet may have written, with no chips left, and keeps one another edit added', async () => {
    const user = userEvent.setup();
    const onOpenChange = await droppedAfter(user, lostResponse(), ['MMR-40', 'MMR-7']);

    await user.click(await retryButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    expect(undepend).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
    expect(depend).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
  });

  it('leaves a dependency the host refused from this sheet, which only another edit can have added', async () => {
    const user = userEvent.setup();
    const onOpenChange = await droppedAfter(user, cycleRefusal(), ['MMR-40']);

    await user.click(await retryButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    // Nothing chosen and nothing to undo, so the retry neither reads nor writes.
    expect(getNode).not.toHaveBeenCalled();
    expect(undepend).not.toHaveBeenCalled();
    expect(depend).not.toHaveBeenCalled();
  });

  it('removes before it adds, and never removes again once the host confirmed it', async () => {
    const user = userEvent.setup();
    const onOpenChange = await droppedAfter(user, lostResponse(), ['MMR-40']);
    await choose(user, 'MMR-41');
    vi.mocked(depend).mockRejectedValueOnce(
      new MimirError('validation', 'dependency would create a cycle (MMR-99 → MMR-41)'),
    );

    await user.click(await retryButton());
    // The removal landed, so what failed is the addition, in the addition's words.
    await waitFor(() =>
      expect(depsBox()).toHaveAccessibleDescription(
        'Not added: dependency would create a cycle (MMR-99 → MMR-41).',
      ),
    );
    expect(vi.mocked(undepend).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(depend).mock.invocationCallOrder[0] ?? 0,
    );

    // The host still holds MMR-40: another edit added it back since.
    await user.click(await retryButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(undepend).toHaveBeenCalledOnce();
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-41'] } });
  });

  it('leaves one another edit adds after a retry read that this sheet’s write never landed', async () => {
    const user = userEvent.setup();
    const onOpenChange = await droppedAfter(user, lostResponse(), []);
    await choose(user, 'MMR-41');
    vi.mocked(depend).mockRejectedValueOnce(cycleRefusal());
    await user.click(await retryButton());
    await waitFor(() => expect(depsBox()).toHaveAccessibleDescription(/^Not added: /));

    serveNodes({ nodes: savedTasks({ 'MMR-99': ['MMR-40'] }) });
    await user.click(await retryButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(undepend).not.toHaveBeenCalled();
  });

  it.each([
    {
      error: 'Not removed: MMR-99 is archived.',
      fail: () => {
        vi.mocked(undepend).mockRejectedValueOnce(
          new MimirError('validation', 'MMR-99 is archived'),
        );
      },
      name: 'the host refuses',
      note: "Created MMR-99. Its dependencies weren't updated.",
      said: 'MMR-99 is archived',
    },
    {
      error:
        "Not confirmed: the host didn't answer, so a dependency you removed may still be attached. Retry deps to check.",
      fail: () => {
        vi.mocked(undepend).mockRejectedValueOnce(lostResponse());
      },
      name: 'whose answer is lost',
      note: "Created MMR-99. Its dependencies aren't confirmed.",
      said: "The host didn't confirm MMR-99's dependencies.",
    },
    {
      error:
        "Not confirmed: the host didn't answer, so a dependency you removed may still be attached. Retry deps to check.",
      fail: () => {
        vi.mocked(getNode).mockRejectedValueOnce(lostResponse());
      },
      name: 'whose read is lost',
      note: "Created MMR-99. Its dependencies aren't confirmed.",
      said: "The host didn't confirm MMR-99's dependencies.",
    },
  ])(
    'a removal $name keeps the sheet open, adds nothing, and the next retry finishes both',
    async ({ error, fail, note, said }) => {
      const user = userEvent.setup();
      const onOpenChange = await droppedAfter(user, lostResponse(), ['MMR-40']);
      await choose(user, 'MMR-41');
      fail();

      await user.click(await retryButton());
      await waitFor(() => expect(depsBox()).toHaveAccessibleDescription(error));
      const retry = await retryButton();
      expect(retry).toHaveAccessibleDescription(note);
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(said);
      expect(depend).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();

      await user.click(await retryButton());
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(undepend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
      expect(depend).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-99', on: ['MMR-41'] } });
    },
  );

  it('a connection that drops during the retry sends no removal, on reconnect either, until the next retry', async () => {
    const user = userEvent.setup();
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });
    const onOpenChange = await droppedAfter(user, lostResponse(), ['MMR-40']);
    // The sheet holds its commits offline, so the drop comes after the click: while the task is read.
    const [saved] = savedTasks({ 'MMR-99': ['MMR-40'] });
    vi.mocked(getNode).mockImplementationOnce(async () => {
      onlineManager.setOnline(false);
      return saved!;
    });

    await user.click(await retryButton());
    await waitFor(() =>
      expect(depsBox()).toHaveAccessibleDescription(
        "Not checked: you're offline. Retry deps once you're back online.",
      ),
    );
    const retry = await retryButton();
    expect(retry).toHaveAccessibleDescription("Created MMR-99. Its dependencies aren't confirmed.");
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "You're offline, so the dependencies weren't updated.",
    );

    await act(async () => {
      onlineManager.setOnline(true);
      await Promise.resolve();
    });
    expect(depsBox()).toHaveAccessibleDescription(
      'Not checked while you were offline. Retry deps to check them.',
    );
    expect(undepend).not.toHaveBeenCalled();

    await user.click(await retryButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(undepend).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
  });
});
