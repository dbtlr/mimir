import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { accessGrants, createAccessGrant, revokeAccessGrant } from '../api/fns/access-grants';
import { consoleRoutes } from '../router';
import { engineProject } from './engine-fixtures';
import { listedGrant, serveGrants, TOKEN } from './grants-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { serveViews } from './views-fns';

vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');
vi.mock('../api/fns/access-grants');

/*
 * Settings › Access grants: what the page lists, what the New grant sheet
 * sends and shows, and that the token stays out of every cache. Layout, focus
 * after a row leaves, and the 44 targets are proved in e2e/access-grants.test.ts;
 * the wording of a row and of a refusal in server/access-grant-text.test.ts.
 */

const PATH = '/settings/access-grants';
const HOUR = 60 * 60 * 1000;

/** A read that never answers, so the list stays loading. */
// oxlint-disable-next-line promise/avoid-new -- a read that never answers
const never = () => new Promise<never>(() => undefined);

const writeText = vi.fn(async (_text: string) => undefined);

beforeEach(() => {
  serveViews();
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'NORN', title: 'Norn' }),
    ],
  });
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

async function open(client?: QueryClient) {
  const user = userEvent.setup();
  // After `setup`, which stands in a clipboard of its own.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await renderRoute(consoleRoutes, PATH, client);
  return user;
}

async function openSheet(client?: QueryClient) {
  const user = await open(client);
  await user.click(await screen.findByRole('button', { name: 'New grant' }));
  const sheet = within(await screen.findByRole('dialog', { name: 'New grant' }));
  return { sheet, user };
}

type Sheet = Awaited<ReturnType<typeof openSheet>>;

async function pickProject({ sheet, user }: Sheet, name: RegExp) {
  await user.click(sheet.getByRole('combobox', { name: 'Projects' }));
  await user.click(await screen.findByRole('option', { name }));
}

/**
 * Press Create grant where it stands, far from the presses after it. jsdom puts every press
 * at one point, where a second would be a double press's, which the sheet drops.
 */
async function pressCreate({ sheet, user }: Sheet) {
  const target = sheet.getByRole('button', { name: 'Create grant' });
  const coords = { clientX: 900, clientY: 700 };
  await user.pointer([
    { coords, target },
    { coords, keys: '[MouseLeft]', target },
    { coords: { clientX: 0, clientY: 0 }, target },
  ]);
}

/** Create a manage grant, which needs no project, and answer the token step. */
async function createFleet({ sheet, user }: Sheet) {
  await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'fleet');
  await user.click(sheet.getByRole('radio', { name: 'Manage' }));
  await pressCreate({ sheet, user });
  return within(await screen.findByRole('dialog', { name: 'Connect fleet' }));
}

