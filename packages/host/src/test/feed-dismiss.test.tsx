import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FeedDeck } from '../components/patterns/feed/deck';
import type { FeedDismiss } from '../components/patterns/feed/dismiss';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import { RowGroup } from '../components/patterns/feed/row-group';
import { FeedSection } from '../components/patterns/feed/section-head';
import { nodeLink } from '../lib/record-url';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';

/*
 * An inbox entry's own Dismiss on a deck card and on a row (MMR-1124): it never
 * opens the entry, a held one keeps focus and does nothing, and focus leaves a
 * dismissed entry by the console's rule. Layout, and focus after a real
 * unmount, are proved in e2e/inbox-entries.test.ts.
 */

const preview = (id: string) => ({
  id,
  lead: 'Blocked',
  open: nodeLink(id),
  reason: 'Which clock wins?',
  title: `Entry ${id}`,
});

function Deck({
  ids,
  dismiss,
  offline = false,
}: {
  ids: readonly string[];
  dismiss: FeedDismiss;
  offline?: boolean;
}) {
  return (
    <FeedDeck
      title="Inbox"
      count={`${String(ids.length)} on your badge`}
      cards={ids.map((id) => ({
        card: { id, lead: 'Blocked', title: `Entry ${id}` },
        dismiss,
        key: id,
        previewKey: id,
      }))}
      offline={offline}
      preview={preview}
      quiet="Nothing on your badge."
    />
  );
}

function Rows({ groups, dismiss }: { groups: readonly string[][]; dismiss: FeedDismiss }) {
  return (
    <FeedPreview preview={preview}>
      {groups.map(
        (ids, at) =>
          ids.length > 0 && (
            // oxlint-disable-next-line react/no-array-index-key -- the groups' places are fixed
            <FeedSection key={at} title={`Group ${String(at + 1)}`}>
              <RowGroup
                label={`Group ${String(at + 1)}`}
                rows={ids.map((id) => ({
                  age: '2h',
                  detail: 'Which clock wins?',
                  detailLead: 'Blocked.',
                  dismiss,
                  id,
                  key: 'MMR',
                  kind: 'entry',
                  name: `Entry ${id}`,
                  opens: { previewKey: id },
                }))}
              />
            </FeedSection>
          ),
      )}
    </FeedPreview>
  );
}

const dismissing = (id: string) => screen.getByRole('button', { name: `Dismiss Entry ${id}` });
const titled = (id: string) => screen.getByRole('button', { name: `Entry ${id}` });

beforeEach(() => {
  stubViewport('desktop');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("an entry's Dismiss", () => {
  it.each([
    ['card', (dismiss: FeedDismiss) => <Deck ids={['MMR-1']} dismiss={dismiss} />],
    ['row', (dismiss: FeedDismiss) => <Rows groups={[['MMR-1']]} dismiss={dismiss} />],
  ])('on a %s, dismisses once for a double press and opens no preview', async (_name, view) => {
    const onDismiss = vi.fn();
    await renderInRouter(view({ onDismiss }));

    await userEvent.dblClick(dismissing('MMR-1'));

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dismissing('MMR-1')).toHaveFocus();
  });

  it('held, keeps focus and does nothing', async () => {
    const onDismiss = vi.fn();
    await renderInRouter(<Rows groups={[['MMR-1']]} dismiss={{ held: true, onDismiss }} />);

    dismissing('MMR-1').focus();
    await userEvent.keyboard('{Enter}');

    expect(onDismiss).not.toHaveBeenCalled();
    expect(dismissing('MMR-1')).toHaveAttribute('aria-disabled', 'true');
    expect(dismissing('MMR-1')).toHaveFocus();
  });

  it('is held on every card of an offline deck', async () => {
    const onDismiss = vi.fn();
    await renderInRouter(<Deck ids={['MMR-1', 'MMR-2']} dismiss={{ onDismiss }} offline />);

    await userEvent.click(dismissing('MMR-2'));

    expect(onDismiss).not.toHaveBeenCalled();
    expect(dismissing('MMR-1')).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('focus when a dismissed entry leaves', () => {
  const dismiss = { onDismiss: () => undefined };

  it("moves to the next row's name, then the group's heading, then the next group's first name", async () => {
    const { rerender } = await renderInRouter(
      <Rows groups={[['MMR-1', 'MMR-2'], ['MMR-3']]} dismiss={dismiss} />,
    );
    dismissing('MMR-1').focus();
    rerender(<Rows groups={[['MMR-2'], ['MMR-3']]} dismiss={dismiss} />);
    await waitFor(() => expect(titled('MMR-2')).toHaveFocus());

    rerender(<Rows groups={[['MMR-4', 'MMR-2'], ['MMR-3']]} dismiss={dismiss} />);
    dismissing('MMR-2').focus();
    rerender(<Rows groups={[['MMR-4'], ['MMR-3']]} dismiss={dismiss} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Group 1' })).toHaveFocus());

    dismissing('MMR-4').focus();
    rerender(<Rows groups={[[], ['MMR-3']]} dismiss={dismiss} />);
    await waitFor(() => expect(titled('MMR-3')).toHaveFocus());
  });

  it("moves to the next row's name when the row leaves under its open preview", async () => {
    const { rerender } = await renderInRouter(
      <Rows groups={[['MMR-1', 'MMR-2']]} dismiss={dismiss} />,
    );
    await userEvent.click(titled('MMR-1'));
    await screen.findByRole('dialog');
    rerender(<Rows groups={[['MMR-2']]} dismiss={dismiss} />);
    await waitFor(() => expect(titled('MMR-2')).toHaveFocus());
  });

  it('moves to the title of the card that takes its place, and to the quiet line after the last', async () => {
    const { rerender } = await renderInRouter(<Deck ids={['MMR-1', 'MMR-2']} dismiss={dismiss} />);
    dismissing('MMR-1').focus();
    rerender(<Deck ids={['MMR-2']} dismiss={dismiss} />);
    await waitFor(() => expect(titled('MMR-2')).toHaveFocus());

    dismissing('MMR-2').focus();
    rerender(<Deck ids={[]} dismiss={dismiss} />);
    await waitFor(() => expect(screen.getByText('Nothing on your badge.')).toHaveFocus());
  });
});

describe('an entry row', () => {
  it('opens its preview on a press, and its record on Enter from 1024', async () => {
    const { router } = await renderInRouter(
      <Rows groups={[['MMR-1']]} dismiss={{ onDismiss: () => undefined }} />,
    );
    await userEvent.click(titled('MMR-1'));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText('Which clock wins?')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.keyDown(titled('MMR-1'), { key: 'Enter' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/1'));
  });

  it('describes its name by the key, the kind, the detail, and the age', async () => {
    await renderInRouter(<Rows groups={[['MMR-1']]} dismiss={{ onDismiss: () => undefined }} />);
    expect(titled('MMR-1')).toHaveAccessibleDescription('MMR Blocked. Which clock wins? 2h');
  });
});
