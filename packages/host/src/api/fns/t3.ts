import { createServerFn } from '@tanstack/react-start';

import {
  parseT3CatalogInput,
  parseT3ChangeLaunchInput,
  parseT3LaunchInput,
  parseT3PieceLaunchInput,
} from '../../server/t3-input';
import type { T3CatalogInput } from '../../server/t3-input';
import type {
  T3ChangeLaunchInput,
  T3LaunchInput,
  T3PieceLaunchInput,
} from '../../server/t3-states';
import { requestOrigin, t3Integration } from './engine';

export type {
  T3CallbackReason,
  T3Catalog,
  T3ChangeLaunchInput,
  T3ChangeLaunchResult,
  T3ConnectResult,
  T3LaunchInput,
  T3LaunchResult,
  T3LaunchedThread,
  T3Origin,
  T3PieceLaunchInput,
  T3PieceLaunchResult,
  T3Status,
  T3System,
} from '../../server/t3-states';

/*
 * The T3 Code integration's server functions. They act on the
 * host's T3 adapter, not the Engine; each body is a method of server/t3.ts.
 * Each answers a tagged state rather than throwing for a T3 failure. They call
 * a fixed list of T3 operations with arguments the server builds; nothing the
 * browser sends names an operation. The query policy lives in t3-queries.ts.
 */

/** The Connections page's T3 read: unconfigured, misconfigured, disconnected, unreachable, or connected. */
export const t3Status = createServerFn({ method: 'GET' }).handler(async () =>
  (await t3Integration()).status(requestOrigin()),
);

/** The T3 systems one Mimir project can launch onto. */
export const t3Catalog = createServerFn({ method: 'GET' })
  .validator((input: T3CatalogInput) => parseT3CatalogInput(input))
  .handler(async ({ data }) => (await t3Integration()).catalog(data.project));

/** Start Connect T3: the authorization URL to send the browser to, or why it cannot start. */
export const connectT3 = createServerFn({ method: 'POST' }).handler(async () =>
  (await t3Integration()).connect(requestOrigin()),
);

/**
 * Launch a task in a new T3 thread and queue it there: a choice, never a T3
 * operation. Answers a tagged state; `unreachable`, `not_queued`,
 * `unconfirmed`, and `untold` are worth a retry with the same attempt.
 */
export const launchT3 = createServerFn({ method: 'POST' })
  .validator((input: T3LaunchInput) => parseT3LaunchInput(input))
  .handler(async ({ data }) => (await t3Integration()).launch(data));

/**
 * Start a daily brief piece's action in a new T3 thread, with the text the
 * operator started as its first message: a choice and the text, never a T3
 * operation, and nothing filed. Only `unreachable` is worth a retry with the
 * same attempt.
 */
export const launchPieceT3 = createServerFn({ method: 'POST' })
  .validator((input: T3PieceLaunchInput) => parseT3PieceLaunchInput(input))
  .handler(async ({ data }) => (await t3Integration()).launchPiece(data));

/**
 * Send a guidance change to an agent in a new T3 thread, on the terms of
 * {@link launchPieceT3}: the text the operator sent is its first message.
 */
export const launchChangeT3 = createServerFn({ method: 'POST' })
  .validator((input: T3ChangeLaunchInput) => parseT3ChangeLaunchInput(input))
  .handler(async ({ data }) => (await t3Integration()).launchChange(data));

/** The Open in T3 origin: `MIMIR_T3_URL` when the feature is configured, else null. */
export const t3Origin = createServerFn({ method: 'GET' }).handler(async () =>
  (await t3Integration()).origin(),
);
