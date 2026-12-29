import type { EngineNode, TaskPickup } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { start } from '../api/fns/nodes';
import { answerPickup, pickup } from '../api/fns/pickup';
import { toast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { pickupOf } from './pickup-fixtures';
import type { PickupSpec } from './pickup-fixtures';
import { servePickup } from './pickup-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { serveViews } from './views-fns';

/*
 * A task's agreement on its page: what each standing says and offers, and an
 * answer that is stale, unanswered, or pressed offline. Layout, focus, and the
 * answers over a real board are e2e/task-agreement.test.ts's.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/pickup');
vi.mock('../components/patterns/notice', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/notice')>()),
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

/** How long the answers stay held after a new version is drawn: no time, but where a case is about the pause. */
const pause = vi.hoisted(() => ({ ms: 0 }));
vi.mock('../components/patterns/feed/double-press', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/feed/double-press')>()),
  get DOUBLE_PRESS_MS() {
    return pause.ms;
  },
}));

type Spec = Omit<PickupSpec, 'description' | 'id' | 'title'>;

const OLD = 'Move a booking up to 2 hours before it leaves.';
const NOW = 'Move a booking up to 30 minutes before it leaves.';
const GROUP = { id: 'MMR-d7', others: ['MMR-8', 'MMR-9'], title: 'Self-service bookings' };
const TERMS = { merge_by: 'operator', method: 'squash', target: 'main' };

const task = (over: Partial<EngineNode> = {}) =>
  engineTask({ description: NOW, id: 'MMR-7', status: 'ready', title: 'Move a booking', ...over });

async function open(node: EngineNode, first: TaskPickup | null, after?: Spec) {
  const world = serveNodes({ nodes: [node] });
  const board = servePickup(first, () => pickupOf(node, { version: 'v2', ...after }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderRoute(consoleRoutes, '/p/MMR/7', client);
  await screen.findByRole('heading', { level: 1 });
  return { board, client, world };
}

const banner = (name: string) => screen.findByRole('region', { name });
const press = async (name: string, within_: HTMLElement = document.body) => {
  await userEvent.click(within(within_).getByRole('button', { name }));
};

async function review() {
  await userEvent.click(await screen.findByRole('button', { name: 'Review and approve' }));
  return screen.findByRole('dialog', { name: 'Review and approve' });
}

const sent = () => vi.mocked(answerPickup).mock.calls.map(([{ data }]) => data);

beforeEach(() => {
  pause.ms = 0;
  vi.clearAllMocks();
  onlineManager.setOnline(true);
  serveBrowse();
  serveViews();
  serveShell({
    trees: { MMR: engineTree({ id: 'MMR', status: 'ready', title: 'Mimir', type: 'project' }) },
  });
});

describe('a project whose workflow is off', () => {
  it('keeps Start and shows nothing of an agreement', async () => {
    await open(task(), null);
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledOnce();
    });
    expect(screen.queryByText('Can begin')).toBeNull();
  });
});

