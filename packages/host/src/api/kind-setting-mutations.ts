import { useQueryClient } from '@tanstack/react-query';

import { setKindSetting } from './fns/attention';
import type { KindSettingChange } from './fns/attention';
import { kindSettingsQuery } from './kind-setting-queries';
import { badgeCountQuery, inboxQuery } from './view-queries';

/**
 * Save one setting of one inbox kind. It changes that one value in the cached
 * settings, so saves in flight compose, and the reread that follows replaces a
 * read that may have run before the save. A badge also decides the badge count
 * and which inbox rows count, so those two are read again. A plain call, not a
 * mutation, so nothing pauses for reconnect. Rejects when the save fails.
 */
export function useSaveKindSetting(): (change: KindSettingChange) => Promise<void> {
  const client = useQueryClient();
  return async (change) => {
    const { kind, name, value } = change;
    try {
      await setKindSetting({ data: change });
      client.setQueryData(kindSettingsQuery.queryKey, (settings) =>
        settings?.map((row) => (row.kind === kind ? { ...row, [name]: value } : row)),
      );
    } finally {
      const stale =
        name === 'badge'
          ? [kindSettingsQuery.queryKey, badgeCountQuery.queryKey, inboxQuery.queryKey]
          : [kindSettingsQuery.queryKey];
      for (const queryKey of stale) {
        void client.invalidateQueries({ queryKey });
      }
    }
  };
}
