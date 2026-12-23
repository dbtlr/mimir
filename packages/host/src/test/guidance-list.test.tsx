import { MimirError } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guidanceDraft, guidanceEditRule, guidanceOpen, guidanceRules } from '../api/fns/guidance';
import type { EngineRule } from '../api/guidance-queries';
import { forgetKept } from '../components/guidance-edit-kept';
import { guidanceRoute } from '../router';
import { engineProject } from './engine-fixtures';
import { change, check, draft, finding, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';

vi.mock('../api/fns/guidance');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

const named = (id: string, title: string, over: Partial<EngineRule> = {}): EngineRule => {
  const base = rule({ id, ...over });
  return { ...base, version: base.version && { ...base.version, title } };
};
const STORE = named('MMR-g7', 'One board across clients');
const TILE = named('MMR-g9', 'The tile is fixed artwork', { kind: 'branding', tags: ['brand'] });
const RETIRED = rule({
  draft: null,
  id: 'MMR-g10',
  retired_at: new Date('2026-12-20T09:00:00.000Z'),
  state: 'retired',
  version: null,
});
const GAPS = change({ checks: [check({ findings: [finding()] })] });

const open = async (path = '/p/MMR/guidance') => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderRoute([guidanceRoute], path, client);
  const list = await screen.findByRole('region', { name: 'Guidance' });
  return { ...view, list };
};

beforeEach(() => {
  vi.clearAllMocks();
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  serveNodes({ nodes: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  serveGuidance({ changes: [GAPS], rules: [STORE, TILE, RETIRED] });
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  forgetKept();
});

describe('the Guidance list', () => {
  it('leads with each open change, its exact state, and the rules it touches', async () => {
    await open();
    const card = await screen.findByRole('article', { name: GAPS.title });
    await waitFor(() => expect(card).toHaveTextContent('1 gap to answer'));
    expect(card).toHaveTextContent('Changes One board across clients.');
    expect(within(card).getByRole('link')).toHaveAttribute('href', '/p/MMR/c1');
    expect(screen.getByText('2 rules in force.')).toBeInTheDocument();
  });

  it('keeps retired rules in a closed fold, and out of the count', async () => {
    await open();
    const fold = await screen.findByRole('button', { name: /^Retired/u });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(fold);
    expect(screen.getByRole('link', { name: 'MMR-g10' })).toHaveAttribute('href', '/p/MMR/g10');
  });

  it('narrows to the rules in force a search finds, and steps the rest aside', async () => {
    const { list, router } = await open();
    await within(list).findByRole('link', { name: 'One board across clients' });
    fireEvent.change(within(list).getByRole('searchbox'), { target: { value: 'tile' } });
    await expect(within(list).findByText('1 of 2 rules in force')).resolves.toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ q: 'tile' });
    expect(within(list).queryByRole('link', { name: 'One board across clients' })).toBeNull();
    expect(within(list).queryByRole('article', { name: GAPS.title })).toBeNull();
    expect(within(list).queryByRole('button', { name: /^Retired/u })).toBeNull();
  });

  it('filters by kind and tag, counting before it applies', async () => {
    const { list, router } = await open();
    await within(list).findByRole('link', { name: 'One board across clients' });
    fireEvent.click(within(list).getByRole('button', { name: 'Filter' }));
    const sheet = await screen.findByRole('dialog', { name: 'Filter rules' });
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Branding' }));
    fireEvent.click(within(sheet).getByRole('radio', { name: 'brand' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Show 1 rule' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ kind: 'branding', tag: 'brand' }),
    );
    expect(within(list).getByRole('button', { name: 'Filter, 2 applied' })).toBeInTheDocument();
  });

  it.each([
    ['nothing at all', '', {}, /^No rules yet/u],
    ['no match', '?kind=product', { rules: [STORE] }, 'No rules match.'],
  ])('says so with %s', async (_name, query, world, words) => {
    serveGuidance(world);
    await open(`/p/MMR/guidance${query}`);
    await expect(screen.findByText(words)).resolves.toBeInTheDocument();
  });

  it('says it could not load when the host never answers', async () => {
    vi.mocked(guidanceRules).mockRejectedValue(new Error('Failed to fetch'));
    await open();
    await expect(screen.findByText(/^Unreachable/u)).resolves.toBeInTheDocument();
    expect(screen.getByText(/^Offline/u)).toBeInTheDocument();
  });

  it('is a table beside the sidebar, each row one link to its rule', async () => {
    stubViewport('desktop');
    const { list } = await open();
    const link = await within(list).findByRole('link', { name: 'One board across clients' });
    expect(link).toHaveAttribute('href', '/p/MMR/g7');
    expect(link).toHaveAccessibleDescription('MMR-g7 Architecture Every client and store');
    expect(screen.getByRole('button', { name: 'Propose a rule' })).toBeInTheDocument();
  });
});

const type = (name: string, value: string) => {
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
};
const save = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  });
};

