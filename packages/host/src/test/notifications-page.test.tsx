import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPushKey, sendTestPush, subscribePush, unsubscribePush } from '../api/fns/push';
import { PushHealer } from '../components/push-healer';
import { createPushBrowser } from '../lib/push-browser';
import type { PushBrowser } from '../lib/push-browser';
import { resetRefusalText } from '../lib/push-text';
import { PushBrowserContext } from '../lib/use-push-browser';
import { consoleRoutes } from '../router';
import {
  CONSOLE_ORIGIN,
  device,
  fakeBrowser,
  readyWith,
  servePush,
  SERVED_KEY,
  SUBSCRIPTION,
} from './push-fns';
import type { FakeBrowser, PushWorld } from './push-fns';
import { renderRoute } from './router';
import { stubViewport } from './viewport';
import type { Viewport } from './viewport';

vi.mock('../api/fns/push');

/*
 * The Settings › Notifications page and the healer (ADR 0045, MMR-711): this
 * browser's control in each state, the actions, the subscribed browsers' rows
 * at both layouts, and healing. The pure rules (states, wording, healing
 * decisions) are proved in push-state.test.ts; here each case proves the
 * wiring of one of them.
 */

const MAC = { browser: 'Chrome', installed: false, platform: 'Mac' } as const;

const other = device({
  endpoint: 'https://push.example/other',
  label: 'Android · Chrome',
  lastSuccessAt: '2026-11-19T09:00:00.000Z',
});
const mine = device({ endpoint: SUBSCRIPTION.endpoint, label: 'Mac · Chrome' });

/** The browser in context, with the shell's healer beside the page, as the console mounts them. */
function withBrowser(browser: PushBrowser) {
  return function Provide({ children }: { children: ReactNode }) {
    return (
      <PushBrowserContext.Provider value={browser}>
        <PushHealer />
        <div>{children}</div>
      </PushBrowserContext.Provider>
    );
  };
}

/** Open the page on a fake browser, with the host answering from `world`. */
async function open(
  viewport: Viewport,
  options: { browser?: FakeBrowser; world?: Partial<PushWorld> } = {},
) {
  stubViewport(viewport);
  const world = servePush(options.world);
  const browser = options.browser ?? fakeBrowser();
  await mount(browser);
  return { browser, world };
}

/** Render the page and the shell's healer on `browser`. */
async function mount(browser: PushBrowser) {
  await renderRoute(
    consoleRoutes,
    '/settings/notifications',
    new QueryClient(),
    withBrowser(browser),
  );
  await screen.findByRole('heading', { level: 1, name: 'Notifications' });
  // Let the browser's own answer land, so no update arrives outside a test's act.
  await act(async () => {
    await Promise.resolve();
  });
}

/** Let pending promises and the query client's batched notifications run, a few task turns deep. */
async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      // oxlint-disable-next-line no-await-in-loop -- each turn waits for the one before it
      await promise;
    }
  });
}

const group = (name: string) => screen.getByRole('region', { name });
const thisDevice = () => group('This device');

/** The control's buttons by name, wherever the page places them. */
const CONTROL = new Set(['Turn on', 'Turn off', 'Send test notification', 'Reset push key…']);
const controlButtons = () =>
  screen
    .queryAllByRole('button')
    .map((button) => button.textContent ?? '')
    .filter((text) => CONTROL.has(text))
    .toSorted();

/** A browser that has turned notifications on. */
const onBrowser = () =>
  fakeBrowser({
    held: SUBSCRIPTION,
    permission: 'granted',
    record: { endpoint: SUBSCRIPTION.endpoint, serverKey: SERVED_KEY, state: 'on' },
  });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

type StateCase = {
  name: string;
  world?: Partial<PushWorld>;
  browser: () => FakeBrowser;
  buttons: string[];
};

