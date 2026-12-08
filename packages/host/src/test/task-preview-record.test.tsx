import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getNode } from '../api/fns/nodes';
import { annotationsQuery, nodeQuery } from '../api/node-queries';
import { needsYouPreview } from '../components/needs-you-cards';
import { needsYouCards } from '../components/needs-you-deck-model';
import { FeedCard } from '../components/patterns/feed/card';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import type { Preview } from '../components/patterns/feed/preview-panel';
import { taskRecord } from '../components/task-preview-record';
import { nodeLink } from '../lib/record-url';
import { report } from './needs-you-fixtures';
import { engineNote, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';
import { needsYouRow } from './views-fixtures';

vi.mock('../api/fns/nodes');

/*
 * A task card's preview reads its record (ADR 0019, MMR-873 refinement) with
 * the record page's own queries, and shows the note that leads, the earlier
 * updates, and About this task, or the read's state.
 */

afterEach(() => {
  onlineManager.setOnline(true);
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

const SENTENCES = Array.from(
  { length: 8 },
  (_, index) => `Sentence ${String(index + 1)} ${'of the description '.repeat(4).trim()}.`,
);

/** LM-708: created a day ago, started 9m ago in a session, with two notes and a long description. */
function task(overrides: Partial<EngineNode> = {}): EngineNode {
  return engineTask({
    createdAt: minutesAgo(24 * 60),
    description: `${SENTENCES.join(' ')}\n\nThe second paragraph.`,
    history: [
      {
        at: minutesAgo(9),
        from: 'todo',
        handles: { harness: 'claude-code', session: 'abc' },
        kind: 'lifecycle',
        reason: null,
        to: 'in_progress',
      },
    ],
    id: 'LM-708',
    status: 'in_progress',
    summary: 'A relative ceiling resolves against the handle.',
    title: 'A handle’s relative ceiling',
    ...overrides,
  });
}

const NOTES = [
  engineNote('Ruling: the owner chose a **new record**.', minutesAgo(22).toISOString()),
  engineNote(
    'Task agreement:\n\n- ship in one PR\n- merge when green',
    minutesAgo(5).toISOString(),
  ),
];

function serve(node = task(), notes = NOTES) {
  return serveNodes({ nodes: [node], notes: { [node.id]: notes } });
}

/**
 * LM-708's card in a feed, its preview reading the record; with `reason`, a
 * needs-you card's: "Blocked on you." and the reason's text, if any.
 */
async function openPreview({
  reason,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
}: { reason?: { text?: string }; client?: QueryClient } = {}) {
  stubViewport('desktop');
  const preview: Preview = {
    id: 'LM-708',
    lead: <span>In progress</span>,
    open: nodeLink('LM-708'),
    ...(reason === undefined
      ? { record: taskRecord('LM-708') }
      : {
          reason: `Blocked on you. ${reason.text ?? ''}`.trim(),
          record: taskRecord('LM-708', reason),
        }),
    title: 'A handle’s relative ceiling',
  };
  const rendered = await renderInRouter(
    <FeedPreview preview={() => preview}>
      <FeedCard
        previewKey="LM-708"
        lead={<span>In progress</span>}
        title="A handle’s relative ceiling"
      />
    </FeedPreview>,
    client,
  );
  await userEvent.click(screen.getByRole('button', { name: 'A handle’s relative ceiling' }));
  return { ...rendered, client };
}

/** LM-708's needs-you card, blocked, its feed row naming LM-700 as its parent. */
function reparentedCard() {
  const row = needsYouRow({ id: 'LM-708', parent: 'LM-700', status: 'blocked' }, 'blocked');
  const [card] = needsYouCards(report([row]));
  if (card === undefined) {
    throw new Error('no card');
  }
  return card;
}

const panel = () => screen.getByRole('dialog');
/** The rendered paragraph in the drawer that starts with `start`. */
const paragraph = (start: string) =>
  within(panel()).getByText(
    (_, element) => element?.tagName === 'P' && (element.textContent?.startsWith(start) ?? false),
  );
const updates = () =>
  within(within(panel()).getByRole('list', { name: 'Earlier updates' }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);

describe('a task’s preview reads its record', () => {
  it('shows a skeleton until the record answers, then the newest note in full leading', async () => {
    serve();
    const served = vi.mocked(getNode).getMockImplementation();
    const answer = Promise.withResolvers<void>();
    vi.mocked(getNode).mockImplementation(async (options) => {
      await answer.promise;
      return served?.(options) ?? Promise.reject(new Error('not served'));
    });
    await openPreview();
    expect(within(panel()).getByRole('status')).toHaveTextContent('Loading this task’s details.');
    answer.resolve();
    const note = await within(panel()).findByRole('heading', { level: 3, name: 'Note' });
    expect(note.parentElement).toHaveTextContent('Note5m ago');
    const list = within(panel()).getAllByRole('list')[0];
    expect(list).toHaveTextContent('ship in one PR');
    expect(within(list ?? panel()).getAllByRole('listitem')).toHaveLength(2);
  });

  it('lists the earlier updates with the record timeline’s labels, the leading note left out', async () => {
    serve();
    await openPreview();
    await within(panel()).findByRole('heading', { level: 3, name: 'Note' });
    expect(updates()).toStrictEqual([
      '9mStarted Main claude-code/abc',
      '22mNote Ruling: the owner chose a new record.',
      '1dCreated',
    ]);
  });

  it('sets a start’s role word in sans ink-dim and its handle in mono', async () => {
    serve();
    await openPreview();
    const list = await within(panel()).findByRole('list', { name: 'Earlier updates' });
    const role = within(list).getByText('Main');
    expect(role).toHaveClass('text-ink-dim');
    expect(role).not.toHaveClass('font-mono');
    expect(within(list).getByText('claude-code/abc')).toHaveClass('font-mono');
  });

  it('makes every note an update when a reason leads, the newest too', async () => {
    serve();
    await openPreview({ reason: {} });
    await within(panel()).findByRole('list', { name: 'Earlier updates' });
    expect(within(panel()).queryByRole('heading', { level: 3, name: 'Note' })).toBeNull();
    expect(updates()).toStrictEqual([
      '5mNote Task agreement: ship in one PR merge when green',
      '9mStarted Main claude-code/abc',
      '22mNote Ruling: the owner chose a new record.',
      '1dCreated',
    ]);
  });

  it('shows the label alone on an update that repeats the leading reason’s text', async () => {
    serve(
      task({
        history: [
          {
            at: minutesAgo(30),
            from: 'in_progress',
            kind: 'hold',
            reason: 'waiting on an external dependency',
            to: 'blocked',
          },
        ],
        status: 'blocked',
      }),
      [],
    );
    await openPreview({ reason: { text: 'waiting on an external dependency' } });
    await within(panel()).findByRole('list', { name: 'Earlier updates' });
    expect(updates()).toStrictEqual(['30mBlocked', '1dCreated']);
  });

  it('shows the summary and the long first paragraph whole, and the full description in place', async () => {
    serve();
    await openPreview();
    await within(panel()).findByRole('heading', { level: 3, name: 'About this task' });
    expect(
      within(panel()).getByText('A relative ceiling resolves against the handle.'),
    ).toBeVisible();
    // Eight sentences of 87 characters, 703 in all, show whole.
    expect(paragraph('Sentence 1').textContent).toBe(SENTENCES.join(' '));
    expect(within(panel()).queryByText('The second paragraph.')).toBeNull();
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Show the full description' }),
    );
    expect(within(panel()).getByText('The second paragraph.')).toBeVisible();
    expect(within(panel()).getByRole('button', { name: 'Show less' })).toBeVisible();
  });

  it('names a needs-you task’s parent by its ID and the title its record gives', async () => {
    serve(
      task({
        home: {
          parentId: 'LM-700',
          parentOpenEnded: false,
          parentTitle: 'Plugins read their config through the handle',
          projectKey: 'LM',
        },
      }),
    );
    const row = needsYouRow({ id: 'LM-708', parent: 'LM-700', status: 'blocked' }, 'blocked');
    const [card] = needsYouCards(report([row]));
    if (card === undefined) {
      throw new Error('no card');
    }
    stubViewport('desktop');
    await renderInRouter(
      <FeedPreview preview={() => ({ ...needsYouPreview(card) })}>
        <FeedCard previewKey="LM-708" lead={<span>Blocked</span>} title={card.title} />
      </FeedPreview>,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await userEvent.click(screen.getByRole('button', { name: card.title }));
    const parent = await within(panel()).findByText('Parent');
    expect(parent.nextElementSibling).toHaveTextContent(
      'LM-700 Plugins read their config through the handle',
    );
    // One read of the record, the preview's own: the title asks for nothing more.
    const reads = vi
      .mocked(getNode)
      .mock.calls.filter(([options]) => options.data.facets?.includes('home') === true);
    expect(reads).toHaveLength(1);
  });

  it('names a reparented task’s parent by the ID and title its record gives, not the row’s ID', async () => {
    serve(
      task({
        home: {
          parentId: 'LM-701',
          parentOpenEnded: false,
          parentTitle: 'Plugins read their config through the handle',
          projectKey: 'LM',
        },
      }),
    );
    // The feed row still names the parent the task had before it moved.
    const card = reparentedCard();
    stubViewport('desktop');
    await renderInRouter(
      <FeedPreview preview={() => ({ ...needsYouPreview(card) })}>
        <FeedCard previewKey="LM-708" lead={<span>Blocked</span>} title={card.title} />
      </FeedPreview>,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await userEvent.click(screen.getByRole('button', { name: card.title }));
    const parent = await within(panel()).findByText('Parent');
    expect(parent.nextElementSibling?.textContent).toBe(
      'LM-701 Plugins read their config through the handle',
    );
  });

  it('names a task’s parent by the row’s ID alone before its record is read', async () => {
    const fact = needsYouPreview(reparentedCard()).facts?.find(({ label }) => label === 'Parent');
    await renderInRouter(<dd data-testid="parent">{fact?.value}</dd>, new QueryClient());
    expect(screen.getByTestId('parent').textContent).toBe('LM-700');
    expect(vi.mocked(getNode)).not.toHaveBeenCalled();
  });

  it('reads with the record page’s own queries, so Open lands on a page already loaded', async () => {
    serve();
    const { client } = await openPreview();
    await within(panel()).findByRole('heading', { level: 3, name: 'Note' });
    expect(client.getQueryData(nodeQuery('LM-708').queryKey)?.title).toBe(
      'A handle’s relative ceiling',
    );
    expect(client.getQueryData(annotationsQuery('LM-708').queryKey)?.items).toHaveLength(2);
  });

  it('shows a done task’s and an abandoned task’s last moves, with the reason the timeline gives', async () => {
    serve(
      task({
        history: [
          {
            at: minutesAgo(30),
            from: 'in_progress',
            kind: 'lifecycle',
            reason: 'superseded by LM-710',
            to: 'abandoned',
          },
        ],
        status: 'abandoned',
      }),
      [],
    );
    await openPreview();
    await within(panel()).findByRole('list', { name: 'Earlier updates' });
    expect(updates()).toStrictEqual(['30mAbandoned — superseded by LM-710', '1dCreated']);
  });

  it('says the read failed, and Try again reads again', async () => {
    serve();
    vi.mocked(getNode).mockRejectedValueOnce(new Error('unreachable'));
    await openPreview();
    await expect(
      within(panel()).findByText('This task’s details did not load.'),
    ).resolves.toBeVisible();
    expect(within(panel()).getByText('Open still leads to its page.')).toBeVisible();
    await userEvent.click(within(panel()).getByRole('button', { name: 'Try again' }));
    await expect(
      within(panel()).findByRole('heading', { level: 3, name: 'Note' }),
    ).resolves.toBeVisible();
  });

  it('offline, shows a record read before from the cache', async () => {
    serve();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(nodeQuery('LM-708').queryKey, task());
    client.setQueryData(annotationsQuery('LM-708').queryKey, { items: NOTES });
    onlineManager.setOnline(false);
    await openPreview({ client });
    expect(within(panel()).getByRole('heading', { level: 3, name: 'Note' })).toBeVisible();
  });

  it('offline with nothing cached, shows the failed state and reads again on reconnect', async () => {
    serve();
    onlineManager.setOnline(false);
    await openPreview();
    expect(within(panel()).getByText('This task’s details did not load.')).toBeVisible();
    expect(within(panel()).getByRole('button', { name: 'Try again' })).not.toHaveAttribute(
      'aria-disabled',
    );
    act(() => {
      onlineManager.setOnline(true);
    });
    await expect(
      within(panel()).findByRole('heading', { level: 3, name: 'Note' }),
    ).resolves.toBeVisible();
  });
});
