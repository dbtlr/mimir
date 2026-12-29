import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page, Request, Response, Route } from '@playwright/test';

/*
 * What the browser suites share: reads of the page's geometry, and stand-ins
 * for the two things the fixture host cannot be made to do on request, a
 * write that fails and an agent run that holds the slot.
 */

/** Colour contrast read back from the rendered page (DESIGN.md, Color roles). */
export type Rgb = readonly [number, number, number];

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export const contrast = (a: Rgb, b: Rgb) => {
  const hi = Math.max(luminance(a), luminance(b));
  const lo = Math.min(luminance(a), luminance(b));
  return (hi + 0.05) / (lo + 0.05);
};

/** How far apart two colours are, channel by channel. */
const apart = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The opaque colour the page paints at one point of `target`, read back from a screenshot. */
export async function paintedAt(page: Page, target: Locator, dx: number, dy: number): Promise<Rgb> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error('the target has no box');
  }
  const pixel = await page.screenshot({
    clip: { height: 1, width: 1, x: Math.round(box.x + dx), y: Math.round(box.y + dy) },
  });
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    context?.drawImage(image, 0, 0);
    const [r = 0, g = 0, b = 0] = context?.getImageData(0, 0, 1, 1).data ?? [];
    return [r, g, b] as const;
  }, pixel.toString('base64'));
}

/**
 * The opaque colours the page paints on a horizontal run through `target`'s
 * left edge, at its vertical middle: `reach` pixels outside it, the edge's own
 * pixel, and `reach` inside, read from one screenshot. The run starts on the
 * pixel holding the box's left edge, so index `reach` is the edge.
 */
export async function edgeRun(page: Page, target: Locator, reach = 3): Promise<Rgb[]> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error('the target has no box');
  }
  const width = reach * 2 + 1;
  const strip = await page.screenshot({
    clip: { height: 1, width, x: Math.floor(box.x) - reach, y: Math.round(box.y + box.height / 2) },
  });
  return page.evaluate(
    async ({ png, size }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = 1;
      const context = canvas.getContext('2d');
      context?.drawImage(image, 0, 0);
      const data = context?.getImageData(0, 0, size, 1).data ?? [];
      return Array.from(
        { length: size },
        (_, i) => [data[i * 4] ?? 0, data[i * 4 + 1] ?? 0, data[i * 4 + 2] ?? 0] as const,
      );
    },
    { png: strip.toString('base64'), size: width },
  );
}

/** How an edge reads on each side: against the ground just outside it, and against its own fill. */
export type EdgeContrast = { inside: number; outside: number };

/**
 * An edge's contrast on all four sides of `target`, each at the side's middle,
 * read from one screenshot: a floating menu's shadow is deepest under it, so
 * one side does not speak for the rest. The edge is the strongest of the three
 * pixels at the box's side, since a popup can sit on a fraction of a pixel.
 */
export async function edgeSides(
  page: Page,
  target: Locator,
): Promise<Record<'bottom' | 'left' | 'right' | 'top', EdgeContrast>> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error('the target has no box');
  }
  const pad = 4;
  const left = Math.floor(box.x) - pad;
  const top = Math.floor(box.y) - pad;
  const width = Math.ceil(box.x + box.width) + pad - left;
  const height = Math.ceil(box.y + box.height) + pad - top;
  const shotOf = await page.screenshot({ clip: { height, width, x: left, y: top } });
  const runs = await page.evaluate(
    async ({ png, h, reach, w }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      context?.drawImage(image, 0, 0);
      const at = (x: number, y: number) => {
        const [r = 0, g = 0, b = 0] = context?.getImageData(x, y, 1, 1).data ?? [];
        return [r, g, b] as const;
      };
      const [midX, midY] = [Math.floor(w / 2), Math.floor(h / 2)];
      const run = (point: (step: number) => readonly [number, number, number]) =>
        Array.from({ length: reach }, (_, step) => point(step));
      return {
        bottom: run((step) => at(midX, h - 1 - step)),
        left: run((step) => at(step, midY)),
        right: run((step) => at(w - 1 - step, midY)),
        top: run((step) => at(midX, step)),
      };
    },
    { h: height, png: shotOf.toString('base64'), reach: pad * 2 + 1, w: width },
  );
  const read = (run: Rgb[]): EdgeContrast => {
    const [outside, inside] = [run[pad - 2], run[pad + 3]];
    if (outside === undefined || inside === undefined) {
      throw new Error('the run is too short to cross the edge');
    }
    const edge = run
      .slice(pad - 1, pad + 2)
      .reduce((best, pixel) => (contrast(pixel, outside) > contrast(best, outside) ? pixel : best));
    return { inside: contrast(edge, inside), outside: contrast(edge, outside) };
  };
  return {
    bottom: read(runs.bottom),
    left: read(runs.left),
    right: read(runs.right),
    top: read(runs.top),
  };
}

