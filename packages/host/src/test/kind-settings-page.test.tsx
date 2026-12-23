import type { InboxKind } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kindSettings, setKindSetting } from '../api/fns/attention';
import { setPushKind } from '../api/fns/push';
import { PushBrowserContext } from '../lib/use-push-browser';
import { notificationsRoute } from '../router';
import { serveKindSettings } from './kind-settings-fns';
import type { KindSettingsWorld } from './kind-settings-fns';
import { device, fakeBrowser, servePush, SERVED_KEY, SUBSCRIPTION } from './push-fns';
import type { PushWorld } from './push-fns';
import { renderRoute } from './router';
import { stubViewport } from './viewport';

vi.mock('../api/fns/push');
vi.mock('../api/fns/attention');

/*
 * Settings › Notifications' switches: each kind's badge and push for every
 * device, and the narrower list each browser gets from them. This browser's own
 * control and the subscribed browsers' rows are in notifications-page.test.tsx.
 */

const mine = (mutedKinds: InboxKind[] = []) =>
  device({ endpoint: SUBSCRIPTION.endpoint, mutedKinds });

/** Open the page on a browser that turned notifications on, unless `push` says otherwise. */
async function open(
  options: { notify?: readonly InboxKind[]; push?: Partial<PushWorld> } = {},
): Promise<{ client: QueryClient; push: PushWorld; world: KindSettingsWorld }> {
  stubViewport('desktop');
  const world = serveKindSettings(options.notify);
  const push = servePush({ devices: [mine()], ...options.push });
  const browser = fakeBrowser({
    held: SUBSCRIPTION,
    permission: 'granted',
    record: { endpoint: SUBSCRIPTION.endpoint, serverKey: SERVED_KEY, state: 'on' },
  });
  const client = new QueryClient();
  await renderRoute(
    [notificationsRoute],
    '/settings/notifications',
    client,
    ({ children }: { children: ReactNode }) => (
      <PushBrowserContext.Provider value={browser}>{children}</PushBrowserContext.Provider>
    ),
  );
  await screen.findByRole('table');
  return { client, push, world };
}

const everyDevice = () => screen.getByRole('region', { name: 'Every device' });
const toggle = (name: string) => within(everyDevice()).getByRole('switch', { name });
const DEVICE_LIST = 'Notify this device about';
const deviceList = async () => screen.findByRole('region', { name: DEVICE_LIST });
/** The names of the switches in `list`, in order. */
const listed = (list: HTMLElement) =>
  within(list)
    .getAllByRole('switch')
    .map((control) => control.closest('label')?.textContent);

/** This browser's row under Subscribed browsers. */
const ownRow = () => screen.getByText(/^This device · /);

