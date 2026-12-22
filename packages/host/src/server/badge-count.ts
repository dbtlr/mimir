/**
 * The badge count a push carries: the inbox entries that are waiting on the
 * operator, limited to kinds whose badge is on. The console counts its own
 * inbox rows by the same rule (`inbox-page.ts`).
 */
import type { InboxRow } from '@mimir/contract';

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
