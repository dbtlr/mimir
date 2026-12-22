// Shared test seam module, not a test body.
// oxlint-disable vitest/require-hook
import { INBOX_KIND_VALUES, INBOX_KINDS } from '@mimir/contract';
import type { InboxKind } from '@mimir/contract';

import { kindSettings, setKindSetting } from '../api/fns/attention';
import type { ResolvedKindSetting } from '../api/fns/attention';

/*
 * The inbox kind settings' server functions served from one world. A test file
 * mocks the module first — `vi.mock('../api/fns/attention')` — then calls
 * `serveKindSettings`. A save changes its one setting, as on the host.
 */

export type KindSettingsWorld = { settings: ResolvedKindSetting[] };

/** Every kind at its default, with Notify on for exactly `notify` when given. */
const settingsOf = (notify?: readonly InboxKind[]): ResolvedKindSetting[] =>
  INBOX_KIND_VALUES.map((kind) => {
    const { badge, clearing, push } = INBOX_KINDS[kind];
    return {
      badge,
      badgeIsDefault: true,
      clearing,
      kind,
      push: notify?.includes(kind) ?? push,
      pushIsDefault: notify === undefined,
    };
  });

/** Answer the kind settings functions; the returned state is live. */
export function serveKindSettings(notify?: readonly InboxKind[]): KindSettingsWorld {
  const state: KindSettingsWorld = { settings: settingsOf(notify) };
  vi.mocked(kindSettings).mockImplementation(async () => state.settings);
  vi.mocked(setKindSetting).mockImplementation(async ({ data: { kind, name, value } }) => {
    state.settings = state.settings.map((row) =>
      row.kind === kind ? { ...row, [name]: value, [`${name}IsDefault`]: false } : row,
    );
  });
  return state;
}
