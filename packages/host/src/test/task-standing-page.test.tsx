import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, test, vi } from 'vitest';

import { checkTask, exceptTask, guidanceRules, taskGuidance } from '../api/fns/guidance';
import { getNode, start } from '../api/fns/nodes';
import { toast } from '../components/patterns/notice';
import type { TaskGuidance } from '../lib/task-standing';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { ruleChange, ruleRow, taskException, taskGuidanceRead } from './guidance-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { serveViews } from './views-fns';

/*
 * A task's standing where the real host cannot be made to answer so: a read
 * that fails, a start the host refuses, and the rarer texts of the sheet. The
 * page's behavior, focus, and layout are e2e/task-standing.test.ts's.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/guidance');
vi.mock('../components/patterns/notice', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/notice')>()),
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

/** How long the commit stays held after a reading is drawn: no time, but where a case is about the pause. */
const pause = vi.hoisted(() => ({ ms: 0 }));
vi.mock('../components/patterns/feed/double-press', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/feed/double-press')>()),
  get DOUBLE_PRESS_MS() {
    return pause.ms;
  },
}));
/** Longer than a case runs. */
const NEVER_OVER = 600_000;

const OUTDATED = { edited: false, rules_changed: 1, state: 'outdated' } as const;
const EDITED = { edited: true, rules_changed: 0, state: 'outdated' } as const;
const CURRENT = { edited: false, rules_changed: 0, state: 'current' } as const;

const task = (guidance: EngineNode['guidance']) =>
  engineTask({ guidance, id: 'MMR-417', status: 'ready', title: 'Add the SQLite dialect' });

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

async function openTask(node: EngineNode, client = quietClient()) {
  serveNodes({ nodes: [node] });
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/417', client);
  return { router, start: await screen.findByRole('button', { name: 'Start' }) };
}

beforeEach(() => {
  pause.ms = 0;
  onlineManager.setOnline(true);
  serveBrowse();
  serveViews();
  serveShell({
    trees: { MMR: engineTree({ id: 'MMR', status: 'ready', title: 'Mimir', type: 'project' }) },
  });
});

test.each([
  ['1 rule has changed', OUTDATED, taskGuidanceRead(), 'This doesn’t affect it…'],
  [
    'Edited since its check',
    EDITED,
    taskGuidanceRead({ changes: [], edited: true }),
    'It still fits the rules…',
  ],
])(
  '%s: a failed read says so in the banner, and Try again brings the way to clear it',
  async (title, standing, read, clears) => {
    vi.mocked(taskGuidance).mockRejectedValueOnce(new Error('no answer'));
    await openTask(task(standing));
    const banner = await screen.findByRole('region', { name: title });
    await within(banner).findByText('Couldn’t load what changed.');
    expect(within(banner).getAllByRole('button')).toHaveLength(1);

    vi.mocked(taskGuidance).mockResolvedValue(read);
    await userEvent.click(within(banner).getByRole('button', { name: 'Try again' }));

    await within(banner).findByRole('button', { name: clears });
    expect(within(banner).queryByText('Couldn’t load what changed.')).toBeNull();
  },
);

test('while the read is under way, the rules hold their place and the check cannot be cleared', async () => {
  vi.mocked(taskGuidance).mockReturnValue(Promise.withResolvers<TaskGuidance>().promise);
  await openTask(task(OUTDATED));
  const banner = await screen.findByRole('region', { name: '1 rule has changed' });
  expect(within(banner).getByRole('status')).toHaveTextContent('Loading what changed.');
  expect(within(banner).getByRole('button', { name: /affect it/u })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
});

test('a start the host refuses reads the task again, and its Start is then held in place', async () => {
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [], state: 'current' }));
  const { start: button } = await openTask(task(CURRENT));
  vi.mocked(start).mockRejectedValueOnce(new MimirError('conflict', '1 rule changed'));
  vi.mocked(getNode).mockResolvedValue(task(OUTDATED));
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead());

  await userEvent.click(button);

  await screen.findByRole('region', { name: '1 rule has changed' });
  expect(toast.error).toHaveBeenCalledWith('1 rule changed');
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(button).toHaveFocus();
  await userEvent.click(button);
  expect(start).toHaveBeenCalledOnce();
});

