/**
 * The host's one reading of inbox kind settings: what the operator stored, over
 * the defaults in `INBOX_KINDS`. The badge count and the push channel read
 * settings through this and derive none of their own. Every call reads the
 * store, so a change the admin command makes reaches a running host at once.
 */
import { INBOX_KIND_VALUES, INBOX_KINDS } from '@mimir/contract';
import type { InboxClearing, InboxKind } from '@mimir/contract';
import type { KindSettingStore } from '@mimir/core';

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