const fill = async () => {
  await open();
  fireEvent.click(await screen.findByRole('button', { name: 'Propose a rule' }));
  await screen.findByRole('dialog', { name: 'Propose a rule' });
  type('Title', 'Name the host');
  type('Wording', 'Say which host a board is on.');
  type('Applies to', 'Every client');
  type('Why it exists', 'Two hosts look alike.');
  type('Why it’s changing', 'We run two hosts now.');
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  fireEvent.click(screen.getByRole('combobox', { name: 'Kind' }));
  const options = await screen.findAllByRole('option');
  expect(options.map((option) => option.textContent)).toEqual([
    'Principle',
    'Architecture',
    'Product',
    'Branding',
  ]);
  fireEvent.click(screen.getByRole('option', { name: 'Product' }));
};

describe('Propose a rule', () => {
  const DRAFT = {
    action: 'add',
    applies_to: 'Every client',
    kind: 'product',
    title: 'Name the host',
    why: 'Two hosts look alike.',
    wording: 'Say which host a board is on.',
  };

  /** `MMR-c2` as the host has it: it holds a proposal of these words, which `session` wrote. */
  const serveProposed = ({
    session,
    wording = DRAFT.wording,
  }: {
    session: string | null;
    wording?: string;
  }) => {
    const held = draft({ ...DRAFT, action: 'add', base_version: null, rule: 'MMR-g13', wording });
    const joined = {
      at: held.created_at,
      caller: null,
      change_id: 'MMR-c2',
      from_value: null,
      kind: 'member',
      reason: null,
      rule_id: 'MMR-g13',
      session,
      to_value: 'added',
    } as const;
    serveGuidance({
      changes: [
        change({
          drafts: [held],
          history: [joined],
          id: 'MMR-c2',
          reason: 'We run two hosts now.',
        }),
      ],
      rules: [
        rule({
          draft: held,
          held_by: 'MMR-c2',
          id: 'MMR-g13',
          kind: 'product',
          state: 'proposed',
          version: null,
        }),
      ],
    });
  };

  it('opens a change under the rule’s title', async () => {
    vi.mocked(guidanceOpen).mockResolvedValue(change({ id: 'MMR-c2' }));
    await fill();
    await save();
    expect(guidanceOpen).toHaveBeenCalledWith({
      data: {
        drafts: [DRAFT],
        project: 'MMR',
        reason: 'We run two hosts now.',
        title: 'Name the host',
      },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('never proposes a rule twice when the first answer was lost', async () => {
    vi.mocked(guidanceOpen).mockRejectedValue(new Error('Failed to fetch'));
    await fill();
    await save();
    await expect(screen.findByText(/may have saved/u)).resolves.toBeInTheDocument();
    serveProposed({ session: null });
    await save();
    expect(guidanceOpen).toHaveBeenCalledOnce();
    expect(guidanceDraft).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('never proposes it twice after the sheet was closed and opened again', async () => {
    vi.mocked(guidanceOpen).mockRejectedValue(new Error('Failed to fetch'));
    await fill();
    await save();
    await screen.findByText(/may have saved/u);
    serveProposed({ session: null });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Propose a rule' }));
    await screen.findByRole('dialog', { name: 'Propose a rule' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled());
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(guidanceOpen).toHaveBeenCalledOnce();
  });

  it('still finds the rule that landed once Start over is undone', async () => {
    vi.mocked(guidanceOpen).mockRejectedValue(new Error('Failed to fetch'));
    await fill();
    await save();
    await screen.findByText(/may have saved/u);
    serveProposed({ session: null });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Propose a rule' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start over' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled());
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(guidanceOpen).toHaveBeenCalledOnce();
  });

  it('proposes another rule after Start over, and leaves the one that landed alone', async () => {
    vi.mocked(guidanceOpen).mockRejectedValueOnce(new Error('Failed to fetch'));
    vi.mocked(guidanceOpen).mockResolvedValue(change({ id: 'MMR-c3' }));
    await fill();
    await save();
    await screen.findByText(/may have saved/u);
    serveProposed({ session: null });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Propose a rule' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start over' }));
    type('Title', 'Keep one tile');
    type('Wording', 'The tile is fixed artwork.');
    type('Applies to', 'The brand');
    type('Why it exists', 'It drifted.');
    type('Why it’s changing', 'We redrew it.');
    fireEvent.click(screen.getByRole('combobox', { name: 'Kind' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Branding' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled());
    await save();
    expect(guidanceDraft).not.toHaveBeenCalled();
    expect(guidanceOpen).toHaveBeenCalledTimes(2);
  });

  it('saves words edited after a lost answer over the proposal that landed', async () => {
    vi.mocked(guidanceOpen).mockRejectedValue(new Error('Failed to fetch'));
    vi.mocked(guidanceDraft).mockResolvedValue(change({ id: 'MMR-c2' }));
    await fill();
    await save();
    await screen.findByText(/may have saved/u);
    serveProposed({ session: null });
    type('Wording', 'Say which host, always.');
    fireEvent.click(screen.getByRole('combobox', { name: 'Kind' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Principle' }));
    await save();
    expect(guidanceEditRule).toHaveBeenCalledWith({ data: { id: 'MMR-g13', kind: 'principle' } });
    expect(guidanceDraft).toHaveBeenCalledWith({
      data: {
        draft: { edit: 1, rule: 'MMR-g13', wording: 'Say which host, always.' },
        id: 'MMR-c2',
      },
    });
    expect(guidanceOpen).toHaveBeenCalledOnce();
  });

  it('says where the first save went when another change was picked since', async () => {
    vi.mocked(guidanceOpen).mockRejectedValue(new Error('Failed to fetch'));
    await fill();
    await save();
    await screen.findByText(/may have saved/u);
    fireEvent.click(screen.getByRole('combobox', { name: 'Change' }));
    fireEvent.click(await screen.findByRole('option', { name: GAPS.title }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled());
    serveProposed({ session: null });
    await save();
    await screen.findByRole('region', { name: `“${change().title}” already holds this rule` });
    expect(guidanceDraft).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Wording' })).toHaveValue(DRAFT.wording);
  });

  it.each([
    ['of other wording', { session: null, wording: 'Somebody else’s words.' }],
    ['an agent wrote word for word', { session: 'writer' }],
  ])('never takes a proposal %s for its own', async (_name, theirs) => {
    vi.mocked(guidanceOpen).mockRejectedValueOnce(new Error('Failed to fetch'));
    vi.mocked(guidanceOpen).mockResolvedValue(change({ id: 'MMR-c3' }));
    await fill();
    await save();
    await screen.findByText(/may have saved/u);
    serveProposed(theirs);
    await save();
    expect(guidanceOpen).toHaveBeenCalledTimes(2);
    expect(guidanceDraft).not.toHaveBeenCalled();
  });

  it('moves to a new change when the one picked has closed, with every word kept', async () => {
    await fill();
    fireEvent.click(screen.getByRole('combobox', { name: 'Change' }));
    fireEvent.click(await screen.findByRole('option', { name: GAPS.title }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Why it’s changing' })).toHaveValue(GAPS.reason),
    );
    vi.mocked(guidanceDraft).mockRejectedValue(new MimirError('conflict', 'MMR-c1 is declined'));
    serveGuidance({
      changes: [change({ lifecycle: 'declined', state: 'declined' })],
      rules: [STORE],
    });
    await save();
    await expect(
      screen.findByRole('region', { name: /was declined while you were writing/u }),
    ).resolves.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Change' })).toHaveTextContent('New change');
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Name the host');
  });
});
