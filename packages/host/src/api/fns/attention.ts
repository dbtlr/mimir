import { engineSchemas, parseEngineInput } from '@mimir/contract';
import type { EngineInput } from '@mimir/contract';
import { createServerFn } from '@tanstack/react-start';

import { parseKindSettingChange } from '../../server/kind-settings';
import type { KindSettingChange } from '../../server/kind-settings';
import {
  engine,
  inboxPage as readInboxPage,
  kindSettings as readKindSettings,
  setKindSetting as storeKindSetting,
} from './engine';

export type { KindSettingChange, ResolvedKindSetting } from '../../server/kind-settings';

/**
 * The console's inbox rows, which the badge numbers count too. A GET although
 * the read reconciles the inbox's entries: it changes no work state, and the
 * page polls it as it does any other read.
 */
export const inboxPage = createServerFn({ method: 'GET' }).handler(async () => readInboxPage());

/**
 * The badge count alone, for a console tab still running an earlier build: its alert
 * and app icon read it, and without an answer they would keep their last number
 * in silence. This console counts its own rows (`badgeCount` in view-queries.ts).
 * The function's id comes from this file and this name, so both stay.
 */
export const badgeCount = createServerFn({ method: 'GET' }).handler(async () => {
  const rows = await readInboxPage();
  return rows.filter((row) => row.badge).length;
});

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