/** The page scroller's horizontal overflow, which must be none. */
export const sideways = (page: Page) =>
  page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);

/** A laid-out element's box as plain numbers. An element with no box, such as a hidden one, is an error. */
export const boxOf = (target: Locator) =>
  target.evaluate((el) => {
    const { bottom, height, left, right, top, width, x, y } = el.getBoundingClientRect();
    if (width === 0 && height === 0) {
      throw new Error('not laid out');
    }
    return { bottom, height, left, right, top, width, x, y };
  });

/**
 * How far the content of `layer` runs past the viewport's sides, in px; 0 when
 * all of it fits. A sheet clips what overflows it, so its own box cannot say.
 * A visually hidden part (`clip-path: inset(50%)`, as UI SDK's form inputs are
 * since 0.1.0-beta.25, 1px past their block's start) shows nothing, so it is skipped.
 */
export const pastTheSides = (layer: Locator) =>
  layer.evaluate((el) => {
    let past = 0;
    for (const part of el.querySelectorAll('*')) {
      const { left, right, width } = part.getBoundingClientRect();
      if (width > 0 && getComputedStyle(part).clipPath !== 'inset(50%)') {
        past = Math.max(past, -left, right - document.documentElement.clientWidth);
      }
    }
    return Math.round(past);
  });

/** The live table's task IDs, top to bottom. */
export const rowKeys = (list: Locator) =>
  list
    .locator('[data-slot="feed-table-row"]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-key') ?? ''));

/** A live row's title target, by task ID. */
export const rowTitle = (list: Locator, id: string) =>
  list.locator(`[data-slot="feed-table-row"][data-key="${id}"] [data-slot="feed-table-target"]`);

/** The row a write that removes `id` should move to: the next one in `order`, else the one above (MMR-976). */
export const followerOf = (order: readonly string[], id: string) => {
  const at = order.indexOf(id);
  return order[at + 1] ?? order[at - 1];
};

/**
 * Save the page as `name` when a run asks for screenshots through `directory`
 * (an environment variable's value); nothing is written otherwise.
 */
export async function shot(page: Page, directory: string | undefined, name: string): Promise<void> {
  if (directory !== undefined) {
    await page.screenshot({ path: join(directory, `${name}.png`) });
  }
}

/** The hues a field's edge, label, and error line take, as each theme computes them (`styles.css`). */
export const FIELD_HUES = {
  dark: { accent: 'rgb(89, 212, 196)', ink: 'rgb(201, 198, 216)', red: 'rgb(246, 108, 109)' },
  light: { accent: 'rgb(16, 135, 128)', ink: 'rgb(70, 67, 84)', red: 'rgb(176, 29, 40)' },
} as const;

/** What a field's box draws at its edge, once its color transition has ended: the edge, then the outline if any. */
export async function expectEdge(box: Locator, edge: string, outline?: string): Promise<void> {
  await expect
    .poll(() =>
      box.evaluate((el) => {
        const style = getComputedStyle(el);
        const ring =
          style.outlineStyle === 'none' ? 'none' : `${style.outlineWidth} ${style.outlineColor}`;
        return `${style.borderTopColor}, outline ${ring}`;
      }),
    )
    .toBe(`${edge}, outline ${outline === undefined ? 'none' : `1px ${outline}`}`);
}

/**
 * `target`, focused after a key was pressed, draws a button's ring: 2px of
 * accent, 2px clear, painted on all four sides.
 */
