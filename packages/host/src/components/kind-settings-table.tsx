import { onlineManager } from '@tanstack/react-query';
import { useState } from 'react';

import type { KindSettingChange, ResolvedKindSetting } from '../api/fns/attention';
import { useSaveKindSetting } from '../api/kind-setting-mutations';
import { cn } from '../lib/cn';
import { SWITCH_OFFLINE_TEXT } from '../lib/connectivity';
import { CLEARING_TEXT, KIND_NAMES, kindSettingFailedText } from '../lib/push-text';
import { useMediaQuery } from '../lib/use-media-query';
import { SETTINGS_ANSWER, SETTINGS_CARD, SETTINGS_NOTE } from './settings-page';
import { Switch, SWITCH_HELD_OFFLINE } from './ui/switch';

const COLUMNS = [
  { label: 'Badge', name: 'badge' },
  { label: 'Notify', name: 'push' },
] as const satisfies readonly { label: string; name: KindSettingChange['name'] }[];

type SwitchKey = `${KindSettingChange['kind']}:${KindSettingChange['name']}`;

/**
 * The switch column's width and the 16 inset it ends on. Neighbouring switches
 * sit 68 apart on a phone and 80 from `md` up, so their 44 targets never touch.
 */
const SWITCH_COLUMN = 'w-17 text-right md:w-20 last:w-21 last:pr-4 md:last:w-24';

/** Text this large on a screen this narrow leaves a kind's name no room beside its switches. */
const STACKED_QUERY = '(width < 16rem)';

/**
 * The switch columns under a stacked name: half the card each, Badge from its
 * left inset and Notify to its right. The 16 inset stays 16 however large the
 * text, so the two column names clear each other at 320.
 */
const STACKED_COLUMN = 'w-1/2 pl-[16px] text-left last:pr-[16px] last:pl-0 last:text-right';

/** A 44 × 44 target centred on the 40 × 24 switch, which keeps its drawn size. */
const SWITCH_TARGET = "after:absolute after:-inset-x-0.5 after:-inset-y-2.5 after:content-['']";

/**
 * Settings for every device: each inbox kind's Badge and Notify switch. A
 * switch shows its new position while it saves, keeps focus, and returns with a
 * sentence under the table when the save fails. Each saves its own value, so
 * two at once never undo each other. Offline a switch does not flip, and the
 * same line says why. Where enlarged text leaves a name no room beside its
 * switches, it takes a row of its own over them.
 */
export function KindSettingsTable({
  settings,
  offline,
}: {
  settings: readonly ResolvedKindSetting[];
  /** The page's host read is failing. */
  offline: boolean;
}) {
  const save = useSaveKindSetting();
  const stacked = useMediaQuery(STACKED_QUERY);
  const column = stacked ? STACKED_COLUMN : SWITCH_COLUMN;
  /** Each running save's switch and the position it shows. */
  const [pending, setPending] = useState<Partial<Record<SwitchKey, boolean>>>({});
  const [failures, setFailures] = useState<readonly string[]>([]);

  const flip = async (change: KindSettingChange, label: string) => {
    if (!onlineManager.isOnline()) {
      setFailures([SWITCH_OFFLINE_TEXT]);
      return;
    }
    const key: SwitchKey = `${change.kind}:${change.name}`;
    setFailures([]);
    setPending((running) => ({ ...running, [key]: change.value }));
    try {
      await save(change);
    } catch {
      setFailures((said) => [...said, kindSettingFailedText(change.kind, label)]);
    } finally {
      setPending((running) => {
        const { [key]: _settled, ...rest } = running;
        return rest;
      });
    }
  };

  return (
    <>
      <div className={SETTINGS_CARD}>
        <table className="w-full table-fixed border-collapse">
          <thead>
            <tr>
              {!stacked && (
                <th scope="col" className="microlabel h-8 pl-4 text-left leading-4 text-ink-dim">
                  Kind
                </th>
              )}
              {COLUMNS.map(({ label, name }) => (
                <th
                  key={name}
                  scope="col"
                  className={cn(column, 'microlabel h-8 leading-4 text-ink-dim')}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          {settings.map((row) => {
            const name = (
              <th
                scope={stacked ? 'rowgroup' : 'row'}
                colSpan={stacked ? COLUMNS.length : 1}
                className={cn(
                  'text-left font-normal',
                  stacked ? 'px-[16px] pt-[9px]' : 'py-[9px] pl-4',
                )}
              >
                <span className="block text-label font-medium text-balance text-ink-bright">
                  {KIND_NAMES[row.kind]}
                </span>
                <span className="block text-meta text-balance text-ink-dim">
                  {CLEARING_TEXT[row.clearing]}
                </span>
              </th>
            );
            return (
              <tbody key={row.kind} className="border-t border-line">
                {stacked && <tr>{name}</tr>}
                <tr>
                  {!stacked && name}
                  {COLUMNS.map(({ label, name: setting }) => {
                    const saving = pending[`${row.kind}:${setting}`];
                    return (
                      <td key={setting} className={cn(column, stacked && 'h-11')}>
                        <Switch
                          aria-label={`${KIND_NAMES[row.kind]}: ${label}`}
                          className={cn(
                            SWITCH_TARGET,
                            'align-middle',
                            offline && SWITCH_HELD_OFFLINE,
                          )}
                          checked={saving ?? row[setting]}
                          // Held, not disabled: a disabled switch drops keyboard focus.
                          readOnly={offline || saving !== undefined}
                          onCheckedChange={(value) =>
                            void flip({ kind: row.kind, name: setting, value }, label)
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
      <p className={SETTINGS_NOTE}>
        Badge kinds count on the app icon and the alert, and show on Home. The line under each kind
        is how long an entry stays in the inbox.
      </p>
      <div aria-live="polite" className={SETTINGS_ANSWER}>
        {failures.map((text) => (
          <p key={text} className="font-medium text-ink-bright">
            {text}
          </p>
        ))}
      </div>
    </>
  );
}