const DEFAULT_NOTIFY = ['Blocked, holding up work', 'Stopped deliveries', 'Decisions at milestone'];

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Every device', () => {
  it('shows each kind, how long its entry stays, and both settings, and saves with push not set up', async () => {
    await open({ push: { status: { state: 'unconfigured' } } });
    const rows = within(everyDevice()).getAllByRole('row').slice(1);
    expect(
      rows.map((row) => [
        within(row).getByRole('rowheader').textContent,
        within(row)
          .getAllByRole('switch')
          .map((control) => control.getAttribute('aria-checked'))
          .join(' '),
      ]),
    ).toStrictEqual([
      ['Blocked, holding up workUntil settled or dismissed', 'true true'],
      ['Other blocked tasksUntil opened or dismissed', 'true false'],
      ['Stopped deliveriesUntil settled or dismissed', 'true true'],
      ['Decisions at milestoneUntil settled or dismissed', 'true true'],
      ['Other decisionsUntil opened or dismissed', 'true false'],
      ['Guidance changesUntil settled or dismissed', 'true false'],
      ['Tasks that need answersUntil opened or dismissed', 'false false'],
      ['BriefsUntil opened or dismissed', 'false false'],
    ]);
    await userEvent.click(toggle('Briefs: Notify'));
    expect(setKindSetting).toHaveBeenCalledExactlyOnceWith({
      data: { kind: 'brief', name: 'push', value: true },
    });
    await waitFor(() => {
      expect(toggle('Briefs: Notify')).not.toHaveAttribute('aria-readonly', 'true');
    });
    expect(toggle('Briefs: Notify')).toBeChecked();
  });

  it('shows the new position while it saves, holds it, and returns with a sentence when the save fails', async () => {
    await open();
    const answer = Promise.withResolvers<void>();
    vi.mocked(setKindSetting).mockImplementationOnce(async () => answer.promise);
    await userEvent.click(toggle('Briefs: Badge'));
    expect(toggle('Briefs: Badge')).toBeChecked();
    // A second press while it saves sends nothing, and the switch keeps focus.
    await userEvent.click(toggle('Briefs: Badge'));
    expect(setKindSetting).toHaveBeenCalledOnce();
    expect(toggle('Briefs: Badge')).toHaveFocus();
    answer.reject(new Error('no answer'));
    await expect(
      screen.findByText("Badge for “Briefs” couldn't be saved. Try again."),
    ).resolves.toBeInTheDocument();
    expect(toggle('Briefs: Badge')).not.toBeChecked();
  });

  it('keeps each of two saves at once, whichever answers first and whatever a read in flight held', async () => {
    const { client, world } = await open();
    const first = Promise.withResolvers<void>();
    const write = vi.mocked(setKindSetting).getMockImplementation()!;
    vi.mocked(setKindSetting).mockImplementationOnce(async (input) => {
      await first.promise;
      return write(input);
    });
    await userEvent.click(toggle('Briefs: Badge'));
    // A read that began before either save, and answers after both.
    const before = world.settings;
    const stale = Promise.withResolvers<void>();
    vi.mocked(kindSettings).mockImplementationOnce(async () => {
      await stale.promise;
      return before;
    });
    void client.refetchQueries({ queryKey: ['kind-settings'] });
    await userEvent.click(toggle('Briefs: Notify'));
    await waitFor(() => {
      expect(world.settings.at(-1)).toMatchObject({ badge: false, push: true });
    });
    first.resolve();
    await waitFor(() => {
      expect(world.settings.at(-1)).toMatchObject({ badge: true, push: true });
    });
    stale.resolve();
    await waitFor(() => {
      expect(client.isFetching()).toBe(0);
    });
    expect(toggle('Briefs: Badge')).toBeChecked();
    expect(toggle('Briefs: Notify')).toBeChecked();
  });

  it('rereads the inbox after a badge change, and not after a Notify change', async () => {
    const { client } = await open();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const reread = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    await userEvent.click(toggle('Briefs: Notify'));
    await waitFor(() => {
      expect(reread()).toStrictEqual(['kind-settings']);
    });
    invalidate.mockClear();
    await userEvent.click(toggle('Briefs: Badge'));
    await waitFor(() => {
      expect(reread()).toStrictEqual(['kind-settings', 'inbox']);
    });
  });

  it('offers a retry when the settings cannot be read, beside the rest of the page', async () => {
    stubViewport('desktop');
    servePush();
    serveKindSettings();
    vi.mocked(kindSettings).mockRejectedValueOnce(new Error('no answer'));
    await renderRoute(
      [notificationsRoute],
      '/settings/notifications',
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await expect(screen.findByRole('table')).resolves.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'This device' })).toBeInTheDocument();
  });
});