const cases: StateCase[] = [
  {
    browser: () => fakeBrowser(),
    buttons: [],
    name: 'unconfigured',
    world: { status: { state: 'unconfigured' } },
  },
  {
    browser: () => fakeBrowser(),
    buttons: [],
    name: 'misconfigured',
    world: { status: { problem: 'unset', setting: 'MIMIR_URL', state: 'misconfigured' } },
  },
  {
    browser: () => fakeBrowser(),
    buttons: ['Reset push key…'],
    name: 'key unusable',
    world: { status: { state: 'key_unusable' } },
  },
  {
    browser: () =>
      fakeBrowser({
        snapshot: {
          identity: { browser: 'Safari', installed: false, platform: 'iPhone' },
          pushSupported: false,
        },
      }),
    buttons: ['Reset push key…'],
    name: 'iOS outside the Home Screen',
  },
  {
    browser: () => fakeBrowser({ snapshot: { pushSupported: false } }),
    buttons: ['Reset push key…'],
    name: 'unsupported',
  },
  {
    browser: () => fakeBrowser({ permission: 'denied' }),
    buttons: ['Reset push key…'],
    name: 'denied',
  },
  {
    browser: () => fakeBrowser({ record: { state: 'removed' } }),
    buttons: ['Reset push key…', 'Turn on'],
    name: 'removed',
  },
  {
    browser: () => fakeBrowser(),
    buttons: ['Reset push key…', 'Turn on'],
    name: 'off',
  },
  {
    browser: onBrowser,
    buttons: ['Reset push key…', 'Send test notification', 'Turn off'],
    name: 'on',
    world: { devices: [mine] },
  },
];

describe('this browser in each state', () => {
  it.each(cases)('$name', async (c) => {
    await open('phone', { browser: c.browser(), world: c.world });
    // Every state past loading has a sentence under the group.
    await waitFor(() => {
      expect(thisDevice().querySelector('[aria-live] > p')).not.toBeNull();
    });
    expect(controlButtons()).toStrictEqual(c.buttons);
  });

  it('offers Turn on when the service worker never starts', async () => {
    const store = new Map<string, string>();
    const browser = createPushBrowser({
      after: async () => {},
      listenStorage: () => () => {},
      maxTouchPoints: 0,
      permission: () => 'default',
      pushSupported: () => true,
      ready: async () => Promise.withResolvers<never>().promise,
      requestPermission: async () => 'granted',
      standalone: () => false,
      storage: () => ({
        getItem: (key) => store.get(key) ?? null,
        removeItem: (key) => void store.delete(key),
        setItem: (key, value) => void store.set(key, value),
      }),
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0.0.0 Safari/537.36',
    });
    servePush();
    stubViewport('phone');
    await mount(browser);
    await expect(screen.findByRole('button', { name: 'Turn on' })).resolves.toBeEnabled();
  });
});