export async function expectClearRing(target: Locator, accent: string): Promise<void> {
  // Chromium draws a ring on focus a script moves only once the keyboard has moved it.
  await target.page().keyboard.press('Tab');
  await target.evaluate((el) => {
    el.tabIndex = -1;
    el.focus();
  });
  await expect(target).toBeFocused();
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const style = getComputedStyle(el);
        return `${style.outlineWidth} ${style.outlineColor}, ${style.outlineOffset} clear`;
      }),
    )
    .toBe(`2px ${accent}, 2px clear`);
  // Painted on every side, so nothing cuts it: the ring covers the third and fourth pixels out.
  const { height, width } = await boxOf(target);
  const [r = 0, g = 0, b = 0] = (accent.match(/\d+/g) ?? []).map(Number);
  const hue: Rgb = [r, g, b];
  const sides = {
    bottom: (out: number) => [width / 2, height + out - 1] as const,
    left: (out: number) => [-out, height / 2] as const,
    right: (out: number) => [width + out - 1, height / 2] as const,
    top: (out: number) => [width / 2, -out] as const,
  };
  for (const [side, at] of Object.entries(sides)) {
    const ground = await paintedAt(target.page(), target, ...at(6));
    /** How much of the way from the ground to the accent a pixel is: 1 is the ring, 0 is no ring. */
    const inked = async (out: number) => {
      const pixel = await paintedAt(target.page(), target, ...at(out));
      return 1 - apart(pixel, hue) / apart(ground, hue);
    };
    // A sheet can rest on a fraction of a pixel, which blends one of the ring's two; a cut ring loses one.
    const ring = [await inked(3), await inked(4)];
    expect(Math.max(...ring), `the ring's ${side}, at its fullest`).toBeCloseTo(1, 1);
    expect(Math.min(...ring), `the ring's ${side}, at its faintest`).toBeGreaterThan(0.4);
  }
}

/** Set the browser's default text size, as its settings would, for pages loaded after this. */
export async function setTextSize(page: Page, standard: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', { fontSizes: { standard } });
}

/**
 * Wait for a sheet or drawer to end its opening move, on screen. A touch aimed
 * inside one that is still rising first scrolls it into view, and that scroll
 * puts the layer away.
 */
export async function atRest(layer: Locator): Promise<void> {
  let last = '';
  await expect
    .poll(
      async () => {
        const box = await layer.boundingBox();
        const viewport = layer.page().viewportSize();
        const read = JSON.stringify(box);
        const still = read === last;
        last = read;
        return (
          still &&
          box !== null &&
          viewport !== null &&
          box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= viewport.width + 1 &&
          box.y + box.height <= viewport.height + 1
        );
      },
      { intervals: [100] },
    )
    .toBe(true);
}

/** The top bar's alert, "Inbox, 5 on your badge"; absent while nothing is on the badge. */
export const alertOf = (page: Page) =>
  page.locator('[data-slot="shell"] > header').getByRole('link', { name: /on your badge$/u });

/** The number a link's name carries, 0 while the link is absent or has none. */
export async function numberOn(link: Locator): Promise<number> {
  const name = (await link.count()) === 0 ? '' : ((await link.getAttribute('aria-label')) ?? '');
  return Number(/\d+/u.exec(name)?.[0] ?? 0);
}

/**
 * No modal layer is open or still closing. A layer stays modal until its
 * closing move ends, and takes a press made before then.
 */
export const layersGone = (page: Page) =>
  expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0);

/**
 * Press twice at `target`, as a double click does, once `between` has shown.
 * The page's clock, which the test installs, stands still from the first press
 * and moves only a little until the second, so the two stay one double press
 * however long the write takes. It leaves the clock about a minute ahead, and a
 * sheet that closes afterwards keeps its closing animation waiting that long:
 * check its `data-closed`, not `layersGone`.
 */
export const pressTwice = async (page: Page, target: Locator, between: Locator) => {
  const { height, width, x, y } = await boxOf(target);
  // From the page's own clock, which an earlier double press left ahead of this process's.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  // The answer is drawn on the page's timers: 5 s of these steps move its clock under 400 ms.
  await expect
    .poll(
      async () => {
        await page.clock.runFor(4);
        return between.isVisible();
      },
      { intervals: [50] },
    )
    .toBe(true);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.clock.resume();
};

