import { MimirError } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guidanceDraft, guidanceEditChange, guidanceOpen } from '../api/fns/guidance';
import type { EngineRule } from '../api/guidance-queries';
import { forgetKept } from '../components/guidance-edit-kept';
import { ruleRoute } from '../router';
import { engineProject } from './engine-fixtures';
import { change, check, draft, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';

vi.mock('../api/fns/guidance');
vi.mock('../api/fns/shell');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

const V1 = { ...(rule().version ?? expect.fail('no version')), reason: 'Written down once.' };
const V2 = {
  ...V1,
  change_id: 'MMR-c2',
  reason: 'The host owns the store now.',
  version: 2,
  wording: 'A host owns each store.',
};
const revised = rule({ current_version: 2, version: V2, versions: [V2, V1] });
const AWAITS = change({ checks: [check()], state: 'awaiting_operator' });
const heldRule = rule({ draft: draft(), held_by: 'MMR-c1', versions: [V1] });

const open = async (path = '/p/MMR/g7') => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderRoute([ruleRoute], path, client);
  await screen.findByRole('heading', { level: 1 });
  return view;
};
const serve = (of: EngineRule, changes = [AWAITS]) => {
  serveGuidance({ changes, rules: [of] });
};

beforeEach(() => {
  vi.clearAllMocks();
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetKept();
});

describe('a rule in force', () => {
  it('names the change that holds it and what that change would do', async () => {
    serve(heldRule);
    await open();
    const banner = await screen.findByRole('region', { name: 'Your call' });
    expect(banner).toHaveTextContent(`${AWAITS.title} would change this wording.`);
    expect(within(banner).getByRole('link', { name: 'Open the change' })).toHaveAttribute(
      'href',
      '/p/MMR/c1',
    );
    expect(screen.getByRole('button', { name: 'Edit the draft' })).toBeInTheDocument();
    expect(screen.getByText(V1.wording)).toBeInTheDocument();
    expect(screen.queryByText(draft().wording ?? '')).toBeNull();
  });

  it('shows past wording on History alone, after the version in force', async () => {
    serve(revised, [change({ id: 'MMR-c2', lifecycle: 'approved', title: 'One owner' })]);
    await open();
    expect(screen.getByRole('button', { name: 'Edit wording' })).toBeInTheDocument();
    expect(screen.queryByText(V1.wording)).toBeNull();

    fireEvent.click(await screen.findByRole('tab', { name: 'History 2' }));
    const now = await screen.findByRole('region', { name: 'In force v2' });
    expect(now).toHaveTextContent('Why it changedThe host owns the store now.');
    await waitFor(() => expect(within(now).getByRole('link')).toHaveAccessibleName('One owner'));
    const past = screen.getByRole('region', { name: 'Replaced v1' });
    expect(past).toHaveTextContent(V1.wording);
    expect(now.compareDocumentPosition(past)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('keeps its scope and record in a margin beside the sidebar, and in a Details tab below it', async () => {
    serve(revised, []);
    const { unmount } = await open('/p/MMR/g7?tab=details');
    expect(screen.getByRole('tab', { name: 'Details', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Applies to' })).toHaveTextContent(V2.applies_to);
    unmount();

    stubViewport('desktop');
    await open('/p/MMR/g7?tab=details');
    expect(screen.queryByRole('tab', { name: 'Details' })).toBeNull();
    const margin = screen.getByRole('complementary', { name: 'About this rule' });
    expect(margin).toHaveTextContent(V2.why);
  });
});

describe('a rule not in force', () => {
  it('proposed: shows what its change would put in force, and no history', async () => {
    const added = draft({ action: 'add', base_version: null, title: 'Name the host' });
    serve(rule({ draft: added, held_by: 'MMR-c1', state: 'proposed', version: null }), [
      change({ drafts: [added] }),
    ]);
    await open();
    expect(screen.getByRole('heading', { level: 1, name: 'Name the host' })).toBeInTheDocument();
    await expect(screen.findByText(/would put this rule in force/u)).resolves.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /History/u })).toBeNull();
  });

  it('proposed by a change that closed: leads to that change', async () => {
    serve(rule({ state: 'proposed', version: null }), [
      change({ lifecycle: 'declined', state: 'declined', title: 'Name every host' }),
    ]);
    await open();
    const banner = await screen.findByRole('region', { name: 'Never in force' });
    expect(banner).toHaveTextContent('Name every host proposed this rule');
    expect(screen.queryByRole('button', { name: /^Edit/u })).toBeNull();
  });

  it('retired: says why and what took over, and leaves its wording to History', async () => {
    const retired = rule({
      retired_at: new Date('2026-12-20T09:00:00.000Z'),
      retired_by: { change: 'MMR-c2', reason: 'The guides say it now.' },
      state: 'retired',
      version: null,
      versions: [V1],
    });
    const next = rule({
      id: 'MMR-g8',
      version: { ...V1, replaces: 'MMR-g7', title: 'Say it once' },
    });
    serveGuidance({ changes: [change({ id: 'MMR-c2' })], rules: [retired, next] });
    await open();
    const banner = await screen.findByRole('region', { name: 'No longer in force' });
    await waitFor(() => expect(banner).toHaveTextContent('Say it once took over from it.'));
    expect(banner).toHaveTextContent('The guides say it now.');
    expect(screen.queryByText(V1.wording)).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /History/u }));
    await expect(screen.findByText(V1.wording)).resolves.toBeInTheDocument();
  });
});

