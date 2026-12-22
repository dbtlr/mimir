/**
 * The badge count: the inbox entries that are waiting on the operator, limited
 * to kinds whose badge is on. It reads the Engine and the kind settings alone,
 * so anything that holds both gets the same number.
 */
import type { Engine, InboxRow } from '@mimir/contract';
import type { KindSettingStore } from '@mimir/core';

import { resolveKindSettings } from './kind-settings';
import type { ResolvedKindSetting } from './kind-settings';

/**
 * How many of the inbox's rows count. The Engine's `inbox` already leaves out
 * what the operator cleared, so only the kind's badge setting is left to apply.
 */
export function countBadge(
  rows: readonly InboxRow[],
  settings: readonly ResolvedKindSetting[],
): number {
  const badged = new Set(
    settings.filter((setting) => setting.badge).map((setting) => setting.kind),
  );
  return rows.filter((row) => badged.has(row.kind)).length;
}

/** The count now: the inbox of every project, under the stored settings. */
export async function readBadgeCount(
  engine: Pick<Engine, 'inbox'>,
  kindSettings: KindSettingStore,
): Promise<number> {
  const rows = await engine.inbox({});
  return countBadge(rows, await resolveKindSettings(kindSettings));
}