describe('what the page says and offers', () => {
  it.each<[string, Spec, string, string[]]>([
    ['Not approved yet', {}, 'Review and approve', ['Not given', 'No', 'You, until you agree']],
    [
      'Changed since you approved it',
      { answer: { authorized: true, description: OLD, merge_by: 'agent' } },
      'Review and approve',
      ['For an earlier version, 21 December', 'No', 'You, until you agree'],
    ],
    [
      'Agreed in an earlier note',
      { legacy: {} },
      'Review and approve',
      ['None recorded. A note from 3 November says you agreed.', 'No'],
    ],
    [
      'Approved, waiting for your go-ahead',
      { answer: { merge_by: 'agent' } },
      'Let it begin',
      ['Given 21 December', 'No', 'An agent, once checks are green, squash into main'],
    ],
    [
      'Approved and free to begin',
      { answer: { authorized: true } },
      'Start',
      ['Yes', 'You, squash into main'],
    ],
    [
      'The group needs a new agreement',
      { answer: {}, changed: ['membership'], group: GROUP },
      'Start',
      ['You, with the group', 'MMR-d7 Self-service bookings, with 2 other tasks'],
    ],
    [
      'Waiting for another approval',
      { answer: {}, group: GROUP, waiting_on: ['MMR-8'] },
      'Start',
      ['It waits until you approve MMR-8'],
    ],
  ])('%s', async (title, spec, action, says) => {
    const node = task();
    await open(node, pickupOf(node, spec));
    const region = await banner(title);
    for (const words of says) {
      expect(region).toHaveTextContent(words);
    }
    const answers = ['Review and approve', 'Let it begin', 'Start'].filter(
      (name) => screen.queryByRole('button', { name }) !== null,
    );
    expect(answers).toEqual([action]);
    // One way in: the header's, or the banner's.
    expect(within(region).queryAllByRole('button')).toHaveLength(
      action === 'Review and approve' ? 0 : 1,
    );
  });

  it('holds Start in More, and says what it waits for', async () => {
    const node = task();
    await open(node, pickupOf(node));
    await screen.findByRole('button', { name: 'Review and approve' });
    await press('More actions for MMR-7');
    const row = await screen.findByRole('button', { name: /^Start/u });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(row).toHaveTextContent('Held: this version isn’t approved');
  });

  it('holds Start where no answer to this task alone can free it, and leads to why', async () => {
    const node = task();
    await open(node, pickupOf(node, { answer: {}, changed: ['terms'], group: GROUP }));
    const region = await banner('The group needs a new agreement');
    const held = screen.getByRole('button', { name: 'Start' });
    expect(held).toHaveAccessibleDescription('Start is held: this version isn’t approved.');
    await userEvent.click(held);
    expect(region).toHaveFocus();
    expect(start).not.toHaveBeenCalled();
  });

  it('leaves work that has started its own actions, and says what an edit holds', async () => {
    const node = task({ lifecycle: 'under_review', status: 'under_review' });
    await open(node, pickupOf(node, { answer: { description: OLD } }));
    const region = await banner('Changed since you approved it');
    expect(region).toHaveTextContent('Stage is held until you approve this version.');
    expect(screen.queryByRole('button', { name: 'Review and approve' })).toBeNull();
    await press('Open agreement', region);
    await screen.findByRole('dialog', { name: 'Review and approve' });
  });

  it('says nothing of a finished task, and asks nothing', async () => {
    const node = task({ lifecycle: 'done', status: 'done' });
    await open(node, pickupOf(node));
    expect(pickup).not.toHaveBeenCalled();
  });
});

describe('approving', () => {
  it('records the text on screen and all three terms, delegating only on a press', async () => {
    const node = task();
    await open(node, pickupOf(node, { proposal: { merge_by: 'agent' } }), { answer: {} });
    const sheet = await review();
    expect(sheet).toHaveTextContent('The project suggests an agent.');
    expect(within(sheet).getByRole('radio', { name: 'Me' })).toBeChecked();
    expect(sheet).toHaveTextContent('You merge, squash into main.');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Agent' }));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Rebase' }));
    const target = within(sheet).getByRole('textbox', { name: 'Target branch' });
    await userEvent.clear(target);
    // Enter in the field answers nothing, and no answer goes without a branch.
    await userEvent.type(target, '{Enter}');
    await press('Approve for later', sheet);
    expect(sheet).toHaveTextContent('Name the branch to merge into.');
    await userEvent.type(target, 'next{Enter}');
    expect(sent()).toEqual([]);
    await press('Approve for later', sheet);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent()).toEqual([
      {
        action: 'approve',
        id: 'MMR-7',
        merge_by: 'agent',
        method: 'rebase',
        target: 'next',
        version: 'v1',
      },
    ]);
    expect(toast.success).toHaveBeenCalledWith('Approved for later. It can’t begin yet.');
    await screen.findByRole('button', { name: 'Let it begin' });
    expect(start).not.toHaveBeenCalled();
  });

  it('can let it begin in the same answer', async () => {
    const node = task();
    await open(node, pickupOf(node), { answer: { authorized: true } });
    await press('Approve and let it begin', await review());
    await banner('Approved and free to begin');
    expect(sent()).toEqual([{ ...TERMS, action: 'approve_and_start', id: 'MMR-7', version: 'v1' }]);
  });

  it('gives the go-ahead alone from the header, naming no terms', async () => {
    const node = task();
    await open(node, pickupOf(node, { answer: {} }), { answer: { authorized: true } });
    await userEvent.click(await screen.findByRole('button', { name: 'Let it begin' }));
    await banner('Approved and free to begin');
    expect(sent()).toEqual([{ action: 'authorize', id: 'MMR-7', version: 'v1' }]);
  });

  it('closing it writes nothing', async () => {
    const node = task();
    await open(node, pickupOf(node));
    const sheet = await review();
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Agent' }));
    await press('Close', sheet);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent()).toEqual([]);
    // Nor does a delegation outlive the sheet it was pressed in.
    expect(within(await review()).getByRole('radio', { name: 'Me' })).toBeChecked();
  });

  it('saves new terms on a task that may begin without taking that back', async () => {
    const node = task();
    await open(node, pickupOf(node, { answer: { authorized: true } }), {
      answer: { authorized: true, merge_by: 'agent' },
    });
    await press('Open agreement', await banner('Approved and free to begin'));
    const sheet = await screen.findByRole('dialog', { name: 'Agreement' });
    expect(within(sheet).getByRole('button', { name: 'Done' })).toBeDefined();
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Agent' }));
    expect(sheet).toHaveTextContent('It keeps its permission to begin.');
    await press('Save merge terms', sheet);
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Merge terms saved.');
    });
    expect(sent()[0]).toMatchObject({ action: 'approve_and_start', merge_by: 'agent' });
  });

  it('shows an old note as evidence, with no delegation read from it', async () => {
    const node = task();
    await open(node, pickupOf(node, { legacy: {} }));
    const sheet = await review();
    const note = within(sheet).getByRole('region', { name: 'What you agreed before' });
    expect(note).toHaveTextContent('Agent squash-merges to main when green.');
    expect(note).toHaveTextContent('The note kept only a fingerprint');
    expect(within(sheet).getByRole('radio', { name: 'Me' })).toBeChecked();
    expect(within(sheet).queryByRole('list', { name: 'Marks' })).toBeNull();
  });
});

