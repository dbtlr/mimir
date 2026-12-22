/**
 * `kinds`: the badge and push setting of each inbox kind, once for the whole
 * host. `list` shows the effective settings, `set` stores one, and `reset`
 * returns a kind to its defaults. The serving host reads the store on each use,
 * so a change needs no restart.
 */
import { Command } from '@loomcli/core';
import type { View } from '@loomcli/core';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { table } from '@loomcli/plugins/table';
import { MimirUsageError } from '@mimir/cli/src/failures';
import { proseViews } from '@mimir/cli/src/render/machine';
import { okLine, presentationOf } from '@mimir/cli/src/render/presentation';
import type { Presentation } from '@mimir/cli/src/render/presentation';
import { jsonViews } from '@mimir/cli/src/render/views';
import { INBOX_KIND_VALUES } from '@mimir/contract';
import type { InboxKind } from '@mimir/contract';
import type { KindSettingName, KindSettingStore } from '@mimir/core';

import { resolveKindSettings } from '../../server/kind-settings';
import type { ResolvedKindSetting } from '../../server/kind-settings';
import type { AdminPorts } from '../ports';

const SETTING_NAMES: readonly KindSettingName[] = ['badge', 'push'];
const VALUES = ['on', 'off'] as const;

/** The argument as one of `valid`, or a usage error that lists them. */
function oneOf<T extends string>(what: string, given: string, valid: readonly T[]): T {
  const found = valid.find((value) => value === given);
  if (found === undefined) {
    throw new MimirUsageError(`unknown ${what}: ${given}`, `use one of: ${valid.join(', ')}`);
  }
  return found;
}

type ListValue = { settings: ResolvedKindSetting[] };

type KindRow = { kind: string; clearing: string; badge: string; push: string };

const kindsTable = table<KindRow>({
  columns: [
    { header: 'KIND', key: 'kind' },
    { header: 'CLEARING', key: 'clearing' },
    { header: 'BADGE', key: 'badge' },
    { header: 'PUSH', key: 'push' },
  ],
});

const cell = (on: boolean, isDefault: boolean): string =>
  `${on ? 'on' : 'off'}${isDefault ? ' (default)' : ''}`;

const settingsTable: View<ListValue> = {
  render: ({ settings }, context) =>
    kindsTable.render(
      settings.map((row) => ({
        badge: cell(row.badge, row.badgeIsDefault),
        clearing: row.clearing,
        kind: row.kind,
        push: cell(row.push, row.pushIsDefault),
      })),
      context,
    ),
};

type ChangeValue = {
  setting: ResolvedKindSetting | undefined;
  line: string;
  presentation: Presentation;
};

const changeViews = proseViews<ChangeValue>(
  ({ line, presentation }) => okLine(presentation, line),
  { json: ({ setting }) => setting, jsonl: 'compact' },
);

/** The kind's settings as they now resolve, which a change prints as json. */
async function resolved(store: KindSettingStore, kind: InboxKind) {
  return (await resolveKindSettings(store)).find((row) => row.kind === kind);
}

const KIND_ARGUMENT = { description: 'The inbox kind.', required: true } as const;

export function kindsCommand(ports: AdminPorts) {
  const listViews = {
    ...jsonViews<ListValue>({
      json: ({ settings }) => settings,
      jsonl: ({ settings }) => settings,
    }),
    table: settingsTable,
  };
  return new Command('kinds', {
    description: 'Show and change the badge and push setting of each inbox kind.',
  })
    .command(
      new Command('list', {
        description:
          "List every inbox kind, heaviest first, with how it clears and its badge and push settings. '(default)' marks a setting you have not changed. Prints a table on a terminal and json when piped.",
        extensions: [
          helpCommand({ examples: [{ command: 'kinds list', note: 'the settings in effect' }] }),
        ],
      })
        .result<ListValue>({ views: listViews })
        .views({ table: listViews.table }, { default: 'table', piped: 'json' })
        .action(async ({ out }) => {
          await out.results({ settings: await resolveKindSettings(await ports.kindSettings()) });
        }),
    )
    .command(
      new Command('set', {
        description:
          "Turn one kind's badge or push on or off, for the whole host. The other setting stays as it is.",
        extensions: [
          helpCommand({
            examples: [{ command: 'kinds set brief push on', note: 'push new briefs' }],
          }),
        ],
      })
        .argument('kind', KIND_ARGUMENT)
        .argument('setting', { description: 'badge or push.', required: true })
        .argument('value', { description: 'on or off.', required: true })
        .result<ChangeValue>({ views: changeViews })
        .views({ records: changeViews.records }, { default: 'records', piped: 'json' })
        .action(async ({ args, host, out }) => {
          const kind = oneOf('inbox kind', args.kind, INBOX_KIND_VALUES);
          const setting = oneOf('setting', args.setting, SETTING_NAMES);
          const value = oneOf('value', args.value, VALUES);
          const store = await ports.kindSettings();
          await store.set(kind, setting, value === 'on');
          await out.results({
            line: `${setting} is ${value} for ${kind}`,
            presentation: presentationOf(host, false),
            setting: await resolved(store, kind),
          });
        }),
    )
    .command(
      new Command('reset', {
        description: "Return one kind's badge and push to their defaults.",
        extensions: [
          helpCommand({
            examples: [{ command: 'kinds reset brief', note: 'back to the defaults' }],
          }),
        ],
      })
        .argument('kind', KIND_ARGUMENT)
        .result<ChangeValue>({ views: changeViews })
        .views({ records: changeViews.records }, { default: 'records', piped: 'json' })
        .action(async ({ args, host, out }) => {
          const kind = oneOf('inbox kind', args.kind, INBOX_KIND_VALUES);
          const store = await ports.kindSettings();
          await store.reset(kind);
          await out.results({
            line: `${kind} is back to its defaults`,
            presentation: presentationOf(host, false),
            setting: await resolved(store, kind),
          });
        }),
    );
}