describe('the list', () => {
  it('shows each grant with its level, its reach, and where it stands', async () => {
    serveGrants([
      listedGrant({ access: 'manage', name: 'fleet' }),
      listedGrant({
        last_used_at: new Date(Date.now() - 2 * HOUR).toISOString(),
        name: 'judge',
        projects: ['MMR', 'NORN'],
      }),
      listedGrant({ expires_at: '2020-12-18T12:00:00.000Z', name: 'old-ci' }),
    ]);
    await open();
    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      'fleetManage every projectNever used. Doesn’t expire.Revoke',
      'judgeRead MMR, NORNUsed 2h ago. Doesn’t expire.Revoke',
      'old-ciRead MMRExpired 18 December 2020. Never used.Revoke',
    ]);
    expect(
      rows.map((row) => row.querySelector('[data-slot="state-mark"]')?.getAttribute('data-shape')),
    ).toStrictEqual(['ring', 'solid', 'dash']);
  });

  it('says so when no agent has access', async () => {
    serveGrants();
    await open();
    await expect(screen.findByText('No remote agent has access.')).resolves.toBeVisible();
  });

  it('stands in a row while it loads', async () => {
    serveGrants();
    vi.mocked(accessGrants).mockImplementation(never);
    await open();
    await expect(screen.findByText('Loading the access grants.')).resolves.toBeInTheDocument();
  });

  it('says a failed read, and Retry reads again', async () => {
    serveGrants([listedGrant({ name: 'judge' })]);
    vi.mocked(accessGrants).mockRejectedValueOnce(new Error('unreachable'));
    const user = await open(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    await expect(screen.findByText('The access grants couldn’t be loaded.')).resolves.toBeVisible();
    expect(screen.getByText(/Offline — last synced/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await expect(screen.findByText('judge')).resolves.toBeVisible();
    expect(screen.queryByText(/Offline — last synced/)).toBeNull();
  });
});

describe('New grant', () => {
  it('waits for a name and a project, then sends them', async () => {
    serveGrants();
    const opened = await openSheet();
    const { sheet, user } = opened;
    const create = sheet.getByRole('button', { name: 'Create grant' });
    expect(create).toBeDisabled();
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'norn-review');
    expect(sheet.getByText('grant:norn-review')).toBeVisible();
    expect(create).toBeDisabled();
    await pickProject(opened, /NORN/);
    await user.click(sheet.getByRole('radio', { name: 'Write' }));
    expect(create).toBeEnabled();
    await pressCreate({ sheet, user });
    expect(createAccessGrant).toHaveBeenCalledWith({
      data: { access: 'write', name: 'norn-review', projects: ['NORN'] },
    });
    const connect = await screen.findByRole('dialog', { name: 'Connect norn-review' });
    expect(within(connect).getByText(/Write access to/)).toHaveTextContent('Write access to NORN');
  });

  it('lists every project on a press, and a search narrows them', async () => {
    serveGrants();
    const { sheet, user } = await openSheet();
    await user.click(sheet.getByRole('combobox', { name: 'Projects' }));
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    await user.keyboard('norn');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    await user.keyboard('zzz');
    await expect(screen.findByText('No project matches “nornzzz”.')).resolves.toBeVisible();
  });

  it('takes no projects for Manage, and finds the chosen ones again after it', async () => {
    serveGrants();
    const opened = await openSheet();
    const { sheet, user } = opened;
    await pickProject(opened, /MMR/);
    await user.click(sheet.getByRole('radio', { name: 'Manage' }));
    expect(sheet.queryByRole('combobox', { name: 'Projects' })).toBeNull();
    await user.click(sheet.getByRole('radio', { name: 'Read' }));
    expect(sheet.getByRole('button', { name: 'Remove MMR' })).toBeVisible();
  });

  it('shows a refused name at the field with the store’s reason, and keeps the form', async () => {
    serveGrants([listedGrant({ name: 'fleet' })]);
    const { sheet, user } = await openSheet();
    const name = sheet.getByRole('textbox', { name: 'Name' });
    await user.type(name, 'fleet');
    await user.click(sheet.getByRole('radio', { name: 'Manage' }));
    await pressCreate({ sheet, user });
    await expect(
      sheet.findByText(/^Not created: the name fleet is already taken\./),
    ).resolves.toBeVisible();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveValue('fleet');
    await user.type(name, '-2');
    expect(sheet.queryByText(/already taken/)).toBeNull();
  });

  it('sends nothing offline, and says why', async () => {
    serveGrants();
    const { sheet, user } = await openSheet();
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'fleet');
    await user.click(sheet.getByRole('radio', { name: 'Manage' }));
    act(() => onlineManager.setOnline(false));
    expect(sheet.getByRole('button', { name: 'Create grant' })).toBeDisabled();
    expect(sheet.getByText('You’re offline. Reconnect to create the grant.')).toBeVisible();
  });
});

