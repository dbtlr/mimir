import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { update } from '../api/fns/nodes';
import { updateProject } from '../api/fns/shell';
import type { DirectionTarget } from '../api/node-mutations';
import { DirectionSheet } from '../components/direction-sheet';
import { toast } from '../components/patterns/notice';
import { stubViewport } from './viewport';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../components/patterns/notice', () => ({ toast: { error: vi.fn() } }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

const PROSE = 'Land the console direction line.\n\n- **cut** the dialog\n- wire the PATCH\n';
const MIMIR: DirectionTarget = { key: 'MMR', kind: 'project' };
const CONSOLE: DirectionTarget = { id: 'MMR-12', kind: 'node' };

/**
 * A record's More and the sheet it opens, as a container's header holds them:
 * the sheet returns focus to More when it closes. Returns the close spy.
 */
function Header({
  subject,
  next,
  onClose,
}: {
  subject: DirectionTarget;
  next: string | undefined;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={more} type="button" onClick={() => setOpen(true)}>
        More
      </button>
      <button type="button">Elsewhere</button>
      <DirectionSheet
        subject={subject}
        title="Console"
        next={next}
        open={open}
        finalFocus={() => more.current}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      />
    </>
  );
}

/** Open the rewrite for `subject`, as More's Edit direction… does; returns the sheet and its close spy. */
async function openRewrite(subject: DirectionTarget, next: string | undefined) {
  const onClose = vi.fn();
  render(<Header subject={subject} next={next} onClose={onClose} />, { wrapper });
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  const sheet = await screen.findByRole('dialog', { name: 'Edit direction' });
  return { onClose, sheet };
}

const directionBox = () => screen.getByRole('textbox', { name: 'Direction' });

/** Replace the draft with `text` (or clear it) and Save. */
async function saveAs(text: string) {
  const box = directionBox();
  await userEvent.clear(box);
  if (text !== '') {
    await userEvent.type(box, text);
  }
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
}

describe('direction sheet (MMR-450, MMR-726, MMR-818)', () => {
  it('is a Form sheet titled Edit direction, naming the record, on the current text', async () => {
    const { sheet } = await openRewrite(CONSOLE, PROSE);

    expect(sheet).toHaveAccessibleDescription('MMR-12 Console');
    expect(within(sheet).getByText('MMR-12')).toHaveClass('font-mono');
    expect(directionBox()).toHaveValue(PROSE);
    await waitFor(() => {
      expect(directionBox()).toHaveFocus();
    });
  });

  it('previews the draft as rendered prose, and says so when it is empty', async () => {
    const { sheet } = await openRewrite(CONSOLE, PROSE);
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Preview' }));
    expect(within(sheet).getByText('cut').tagName).toBe('STRONG');

    await userEvent.click(within(sheet).getByRole('tab', { name: 'Write' }));
    await userEvent.clear(directionBox());
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Preview' }));
    expect(within(sheet).getByText('No direction set.')).toBeDefined();
  });

  it('Cancel closes it without a write, and focus returns to More', async () => {
    stubViewport('desktop');
    const { onClose } = await openRewrite(MIMIR, PROSE);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(updateProject).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'More' })).toHaveFocus();
    });
  });

  it('Save writes the project’s direction with the rewritten text, then closes on More', async () => {
    const { onClose } = await openRewrite(MIMIR, PROSE);
    await saveAs('Rewritten direction.');

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(updateProject).toHaveBeenCalledWith({
      data: { id: 'MMR', next: 'Rewritten direction.' },
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'More' })).toHaveFocus();
    });
  });

  it('an untouched Save writes nothing, even after another writer rewrote the direction', async () => {
    const onClose = vi.fn();
    const { rerender } = render(<Header subject={CONSOLE} next="Old plan." onClose={onClose} />, {
      wrapper,
    });
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await screen.findByRole('dialog', { name: 'Edit direction' });
    // An agent rewrites the direction while the sheet is open; the page's poll hands it down.
    rerender(<Header subject={CONSOLE} next="Agent plan." onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('a node subject writes through the node update', async () => {
    await openRewrite(CONSOLE, 'Old plan.');
    await saveAs('New plan.');

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith({ data: { id: 'MMR-12', next: 'New plan.' } });
    });
  });

  it('a refused write keeps the sheet open on the draft and toasts the cause', async () => {
    vi.mocked(update).mockRejectedValueOnce(new Error('MMR-12 is archived'));
    const { onClose, sheet } = await openRewrite(CONSOLE, 'Old plan.');
    await saveAs('New plan.');

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('MMR-12 is archived');
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Edit direction' })).toBe(sheet);
    expect(directionBox()).toHaveValue('New plan.');
    await waitFor(() => {
      expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled();
    });
  });

  it('holds Save while the browser is offline', async () => {
    const { sheet } = await openRewrite(CONSOLE, 'Old plan.');
    onlineManager.setOnline(false);

    await waitFor(() => {
      expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
    });
  });

  it('opens each time on the saved text, not the last opening’s draft', async () => {
    await openRewrite(CONSOLE, 'Old plan.');
    await userEvent.type(directionBox(), ' Scratch.');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit direction' })).toBeNull();
    });

    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await screen.findByRole('dialog', { name: 'Edit direction' });
    expect(directionBox()).toHaveValue('Old plan.');
  });

  it('saving an emptied project direction clears it with null', async () => {
    await openRewrite(MIMIR, PROSE);
    await saveAs('');

    await waitFor(() => {
      expect(updateProject).toHaveBeenCalledWith({ data: { id: 'MMR', next: null } });
    });
  });

  it('saving a whitespace-only node direction clears it with null', async () => {
    await openRewrite(CONSOLE, 'Old plan.');
    await saveAs('  \n ');

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith({ data: { id: 'MMR-12', next: null } });
    });
  });

  it('saving a blank direction that was already blank leaves it alone', async () => {
    await openRewrite(CONSOLE, undefined);
    await userEvent.type(directionBox(), '  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(vi.mocked(update).mock.calls[0]![0].data.next).toBeUndefined();
  });
});