test.each([
  ['This doesn’t affect it…', checkTask],
  ['Make an exception…', exceptTask],
])(
  '%s shows and sends one read: the words in it, and never those of the task read beside it',
  async (opens, send) => {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ text: 'old' }));
    await openTask(task(OUTDATED));
    const open = await screen.findByRole('button', { name: opens });
    await waitFor(() => {
      expect(open).not.toHaveAttribute('aria-disabled');
    });
    const standing = Promise.withResolvers<TaskGuidance>();
    vi.mocked(taskGuidance).mockReturnValue(standing.promise);
    vi.mocked(getNode).mockResolvedValue({
      ...task(OUTDATED),
      title: 'Add a dialect nobody checks',
    });

    await userEvent.click(open);

    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Same store.');
    const commit = within(dialog).getAllByRole('button').at(-1)!;
    expect(commit).toHaveAttribute('aria-disabled', 'true');

    standing.resolve(taskGuidanceRead({ text: 'new', title: 'Add the PostgreSQL dialect' }));

    const moved = await within(dialog).findByRole('list', { name: 'What moved' });
    expect(moved).toHaveTextContent('PostgreSQL');
    await waitFor(() => {
      expect(commit).not.toHaveAttribute('aria-disabled');
    });
    expect(dialog).not.toHaveTextContent('nobody checks');
    vi.mocked(send).mockResolvedValue(taskGuidanceRead({ changes: [], state: 'current' }));
    await userEvent.click(commit);
    expect(send).toHaveBeenCalledWith({
      data: expect.objectContaining({ guidance_number: 3, id: 'MMR-417', text: 'new' }),
    });
  },
);

test('a refusal that names nothing on screen still keeps the words and takes the new reading', async () => {
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ text: 'old' }));
  await openTask(task(OUTDATED));
  await userEvent.click(await screen.findByRole('button', { name: 'This doesn’t affect it…' }));
  const dialog = await screen.findByRole('dialog', { name: 'Clear this task to start?' });
  await userEvent.type(within(dialog).getByRole('textbox'), 'Same store.');
  const commit = within(dialog).getByRole('button', { name: 'This doesn’t affect it' });
  await waitFor(() => {
    expect(commit).not.toHaveAttribute('aria-disabled');
  });
  vi.mocked(checkTask).mockRejectedValueOnce(new MimirError('conflict', 'it moved'));
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ text: 'new' }));
  await userEvent.click(commit);

  await within(dialog).findByText(/^This moved while you were writing/u);
  expect(within(dialog).getByRole('textbox')).toHaveValue('Same store.');
  vi.mocked(checkTask).mockResolvedValue(taskGuidanceRead({ changes: [], state: 'current' }));
  await waitFor(() => {
    expect(commit).toBeEnabled();
  });
  await userEvent.click(commit);
  expect(checkTask).toHaveBeenLastCalledWith({
    data: { guidance_number: 3, id: 'MMR-417', reason: 'Same store.', text: 'new' },
  });
});

/** Opens the task's one rule and closes its sheet, as an operator who has read its words. */
async function readTheRule() {
  const rules = await screen.findByRole('list', { name: 'Changed rules' });
  await userEvent.click(within(rules).getByRole('button'));
  const sheet = await screen.findByRole('dialog', { name: 'What changed' });
  await userEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
}

async function poll(client: QueryClient, read: TaskGuidance) {
  vi.mocked(taskGuidance).mockResolvedValue(read);
  await client.refetchQueries({ queryKey: ['guidance', 'task', 'MMR-417'] });
}

/** Moves the console to `path` and waits until its page has taken over. */
async function go(router: Awaited<ReturnType<typeof openTask>>['router'], path: string) {
  await act(async () => {
    router.history.push(path);
    await router.load();
  });
}

async function openClearing() {
  await userEvent.click(await screen.findByRole('button', { name: 'This doesn’t affect it…' }));
  return screen.findByRole('dialog', { name: 'Clear this task to start?' });
}

