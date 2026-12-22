/**
 * The host's one reading of inbox kind settings: what the operator stored, over
 * the defaults in `INBOX_KINDS`. The badge count, the push channel, the
 * notifier, the inbox page, the admin command, and Settings › Notifications read
 * settings through this and derive none of their own. Every call reads the
 * store, so a change the admin command makes reaches a running host at once. The
 * console's server-function module loads this file too, so it takes only types
 * from core.
 */
import { INBOX_KIND_VALUES, INBOX_KINDS, parseEngineInput } from '@mimir/contract';
import type { InboxClearing, InboxKind } from '@mimir/contract';
import type { KindSettingName, KindSettingStore } from '@mimir/core';
import { z } from 'zod';

/** The settings a kind has, by their stored names; the console labels `push` Notify. */
export const KIND_SETTING_NAMES = ['badge', 'push'] as const satisfies readonly KindSettingName[];

const changeSchema = z.strictObject({
  kind: z.enum(INBOX_KIND_VALUES),
  name: z.enum(KIND_SETTING_NAMES),
  value: z.boolean(),
});

/** What the console's save takes: one setting of one kind. */
export type KindSettingChange = z.output<typeof changeSchema>;
export const parseKindSettingChange = (input: unknown): KindSettingChange =>
  parseEngineInput(changeSchema, input);

export type ResolvedKindSetting = {
  kind: InboxKind;
  clearing: InboxClearing;
  badge: boolean;
  push: boolean;
  /** True while the operator has not set the value, so it follows the default. */
  badgeIsDefault: boolean;
  pushIsDefault: boolean;
};

/** All inbox kinds with their effective settings, in `INBOX_KIND_VALUES` order. */
export async function resolveKindSettings(store: KindSettingStore): Promise<ResolvedKindSetting[]> {
  const stored = new Map((await store.list()).map((row) => [row.kind, row]));
  return INBOX_KIND_VALUES.map((kind) => {
    const defaults = INBOX_KINDS[kind];
    const row = stored.get(kind);
    return {
      badge: row?.badge ?? defaults.badge,
      badgeIsDefault: row?.badge === undefined,
      clearing: defaults.clearing,
      kind,
      push: row?.push ?? defaults.push,
      pushIsDefault: row?.push === undefined,
    };
  });
}