describe('the token step', () => {
  it('holds the token nowhere but on the sheet, and drops it once the sheet closes', async () => {
    serveGrants();
    const client = new QueryClient();
    const opened = await openSheet(client);
    const step = await createFleet(opened);
    expect(step.getByText(TOKEN)).toBeVisible();
    const cached = () =>
      JSON.stringify([
        client
          .getQueryCache()
          .getAll()
          .map(({ queryKey, state }) => [queryKey, state]),
        client
          .getMutationCache()
          .getAll()
          .map(({ state }) => state),
        Object.entries(localStorage),
        Object.entries(sessionStorage),
        location.href,
      ]);
    await expect(screen.findByText('Never used.', { exact: false })).resolves.toBeInTheDocument();
    expect(cached()).toContain('fleet');
    expect(cached()).not.toContain(TOKEN);

    // The element that slides away can outlive the sheet, so it must not keep the token either.
    const shown = step.getByText(TOKEN);
    await opened.user.click(step.getByRole('button', { name: 'Done' }));
    expect(shown).toHaveTextContent('');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain(TOKEN);
    await opened.user.click(screen.getByRole('button', { name: 'New grant' }));
    const again = within(await screen.findByRole('dialog', { name: 'New grant' }));
    expect(again.getByRole('textbox', { name: 'Name' })).toHaveValue('');
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it('stays through Escape, and Close leaves', async () => {
    serveGrants();
    const opened = await openSheet();
    const step = await createFleet(opened);
    await opened.user.keyboard('{Escape}');
    expect(step.getByText(TOKEN)).toBeVisible();
    await opened.user.click(step.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('copies the token, says so, and copies the picked client’s command', async () => {
    serveGrants();
    const opened = await openSheet();
    const step = await createFleet(opened);
    const token = within(step.getByRole('group', { name: 'Token' }));
    await opened.user.click(token.getByRole('button', { name: 'Copy token' }));
    expect(writeText).toHaveBeenLastCalledWith(TOKEN);
    await expect(token.findByRole('button', { name: 'Copied' })).resolves.toBeVisible();
    expect(token.getByRole('status')).toHaveTextContent('Copied');

    await opened.user.click(step.getByRole('radio', { name: 'Codex' }));
    await opened.user.click(step.getByRole('button', { name: 'Copy command' }));
    expect(writeText).toHaveBeenLastCalledWith(
      `codex mcp add mimir --url ${location.origin}/mcp --bearer-token-env-var MIMIR_GRANT_TOKEN`,
    );
    await opened.user.click(step.getByRole('radio', { name: 'Other' }));
    await opened.user.click(step.getByRole('button', { name: 'Copy URL' }));
    expect(writeText).toHaveBeenLastCalledWith(`${location.origin}/mcp`);
  });

  it('selects the token when the clipboard refuses, and never says Copied', async () => {
    serveGrants();
    const opened = await openSheet();
    const step = await createFleet(opened);
    writeText.mockRejectedValueOnce(new Error('denied'));
    await opened.user.click(step.getByRole('button', { name: 'Copy token' }));
    await expect(step.findByText(/^Couldn’t copy: the browser refused\./)).resolves.toBeVisible();
    expect(getSelection()?.toString()).toBe(TOKEN);
    expect(step.queryByRole('button', { name: 'Copied' })).toBeNull();
  });
});

/** Press a row's Revoke, and answer the question it asks. */
async function press(user: Awaited<ReturnType<typeof open>>, name: string) {
  await user.click(await screen.findByRole('button', { name: `Revoke ${name}` }));
  return within(await screen.findByRole('alertdialog', { name: `Revoke ${name}?` }));
}

describe('Revoke', () => {
  it('asks first, then revokes, and the grant leaves the list', async () => {
    serveGrants([listedGrant({ name: 'judge' })]);
    const user = await open();
    const dialog = await press(user, 'judge');
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(dialog.getByText(/^Its token stops working now/)).toBeVisible();
    expect(revokeAccessGrant).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Revoke judge' }));
    expect(revokeAccessGrant).toHaveBeenCalledWith({ data: { name: 'judge' } });
    await expect(screen.findByText('No remote agent has access.')).resolves.toBeVisible();
  });

  it('says of an expired grant that its token already stopped', async () => {
    serveGrants([listedGrant({ expires_at: '2020-12-18T12:00:00.000Z', name: 'old-ci' })]);
    const user = await open();
    const dialog = await press(user, 'old-ci');
    expect(
      dialog.getByText(/^Its token stopped working on 18 December 2020\. Revoking takes it off/),
    ).toBeVisible();
    expect(dialog.queryByText(/stops working now/)).toBeNull();
  });

  it('keeps the question open when the host does not confirm it', async () => {
    serveGrants([listedGrant({ name: 'judge' })]);
    vi.mocked(revokeAccessGrant).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const user = await open();
    const dialog = await press(user, 'judge');
    await user.click(dialog.getByRole('button', { name: 'Revoke judge' }));
    await expect(
      dialog.findByText(/^The host didn’t confirm it, so judge may still have access\./),
    ).resolves.toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Revoke judge' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('closes when another client revoked the grant first', async () => {
    const world = serveGrants([listedGrant({ name: 'judge' })]);
    const user = await open();
    const dialog = await press(user, 'judge');
    world.grants = [];
    // The list has not caught up, so the question closes by its own answer, not with its row.
    vi.mocked(accessGrants).mockImplementation(never);
    await user.click(dialog.getByRole('button', { name: 'Revoke judge' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});