describe('what the clearing dialog lists', () => {
  const second = ruleChange();
  const third = ruleChange({
    now: { ...second.now!, version: 3, wording: 'Write nothing at all.' },
  });

  it.each([
    ['on the Work tab', '/p/MMR/417'],
    ['after a look at another tab', '/p/MMR/417?tab=timeline'],
    ['after a look at another page', '/p/MMR/tasks'],
  ])(
    'words newer than the sheet showed, though the page had read them, %s',
    async (_, elsewhere) => {
      vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [second] }));
      const client = quietClient();
      const { router } = await openTask(task(OUTDATED), client);
      await readTheRule();
      await go(router, elsewhere);
      await poll(client, taskGuidanceRead({ changes: [third] }));
      await go(router, '/p/MMR/417');

      const dialog = await openClearing();

      const moved = await within(dialog).findByRole('list', { name: 'What moved' });
      expect(moved).toHaveTextContent('nothing at all');
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        /^Something moved since you last/u,
      );
    },
  );

  it('nothing the sheet showed under an earlier check', async () => {
    const first = taskGuidanceRead({ changes: [second] });
    vi.mocked(taskGuidance).mockResolvedValue(first);
    const client = quietClient();
    await openTask(task(OUTDATED), client);
    await readTheRule();
    const later = ruleChange({ rule: 'MMR-g8' });
    await poll(
      client,
      taskGuidanceRead({ changes: [later], check: { ...first.check!, number: 2 } }),
    );

    const dialog = await openClearing();

    await within(dialog).findByText(/^Your reason is kept with the check/u);
    expect(within(dialog).queryByRole('list', { name: 'What moved' })).toBeNull();
  });

  it('a rule that left the list, and an edit of the layout alone', async () => {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [second] }));
    await openTask({ ...task(OUTDATED), description: 'Write the file.\n\nThen say so.' });
    await screen.findByRole('list', { name: 'Changed rules' });
    vi.mocked(taskGuidance).mockResolvedValue(
      taskGuidanceRead({ changes: [], description: 'Write the file. Then say so.', edited: true }),
    );

    const dialog = await openClearing();

    const moved = await within(dialog).findByRole('list', { name: 'What moved' });
    const [rule, text] = within(moved).getAllByRole('listitem');
    expect(rule).toHaveTextContent('Import a file as one changeNo longer changed');
    expect(text).toHaveTextContent('Only its layout changed. The words are the same.');
  });

  it('an exception granted since, by its rule’s title and with its reason, and one that ended', async () => {
    const ended = taskException({ rule: 'MMR-g8' });
    // The rule of the one that ended is retired, so only a read of every rule names it.
    const retired = ruleRow({ id: 'MMR-g8', state: 'retired', title: 'Name the row' });
    vi.mocked(guidanceRules).mockImplementation(({ data }) =>
      Promise.resolve({
        guidance_number: 3,
        rules: data.state === 'all' ? [ruleRow(), retired] : [ruleRow()],
      }),
    );
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ exceptions: [ended] }));
    await openTask(task(OUTDATED));
    await screen.findByRole('list', { name: 'Changed rules' });
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ exceptions: [taskException()] }));

    const dialog = await openClearing();

    const moved = await within(dialog).findByRole('list', { name: 'What moved' });
    await waitFor(() => {
      expect(
        within(moved)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toStrictEqual([
        'One board across clientsException grantedThe old path stays until MMR-40.',
        'Name the rowException ended',
      ]);
    });
  });

  it('nothing it could not read, and tells the operator to keep their words', async () => {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead());
    await openTask(task(OUTDATED));
    await screen.findByRole('list', { name: 'Changed rules' });
    vi.mocked(taskGuidance).mockRejectedValue(new Error('no answer'));

    const dialog = await openClearing();

    await waitFor(() => {
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        'Couldn’t read the task again, so nothing can be sent. Copy your words if you want them. Cancel, then try again.',
      );
    });
  });
});

/** Opens the exception dialog over a task whose rules changed so, once its reading is in. */
async function openException(changes: TaskGuidance['changes'], client = quietClient()) {
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes }));
  await openTask(task({ ...OUTDATED, rules_changed: changes.length }), client);
  await userEvent.click(await screen.findByRole('button', { name: 'Make an exception…' }));
  const dialog = await screen.findByRole('dialog', { name: 'Make an exception?' });
  const commit = within(dialog).getByRole('button', { name: 'Make an exception' });
  await waitFor(() => {
    expect(commit).not.toHaveAttribute('aria-disabled');
  });
  const ticks = () =>
    within(dialog)
      .getAllByRole('checkbox')
      .map((box) => [box.getAttribute('aria-checked'), box.closest('li')?.textContent]);
  return { commit, dialog, ticks };
}