describe('settings that cannot be read', () => {
  it('keeps the failure, its Retry, and the banner while a poll reads again', async () => {
    stubViewport('desktop');
    servePush();
    serveKindSettings();
    vi.mocked(kindSettings).mockRejectedValue(new Error('no answer'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderRoute([notificationsRoute], '/settings/notifications', client);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    retry.focus();
    const again = Promise.withResolvers<never>();
    vi.mocked(kindSettings).mockImplementation(async () => again.promise);
    void client.refetchQueries({ queryKey: ['kind-settings'] });
    await waitFor(() => {
      expect(client.isFetching({ queryKey: ['kind-settings'] })).toBe(1);
    });
    expect(retry).toHaveFocus();
    expect(screen.getByText(/^Offline/)).toBeInTheDocument();
  });
});

describe("a device's own list", () => {
  it('drops a kind whose Notify goes off and keeps its mute, unseen, for when it returns', async () => {
    const { push } = await open({ push: { devices: [mine(['delivery_stopped'])] } });
    expect(listed(await deviceList())).toStrictEqual(DEFAULT_NOTIFY);
    expect(ownRow()).toHaveTextContent('Stopped deliveries off');

    await userEvent.click(toggle('Stopped deliveries: Notify'));
    await waitFor(async () => {
      expect(listed(await deviceList())).toStrictEqual([DEFAULT_NOTIFY[0], DEFAULT_NOTIFY[2]]);
    });
    expect(ownRow()).not.toHaveTextContent('Stopped deliveries off');
    expect(push.devices[0]?.mutedKinds).toStrictEqual(['delivery_stopped']);
    expect(setPushKind).not.toHaveBeenCalled();

    await userEvent.click(toggle('Stopped deliveries: Notify'));
    const returned = await within(await deviceList()).findByRole('switch', {
      name: 'Stopped deliveries',
    });
    expect(returned).not.toBeChecked();
  });

  it("lists the same kinds in another browser's sheet", async () => {
    const other = device({ endpoint: 'https://push.example/other', label: 'iPhone · Safari' });
    await open({ notify: ['blocked', 'brief'], push: { devices: [mine(), other] } });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for iPhone · Safari' }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Choose what notifies…' }));
    const sheet = await screen.findByRole('dialog', { name: 'iPhone · Safari' });
    expect(listed(sheet)).toStrictEqual(['Other blocked tasks', 'Briefs']);
  });

  it('says every kind is off once every kind it lists is', async () => {
    await open({ notify: ['blocked', 'brief'], push: { devices: [mine(['blocked'])] } });
    const list = await deviceList();
    expect(within(list).queryByText(/^Every kind here is off/)).toBeNull();
    await userEvent.click(within(list).getByRole('switch', { name: 'Briefs' }));
    await expect(within(list).findByText(/^Every kind here is off/)).resolves.toBeInTheDocument();
  });

  it('gives its place to one line when no kind has Notify on', async () => {
    await open({ notify: [] });
    await expect(
      screen.findByText('No kind has Notify on, so this device gets no notifications.'),
    ).resolves.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: DEVICE_LIST })).toBeNull();
  });

  it('says the same beside Turn on, which no kind would answer', async () => {
    stubViewport('desktop');
    serveKindSettings([]);
    servePush();
    const browser = fakeBrowser({ permission: 'default' });
    await renderRoute(
      [notificationsRoute],
      '/settings/notifications',
      new QueryClient(),
      ({ children }: { children: ReactNode }) => (
        <PushBrowserContext.Provider value={browser}>{children}</PushBrowserContext.Provider>
      ),
    );
    await screen.findByRole('button', { name: 'Turn on' });
    await expect(
      screen.findByText('No kind has Notify on, so this device gets no notifications.'),
    ).resolves.toBeInTheDocument();
  });
});

describe('offline', () => {
  it('flips no switch, sends nothing then or on reconnect, and says why', async () => {
    await open();
    const own = within(await deviceList()).getByRole('switch', { name: 'Stopped deliveries' });
    onlineManager.setOnline(false);
    await userEvent.click(toggle('Briefs: Badge'));
    await userEvent.click(own);
    expect(toggle('Briefs: Badge')).not.toBeChecked();
    expect(own).toBeChecked();
    expect(screen.getAllByText("You're offline, so the switch didn't change.")).toHaveLength(2);
    onlineManager.setOnline(true);
    await waitFor(() => {
      expect(vi.mocked(kindSettings).mock.calls.length).toBeGreaterThan(1);
    });
    expect(setKindSetting).not.toHaveBeenCalled();
    expect(setPushKind).not.toHaveBeenCalled();
  });
});