describe('a shared agreement', () => {
  it('approves this task alone and offers no terms', async () => {
    const node = task();
    await open(
      node,
      pickupOf(node, { answer: { description: OLD, method: 'rebase' }, group: GROUP }),
      { answer: { method: 'rebase' }, changed: ['group confirmation'], group: GROUP },
    );
    const sheet = await review();
    expect(sheet).toHaveTextContent(
      'This covers MMR-7 alone. The 2 other tasks in Self-service bookings (MMR-d7) keep the approval',
    );
    expect(sheet).toHaveTextContent('Confirm the group again before it merges');
    expect(sheet).toHaveTextContent('You merge the group, rebase into main.');
    expect(within(sheet).queryByRole('radio')).toBeNull();
    await press('Approve for later', sheet);
    await waitFor(() => {
      expect(sent()).toEqual([{ action: 'approve', id: 'MMR-7', version: 'v1' }]);
    });
  });

  it('shows the terms agreed in words, which the approval carries on', async () => {
    const node = task();
    const SAID = 'Test imports and exports separately.';
    const { board } = await open(node, pickupOf(node, { answer: { terms: SAID, title: 'Old' } }));
    const sheet = await review();
    expect(sheet).toHaveTextContent(SAID);
    board.now = pickupOf(node, {
      answer: { terms: 'Test imports separately.', title: 'Old' },
      version: 'v2',
    });
    await press('Approve for later', sheet);
    await within(sheet).findByRole('region', {
      name: 'The agreed terms changed while you were reading',
    });
    expect(within(sheet).getByText('and exports')).toHaveAttribute('data-mark', 'removed');
  });

  it('answers nothing for a group whose own terms moved', async () => {
    const node = task();
    await open(node, pickupOf(node, { answer: {}, changed: ['terms'], group: GROUP }));
    await press('Open agreement', await banner('The group needs a new agreement'));
    const sheet = await screen.findByRole('dialog', { name: 'Agreement' });
    expect(sheet).toHaveTextContent('so it can’t be approved alone');
    expect(within(sheet).queryByRole('button', { name: /^Approve/u })).toBeNull();
  });
});

