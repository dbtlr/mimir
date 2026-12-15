import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { FeedInspectionRows, useFeedInspection } from '../components/patterns/feed/inspector';
import type { InspectionView } from '../components/patterns/feed/inspector';
import { FeedTable, FeedTableRow } from '../components/patterns/feed/table';
import { renderInRouter } from './router';

/*
 * A double press anywhere on a desktop table row opens its record once, even
 * where the inspector its first press opened now covers the pointer
 * (MMR-1016, after ADR 0050's MMR-973 refinement). The second press then
 * lands on the panel, not the row, so the row takes the next press the
 * browser counts as the double click's second (a mousedown whose `detail` is
 * 2) as its own, even on a control the panel put there. A press the browser
 * counts as a new click, or a control outside the panel, keeps its own press.
 */

type Opened = Mock<(key: string, from: Element, view: InspectionView) => void>;

/** Two task rows, a toolbar button, and a stand-in panel holding a body, Start and More, like the inspector's. */
function Table({
  onOpen,
  onMore,
  onStart,
  onToolbar,
}: {
  onOpen: Opened;
  onMore: () => void;
  onStart: () => void;
  onToolbar: () => void;
}) {
  const inspection = useFeedInspection(['MMR-1', 'MMR-2'], true, { onOpen });
  return (
    <>
      <button type="button" onClick={onToolbar}>
        Sort
      </button>
      <FeedInspectionRows inspection={inspection}>
        <FeedTable captions>
          {(['MMR-1', 'MMR-2'] as const).map((id) => (
            <FeedTableRow
              key={id}
              previewKey={id}
              id={id}
              link={{ name: `Open ${id}`, to: { to: '/' } }}
              title={`Task ${id}`}
              lead={<span>Ready</span>}
              age="5m"
            />
          ))}
        </FeedTable>
      </FeedInspectionRows>
      {inspection.shown !== null && (
        <aside aria-label="Inspector" data-slot="feed-inspector">
          <p data-testid="panel-body">Body of {inspection.shown}</p>
          <button type="button" onClick={onStart}>
            Start
          </button>
          <button type="button" aria-haspopup="menu" onPointerDown={onMore}>
            More
          </button>
        </aside>
      )}
    </>
  );
}

async function renderTable() {
  const onOpen: Opened = vi.fn();
  const onMore = vi.fn();
  const onStart = vi.fn();
  const onToolbar = vi.fn();
  await renderInRouter(
    <Table onOpen={onOpen} onMore={onMore} onStart={onStart} onToolbar={onToolbar} />,
  );
  return { onMore, onOpen, onStart, onToolbar };
}

/**
 * A plain press on `on`, as a browser sends it: pointerdown, then mousedown and
 * click carrying the browser's click count, the second of a double click with
 * `count` 2, and its dblclick.
 */
function press(on: Element, count = 1, init: { shiftKey?: boolean; clientX?: number } = {}) {
  fireEvent.pointerDown(on, { button: 0, ...init });
  fireEvent.mouseDown(on, { button: 0, detail: count, ...init });
  fireEvent.mouseUp(on, { button: 0, detail: count, ...init });
  fireEvent.click(on, { button: 0, detail: count, ...init });
  if (count === 2) {
    fireEvent.doubleClick(on, { button: 0, detail: 2, ...init });
  }
}

const target = (id: string) => screen.getByRole('button', { name: `Task ${id}` });

describe('a double press on a desktop table row, with the inspector closed (MMR-1016)', () => {
  it('opens the row once when the second press lands on the inspector its first press opened', async () => {
    const { onOpen } = await renderTable();

    // The first press lands right of the title, on the row's stretched target, and inspects at once.
    press(target('MMR-2'));
    const body = await screen.findByTestId('panel-body');
    expect(body).toHaveTextContent('Body of MMR-2');
    expect(onOpen).not.toHaveBeenCalled();

    // The second press lands where the first did, now on the panel.
    press(body, 2);

    expect(onOpen).toHaveBeenCalledTimes(1);
    const [key, from, view] = onOpen.mock.calls[0] ?? [];
    expect(key).toBe('MMR-2');
    expect(from).toBe(target('MMR-2'));
    // Back returns to the list as the double press found it: the panel closed, the row selected.
    expect(view).toStrictEqual({ open: false, selected: 'MMR-2' });
  });

  it('counts a second press on the panel after a press on the ID too', async () => {
    const { onOpen } = await renderTable();
    const id = screen.getByRole('link', { name: 'Open MMR-1' });

    press(id);
    press(await screen.findByTestId('panel-body'), 2);

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]).toBe('MMR-1');
    expect(onOpen.mock.calls[0]?.[1]).toBe(id);
  });

  it('counts a second press on a control the panel put under the pointer, which never takes it', async () => {
    const { onOpen, onStart } = await renderTable();

    press(target('MMR-2'));
    press(await screen.findByRole('button', { name: 'Start' }), 2);

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
  });

  it('keeps the second pointerdown from opening an inspector menu before mousedown', async () => {
    const { onOpen, onMore } = await renderTable();
    press(target('MMR-2'));
    const trigger = await screen.findByRole('button', { name: 'More' });
    press(trigger, 2);
    expect(onMore).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledTimes(1);
    press(trigger);
    expect(onMore).toHaveBeenCalledOnce();
  });

  it('leaves a separate pointer press on the inspector menu to the trigger', async () => {
    const { onOpen, onMore } = await renderTable();
    press(target('MMR-2'), 1, { clientX: 80 });
    const trigger = await screen.findByRole('button', { name: 'More' });
    press(trigger, 1, { clientX: 180 });
    expect(onMore).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('leaves a press the browser counts as a new click to the panel’s control', async () => {
    const { onOpen, onStart } = await renderTable();

    press(target('MMR-2'));
    press(await screen.findByRole('button', { name: 'Start' }));
    // The next double click on the panel belongs to no row press.
    press(screen.getByTestId('panel-body'), 2);

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('leaves a press on a control outside the panel to that control', async () => {
    const { onOpen, onToolbar } = await renderTable();

    press(target('MMR-2'));
    await screen.findByTestId('panel-body');
    press(screen.getByRole('button', { name: 'Sort' }), 2);

    expect(onToolbar).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens nothing on a modified second press', async () => {
    const { onOpen } = await renderTable();

    press(target('MMR-2'));
    press(await screen.findByTestId('panel-body'), 2, { shiftKey: true });

    expect(onOpen).not.toHaveBeenCalled();
  });

  it('lets the next press after a double press through', async () => {
    const { onOpen, onStart } = await renderTable();

    press(target('MMR-2'));
    const start = await screen.findByRole('button', { name: 'Start' });
    // A second press the browser sends no dblclick for, then a fresh press.
    fireEvent.pointerDown(start, { button: 0 });
    fireEvent.mouseDown(screen.getByTestId('panel-body'), { button: 0, detail: 2 });
    expect(onOpen).toHaveBeenCalledTimes(1);
    press(start);

    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('still opens once on a double press that stays on the row, and a press inspects without opening', async () => {
    const { onOpen } = await renderTable();
    const user = userEvent.setup();

    await user.click(target('MMR-2'));
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(onOpen).not.toHaveBeenCalled();

    await user.dblClick(target('MMR-1'));
    await waitFor(() => {
      expect(onOpen).toHaveBeenCalledTimes(1);
    });
    expect(onOpen.mock.calls[0]?.[0]).toBe('MMR-1');
  });
});