describe('Turn on', () => {
  it('subscribes with the served key and the generated label, writes the record, and shows On', async () => {
    const { browser } = await open('phone', {
      browser: fakeBrowser({ snapshot: { identity: MAC } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
    await expect(screen.findByRole('button', { name: 'Turn off' })).resolves.toBeInTheDocument();
    const endpoint = browser.held?.endpoint;
    expect(subscribePush).toHaveBeenCalledWith({
      data: {
        auth: SUBSCRIPTION.auth,
        endpoint,
        label: 'Mac · Chrome',
        muted: [],
        p256dh: SUBSCRIPTION.p256dh,
        serverKey: SERVED_KEY,
      },
    });
    expect(browser.record).toStrictEqual({
      endpoint,
      muted: [],
      serverKey: SERVED_KEY,
      state: 'on',
    });
  });

  it('on a stale key, rereads the status and subscribes again with the new key', async () => {
    const { browser, world } = await open('phone');
    vi.mocked(subscribePush).mockImplementationOnce(async () => {
      world.status = readyWith('BFreshKey');
      return { state: 'stale_key' };
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
    await expect(screen.findByRole('button', { name: 'Turn off' })).resolves.toBeInTheDocument();
    expect(subscribePush).toHaveBeenCalledTimes(2);
    expect(subscribePush).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ serverKey: 'BFreshKey' }),
    });
    expect(browser.held?.applicationServerKey).toBe('BFreshKey');
    expect(browser.record).toStrictEqual({
      endpoint: browser.held?.endpoint,
      muted: [],
      serverKey: 'BFreshKey',
      state: 'on',
    });
  });

  it('shows a link to the console address on a wrong origin, and leaves the browser unsubscribed', async () => {
    const { browser } = await open('phone', { world: { subscribe: { state: 'wrong_origin' } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
    const link = await screen.findByRole('link', { name: CONSOLE_ORIGIN });
    expect(link).toHaveAttribute('href', CONSOLE_ORIGIN);
    expect(thisDevice()).toHaveTextContent(`Open the console at ${CONSOLE_ORIGIN} to turn on`);
    expect(browser.held).toBeNull();
    expect(browser.record).toBeNull();
  });

  it('when the permission prompt itself fails, says so and offers Turn on again', async () => {
    const browser = fakeBrowser();
    browser.requestPermission = async () => {
      throw new Error('permission API failed');
    };
    await open('phone', { browser });
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
    await waitFor(() => {
      expect(thisDevice()).toHaveTextContent("This browser couldn't turn notifications on.");
    });
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeEnabled();
    expect(subscribePush).not.toHaveBeenCalled();
  });

  it('shows the blocked state when the prompt is declined', async () => {
    const browser = fakeBrowser();
    browser.promptAnswer = 'denied';
    await open('phone', { browser });
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
    await waitFor(() => {
      expect(thisDevice()).toHaveTextContent('You declined notifications here.');
    });
    expect(subscribePush).not.toHaveBeenCalled();
  });
});

/** Open the reset confirmation and confirm it. */
async function confirmReset() {
  await userEvent.click(await screen.findByRole('button', { name: 'Reset push key…' }));
  const sheet = await screen.findByRole('alertdialog', { name: 'Reset the push key?' });
  await userEvent.click(within(sheet).getByRole('button', { name: 'Reset' }));
}

describe('Reset push key', () => {
  it('asks first, and does nothing on Cancel', async () => {
    await open('phone', { world: { devices: [other] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Reset push key…' }));
    const sheet = await screen.findByRole('alertdialog', { name: 'Reset the push key?' });
    expect(sheet).toHaveTextContent('Every device stops receiving notifications');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(resetPushKey).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog', { name: 'Reset the push key?' })).toBeNull();
    });
  });

  it.each(['Cancel', 'Escape'])('allows %s while Turn on disables Reset', async (dismiss) => {
    const browser = fakeBrowser();
    const permission = Promise.withResolvers<NotificationPermission>();
    vi.spyOn(browser, 'requestPermission').mockReturnValue(permission.promise);
    await open('phone', { browser, world: { devices: [other] } });
    try {
      const turnOn = await screen.findByRole('button', { name: 'Turn on' });
      await userEvent.click(turnOn);
      expect(turnOn).toBeDisabled();
      await userEvent.click(screen.getByRole('button', { name: 'Reset push key…' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Reset the push key?' });
      expect(within(dialog).getByRole('button', { name: 'Reset' })).toBeDisabled();
      if (dismiss === 'Cancel') {
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      } else {
        await userEvent.keyboard('{Escape}');
      }
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(turnOn).toBeDisabled();
      expect(resetPushKey).not.toHaveBeenCalled();
    } finally {
      permission.resolve('denied');
      await settle();
    }
  });

  it('keeps the sheet open with the reason when the host refuses', async () => {
    await open('phone', { world: { devices: [other], reset: { state: 'unconfigured' } } });
    await confirmReset();
    const sheet = await screen.findByRole('alertdialog', { name: 'Reset the push key?' });
    await waitFor(() => {
      expect(sheet).toHaveTextContent(resetRefusalText({ state: 'unconfigured' }) ?? '');
    });
  });

  it('resets once confirmed', async () => {
    await open('phone', { world: { devices: [other] } });
    await confirmReset();
    await waitFor(() => {
      expect(resetPushKey).toHaveBeenCalledOnce();
    });
  });

  it('from an unusable key, resets and subscribes this browser once with the new key', async () => {
    const browser = fakeBrowser({
      held: { ...SUBSCRIPTION, applicationServerKey: 'BLostKey' },
      permission: 'granted',
      record: { endpoint: SUBSCRIPTION.endpoint, serverKey: SERVED_KEY, state: 'on' },
    });
    await open('phone', {
      browser,
      world: { devices: [mine], status: { state: 'key_unusable' } },
    });
    await expect(
      within(thisDevice()).findByText(/Notifications are paused on every device\./),
    ).resolves.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reset push key…' })).toHaveLength(1);
    await confirmReset();
    await expect(screen.findByRole('button', { name: 'Turn off' })).resolves.toBeInTheDocument();
    await settle();
    expect(subscribePush).toHaveBeenCalledOnce();
    expect(browser.held?.applicationServerKey).toBe('BNewKey');
    expect(browser.record).toStrictEqual({
      endpoint: browser.held?.endpoint,
      serverKey: 'BNewKey',
      state: 'on',
    });
    expect(unsubscribePush).toHaveBeenCalledWith({ data: { endpoint: SUBSCRIPTION.endpoint } });
  });
});

describe('a subscribed browser row that leaves (ADR 0019, MMR-788)', () => {
  it('moves focus to the list heading once the last browser it removed leaves the list', async () => {
    const first = device({ endpoint: 'https://push.example/first', label: 'Android · Chrome' });
    const last = device({ endpoint: 'https://push.example/last', label: 'iPhone · Safari' });
    await open('desktop', { world: { devices: [first, last] } });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for iPhone · Safari' }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove this browser' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove iPhone · Safari?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove this browser' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Actions for iPhone · Safari' })).toBeNull();
    });
    await settle();
    expect(screen.getByRole('heading', { name: 'Subscribed browsers · 1' })).toHaveFocus();
  });

  describe.each(['desktop', 'phone'] as const)(
    'on the %s layout, after Send test notification',
    (layout) => {
      const first = device({ endpoint: 'https://push.example/first', label: 'Android · Chrome' });
      const middle = device({ endpoint: 'https://push.example/middle', label: 'iPhone · Safari' });
      const next = device({ endpoint: 'https://push.example/next', label: 'Linux · Firefox' });

      /** A row's trigger: the ••• button on desktop, the whole row on a phone. */
      const trigger = (label: string) =>
        screen.getByRole('button', {
          name: layout === 'desktop' ? `Actions for ${label}` : new RegExp(`^${label},`),
        });

      /**
       * Send a test to `middle` from its menu, so focus is on its trigger when the reread lands.
       * The send is held until the menu has closed and returned focus, as a network round trip
       * holds it: a reread inside the menu's own return-focus check would move focus without the
       * rule under test. It is released outside `act`, as a real response arrives.
       */
      async function sendTestToMiddle(change: () => void) {
        const serve = vi.mocked(sendTestPush).getMockImplementation();
        const sent = Promise.withResolvers<void>();
        vi.mocked(sendTestPush).mockImplementationOnce(async (...args) => {
          await sent.promise;
          return serve!(...args);
        });
        await userEvent.click(await screen.findByRole('button', { name: /iPhone · Safari/ }));
        change();
        await userEvent.click(
          await screen.findByRole(layout === 'desktop' ? 'menuitem' : 'button', {
            name: 'Send test notification',
          }),
        );
        await settle();
        const held = trigger('iPhone · Safari');
        expect(held).toHaveFocus();
        sent.resolve();
        await waitFor(() => {
          expect(held).not.toBeInTheDocument();
        });
        await settle();
      }

      it('moves focus to the next row when the reread shows the focused row has left', async () => {
        const { world } = await open(layout, { world: { devices: [first, middle, next] } });
        await sendTestToMiddle(() => {
          world.devices = [first, next];
        });
        expect(screen.queryByRole('button', { name: /iPhone · Safari/ })).toBeNull();
        expect(trigger('Linux · Firefox')).toHaveFocus();
      });

      it('moves focus to the next row when the reread shows the focused row is this browser', async () => {
        const browser = fakeBrowser();
        await open(layout, { browser, world: { devices: [first, middle, next] } });
        await sendTestToMiddle(() => {
          browser.held = { ...SUBSCRIPTION, endpoint: middle.endpoint };
        });
        expect(screen.queryByRole('button', { name: /iPhone · Safari/ })).toBeNull();
        expect(screen.getByText('iPhone · Safari')).toBeInTheDocument();
        expect(trigger('Linux · Firefox')).toHaveFocus();
      });
    },
  );
});