describe('an answer over another version', () => {
  const NEWER = 'Move a booking up to 45 minutes before it leaves.';

  it('records nothing, keeps the terms chosen, and marks what was just added', async () => {
    const node = task();
    const { board } = await open(node, pickupOf(node, { answer: { description: OLD } }), {});
    const sheet = await review();
    expect(sheet).toHaveTextContent('Marked: changes since the version you approved');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Agent' }));
    board.now = pickupOf(
      { ...node, description: NEWER },
      { answer: { description: OLD }, version: 'v2' },
    );
    await press('Approve and let it begin', sheet);
    const moved = await within(sheet).findByRole('region', {
      name: 'The task changed while you were reading',
    });
    await waitFor(() => {
      expect(moved).toHaveFocus();
    });
    expect(moved).toHaveTextContent('Your merge terms are still here.');
    expect(within(sheet).getByRole('radio', { name: 'Agent' })).toBeChecked();
    expect(within(sheet).getByRole('list', { name: 'Marks' })).toHaveTextContent('Just added');
    expect(within(sheet).getByText('45')).toHaveAttribute('data-mark', 'late');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Approval' }));
    expect(within(sheet).getByRole('list', { name: 'Marks' })).toHaveTextContent('Added');
    expect(sent()).toHaveLength(1);
    // The next press names the version that is now on screen.
    await press('Approve for later', sheet);
    await waitFor(() => {
      expect(sent()[1]).toMatchObject({ merge_by: 'agent', version: 'v2' });
    });
  });

  it('shows terms that moved, and drops the ones chosen over them', async () => {
    const node = task();
    const { board } = await open(node, pickupOf(node, { answer: {} }));
    await press('Open agreement', await banner('Approved, waiting for your go-ahead'));
    const sheet = await screen.findByRole('dialog', { name: 'Agreement' });
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Agent' }));
    board.now = pickupOf(node, { answer: { method: 'rebase' }, version: 'v2' });
    await press('Approve for later', sheet);
    const moved = await within(sheet).findByRole('region', {
      name: 'The merge terms changed while you were reading',
    });
    expect(moved).toHaveTextContent('squash into main');
    expect(moved).toHaveTextContent('rebase into main');
    expect(within(sheet).getByRole('radio', { name: 'Me' })).toBeChecked();
    expect(within(sheet).getByRole('radio', { name: 'Rebase' })).toBeChecked();
  });

  it('takes no second press meant for the version before', async () => {
    const node = task();
    const { board } = await open(node, pickupOf(node));
    const sheet = await review();
    board.now = pickupOf({ ...node, description: NEWER }, { version: 'v2' });
    pause.ms = 600_000;
    await press('Approve for later', sheet);
    await within(sheet).findByRole('region', { name: 'The task changed while you were reading' });
    await press('Approve for later', sheet);
    expect(sent()).toHaveLength(1);
  });

  it('never gives a go-ahead to a version only a background read brought', async () => {
    const node = task();
    const { board, client } = await open(node, pickupOf(node, { answer: {} }));
    await screen.findByRole('button', { name: 'Let it begin' });
    board.now = pickupOf(node, { answer: { merge_by: 'agent' }, version: 'v2' });
    await act(async () => {
      await client.refetchQueries({ queryKey: ['node', 'MMR-7', 'pickup'] });
    });
    await press('Let it begin');
    const sheet = await screen.findByRole('dialog', { name: 'Agreement' });
    expect(sheet).toHaveTextContent('The merge terms changed while you were reading');
    expect(sent()).toEqual([{ action: 'authorize', id: 'MMR-7', version: 'v1' }]);
  });
});

describe('an answer the host never heard', () => {
  it('says it may not be recorded, and keeps the sheet', async () => {
    const node = task();
    await open(node, pickupOf(node));
    const sheet = await review();
    vi.mocked(answerPickup).mockRejectedValueOnce(new Error('network'));
    await press('Approve for later', sheet);
    await within(sheet).findByText(/^The host didn’t answer, so this may not be recorded\./u);
    expect(sent()).toHaveLength(1);
  });

  it('sends nothing offline, and nothing once back', async () => {
    const node = task();
    await open(node, pickupOf(node));
    const sheet = await review();
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(sheet).toHaveTextContent('Nothing is recorded, and nothing will be sent later.');
    await press('Approve for later', sheet);
    await press('Approve and let it begin', sheet);
    await act(async () => {
      onlineManager.setOnline(true);
    });
    expect(sent()).toEqual([]);
  });
});

test('lets nothing begin whose words the page has not shown, and shows them', async () => {
  const words = 'Move a booking up to 45 minutes before it leaves.';
  await open(task({ description: null }), pickupOf(task({ description: words }), { answer: {} }));
  await userEvent.click(await screen.findByRole('button', { name: 'Let it begin' }));
  const sheet = await screen.findByRole('dialog', { name: 'Agreement' });
  within(sheet).getByRole('region', { name: 'The task changed while you were reading' });
  expect(within(sheet).getByText(words)).toHaveAttribute('data-mark', 'late');
  expect(sent()).toEqual([]);
});
