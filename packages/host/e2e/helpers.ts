import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page, Route } from '@playwright/test';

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

/**
 * No modal layer is open or still closing. A layer stays modal until its
 * closing move ends, and takes a press made before then.
 */
export const layersGone = (page: Page) =>
  expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0);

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

/** A value the stand-in run carries. */
type Plain = string | number | boolean | null | Date | { [key: string]: Plain };

/**
 * `value` as the host serializes a server function's answer: seroval's cross
 * JSON, the shape `x-tss-serialized` names. Only the kinds a run view holds.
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
  const k = Object.keys(value);
  return { i, o: 0, p: { k, v: k.map((key) => crossJson(value[key] ?? null, next)) }, t: 10 };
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
  const body = JSON.stringify(
    crossJson(
      {
        result: {
          running: {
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
          },
        },
      },
      { id: 0 },
    ),
  );
  const answer = async (route: Route) => {
    await route.fulfill({
      body,
      contentType: 'application/json',
      headers: { 'x-tss-serialized': 'true' },
    });
  };
  await page.route(url, answer);
  return { end: () => page.unroute(url, answer) };
}