describe('an exception', () => {
  const FIRST = ruleChange();
  const SECOND = ruleChange({ now: { ...FIRST.now!, title: 'Name the row' }, rule: 'MMR-g2' });
  const RETIRED = ruleChange({ change: 'retired', fields: [], now: null, rule: 'MMR-g3' });

  it('is not offered when every changed rule was retired', async () => {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [RETIRED] }));
    await openTask(task(OUTDATED));
    await screen.findByRole('list', { name: 'Changed rules' });
    expect(screen.queryByRole('button', { name: 'Make an exception…' })).toBeNull();
  });

  it('starts with a single rule ticked', async () => {
    const { ticks } = await openException([FIRST, RETIRED]);
    expect(ticks()).toStrictEqual([['true', 'Import a file as one change MMR-g1']]);
  });

  it('needs a rule and a reason, says the unticked ones are covered, and sends the reading shown', async () => {
    const { commit, dialog, ticks } = await openException([FIRST, SECOND]);
    expect(ticks().map(([checked]) => checked)).toStrictEqual(['false', 'false']);
    await userEvent.type(within(dialog).getByRole('textbox'), 'The old path stays.');
    expect(commit).toBeDisabled();
    const [first, second] = within(dialog).getAllByRole('checkbox');
    await userEvent.click(first!);
    expect(commit).toBeEnabled();
    expect(dialog).toHaveTextContent('The rules you leave unticked are recorded as fitting.');
    await userEvent.click(second!);
    expect(dialog).not.toHaveTextContent('unticked');
    await userEvent.click(second!);
    await userEvent.clear(within(dialog).getByRole('textbox'));
    expect(commit).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'It stays.');
    vi.mocked(exceptTask).mockResolvedValue(taskGuidanceRead({ changes: [], state: 'current' }));
    await userEvent.click(commit);
    expect(exceptTask).toHaveBeenCalledExactlyOnceWith({
      data: {
        departs_from: ['MMR-g1'],
        guidance_number: 3,
        id: 'MMR-417',
        reason: 'It stays.',
        text: taskGuidanceRead().text,
      },
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('keeps the ticks and the words over a refusal, and never ticks a rule that came with it', async () => {
    const { commit, dialog, ticks } = await openException([FIRST]);
    await userEvent.type(within(dialog).getByRole('textbox'), 'It stays.');
    vi.mocked(exceptTask).mockRejectedValueOnce(new MimirError('conflict', 'it moved'));
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [FIRST, SECOND] }));
    await userEvent.click(commit);

    const moved = await within(dialog).findByRole('list', { name: 'What moved' });
    expect(moved).toHaveTextContent('Name the row');
    expect(ticks().map(([checked]) => checked)).toStrictEqual(['true', 'false']);
    expect(within(dialog).getByRole('textbox')).toHaveValue('It stays.');
    expect(dialog).toHaveTextContent('This task may depart from the rules you pick');
  });

  it('has nothing left to send once no changed rule is in force', async () => {
    const { commit, dialog } = await openException([FIRST]);
    await userEvent.type(within(dialog).getByRole('textbox'), 'It stays.');
    vi.mocked(exceptTask).mockRejectedValueOnce(new MimirError('conflict', 'it moved'));
    vi.mocked(taskGuidance).mockResolvedValue(
      taskGuidanceRead({ changes: [{ ...RETIRED, rule: 'MMR-g1' }] }),
    );
    await userEvent.click(commit);

    await within(dialog).findByText(
      'No changed rule in force is left to depart from. Copy your words if you want them.',
    );
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(commit).toBeDisabled();
  });
});

/** How many checks and exceptions were sent. */
const sends = () =>
  vi.mocked(checkTask).mock.calls.length + vi.mocked(exceptTask).mock.calls.length;

