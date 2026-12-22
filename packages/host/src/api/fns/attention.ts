import { engineSchemas, parseEngineInput } from '@mimir/contract';
import type { EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { parseKindSettingChange } from '../../server/kind-settings';
import type { KindSettingChange } from '../../server/kind-settings';
import {
  badgeCount as readBadgeCount,
  engine,
  inboxPage as readInboxPage,
  kindSettings as readKindSettings,
  setKindSetting as storeKindSetting,
} from './engine';

export type { KindSettingChange, ResolvedKindSetting } from '../../server/kind-settings';

/**
 * The count behind the top-bar alert and the app icon badge. A GET although the
 * inbox read reconciles its entries: it changes no work state, and the page
 * polls it as it does any other read.
 */
export const badgeCount = createServerFn({ method: 'GET' }).handler(async () => readBadgeCount());

/** The inbox page's rows. A GET for the reason the count is one. */
export const inboxPage = createServerFn({ method: 'GET' }).handler(async () => readInboxPage());

/** Mark a record's open inbox entry read, covering the decisions the caller showed. */
export const readInboxEntry = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'inboxRead'>) =>
    parseEngineInput(engineSchemas.inboxRead.input, input),
  )
  .handler(async ({ data }) => (await engine()).inboxRead(data));

/** Dismiss a record's open inbox entry, covering the decisions the caller showed. */
export const dismissInboxEntry = createServerFn({ method: 'POST' })
  .validator((input: EngineInput<'inboxDismiss'>) =>
    parseEngineInput(engineSchemas.inboxDismiss.input, input),
  )
  .handler(async ({ data }) => (await engine()).inboxDismiss(data));

/** Every inbox kind's badge and push setting as they resolve now, for the whole host. */
export const kindSettings = createServerFn({ method: 'GET' }).handler(async () =>
  readKindSettings(),
);

/** Set one kind's badge or push for the whole host; the kind's other setting stays as it is. */
export const setKindSetting = createServerFn({ method: 'POST' })
  .validator((input: KindSettingChange) => parseKindSettingChange(input))
  .handler(async ({ data }) => storeKindSetting(data));