const openRetire = async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: /^More actions/u }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retire this rule…' }));
  return screen.findByRole('dialog', { name: 'Retire this rule' });
};
const why = () => screen.getByRole('textbox', { name: 'Why it’s changing' });
const save = async (name = 'Save draft') => {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};

describe('Retire this rule', () => {
  it('drafts the retirement in a new change, with its reason', async () => {
    serve(rule({ versions: [V1] }), []);
    vi.mocked(guidanceOpen).mockResolvedValue(change());
    const sheet = await openRetire();
    expect(sheet).toHaveTextContent(V1.wording);
    fireEvent.change(why(), { target: { value: 'Nothing reads it.' } });
    await save();
    expect(guidanceOpen).toHaveBeenCalledWith({
      data: {
        drafts: [{ action: 'retire', base_version: 1, rule: 'MMR-g7' }],
        project: 'MMR',
        reason: 'Nothing reads it.',
        title: V1.title,
      },
    });
  });

  it('keeps the reason typed when another change retires the rule first', async () => {
    serve(rule({ versions: [V1] }), []);
    await openRetire();
    fireEvent.change(why(), { target: { value: 'Nothing reads it.' } });
    const theirs = draft({
      action: 'retire',
      applies_to: null,
      title: null,
      why: null,
      wording: null,
    });
    serve(rule({ draft: theirs, held_by: 'MMR-c5', versions: [V1] }), [
      change({ drafts: [theirs], id: 'MMR-c5', reason: 'An agent said why.' }),
    ]);
    await save();
    await expect(
      screen.findByRole('region', { name: 'An open change already retires this rule' }),
    ).resolves.toHaveTextContent('An agent said why.');
    expect(why()).toHaveValue('Nothing reads it.');

    vi.mocked(guidanceEditChange).mockResolvedValue(change());
    vi.mocked(guidanceDraft).mockResolvedValue(change());
    await save('Save over it');
    expect(guidanceEditChange).toHaveBeenCalledWith({
      data: { id: 'MMR-c5', reason: 'Nothing reads it.', revision: 1 },
    });
  });

  it('offers a new change once the rule has left the open one', async () => {
    serve(heldRule);
    await openRetire();
    await waitFor(() => expect(why()).toHaveValue(AWAITS.reason));
    serve(rule({ versions: [V1] }));
    await save();
    await screen.findByRole('region', { name: 'This rule left its change while you were writing' });
    expect(screen.getByRole('combobox', { name: 'Change' })).not.toHaveAttribute('data-disabled');
    expect(why()).toHaveValue(AWAITS.reason);
    expect(guidanceDraft).not.toHaveBeenCalled();
  });

  it('stays in the open change picked when a newer version settles', async () => {
    const picked = change({ drafts: [], id: 'MMR-c5', title: 'Trim the store rules' });
    serve(rule({ versions: [V1] }), [picked]);
    await openRetire();
    const picker = screen.getByRole('combobox', { name: 'Change' });
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole('option', { name: /Trim the store rules/u }));
    await waitFor(() => expect(why()).toHaveValue(picked.reason));
    const newer = { ...V1, version: 2, wording: 'Settled since.' };
    serve(rule({ current_version: 2, version: newer, versions: [newer, V1] }), [picked]);
    await save();
    await screen.findByRole('region', { name: 'This rule changed while you were writing' });
    expect(picker).toHaveTextContent('Trim the store rules');

    vi.mocked(guidanceDraft).mockResolvedValue(picked);
    await save();
    expect(guidanceDraft).toHaveBeenLastCalledWith({
      data: { draft: { action: 'retire', base_version: 2, rule: 'MMR-g7' }, id: 'MMR-c5' },
    });
    expect(guidanceOpen).not.toHaveBeenCalled();
  });

  it('takes a reason typed for a change that closed into a new one', async () => {
    const picked = change({ drafts: [], id: 'MMR-c5', title: 'Trim the store rules' });
    serve(rule({ versions: [V1] }), [picked]);
    await openRetire();
    fireEvent.change(why(), { target: { value: 'Nothing reads it.' } });
    const picker = screen.getByRole('combobox', { name: 'Change' });
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole('option', { name: /Trim the store rules/u }));
    await waitFor(() => expect(why()).toHaveValue(picked.reason));
    fireEvent.change(why(), { target: { value: 'The guides say it.' } });
    const newer = { ...V1, version: 2, wording: 'Settled since.' };
    serve(rule({ current_version: 2, version: newer, versions: [newer, V1] }), [
      { ...picked, lifecycle: 'approved' },
    ]);
    await save();
    await screen.findByRole('region', { name: /was approved while you were writing/u });
    expect(picker).toHaveTextContent('New change');
    expect(why()).toHaveValue('Nothing reads it.\n\nThe guides say it.');
  });

  it('shows a draft that moved on before it drops it', async () => {
    serve(heldRule);
    await openRetire();
    await waitFor(() => expect(why()).toHaveValue(AWAITS.reason));
    vi.mocked(guidanceDraft).mockRejectedValueOnce(new MimirError('conflict', 'at edit 2, not 1'));
    serve({ ...heldRule, draft: draft({ edit: 2, wording: 'Somebody wrote more.' }) });
    await save();
    await expect(
      screen.findByRole('region', { name: 'This draft changed while you were writing' }),
    ).resolves.toHaveTextContent('Saving retires the rule there');

    vi.mocked(guidanceDraft).mockResolvedValue(change());
    await save('Save over it');
    expect(guidanceDraft).toHaveBeenLastCalledWith({
      data: { draft: { action: 'retire', edit: 2, rule: 'MMR-g7' }, id: 'MMR-c1' },
    });
  });
});