describe('the reading in the dialog', () => {
  const A = ruleChange();
  const B = ruleChange({
    before: null,
    change: 'new',
    now: { ...A.now!, title: 'Never name a board' },
    relation: null,
    rule: 'MMR-g9',
  });
  const CHECKED = taskGuidanceRead({ changes: [], state: 'current' });
  const NO_LONGER = /^This task no longer waits for a check/u;
  const refusal = new MimirError('conflict', 'it moved');
  const dropped = new TypeError('Failed to fetch');

  const press = { check: 'This doesn’t affect it…', exception: 'Make an exception…' } as const;
  /** Opens a dialog and answers it with its commit, without waiting for the opening read. */
  async function openAsking(makes: keyof typeof press) {
    await userEvent.click(await screen.findByRole('button', { name: press[makes] }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'It stays.');
    // By its place: its words follow the reading.
    const commit = within(dialog).getAllByRole('button').at(-1)!;
    return { commit, dialog };
  }
  /** Opens a dialog over a page that shows rule A, and waits until it can send. */
  async function readyToSend(makes: keyof typeof press) {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [A] }));
    const client = quietClient();
    await openTask(task(OUTDATED), client);
    const asking = await openAsking(makes);
    await waitFor(() => {
      expect(asking.commit).not.toHaveAttribute('aria-disabled');
    });
    return { ...asking, client };
  }

  it.each(['check', 'exception'] as const)(
    'takes no press after the opening read is drawn (%s), and never ticks the rule it brought',
    async (makes) => {
      vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [A] }));
      await openTask(task(OUTDATED));
      await screen.findByRole('list', { name: 'Changed rules' });
      vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [B] }));
      pause.ms = NEVER_OVER;

      const { commit, dialog } = await openAsking(makes);

      const moved = await within(dialog).findByRole('list', { name: 'What moved' });
      expect(moved).toHaveTextContent('Never name a board');
      expect(within(dialog).queryByRole('checkbox', { checked: true })).toBeNull();
      expect(commit).toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(commit);
      expect(sends()).toBe(0);
    },
  );

  it.each([
    ['a refusal', 'check', refusal, /^This moved while you were writing/u],
    ['a refusal', 'exception', refusal, /^This moved while you were writing/u],
    ['a lost answer', 'check', dropped, /^Something moved since you last saw/u],
    ['a lost answer', 'exception', dropped, /^Something moved since you last saw/u],
  ] as const)('takes no press after %s brings one (%s)', async (_, makes, error, says) => {
    const { commit, dialog } = await readyToSend(makes);
    pause.ms = NEVER_OVER;
    vi.mocked(checkTask).mockRejectedValue(error);
    vi.mocked(exceptTask).mockRejectedValue(error);
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [A, B] }));

    await userEvent.click(commit);

    await within(dialog).findByText(says);
    expect(within(dialog).getByRole('list', { name: 'What moved' })).toBeVisible();
    expect(commit).toBeDisabled();
    await userEvent.click(commit);
    expect(sends()).toBe(1);
  });

  it.each(['check', 'exception'] as const)(
    'holds the commit once an answer was lost and the send had landed (%s)',
    async (makes) => {
      const { commit, dialog } = await readyToSend(makes);
      vi.mocked(checkTask).mockRejectedValue(dropped);
      vi.mocked(exceptTask).mockRejectedValue(dropped);
      vi.mocked(taskGuidance).mockResolvedValue(CHECKED);

      await userEvent.click(commit);

      await within(dialog).findByText(NO_LONGER);
      expect(commit).toHaveAttribute('aria-disabled', 'true');
      expect(within(dialog).getByRole('textbox')).toHaveValue('It stays.');
    },
  );

  it('can send again after a lost answer that wrote nothing, and claims nothing of it', async () => {
    const { commit, dialog } = await readyToSend('exception');
    vi.mocked(exceptTask).mockRejectedValueOnce(dropped);
    await userEvent.click(commit);
    await waitFor(() => {
      expect(commit).toBeEnabled();
    });
    expect(commit).not.toHaveAttribute('aria-disabled');
    expect(within(dialog).queryByRole('status')).toBeNull();
  });

  it('holds the commit, and not the dialog, when the browser goes offline during a send', async () => {
    const { commit, dialog } = await readyToSend('exception');
    vi.mocked(exceptTask).mockImplementation(() => {
      onlineManager.setOnline(false);
      vi.mocked(taskGuidance).mockRejectedValue(dropped);
      return Promise.reject(dropped);
    });
    await userEvent.click(commit);
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled();
    });
    act(() => {
      onlineManager.setOnline(true);
    });
    await within(dialog).findByText(/^Couldn’t read the task again/u);
    expect(commit).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).getByRole('textbox')).toHaveValue('It stays.');
  });

  it('stays as it was through a poll, and a send names it', async () => {
    const { client, commit, dialog } = await readyToSend('exception');
    const before = dialog.textContent;
    await poll(client, taskGuidanceRead({ changes: [A, B], guidance_number: 4, text: 'newer' }));
    await waitFor(() => {
      expect(
        screen.getByRole('region', { hidden: true, name: '2 rules have changed' }),
      ).toBeVisible();
    });
    expect(dialog.textContent).toBe(before);
    vi.mocked(exceptTask).mockResolvedValue(CHECKED);
    await userEvent.click(commit);
    expect(exceptTask).toHaveBeenCalledWith({
      data: expect.objectContaining({ guidance_number: 3, text: taskGuidanceRead().text }),
    });
  });

  it('is drawn as it lands, also offline, so coming back online shows nothing new', async () => {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [A] }));
    await openTask(task(OUTDATED));
    await screen.findByRole('list', { name: 'Changed rules' });
    const late = Promise.withResolvers<TaskGuidance>();
    vi.mocked(taskGuidance).mockReturnValue(late.promise);
    const { dialog } = await openAsking('check');
    act(() => {
      onlineManager.setOnline(false);
    });
    late.resolve(taskGuidanceRead({ changes: [A, B] }));
    const moved = await within(dialog).findByRole('list', { name: 'What moved' });
    expect(moved).toHaveTextContent('Never name a board');
    expect(within(dialog).getByText(/^You’re offline/u)).toBeVisible();
  });

  it.each(['check', 'exception'] as const)(
    'says a task checked meanwhile no longer waits (%s)',
    async (makes) => {
      vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [A] }));
      await openTask(task(OUTDATED));
      await screen.findByRole('list', { name: 'Changed rules' });
      vi.mocked(taskGuidance).mockResolvedValue(CHECKED);
      const { dialog } = await openAsking(makes);
      await within(dialog).findByText(NO_LONGER);
      expect(dialog).not.toHaveTextContent('Each exception lasts');
    },
  );

  it.each(['check', 'exception'] as const)(
    'holds the commit once the task is done, however it stands (%s)',
    async (makes) => {
      const { commit, dialog } = await readyToSend(makes);
      vi.mocked(checkTask).mockRejectedValue(refusal);
      vi.mocked(exceptTask).mockRejectedValue(refusal);
      vi.mocked(getNode).mockResolvedValue({
        ...task(OUTDATED),
        lifecycle: 'done',
        status: 'done',
      });
      await userEvent.click(commit);
      await within(dialog).findByText(NO_LONGER);
      expect(commit).toHaveAttribute('aria-disabled', 'true');
      expect(dialog).not.toHaveTextContent('Each exception lasts');
    },
  );
});

