import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, test, vi } from 'vitest';

import { checkTask, taskGuidance } from '../api/fns/guidance';
import { getNode, start } from '../api/fns/nodes';
import { toast } from '../components/patterns/notice';
import type { TaskGuidance } from '../lib/task-standing';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { ruleChange, taskGuidanceRead } from './guidance-fixtures';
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

test('clearing reads the standing first and the task after it, shows what moved, and sends that standing', async () => {
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ text: 'old' }));
  await openTask(task(OUTDATED));
  const clear = await screen.findByRole('button', { name: 'This doesn’t affect it…' });
  await waitFor(() => {
    expect(clear).not.toHaveAttribute('aria-disabled');
  });
  const standing = Promise.withResolvers<TaskGuidance>();
  vi.mocked(taskGuidance).mockReturnValue(standing.promise);
  vi.mocked(getNode).mockClear();
  vi.mocked(getNode).mockResolvedValue({ ...task(OUTDATED), title: 'Add the PostgreSQL dialect' });

  await userEvent.click(clear);

  const dialog = await screen.findByRole('dialog', { name: 'Clear the check?' });
  await userEvent.type(within(dialog).getByRole('textbox'), 'Same store.');
  const commit = within(dialog).getByRole('button', { name: 'This doesn’t affect it' });
  expect(commit).toHaveAttribute('aria-disabled', 'true');
  expect(getNode).not.toHaveBeenCalled();

  standing.resolve(taskGuidanceRead({ text: 'new' }));

  const moved = await within(dialog).findByRole('list', { name: 'What moved' });
  expect(moved).toHaveTextContent('PostgreSQL');
  expect(commit).not.toHaveAttribute('aria-disabled');
  vi.mocked(checkTask).mockResolvedValue(taskGuidanceRead({ changes: [], state: 'current' }));
  await userEvent.click(commit);
  expect(checkTask).toHaveBeenCalledWith({
    data: { guidance_number: 3, id: 'MMR-417', reason: 'Same store.', text: 'new' },
  });
});

test('a refusal that names nothing on screen still keeps the words and takes the new reading', async () => {
  vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ text: 'old' }));
  await openTask(task(OUTDATED));
  await userEvent.click(await screen.findByRole('button', { name: 'This doesn’t affect it…' }));
  const dialog = await screen.findByRole('dialog', { name: 'Clear the check?' });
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
  // A press at once was meant for the reading before.
  await userEvent.click(commit);
  expect(checkTask).toHaveBeenCalledTimes(1);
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
  return screen.findByRole('dialog', { name: 'Clear the check?' });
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
    vi.mocked(taskGuidance).mockResolvedValue(taskGuidanceRead({ changes: [], edited: true }));
    vi.mocked(getNode).mockResolvedValue({
      ...task(EDITED),
      description: 'Write the file. Then say so.',
    });

    const dialog = await openClearing();

    const moved = await within(dialog).findByRole('list', { name: 'What moved' });
    const [rule, text] = within(moved).getAllByRole('listitem');
    expect(rule).toHaveTextContent('Import a file as one changeNo longer changed');
    expect(text).toHaveTextContent('Only its layout changed. The words are the same.');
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
