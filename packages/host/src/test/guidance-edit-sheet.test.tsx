import { MimirError } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guidanceDraft, guidanceEditChange, guidanceOpen } from '../api/fns/guidance';
import type { EngineChange, EngineRule } from '../api/guidance-queries';
import { forgetKept } from '../components/guidance-edit-kept';
import { GuidanceEditSheet } from '../components/guidance-edit-sheet';
import { change, draft, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { renderInRouter } from './router';

vi.mock('../api/fns/guidance');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

const REASON = change().reason;
const DRAFTED = draft().wording ?? '';
const TYPED = 'One owner, whichever store it is.';

/** The rule as `MMR-c1` holds it. */
const heldRule = (over: Parameters<typeof draft>[0] = {}): EngineRule =>
  rule({ draft: draft(over), held_by: 'MMR-c1' });

const serve = (rules: EngineRule[], changes: EngineChange[] = [change()]) => {
  serveGuidance({ changes, rules });
};

const noop = () => undefined;

function Sheet({
  open = true,
  onClose = noop,
  of,
}: {
  open?: boolean;
  onClose?: () => void;
  of?: string;
}) {
  return (
    <GuidanceEditSheet
      projectKey="MMR"
      rule="MMR-g7"
      open={open}
      onClose={onClose}
      {...(of === undefined ? {} : { change: of })}
    />
  );
}

async function openSheet(props: Parameters<typeof Sheet>[0] = {}) {
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderInRouter(<Sheet onClose={onClose} {...props} />, client);
  const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Wording' });
  return { ...view, box, onClose };
}

const type = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } });
};
const why = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Why it’s changing' });
const picker = () => screen.getByRole('combobox', { name: 'Change' });
const saveButton = (name = 'Save draft') => screen.getByRole('button', { name });
const press = async (name?: string) => {
  await waitFor(() => expect(saveButton(name)).toBeEnabled());
  await act(async () => {
    fireEvent.click(saveButton(name));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(guidanceDraft).mockReset();
});
afterEach(() => {
  onlineManager.setOnline(true);
  forgetKept();
});

describe('a rule no change holds', () => {
  it('opens a change under the rule’s title, with the reason typed', async () => {
    serve([rule()], []);
    vi.mocked(guidanceOpen).mockResolvedValue(change());
    const { box, onClose } = await openSheet();
    expect(screen.getByRole('dialog', { name: 'Edit wording' })).toBeInTheDocument();
    expect(box).toHaveValue(rule().version?.wording);
    expect(saveButton()).toBeDisabled();

    type(box, TYPED);
    expect(saveButton()).toBeDisabled();
    type(why(), 'It named one store.');
    await press();

    expect(guidanceOpen).toHaveBeenCalledWith({
      data: {
        drafts: [{ action: 'reword', base_version: 1, rule: 'MMR-g7', wording: TYPED }],
        project: 'MMR',
        reason: 'It named one store.',
        title: 'One board across clients',
      },
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('joins the open change picked, and leaves its reason alone', async () => {
    serve([rule()], [change({ id: 'MMR-c4', title: 'Name every store' })]);
    vi.mocked(guidanceDraft).mockResolvedValue(change({ id: 'MMR-c4' }));
    const { box } = await openSheet({ of: 'MMR-c4' });
    await waitFor(() => expect(why()).toHaveValue(REASON));
    expect(screen.getByRole('combobox', { name: 'Change' })).toHaveTextContent('Name every store');

    type(box, TYPED);
    await press();

    expect(guidanceDraft).toHaveBeenCalledWith({
      data: {
        draft: { action: 'reword', base_version: 1, rule: 'MMR-g7', wording: TYPED },
        id: 'MMR-c4',
      },
    });
    expect(guidanceEditChange).not.toHaveBeenCalled();
  });

  it('stops when a newer version settled since it opened', async () => {
    serve([rule()], []);
    const { box } = await openSheet();
    type(box, TYPED);
    type(why(), 'It named one store.');
    const { version } = rule();
    serve(
      [
        rule({
          current_version: 2,
          version: version && { ...version, version: 2, wording: 'Settled since.' },
        }),
      ],
      [],
    );
    await press();

    await expect(
      screen.findByRole('region', { name: 'This rule changed while you were writing' }),
    ).resolves.toHaveTextContent('v2 is now in force');
    expect(box).toHaveValue(TYPED);
    expect(guidanceOpen).not.toHaveBeenCalled();
  });

  it('shows a version that settled as the save was on its way, and saves over it next', async () => {
    serve([rule()], []);
    const { box } = await openSheet();
    type(box, TYPED);
    type(why(), 'It named one store.');
    const { version } = rule();
    vi.mocked(guidanceOpen).mockImplementationOnce(async () => {
      const settled = version && { ...version, version: 2, wording: 'Settled since.' };
      serve([rule({ current_version: 2, version: settled })], []);
      throw new MimirError('conflict', 'MMR-g7 is in force at v2, not v1');
    });
    await press();

    await expect(
      screen.findByRole('region', { name: 'This rule changed while you were writing' }),
    ).resolves.toHaveTextContent('Settled since.');
    expect(box).toHaveValue(TYPED);
    expect(toast.error).not.toHaveBeenCalled();

    vi.mocked(guidanceOpen).mockResolvedValue(change());
    await press();
    expect(guidanceOpen).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        drafts: [{ action: 'reword', base_version: 2, rule: 'MMR-g7', wording: TYPED }],
      }),
    });
  });

  it('keeps what was typed after the page was left with a save still out', async () => {
    serve([rule()], []);
    const out = Promise.withResolvers<EngineChange>();
    vi.mocked(guidanceOpen).mockReturnValue(out.promise);
    const first = await openSheet();
    type(first.box, TYPED);
    type(why(), 'It named one store.');
    await press();
    first.unmount();

    const second = await openSheet();
    type(second.box, 'Newer words.');
    await act(async () => out.resolve(change()));
    second.unmount();
    const { box } = await openSheet();
    expect(box).toHaveValue('Newer words.');
  });
});

describe('a newer version, with an open change picked for the edit', () => {
  const PICKED = change({ drafts: [], id: 'MMR-c4', title: 'Name every store' });
  const { version } = rule();
  const settled = rule({
    current_version: 2,
    version: version && { ...version, version: 2, wording: 'Settled since.' },
  });
  const typeInto = async () => {
    serve([rule()], [PICKED]);
    const { box } = await openSheet({ of: 'MMR-c4' });
    await waitFor(() => expect(why()).toHaveValue(REASON));
    type(box, TYPED);
  };
  const savesInto = async (name: string) => {
    vi.mocked(guidanceDraft).mockResolvedValue(PICKED);
    await press(name);
    expect(guidanceDraft).toHaveBeenLastCalledWith({
      data: {
        draft: { action: 'reword', base_version: 2, rule: 'MMR-g7', wording: TYPED },
        id: 'MMR-c4',
      },
    });
    expect(guidanceOpen).not.toHaveBeenCalled();
  };

  it('stays in that change when the version settled before the save', async () => {
    await typeInto();
    serve([settled], [PICKED]);
    await press();
    await screen.findByRole('region', { name: 'This rule changed while you were writing' });
    expect(picker()).toHaveTextContent('Name every store');
    await savesInto('Save draft');
  });

  it('stays in that change when the host refuses the save for it', async () => {
    await typeInto();
    vi.mocked(guidanceDraft).mockImplementationOnce(async () => {
      serve([settled], [PICKED]);
      throw new MimirError('conflict', 'MMR-g7 is in force at v2, not v1');
    });
    await press();
    await screen.findByRole('region', { name: 'This rule changed while you were writing' });
    expect(picker()).toHaveTextContent('Name every store');
    await savesInto('Save draft');
  });

  it('moves to a new change, and says so, when that change has closed too', async () => {
    await typeInto();
    serve([settled], [{ ...PICKED, lifecycle: 'approved' }]);
    await press();
    await expect(
      screen.findByRole('region', {
        name: '“Name every store” was approved while you were writing',
      }),
    ).resolves.toHaveTextContent('Settled since.');
    expect(picker()).toHaveTextContent('New change');
    expect(guidanceDraft).not.toHaveBeenCalled();
  });

  it('keeps a reason typed for the closed change beside one typed for a new change', async () => {
    serve([rule()], [PICKED]);
    const { box } = await openSheet();
    type(box, TYPED);
    type(why(), 'It named one store.');
    fireEvent.click(picker());
    fireEvent.click(await screen.findByRole('option', { name: /Name every store/u }));
    await waitFor(() => expect(why()).toHaveValue(REASON));
    type(why(), 'Every store has one owner.');
    serve([settled], [{ ...PICKED, lifecycle: 'approved' }]);
    await press();
    await screen.findByRole('region', { name: /was approved while you were writing/u });
    expect(why()).toHaveValue('It named one store.\n\nEvery store has one owner.');
  });
});

describe('a rule an open change holds', () => {
  it('saves over the draft on the edit it was made over, and the reason', async () => {
    serve([heldRule({ edit: 3 })]);
    vi.mocked(guidanceDraft).mockResolvedValue(change({ drafts: [draft({ edit: 4 })] }));
    vi.mocked(guidanceEditChange).mockResolvedValue(change());
    const { box, onClose } = await openSheet();
    expect(screen.getByRole('dialog', { name: 'Edit the draft' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Change' })).toHaveAttribute('data-disabled');
    await waitFor(() => expect(why()).toHaveValue(REASON));

    type(box, TYPED);
    type(why(), 'It named one store.');
    await press();

    expect(guidanceDraft).toHaveBeenCalledWith({
      data: { draft: { edit: 3, rule: 'MMR-g7', wording: TYPED }, id: 'MMR-c1' },
    });
    expect(guidanceEditChange).toHaveBeenCalledWith({
      data: { id: 'MMR-c1', reason: 'It named one store.', revision: 1 },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('writes nothing when nothing changed', async () => {
    serve([heldRule()]);
    const { onClose } = await openSheet();
    await press();
    expect(guidanceDraft).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('says the reason saved when the draft behind it is refused, and never sends it twice', async () => {
    serve([heldRule()]);
    vi.mocked(guidanceEditChange).mockResolvedValue(change());
    vi.mocked(guidanceDraft).mockRejectedValueOnce(new MimirError('validation', 'too long'));
    vi.mocked(guidanceDraft).mockResolvedValue(change());
    const { box, onClose } = await openSheet();
    await waitFor(() => expect(why()).toHaveValue(REASON));
    type(box, TYPED);
    type(why(), 'It named one store.');
    await press();
    await expect(
      screen.findByText(/The reason saved, but the draft didn’t/u),
    ).resolves.toBeVisible();

    serve([heldRule()], [change({ reason: 'It named one store.' })]);
    await press();
    expect(guidanceEditChange).toHaveBeenCalledOnce();
    expect(guidanceDraft).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows a reason edited meanwhile instead of replacing it', async () => {
    serve([heldRule()]);
    const { onClose } = await openSheet();
    await waitFor(() => expect(why()).toHaveValue(REASON));
    type(why(), 'It named one store.');
    serve([heldRule()], [change({ reason: 'An agent said why.' })]);
    await press();

    const card = await screen.findByRole('region', { name: /reason was edited while/u });
    expect(card).toHaveTextContent('An agent said why.');
    expect(guidanceEditChange).not.toHaveBeenCalled();

    vi.mocked(guidanceEditChange).mockResolvedValue(change());
    await press('Save over it');
    expect(guidanceEditChange).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('a reason edited as the save was on its way', () => {
  const MOVED = new MimirError('conflict', 'MMR-c1 is at revision 2, not 1: reason edited');
  /** The host refuses the reason, and reads from then on show the change as `now`. */
  const refuseReason = async (now: Partial<EngineChange>) => {
    serve([heldRule()]);
    const sheet = await openSheet();
    await waitFor(() => expect(why()).toHaveValue(REASON));
    type(why(), 'It named one store.');
    vi.mocked(guidanceEditChange).mockImplementationOnce(async () => {
      serve([heldRule()], [change({ revision: 2, ...now })]);
      throw MOVED;
    });
    await press();
    return sheet;
  };

  it('is shown beside the one typed, which the next press saves over it', async () => {
    const { onClose } = await refuseReason({ reason: 'An agent said why.' });
    await expect(
      screen.findByRole('region', { name: /reason was edited while/u }),
    ).resolves.toHaveTextContent('An agent said why.');
    expect(why()).toHaveValue('It named one store.');
    expect(toast.error).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    vi.mocked(guidanceEditChange).mockResolvedValue(change());
    await press('Save over it');
    expect(guidanceEditChange).toHaveBeenLastCalledWith({
      data: { id: 'MMR-c1', reason: 'It named one store.', revision: 2 },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('is no conflict when it now reads as typed', async () => {
    const { onClose } = await refuseReason({ reason: 'It named one store.' });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});

describe('a save that meets a newer draft', () => {
  const NEWER = 'Each store has one owner, and a host runs it.';
  const CONFLICT = new MimirError('conflict', 'the draft is at edit 2, not 1', 'save over edit 2');

  const meetNewer = async (over: Partial<EngineRule> = {}, changes?: EngineChange[]) => {
    serve([heldRule()]);
    const sheet = await openSheet();
    await waitFor(() => expect(why()).toHaveValue(REASON));
    type(sheet.box, TYPED);
    vi.mocked(guidanceDraft).mockRejectedValueOnce(CONFLICT);
    serve([{ ...heldRule({ edit: 2, wording: NEWER }), ...over }], changes);
    await press();
    return sheet;
  };

  it('keeps what was typed, shows the newer text, and saves over it on the next press', async () => {
    const { box, onClose } = await meetNewer();
    const card = await screen.findByRole('region', {
      name: 'This draft changed while you were writing',
    });
    expect(card).toHaveTextContent('Each store has one owner');
    expect(card).toHaveFocus();
    expect(box).toHaveValue(TYPED);
    expect(toast.error).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    vi.mocked(guidanceDraft).mockResolvedValue(change());
    await press('Save over it');
    expect(guidanceDraft).toHaveBeenLastCalledWith({
      data: { draft: { edit: 2, rule: 'MMR-g7', wording: TYPED }, id: 'MMR-c1' },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('takes the newer text on request, and gives the typed text back', async () => {
    const { box } = await meetNewer();
    fireEvent.click(await screen.findByRole('button', { name: 'Use the newer text' }));
    expect(box).toHaveValue(NEWER);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(box).toHaveValue(TYPED);
  });

  it('closes when the newer draft is the one it sent, whose answer never came', async () => {
    serve([heldRule()]);
    const { box, onClose } = await openSheet();
    type(box, TYPED);
    vi.mocked(guidanceDraft).mockRejectedValueOnce(new Error('Failed to fetch'));
    await press();
    await expect(screen.findByText(/may have saved/u)).resolves.toBeVisible();

    vi.mocked(guidanceDraft).mockRejectedValueOnce(CONFLICT);
    serve([heldRule({ edit: 2, wording: TYPED })]);
    await press();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('offers a new change once its own has closed, with the text and the reason', async () => {
    const { box } = await meetNewer({ draft: null, held_by: null }, [
      change({ lifecycle: 'declined', state: 'declined' }),
    ]);
    await expect(
      screen.findByRole('region', { name: /was declined while you were writing/u }),
    ).resolves.toBeInTheDocument();
    expect(box).toHaveValue(TYPED);
    expect(why()).toHaveValue(REASON);

    vi.mocked(guidanceOpen).mockResolvedValue(change({ id: 'MMR-c2' }));
    await press();
    expect(guidanceOpen).toHaveBeenCalledWith({
      data: expect.objectContaining({
        drafts: [{ action: 'reword', base_version: 1, rule: 'MMR-g7', wording: TYPED }],
        reason: REASON,
      }),
    });
  });
});

test('a rule taken out of its open change can be saved in another, its reason included', async () => {
  serve([heldRule()]);
  const { box } = await openSheet();
  await waitFor(() => expect(why()).toHaveValue(REASON));
  type(box, TYPED);
  type(why(), 'It named one store.');
  serve([rule()]);
  await press();
  await screen.findByRole('region', { name: 'This rule left its change while you were writing' });
  expect(guidanceEditChange).not.toHaveBeenCalled();
  expect(guidanceDraft).not.toHaveBeenCalled();

  vi.mocked(guidanceOpen).mockResolvedValue(change({ id: 'MMR-c2' }));
  await press();
  expect(guidanceOpen).toHaveBeenCalledWith({
    data: expect.objectContaining({
      drafts: [{ action: 'reword', base_version: 1, rule: 'MMR-g7', wording: TYPED }],
      reason: 'It named one store.',
    }),
  });
});

const proposed = (over: Parameters<typeof draft>[0] = {}) =>
  rule({
    draft: draft({ action: 'add', base_version: null, ...over }),
    held_by: 'MMR-c1',
    state: 'proposed',
    version: null,
  });

test('a proposed rule’s newer title and why show before a save goes over them', async () => {
  serve([proposed()]);
  await openSheet();
  type(screen.getByRole('textbox', { name: 'Title' }), 'My title');
  vi.mocked(guidanceDraft).mockRejectedValueOnce(new MimirError('conflict', 'at edit 2, not 1'));
  serve([proposed({ edit: 2, title: 'An agent’s title', why: 'An agent said why.' })]);
  await press();
  const card = await screen.findByRole('region', { name: /draft changed while/u });
  expect(card).toHaveTextContent('An agent’s title');
  expect(card).toHaveTextContent('An agent said why.');
});

describe('typed text', () => {
  it('survives a close and comes back until it is cleared, which can be undone', async () => {
    serve([heldRule()]);
    const { box, rerender } = await openSheet();
    type(box, TYPED);
    rerender(<Sheet open={false} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    rerender(<Sheet />);

    const again = await screen.findByRole('textbox', { name: 'Wording' });
    expect(again).toHaveValue(TYPED);
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(again).toHaveValue(DRAFTED);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(again).toHaveValue(TYPED);
  });

  it('stays through a refusal, which says why', async () => {
    serve([heldRule()]);
    vi.mocked(guidanceDraft).mockRejectedValue(new MimirError('validation', 'wording is too long'));
    const { box, onClose } = await openSheet();
    type(box, TYPED);
    await press();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('wording is too long'));
    expect(box).toHaveValue(TYPED);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('holds Save offline, says why, and sends nothing on reconnect', async () => {
    serve([heldRule()]);
    const { box } = await openSheet();
    type(box, TYPED);
    act(() => {
      onlineManager.setOnline(false);
    });
    const save = saveButton();
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription(/You’re offline/u);
    fireEvent.click(save);
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(guidanceDraft).not.toHaveBeenCalled();
    expect(box).toHaveValue(TYPED);
    expect(save).not.toHaveAttribute('aria-disabled');
  });
});

test('shows what changed against the wording in force', async () => {
  serve([heldRule()]);
  await openSheet();
  fireEvent.click(screen.getByRole('tab', { name: 'What changed' }));
  const panel = screen.getByRole('tabpanel', { name: 'What changed' });
  expect(within(panel).getByRole('list', { name: 'Marks' })).toBeInTheDocument();
  expect(panel.querySelector('del')).not.toBeNull();
});

test('edits every word of a proposed rule, which has no version to compare with', async () => {
  const added = draft({ action: 'add', base_version: null });
  serve([rule({ draft: added, held_by: 'MMR-c1', state: 'proposed', version: null })]);
  await openSheet();
  expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('One board across clients');
  expect(screen.getByRole('textbox', { name: 'Why it exists' })).toHaveValue(added.why);
  expect(screen.getByRole('tab', { name: 'Preview' })).toBeInTheDocument();
});