describe('the sheet of changed words', () => {
  const base = ruleChange();
  const layout = ruleChange({
    before: { ...base.now!, wording: 'Write the file.\n\nThen say so.' },
    now: { ...base.now!, wording: 'Write the file. Then say so.' },
  });
  const beside = ruleChange({
    before: { ...base.now!, applies_to: 'Every importer' },
    fields: ['applies_to'],
    now: { ...base.now!, applies_to: 'Every importer and exporter' },
  });
  const relaid = ruleChange({
    before: { ...base.now!, why: 'Half an import misleads.\n\nIt reads as finished.' },
    fields: ['why'],
    now: { ...base.now!, why: 'Half an import misleads. It reads as finished.' },
  });
  const alone = ruleChange({ change: 'retired', fields: [], now: null, replaced_by: 'MMR-g9' });

  it.each<[string, TaskGuidance['changes'][number], string, string[]]>([
    ['a new layout', layout, 'Only its layout changed. The words are the same.', []],
    ['another text of the rule', beside, 'The wording stays the same.', ['Added']],
    [
      'another text in a new layout',
      relaid,
      'Only its layout changed. The words are the same.',
      [],
    ],
    ['a rule whose successor is not listed', alone, 'MMR-g9 took over from it.', ['Removed']],
  ])('%s says so, and its key names only the marks in use', async (_, change, says, marks) => {
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [change] }));
    await openTask(task(OUTDATED));
    const rules = await screen.findByRole('list', { name: 'Changed rules' });
    await userEvent.click(within(rules).getByRole('button'));
    const sheet = await screen.findByRole('dialog', { name: 'What changed' });
    await waitFor(() => {
      expect(sheet).toHaveTextContent(says);
    });
    const key = within(sheet).queryByRole('list', { name: 'Marks' });
    expect(key === null ? [] : [...key.children].map((item) => item.textContent)).toStrictEqual(
      marks,
    );
  });
});