/** A record's page path: `/p/KEY/N` for `KEY-N`. */
export const recordPath = (id: string) => {
  const [key, number] = id.split('-');
  return `/p/${key ?? ''}/${number ?? ''}`;
};

/** Every call to a server function, read or write. */
const SERVER_FUNCTIONS = '**/_serverFn/**';

/**
 * Drop the connection on the next `count` writes the page sends, as a network
 * fault would, and let every read and every later write through. Answers how
 * many writes it has dropped so far.
 */
export async function dropWrites(page: Page, count: number): Promise<() => number> {
  let dropped = 0;
  await page.route(SERVER_FUNCTIONS, async (route) => {
    if (route.request().method() === 'POST' && dropped < count) {
      dropped += 1;
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  return () => dropped;
}

/**
 * Hold every read the page asks for until its next write, so what another window
 * did stays unseen here until the host refuses the press.
 */
export async function holdReadsUntilWrite(page: Page): Promise<void> {
  const written = Promise.withResolvers<undefined>();
  await page.route(SERVER_FUNCTIONS, async (route) => {
    if (route.request().method() === 'POST') {
      written.resolve(undefined);
    } else {
      await written.promise;
    }
    await route.continue();
  });
}

/** A value a stand-in answer carries. */
type Plain = string | number | boolean | null | Date | Plain[] | { [key: string]: Plain };

/**
 * `value` as the host serializes a server function's answer: seroval's cross
 * JSON, the shape `x-tss-serialized` names. Only the kinds the stand-ins hold.
 */
function crossJson(value: Plain, next: { id: number }): unknown {
  if (value === null) {
    return { s: 0, t: 2 };
  }
  if (typeof value === 'boolean') {
    return { s: value ? 2 : 3, t: 2 };
  }
  if (typeof value === 'number') {
    return { s: value, t: 0 };
  }
  if (typeof value === 'string') {
    return { s: value, t: 1 };
  }
  const i = next.id;
  next.id += 1;
  if (value instanceof Date) {
    return { i, s: value.toISOString(), t: 5 };
  }
  if (Array.isArray(value)) {
    return { a: value.map((entry) => crossJson(entry, next)), i, o: 0, t: 9 };
  }
  const k = Object.keys(value);
  return { i, o: 0, p: { k, v: k.map((key) => crossJson(value[key] ?? null, next)) }, t: 10 };
}

/** Answer a server function's call with `result`, as the host serializes it. */
const fulfill = (route: Route, result: Plain) =>
  route.fulfill({
    body: JSON.stringify(crossJson({ result }, { id: 0 })),
    contentType: 'application/json',
    headers: { 'x-tss-serialized': 'true' },
  });

/** The answer of a push read on a host with no push set up, as the fixture host is. */
const PUSH_UNCONFIGURED = '"k":["state"],"v":[{"t":1,"s":"unconfigured"}]';

/** A subscribed browser's row, with Stopped deliveries turned off for it. */
const subscribed = (endpoint: string, label: string) => ({
  createdAt: '2026-11-18T10:00:00.000Z',
  currentKey: true,
  endpoint,
  label,
  mutedKinds: ['delivery_stopped'],
});

/**
 * Show Settings › Notifications on a browser that turned notifications on,
 * beside one other subscribed browser. The fixture host has no push set up and
 * a headless browser has no push service, so the page's two push reads and the
 * browser's own subscription are stood in; every other read and every write
 * reaches the host. Both reads answer alike there and a build names them by a
 * hash, so they are told apart by order: the page asks for the status first.
 * `open` loads the page once to learn them; load it again for the stand-ins.
 */
export async function servePushOn(
  page: Page,
  open: () => Promise<unknown>,
  label: string,
): Promise<void> {
  const endpoint = 'https://push.example/this';
  await page.addInitScript((held) => {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Object.defineProperty(PushManager.prototype, 'getSubscription', {
      value: async () => ({
        endpoint: held,
        getKey: () => null,
        options: { applicationServerKey: null },
      }),
    });
  }, endpoint);
  const asked: string[] = [];
  const unconfigured = new Set<string>();
  const onResponse = async (response: Response) => {
    const url = response.url();
    if (!url.includes('/_serverFn/') || response.request().method() !== 'GET') {
      return;
    }
    if (new URL(url).search === '' && (await response.text()).includes(PUSH_UNCONFIGURED)) {
      unconfigured.add(url);
    }
  };
  const onRequest = (request: Request) => asked.push(request.url());
  page.on('request', onRequest);
  page.on('response', onResponse);
  await open();
  await expect.poll(() => unconfigured.size).toBe(2);
  page.off('request', onRequest);
  page.off('response', onResponse);
  const [status = '', devices = ''] = [...new Set(asked)].filter((url) => unconfigured.has(url));
  await page.route(status, (route) =>
    fulfill(route, {
      consoleOrigin: 'https://mimir.example',
      publicKey: 'BServedKey',
      state: 'ready',
    }),
  );
  await page.route(devices, (route) =>
    fulfill(route, {
      devices: [
        subscribed(endpoint, label),
        subscribed('https://push.example/other', 'Android · Chrome'),
      ],
      state: 'listed',
    }),
  );
}

/** The idle answer of the host's `agentActivity` read, which tells it from the other argument-less reads. */
const IDLE_ACTIVITY = '"k":["running"],"v":[{"t":2,"s":0}]';

/**
 * The URL of the console's `agentActivity` read, learned from the idle answer
 * the host gives while `open` loads a Work page. A build names each server
 * function by a hash, so the URL is read from the page, not written down.
 */
export async function agentActivityUrl(page: Page, open: () => Promise<unknown>): Promise<string> {
  const idle = page.waitForResponse(
    async (response) =>
      response.url().includes('/_serverFn/') &&
      response.request().method() === 'GET' &&
      new URL(response.url()).search === '' &&
      (await response.text()).includes(IDLE_ACTIVITY),
  );
  await open();
  return (await idle).url();
}

/**
 * Answer the page's `agentActivity` read at `url` with a groom run on `task`
 * that this host holds and can stop, until `end()`. The fixture host has no
 * agent configured, so its own answer is always the idle one; everything
 * else the page reads still comes from the host.
 */
export async function serveRunningAgent(
  page: Page,
  url: string,
  run: { project: string; task: string; taskTitle: string },
): Promise<{ end: () => Promise<void> }> {
  const running = {
    cancellable: true,
    chargedTokens: 4_000_000,
    endedAt: null,
    heartbeatAt: new Date(),
    id: 'run-fixture',
    kind: 'groom',
    model: 'claude-opus-5-5',
    outcome: null,
    project: run.project,
    reservedTokens: 4_000_000,
    stale: false,
    startedAt: new Date(Date.now() - 4 * 60_000),
    state: 'running',
    stopDetail: null,
    stoppedFromConsole: false,
    stopping: false,
    task: run.task,
    taskTitle: run.taskTitle,
    usedTokens: 360_000,
  };
  const answer = (route: Route) => fulfill(route, { running });
  await page.route(url, answer);
  return { end: () => page.unroute(url, answer) };
}

/**
 * Answer the page's T3 catalog read as a connected T3 with one system that
 * offers `providers`, each a name and its model IDs. The fixture host has no T3
 * configured, so the read is learned from that answer while `open` asks for it;
 * its next poll brings the stand-in.
 */
export async function serveT3Models(
  page: Page,
  open: () => Promise<unknown>,
  providers: Record<string, string[]>,
): Promise<void> {
  const asked = page.waitForResponse(
    async (response) =>
      response.url().includes('/_serverFn/') && (await response.text()).includes(PUSH_UNCONFIGURED),
  );
  await open();
  const url = (await asked).url();
  const system = {
    configured: true,
    defaultThreadEnvMode: null,
    environmentId: 'fixture',
    label: 'Fixture',
    projects: [],
    providers: Object.entries(providers).map(([displayName, ids]) => ({
      displayName,
      models: ids.map((id) => ({ id, label: null, options: [] })),
      providerInstanceId: displayName,
      runtimeModes: [],
    })),
    status: 'reachable',
  };
  await page.route(url, (route) =>
    fulfill(route, {
      expiresAt: '2030-01-01T00:00:00.000Z',
      noRemote: false,
      state: 'connected',
      systems: [system],
    }),
  );
}

/** The answer of the Open in T3 origin's read on a host with no T3 set up, as the fixture host is. */
const NO_ORIGIN = '"k":["origin"],"v":[{"t":2,"s":0}]';

/** A thread a stood-in launch reached. */
export const STAND_IN_THREAD = {
  environmentId: 'fixture',
  label: 'asgard',
  threadId: 'thread-1',
} as const;

/**
 * Stand in for a connected T3 with one system, `asgard`, on a page whose host
 * has none: its origin, its catalog, and each launch, which `launch` answers
 * from what the page sent. Everything else reaches the host. Answers what was
 * launched so far, as sent.
 */
export async function serveT3Launches(
  page: Page,
  launch: (sent: string) => Promise<Record<string, Plain>>,
): Promise<readonly string[]> {
  const sent: string[] = [];
  const system = {
    configured: true,
    defaultThreadEnvMode: null,
    environmentId: STAND_IN_THREAD.environmentId,
    label: STAND_IN_THREAD.label,
    projects: [
      {
        defaultModelSelection: { instanceId: 'claude', model: 'opus' },
        id: 'p1',
        title: 'Fixture',
      },
    ],
    providers: [
      {
        displayName: 'Claude',
        models: [{ id: 'opus', label: 'Opus 5.6', options: [] }],
        providerInstanceId: 'claude',
        runtimeModes: ['full-access', 'auto', 'approval-required'],
      },
    ],
    status: 'reachable',
  };
  await page.route(SERVER_FUNCTIONS, async (route) => {
    const request = route.request();
    const body = request.postData() ?? '';
    if (request.method() === 'POST') {
      if (body.includes('interactionMode')) {
        sent.push(body);
        await fulfill(route, await launch(body));
      } else {
        await route.continue();
      }
      return;
    }
    // Playwright's own fetch leaves out where the call came from, and the host refuses one that does.
    const headers = { ...request.headers(), 'sec-fetch-site': 'same-origin' };
    const text = await (await route.fetch({ headers })).text();
    // The agent card's read names a project too, and its task with it.
    const asked = decodeURIComponent(new URL(request.url()).search);
    const asksProject = asked.includes('"project"') && !asked.includes('"task"');
    if (text.includes(NO_ORIGIN)) {
      await fulfill(route, { origin: 'https://t3.example' });
    } else if (text.includes(PUSH_UNCONFIGURED) && asksProject) {
      await fulfill(route, {
        expiresAt: '2030-01-01T00:00:00.000Z',
        noRemote: false,
        state: 'connected',
        systems: [system],
      });
    } else {
      await route.continue();
    }
  });
  return sent;
}

/** Lets the page lay out and run its resize work: a sheet body measures its blocks then. */
export const settle = (page: Page) =>
  page.evaluate(async () => {
    for (let frame = 0; frame < 4; frame += 1) {
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
    }
  });

/** Scrolls a Form sheet to its end, and reads the gap over the first line and any line a bar cuts. */
export async function endOfScroll(sheet: Locator) {
  const body = sheet.locator('[data-slot="form-sheet-body"]');
  // Until it has settled, the body keeps the segment just pressed in view.
  await settle(sheet.page());
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await settle(sheet.page());
  return body.evaluate((el) => {
    const view = el.getBoundingClientRect();
    const lines = [...el.querySelectorAll('h2, h3, h4, p, dt, dd, li, [role="radiogroup"]')]
      .filter((line) => line.getClientRects().length > 0)
      .map((line) => line.getBoundingClientRect());
    const cut = lines.filter((line) => line.top < view.top - 0.5 && line.bottom > view.top + 1.5);
    const below = lines.filter((line) => line.top >= view.top - 0.5).map((line) => line.top);
    return {
      atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      cut: cut.length,
      gap: Math.round(Math.min(...below) - view.top),
      room: Math.round(view.bottom - Math.max(...lines.map((line) => line.bottom))),
    };
  });
}
